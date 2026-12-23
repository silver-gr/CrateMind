import { afterAll, afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CHECK_MS, QUIET_PEAK, SLEEP_AFTER_CHECKS, installAudioSleep, readNeeds, sleepStep, type AudioNeeds, type SleepState } from "../src/lib/audio/audioSleep";
import { masterInput } from "../src/lib/audio/masterBus";
import { engage, getFxRack, release, selectPreset, setAvailable } from "../src/lib/fxRack";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import { registerDeckTransport, setTransportOwner, type DeckTransport } from "../src/lib/mix/deckTransport";
import { dispatchMix, getMixSession, startMixSession } from "../src/lib/mix/mixSession";
import { noteWindowOpen } from "../src/lib/openWindows";
import * as shared from "../src/lib/playbackAudio";
import { setPref } from "../src/lib/prefs";
import { startRecording } from "../src/lib/recorder";

// Its own engine: the shared one's context may be another test file's fake.
const engine: typeof shared = await import("../src/lib/playbackAudio.ts?audio-sleep" as string);
const { playbackAsleep, playbackContext, unlockPlaybackAudio } = engine;

const NONE: AudioNeeds = {
  playing: false, loading: false, seeking: false, held: false, element: false, recording: false, host: false, mixing: false, owned: false, probe: false,
};
const KEYS = Object.keys(NONE) as (keyof AudioNeeds)[];
const LAST = SLEEP_AFTER_CHECKS - 1;

describe("the decision", () => {
  const state = (patch: Partial<SleepState> = {}): SleepState => ({ running: true, asleep: false, needs: NONE, peak: 0, quiet: LAST, ...patch });

  test("30 s in a row with nothing to do", () => {
    expect(SLEEP_AFTER_CHECKS * CHECK_MS).toBe(30_000);
    expect(sleepStep(state({ quiet: LAST - 1 }))).toEqual({ quiet: LAST, action: null });
    expect(sleepStep(state())).toEqual({ quiet: 0, action: "sleep" });
  });
  test.each(KEYS)("«%s» keeps it awake, starts the 30 s again, and wakes it", key => {
    const needs = { ...NONE, [key]: true };
    expect(sleepStep(state({ needs }))).toEqual({ quiet: 0, action: null });
    expect(sleepStep(state({ needs, asleep: true, running: false }))).toEqual({ quiet: 0, action: "wake" });
  });
  test.each([[QUIET_PEAK * 2, null], [0.5, null], [NaN, null], [QUIET_PEAK, "sleep"]] as const)("a master at %p", (peak, action) => {
    expect(sleepStep(state({ peak })).action).toBe(action);
  });
  test("a context that is not running is not put to sleep, and a sleeping one is left asleep", () => {
    expect(sleepStep(state({ running: false }))).toEqual({ quiet: 0, action: null });
    expect(sleepStep(state({ asleep: true, running: false }))).toEqual({ quiet: 0, action: null });
  });
});

/* The page: a window, the `<audio>` elements, and elements that know which selectors they stand inside. */
class FakeElement extends EventTarget {
  constructor(private inside: string) { super(); }
  closest(selector: string) { return this.inside !== "" && selector.includes(this.inside) ? this : null; }
}
let audios: { paused: boolean; ended: boolean }[] = [];
const win = new EventTarget();
const keys = ["window", "document", "Element", "AudioContext"] as const;
const saved = Object.fromEntries(keys.map(key => [key, (globalThis as Record<string, unknown>)[key]]));

class Node {
  gain = { value: 1 };
  connect(node: unknown) { return node; }
  disconnect() {}
}
class Analyser extends Node {
  fftSize = 0;
  getFloatTimeDomainData(buf: Float32Array) { buf.fill(context.level); }
}
/** The hard case: "running" until the suspend lands a little later, and a resume() before that does nothing. */
class Context extends EventTarget {
  state = "suspended";
  currentTime = 0;
  sampleRate = 48000;
  destination = new Node();
  level = 0;
  suspends = 0;
  private become(state: string) { this.state = state; this.dispatchEvent(new Event("statechange")); }
  async resume() { if (this.state !== "running") this.become("running"); }
  suspend() { this.suspends++; return new Promise<void>(resolve => setTimeout(() => { this.become("suspended"); resolve(); }, 20)); }
  createGain() { return new Node(); }
  createChannelSplitter() { return new Node(); }
  createAnalyser() { return new Analyser(); }
}
let context: Context;

const press = (type: string, inside: string) => {
  const event = new Event(type);
  Object.defineProperty(event, "target", { value: new FakeElement(inside) });
  win.dispatchEvent(event);
};
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const pass = async (ms: number) => { jest.advanceTimersByTime(ms); await flush(); };

beforeEach(() => {
  Object.assign(globalThis, {
    window: win, Element: FakeElement, AudioContext: Context,
    document: { getElementsByTagName: () => audios, querySelector: () => null, addEventListener: () => {}, hidden: false },
  });
});
afterEach(() => {
  audios = [];
  resetLastPlayingDeck();
});
afterAll(() => {
  for (const key of keys) { if (saved[key] === undefined) delete (globalThis as Record<string, unknown>)[key]; else (globalThis as Record<string, unknown>)[key] = saved[key]; }
});

describe("what is read", () => {
  // These read the mix session and the decks' owners, which another file can leave behind: the files run in the file
  // system's order, which differs between machines (2026-12-17: CI failed here, this Mac passed). Start from neither.
  beforeEach(() => {
    if (getMixSession().status !== "idle") { dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" }); }
    setTransportOwner("A", null);
    setTransportOwner("B", null);
  });
  const transport = (patch: Record<string, unknown>) =>
    registerDeckTransport("B", () => ({ trackId: 1, ready: true, playing: false, media: { ended: false, seeking: false, error: null }, ...patch }) as unknown as DeckTransport);
  const on = (held = false) => KEYS.filter(key => readNeeds(held)[key]);

  test("an idle app needs nothing, also with a paused track on a deck", () => {
    expect(on()).toEqual([]);
    const off = transport({});
    expect(on()).toEqual([]);
    off();
  });
  test.each([
    ["playing", { playing: true }],
    ["loading", { ready: false }],
    ["seeking", { media: { seeking: true } }],
  ] as const)("a deck %s", (key, patch) => {
    const off = transport(patch);
    expect(on()).toEqual([key]);
    off();
  });
  test("a track that failed to load, or ran out, keeps nothing awake", () => {
    let off = transport({ ready: false, media: { error: new Error("404") } });
    expect(on()).toEqual([]);
    off();
    off = transport({ playing: true, media: { ended: true } });
    expect(on()).toEqual([]);
    off();
  });
  test("a held pointer, and any <audio> on the page", () => {
    expect(on(true)).toEqual(["held"]);
    audios = [{ paused: true, ended: false }, { paused: false, ended: false }];
    expect(on()).toEqual(["element"]);
  });
  test("a deck a transition holds, and a mix from its start to its wind-down", () => {
    setTransportOwner("A", "mix");
    expect(on()).toEqual(["owned"]);
    setTransportOwner("A", null);
    const tracks = [{ id: 1 }, { id: 2 }] as never[];
    startMixSession({ mode: "preview", setId: null, setTitle: "", tracks, transitions: [], startIndex: 0, restore: { keylock: { A: false, B: false }, range: { A: 0.08, B: 0.08 } } });
    expect(on()).toEqual(["mixing"]);
    dispatchMix({ type: "stop", reason: "test" });
    expect(on()).toEqual(["mixing"]);
    dispatchMix({ type: "stopped" });
    expect(on()).toEqual([]);
  });
  test("a recording, from the press of REC", async () => {
    // A context for the recorder alone: the shared engine's, made here, would stay this file's fake for every file after
    // it (2026-12-20: CI ran playbackAudio after this file, and its graph tests found this fake in place of their own).
    const ctx = { sampleRate: 48000, audioWorklet: { addModule: () => Promise.reject(new Error("none here")) } } as unknown as AudioContext;
    const stub = spyOn(shared, "playbackContext").mockReturnValue(ctx);
    try {
      const starting = startRecording();
      expect(on()).toEqual(["recording"]);
      await starting; // it could not start here
    } finally {
      stub.mockRestore();
    }
    expect(on()).toEqual([]);
  });
  test("the headphone check's page, only with the test tools shown", () => {
    noteWindowOpen("settings", true);
    expect(on()).toEqual([]);
    setPref("testTools", true);
    expect(on()).toEqual(["probe"]);
    noteWindowOpen("settings", false);
    expect(on()).toEqual([]);
    setPref("testTools", false);
  });
});

describe("at work", () => {
  let needs = NONE;
  let uninstall = () => {};
  beforeEach(async () => {
    jest.useFakeTimers();
    needs = NONE;
    await unlockPlaybackAudio();
    context = playbackContext() as unknown as Context;
    context.level = 0;
    context.suspends = 0;
    masterInput(context as unknown as BaseAudioContext); // there is a bus to listen to
    uninstall = installAudioSleep(() => needs, engine);
  });
  afterEach(() => { uninstall(); jest.useRealTimers(); });
  const sleep = async () => { await pass(30_000); await pass(20); expect([context.state, playbackAsleep()]).toEqual(["suspended", true]); };

  test("started at launch with nothing loaded, it sleeps after 30 s, not before, and stays asleep", async () => {
    await pass(29_500);
    expect(context.suspends).toBe(0);
    await pass(500);
    await pass(60_000);
    expect([context.state, context.suspends]).toEqual(["suspended", 1]);
  });
  test("ringing effects and a request for sound each start the 30 s again", async () => {
    await pass(29_000);
    context.level = 0.001;
    await pass(CHECK_MS);
    context.level = 0;
    await pass(29_500);
    expect(context.suspends).toBe(0);
    await unlockPlaybackAudio();
    await pass(29_500);
    expect(context.suspends).toBe(0);
    await pass(1000);
    expect(context.suspends).toBe(1);
  });
  test.each([
    ["a Mixtrack message", () => win.dispatchEvent(new Event("cratemind:midi"))],
    ["a DDJ-FLX4 message", () => win.dispatchEvent(new Event("cratemind:midi-flx4"))],
    ["a press on the dock", () => press("pointerdown", "data-dock-sides")],
    ["a press on the lanes", () => press("pointerdown", "data-deck-view-panel")],
    ["a press on the decks of «Μία οθόνη»", () => press("pointerdown", "data-one-decks")],
    ["a deck that starts", () => noteDeckPlaying("A", true)],
  ])("%s wakes it at once", async (_, act) => {
    await sleep();
    act();
    await flush();
    expect([context.state, playbackAsleep()]).toEqual(["running", false]);
  });
  test("a press in the Library and the shell's «no controller» report do not", async () => {
    await sleep();
    press("pointerdown", "");
    press("pointerup", "");
    win.dispatchEvent(new Event("cratemind:midi-status"));
    win.dispatchEvent(new Event("focus"));
    await pass(5000);
    expect([context.state, playbackAsleep()]).toEqual(["suspended", true]);
  });
  test("an effect switched on from the keyboard wakes it: some sound by themselves on a stopped deck", async () => {
    setAvailable(true);
    selectPreset("A", "noise-sweep");
    await sleep();
    engage("A", "hold");
    await flush();
    expect([getFxRack().decks.A.on, context.state, playbackAsleep()]).toEqual([true, "running", false]);
    release("A", true);
    setAvailable(false);
  });
  test("a press held on the decks (a long scrub) counts until it is let go", async () => {
    uninstall();
    uninstall = installAudioSleep(held => ({ ...NONE, held }), engine);
    press("pointerdown", "data-deck-view-panel");
    await pass(120_000);
    expect(context.suspends).toBe(0);
    press("pointerup", "");
    await pass(30_000);
    expect(context.suspends).toBe(1);
  });
  test("a need nobody announced (the same track loaded again, paused) wakes it at the next check", async () => {
    await sleep();
    needs = { ...NONE, loading: true };
    await pass(CHECK_MS);
    expect(context.state).toBe("running");
  });
  test("a press while the suspend is still pending ends awake", async () => {
    await pass(30_000);
    expect([context.suspends, context.state]).toEqual([1, "running"]);
    win.dispatchEvent(new Event("cratemind:midi"));
    await pass(20);
    expect([context.state, playbackAsleep()]).toEqual(["running", false]);
  });
});

test("AppShell mounts it once", () => {
  const shell = readFileSync(new URL("../src/components/layout/AppShell.tsx", import.meta.url), "utf8");
  expect(shell.match(/useEffect\(\(\) => installAudioSleep\(\), \[\]\);/g)?.length).toBe(1);
  expect(shell).toContain("data-dock-sides=");
  expect(readFileSync(new URL("../src/components/DeckViewSlot.tsx", import.meta.url), "utf8")).toContain("data-deck-view-panel");
});
