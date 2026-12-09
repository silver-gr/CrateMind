// «Καθαρή αναπαραγωγή στο 0%» on the main thread: off by default, the worklet wrapper loaded only while it is on, the
// switch moving the node's param live, the Settings row and its numbers, and the worklet file wrapping only the stretcher.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PURE_MESSAGE, PURE_PARAM, PURE_PARAM_DESCRIPTOR, STRETCH_PROCESSOR, HANDOVER_S, HOLD_S } from "../src/lib/audio/purePlay";
import { noteStretchRegistration, setPurePlay } from "../src/lib/audio/stretchDeck";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import { PURE_PLAY_HELP, PURE_PLAY_LABEL } from "../src/lib/purePlayText";
import { isPurePlaying, setPurePlaying } from "../src/lib/audio/purePlayState";
import { QUANTUM, addBuffers, makeProcessor, render, schedule, testTrack } from "./purePlayHarness";

import { Node, installLocation, settle, setup, teardown } from "./stretchDeckFakes";
import { PITCH_CENTRE, deckRate, getMixer, resetMixer, setDeckPitchFromController } from "../src/lib/mixer";
import { createMidiState, decodeMidi } from "../src/lib/midi";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

class PureNode extends Node {
  param = { value: 0 };
  parameters = new Map([[PURE_PARAM, this.param]]);
}

describe("the switch", () => {
  beforeEach(() => { installLocation(); setPurePlay(false); });
  afterEach(async () => { setPurePlay(false); await teardown(); });

  test("is off by default", () => {
    expect(DEFAULT_PREFS.purePlay).toBe(false);
  });
  test("moves the param of every engine's node, live, and on a node adopted later", async () => {
    const node = new PureNode();
    const { load } = setup({ node });
    await load();
    expect(node.param.value).toBe(0);
    expect(setPurePlay(true)).toBe(false);
    expect(node.param.value).toBe(1);
    expect(setPurePlay(false)).toBe(false);
    expect(node.param.value).toBe(0);
    setPurePlay(true);
    const later = new PureNode();
    const second = setup({ node: later });
    await second.load();
    expect(later.param.value).toBe(1);
  });
  test("says when an engine was made without the path (it reaches it after a restart); off never asks for one", async () => {
    const { load } = setup({ node: new Node() });
    await load();
    expect(setPurePlay(true)).toBe(true);
    expect(setPurePlay(false)).toBe(false);
    await settle();
  });
  test("an engine with no node yet needs no restart", () => {
    setup({ node: new PureNode() });
    expect(setPurePlay(true)).toBe(false);
  });
  test("an engine with no node yet needs a restart when its context's processor was registered without the path", () => {
    const { ctx } = setup({ node: new PureNode() });
    noteStretchRegistration(ctx as any, false);
    noteStretchRegistration(ctx as any, true);   // only the first registration counts
    expect(setPurePlay(true)).toBe(true);
    const other = setup({ node: new PureNode() });
    noteStretchRegistration(other.ctx as any, true);
    expect(setPurePlay(true)).toBe(true);   // the first engine still asks
  });
  test("the loader records how the context's processor is registered, after the wrapper is in", () => {
    const src = read("../src/lib/audio/stretchDeck.ts");
    const body = src.slice(src.indexOf("async function createStretchNode"));
    expect(body.indexOf("noteStretchRegistration(ctx, wrapped)")).toBeGreaterThan(body.indexOf("await loadPurePlay(ctx)"));
    expect(body.indexOf("noteStretchRegistration(ctx, wrapped)")).toBeLessThan(body.indexOf("return create(ctx"));
  });
  test("a return to exactly 1 after a sub-1e-6 rate (a Sync lock let go) reaches the worklet while the switch is on", async () => {
    const { deck, node, load } = setup({ node: new PureNode() });
    await load();
    await deck.play();
    deck.playbackRate = 1.01;
    deck.playbackRate = 1 + 3e-7;   // a lock's last trim: base 1 plus a tiny phase shift
    expect(node.last().rate).toBe(1 + 3e-7);
    setPurePlay(false);
    deck.playbackRate = 1;
    expect(node.last().rate).toBe(1 + 3e-7);   // off: the old dead band, as before
    setPurePlay(true);
    deck.playbackRate = 1;
    expect(node.last().rate).toBe(1);
  });
});

describe("the controller's pitch fader at its centre", () => {
  afterEach(() => { setPurePlay(false); resetMixer(); });
  /** The value midi.ts's decoder makes of a raw 14-bit fader position (CC 0x09 coarse, then 0x29 fine, deck A). */
  const fader = (raw: number) => {
    const state = createMidiState();
    decodeMidi([0xb0, 0x09, raw >> 7], state);
    const [out] = decodeMidi([0xb0, 0x29, raw & 0x7f], state);
    if (out?.kind !== "mixer" || out.control !== "pitch") throw new Error("no pitch output");
    return out.value;
  };
  test("on: the four raw steps around the centre are exactly rate 1; the next one is not", () => {
    setPurePlay(true);
    for (const raw of [8190, 8191, 8192, 8193]) {
      resetMixer();
      setDeckPitchFromController("A", fader(raw));
      expect(getMixer().fx.A.pitch).toBe(0);
      expect(deckRate(getMixer().fx.A, 0)).toBe(1);
    }
    expect(Math.abs(fader(8194))).toBeGreaterThan(PITCH_CENTRE);
    expect(Math.abs(fader(8189))).toBeGreaterThan(PITCH_CENTRE);
    resetMixer();
    setDeckPitchFromController("A", fader(8194));
    expect(getMixer().fx.A.pitch).toBe(fader(8194));
  });
  test("off: the fader reads as it always has (the centre is not exactly 0)", () => {
    setPurePlay(false);
    resetMixer();
    setDeckPitchFromController("B", fader(8192));
    expect(getMixer().fx.B.pitch).toBe(fader(8192));
    expect(deckRate(getMixer().fx.B, 0)).not.toBe(1);
  });
});

describe("loading", () => {
  test("the wrapper is loaded into the worklet scope only while the switch is on, and before the vendored module", () => {
    const src = read("../src/lib/audio/stretchDeck.ts");
    const body = src.slice(src.indexOf("async function createStretchNode"));
    const load = body.indexOf("const wrapped = purePlay && await loadPurePlay(ctx);");
    expect(load).toBeGreaterThan(0);
    expect(load).toBeLessThan(body.indexOf("return create(ctx"));
    expect(src).toContain('import("./pure-play.worklet.js?worker&url")');
  });
  test("main.tsx sets the switch from the preference before any engine exists", () => {
    const main = read("../src/main.tsx");
    expect(main.indexOf('setPurePlay(getPref("purePlay"))')).toBeGreaterThan(main.indexOf("await loadPreferences()"));
    expect(main.indexOf('setPurePlay(getPref("purePlay"))')).toBeLessThan(main.indexOf("ReactDOM.createRoot"));
  });
  test("the worklet file wraps the stretcher's processor and passes every other one through", async () => {
    const g = globalThis as any;
    const saved = { register: g.registerProcessor, flag: g.__cratemindPurePlay, sr: g.sampleRate };
    g.sampleRate = 48000;
    const registered: Record<string, any> = {};
    g.registerProcessor = (name: string, cls: unknown) => { registered[name] = cls; };
    delete g.__cratemindPurePlay;
    try {
      await import("../src/lib/audio/pure-play.worklet.js");
      class Stretch { static parameterDescriptors = [{ name: "x" }]; timeMap = []; audioBuffers = []; audioBuffersStart = 0; process() { return true; } }
      class Other {}
      g.registerProcessor(STRETCH_PROCESSOR, Stretch);
      g.registerProcessor("cratemind-peak-limiter", Other);
      expect(registered["cratemind-peak-limiter"]).toBe(Other);
      const Wrapped = registered[STRETCH_PROCESSOR];
      expect(Wrapped).not.toBe(Stretch);
      expect(new Wrapped()).toBeInstanceOf(Stretch);
      expect(Wrapped.parameterDescriptors).toEqual([{ name: "x" }, PURE_PARAM_DESCRIPTOR]);
    } finally {
      g.registerProcessor = saved.register;
      if (saved.flag === undefined) delete g.__cratemindPurePlay; else g.__cratemindPurePlay = saved.flag;
      if (saved.sr === undefined) delete g.sampleRate; else g.sampleRate = saved.sr;
    }
  });
});

describe("Settings › Decks", () => {
  test("the row names the switch and its numbers come from the engine", () => {
    const settings = read("../src/pages/Settings.tsx");
    expect(settings).toContain('usePref("purePlay")');
    expect(settings).toContain("label={PURE_PLAY_LABEL}");
    expect(settings.indexOf("label={PURE_PLAY_LABEL}")).toBeGreaterThan(settings.indexOf('case "decks":'));
    expect(settings.indexOf("label={PURE_PLAY_LABEL}")).toBeLessThan(settings.indexOf('case "audio":'));
    expect(PURE_PLAY_LABEL).toBe("Καθαρή αναπαραγωγή στο 0%");
    expect(PURE_PLAY_HELP).toContain(`${Math.round(HANDOVER_S * 1000)} ms`);
    expect(PURE_PLAY_HELP).toContain(`${String(HOLD_S).replace(".", ",")} s`);
  });
});

describe("the deck shows when it plays on the direct path", () => {
  afterEach(async () => { setPurePlaying("A", false); setPurePlay(false); await teardown(); });
  test("the processor posts on each change only, not while stopped", async () => {
    const sr = 48000, p = await makeProcessor(sr, true);
    const posted: unknown[] = [];
    p.port.postMessage = (message: unknown) => { posted.push(message); };
    const [l, r] = testTrack(sr, 4);
    addBuffers(p, [l, r]);
    schedule(p, { active: true, input: 0.5, outputTime: 0.2, rate: 1, semitones: 0, loopStart: 0, loopEnd: 0 });
    render(p, sr, 0, sr, { pure: () => 1, before: f => { if (f === 0.6 * sr - (0.6 * sr) % QUANTUM) schedule(p, { active: false, input: 0.9, outputTime: 0.6, loopStart: 0, loopEnd: 0 }); } });
    expect(posted.filter(m => Array.isArray(m) && m[0] === PURE_MESSAGE)).toEqual([[PURE_MESSAGE, true], [PURE_MESSAGE, false]]);
  });
  test("the engine forwards it to the deck's store; disposing the engine clears it", async () => {
    installLocation();
    const node = new PureNode();
    const listeners: ((event: { data: unknown }) => void)[] = [];
    (node.port as any).addEventListener = (_: string, listener: (event: { data: unknown }) => void) => listeners.push(listener);
    const { deck, load } = setup({ node });
    deck.label = "A";
    await load();
    expect(isPurePlaying("A")).toBe(false);
    listeners.forEach(listener => listener({ data: [PURE_MESSAGE, true] }));
    expect(isPurePlaying("A")).toBe(true);
    listeners.forEach(listener => listener({ data: [PURE_MESSAGE, false] }));
    expect(isPurePlaying("A")).toBe(false);
    listeners.forEach(listener => listener({ data: [PURE_MESSAGE, true] }));
    deck.dispose();
    expect(isPurePlaying("A")).toBe(false);
  });
});
