import { describe, expect, mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act, createElement, Profiler, StrictMode, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import type { Maximizer, MaximizerMeters } from "../src/lib/audio/maximizer";
import { DB_FLOOR, registerDeck } from "../src/lib/deckTelemetry";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import { FALL_DB_PER_S, LIM_HOLD_MS, PEAK_HOLD_MS, SILENT_CHANNEL, limUntil, meterShare, peakDb, stepChannel } from "../src/lib/masterMeter";

test("peaks map to dBFS and to the filled share of the meter", () => {
  expect(peakDb(1)).toBe(0);
  expect(peakDb(0.5)).toBeCloseTo(-6.02, 2);
  expect(peakDb(0)).toBe(DB_FLOOR);
  expect(peakDb(1e-9)).toBe(DB_FLOOR);
  expect(meterShare(0)).toBe(1);
  expect(meterShare(3)).toBe(1);
  expect(meterShare(DB_FLOOR)).toBe(0);
  expect(meterShare(DB_FLOOR / 2)).toBe(0.5);
});

test("the bar jumps up and falls at its rate; the marker holds the peak, then falls, never below the bar", () => {
  const hit = stepChannel(SILENT_CHANNEL, 1, 1000, 16);
  expect(hit).toEqual({ db: 0, holdDb: 0, holdUntil: 1000 + PEAK_HOLD_MS });
  const quiet = stepChannel(hit, 0, 1500, 500);
  expect(quiet.db).toBeCloseTo(-FALL_DB_PER_S / 2, 6);
  expect(quiet.holdDb).toBe(0); // still held
  const released = stepChannel(quiet, 0, 2500, 1000);
  expect(released.db).toBeCloseTo(-FALL_DB_PER_S * 1.5, 6);
  expect(released.holdDb).toBeCloseTo(-FALL_DB_PER_S, 6);
  const floor = stepChannel(released, 0, 10_000, 7500);
  expect(floor).toEqual({ db: DB_FLOOR, holdDb: DB_FLOOR, holdUntil: released.holdUntil });
  // A new, higher peak resets the hold.
  const again = stepChannel(quiet, 1, 1600, 100);
  expect(again.holdUntil).toBe(1600 + PEAK_HOLD_MS);
});

test("the «LIM» light stays on a moment after the limiter last worked", () => {
  const off = limUntil(0, true, 100);
  expect(off).toBe(100 + LIM_HOLD_MS);
  expect(limUntil(off, false, 200)).toBe(off);
  expect(limUntil(off, true, 300)).toBe(300 + LIM_HOLD_MS);
});

test("the master meter lives in the top bar alone, and draws without React state", () => {
  // Stage 2 of the deck layout: the meter, «LIM», «MAX» and REC left the mixer for the top bar.
  const dock = readFileSync(new URL("../src/components/DeckDock.tsx", import.meta.url), "utf8");
  for (const gone of ["MasterMeter", "RecordChip", "Maximizer"]) expect(dock).not.toContain(gone);
  const loudness = readFileSync(new URL("../src/components/layout/AppearanceControls.tsx", import.meta.url), "utf8");
  expect(loudness).toContain("<MasterMeterBar live outside={outside}");
  expect(loudness).toContain("MAX<MaximizerReductionBar");
  // The Maximizer's controls are the «Ένταση ακρόασης» popover's second column (personal builds).
  expect(loudness).toMatch(/if \(!MAXIMIZER_BUILT\) return main;[\s\S]{0,200}<MaximizerControls \/>/);
  const meter = readFileSync(new URL("../src/components/MasterMeter.tsx", import.meta.url), "utf8");
  expect(meter).not.toContain("useState");
  // Its frames come from the clock it shares with the deck VUs, which rests while nothing sounds.
  expect(meter).toContain("const clock = meterClock((now, dt) => {");
});

test("the level is whole LEDs: any sound lights the first, and the held peak is one LED", async () => {
  const { ledAt, ledRun, litLeds } = await import("../src/components/MasterMeter");
  // 50 LEDs across −40..0 dBFS.
  expect(litLeds(0, 50)).toBe(0);
  expect(litLeds(0.004, 50)).toBe(1);
  expect(litLeds(0.5, 50)).toBe(25);
  expect(litLeds(1, 50)).toBe(50);
  expect(litLeds(1.4, 50)).toBe(50);
  expect(litLeds(0.5, 0)).toBe(0);
  // The clips are cut on LED boundaries, in whole pixels: nothing is ever half lit.
  expect(ledRun(25, 50, 4)).toBe("inset(0 100px 0 0)");
  expect(ledRun(0, 50, 4)).toBe("inset(0 200px 0 0)");
  expect(ledRun(50, 50, 4)).toBe("inset(0 0px 0 0)");
  expect(ledAt(24, 50, 4)).toBe("inset(0 100px 0 96px)");
  expect(ledAt(-1, 50, 4)).toBe("inset(0 100% 0 0)");
  const meter = readFileSync(new URL("../src/components/MasterMeter.tsx", import.meta.url), "utf8");
  // An unlit LED still shows, dim, in its own colour; the panel's meter carries a dB scale.
  expect(meter).toContain('className="absolute inset-0 opacity-[0.17] light:opacity-[0.26]" style={{ background: LED_COLOURS }}');
  expect(meter).toContain("const SCALE_MARKS = [-30, -20, -12, -6, 0];");
  expect(readFileSync(new URL("../src/components/layout/AppearanceControls.tsx", import.meta.url), "utf8")).toContain('<MasterMeterBar live lamp={false} row={10} segment={6} scale className="w-full" peak={peak} />');
});

test("the meter's LEDs show what reaches the limiter, the number the output; the LEDs have round ends", () => {
  const meter = readFileSync(new URL("../src/components/MasterMeter.tsx", import.meta.url), "utf8");
  expect(meter).toContain("channels = levels.drive.map((amp, i) => stepChannel(channels[i], amp, now, dt));");
  expect(meter).toContain("const held = Math.max(outs[0].holdDb, outs[1].holdDb);");
  expect(meter).toContain("rx='${Math.min(2, (step - 1) / 2)}'");
});

test("the deck VU is a column of whole LEDs with a held peak", async () => {
  const { VU_STEP, vuAt, vuLit, vuRun } = await import("../src/components/ui/VuMeter");
  expect(VU_STEP).toBe(4);
  expect([vuLit(0, 30), vuLit(0.001, 30), vuLit(0.5, 30), vuLit(1, 30), vuLit(2, 30), vuLit(0.5, 0)]).toEqual([0, 1, 15, 30, 30, 0]);
  expect(vuRun(15, 30)).toBe("inset(60px 0 0 0)");
  expect(vuRun(0, 30)).toBe("inset(120px 0 0 0)");
  expect(vuAt(30, 30)).toBe("inset(0px 0 116px 0)");
  expect(vuAt(1, 30)).toBe("inset(116px 0 0px 0)");
  expect(vuAt(0, 30)).toBe("inset(100% 0 0 0)");
  const vu = readFileSync(new URL("../src/components/ui/VuMeter.tsx", import.meta.url), "utf8");
  // Unlit LEDs show dim in their own colour, as on the master meter; no cover is drawn over the gradient.
  expect(vu).toContain('className={`absolute inset-0 opacity-[0.17] light:opacity-[0.26] ${COLOURS}`}');
  expect(vu).not.toContain("cm-vu-segments");
});

test("a recording's time starts with two minute digits, so REC keeps its width until the hour", () => {
  const rec = readFileSync(new URL("../src/components/RecordingControls.tsx", import.meta.url), "utf8");
  // While recording the box shows the dot, the time and the stop button: no «REC» word.
  expect(rec).toContain('<span data-rec-time className="whitespace-nowrap tracking-wider">{formatElapsed(state.seconds).padStart(5, "0")}</span>');
  expect(["0:01", "9:59", "12:34", "1:02:03"].map(text => text.padStart(5, "0"))).toEqual(["00:01", "09:59", "12:34", "1:02:03"]);
});

test("the LED scale runs 3 dB past full scale, so the red shows how hard the limiter is driven", async () => {
  const { LED_TOP_DB, ledShare, litLeds } = await import("../src/components/MasterMeter");
  expect(LED_TOP_DB).toBe(3);
  expect([ledShare(-40), ledShare(3), ledShare(9)]).toEqual([0, 1, 1]);
  // 50 LEDs: the output's ceiling, −1 dBFS, lights 45; the red above it is lit only by what reaches the limiter.
  expect(litLeds(ledShare(-1), 50)).toBe(45);
  expect(litLeds(ledShare(0), 50)).toBe(47);
  expect(litLeds(ledShare(3), 50)).toBe(50);
});

// A small in-memory host for React's commits (as tests/decksOnTop.test.ts), with sizes the meters read and a clock the test moves.
class ElementHost extends EventTarget {
  readonly nodeType = 1;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly children: (ElementHost | object)[] = [];
  readonly style: Record<string, unknown> = { setProperty() {} };
  parentElement: ElementHost | null = null;
  textContent = "";
  constructor(readonly ownerDocument: EventTarget, name = "div") { super(); this.tagName = name.toUpperCase(); }
  get clientWidth() { return size.width; }
  get clientHeight() { return size.height; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  toggleAttribute(name: string, on: boolean) { if (on) this.attributes.set(name, ""); else this.attributes.delete(name); }
  appendChild(node: object) { this.children.push(node); if (node instanceof ElementHost) node.parentElement = this; }
  insertBefore(node: object, before: object) { const i = this.children.indexOf(before); this.children.splice(i < 0 ? this.children.length : i, 0, node); }
  removeChild(node: object) { this.children.splice(this.children.indexOf(node), 1); }
}
const size = { width: 200, height: 120 };

interface Rig {
  /** Lets time pass, with a frame every 10 ms; returns how many frames the page asked for and got. */
  run(ms: number): number;
  hide(hidden: boolean): void;
  resize(next: Partial<typeof size>): void;
  render(node: ReactElement): Promise<void>;
  /** The elements in the order React made them. */
  find(match: (el: ElementHost) => boolean): ElementHost[];
  waiting(): { frames: number; timers: number };
}

async function withMeter(node: ReactElement, body: (rig: Rig) => Promise<void> | void) {
  let now = 1000;
  let ids = 0;
  const frames = new Map<number, (now: number) => void>();
  const timers = new Map<number, { fn: () => void; ms: number; due: number }>();
  const observers = new Set<() => void>();
  const document = Object.assign(new EventTarget(), {
    nodeType: 9, activeElement: null, hidden: false,
    createElement(name: string) { return new ElementHost(document, name); },
    createElementNS(_ns: string, name: string) { return new ElementHost(document, name); },
    createTextNode(value: string) { return { nodeType: 3, nodeValue: value }; },
  });
  const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {}, setTimeout, clearTimeout });
  const globals = {
    document, window, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: (fn: (now: number) => void) => { frames.set(++ids, fn); return ids; },
    cancelAnimationFrame: (id: number) => { frames.delete(id); },
    setInterval: (fn: () => void, ms: number) => { timers.set(++ids, { fn, ms, due: now + ms }); return ids; },
    clearInterval: (id: number) => { timers.delete(id); },
    ResizeObserver: class { constructor(private fn: () => void) {} observe() { observers.add(this.fn); } disconnect() { observers.delete(this.fn); } },
  };
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const clock = spyOn(performance, "now").mockImplementation(() => now);
  const host = new ElementHost(document);
  const root = createRoot(host as unknown as Element);
  const rig: Rig = {
    run(ms) {
      let drawn = 0;
      for (const end = now + ms; now < end;) {
        now += 10;
        for (const timer of [...timers.values()]) if (now >= timer.due) { timer.due = now + timer.ms; timer.fn(); }
        if (document.hidden) continue; // a hidden page gets no frames
        const due = [...frames.values()];
        frames.clear();
        for (const fn of due) { drawn++; fn(now); }
      }
      return drawn;
    },
    hide(hidden) { document.hidden = hidden; document.dispatchEvent(new Event("visibilitychange")); },
    resize(next) { Object.assign(size, next); observers.forEach(fn => fn()); },
    render: next => act(async () => { root.render(next); }),
    find(match) {
      const walk = (el: ElementHost): ElementHost[] => [...(match(el) ? [el] : []), ...el.children.flatMap(child => (child instanceof ElementHost ? walk(child) : []))];
      return walk(host);
    },
    waiting: () => ({ frames: frames.size, timers: timers.size }),
  };
  let mounted = true;
  try {
    await rig.render(node);
    await body(rig);
    await act(async () => root.unmount());
    mounted = false;
    // Nothing is left behind: no frame, no timer, no observer, and the play state wakes nobody.
    noteDeckPlaying("A", true);
    noteDeckPlaying("A", false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(rig.waiting()).toEqual({ frames: 0, timers: 0 });
    expect(observers.size).toBe(0);
  } finally {
    if (mounted) await act(async () => root.unmount());
    clock.mockRestore();
    Object.assign(size, { width: 200, height: 120 });
    resetLastPlayingDeck();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

/** Count actual assignments, including writes of the same visible value. */
function watchWrites<T extends object, K extends keyof T>(target: T, key: K) {
  const descriptor = Object.getOwnPropertyDescriptor(target, key)!;
  let value = target[key];
  const write = mock((next: T[K]) => { value = next; });
  Object.defineProperty(target, key, { configurable: true, enumerable: descriptor.enumerable, get: () => value, set: write });
  return { write, restore: () => Object.defineProperty(target, key, { ...descriptor, value }) };
}

const MAX_DOM_TEST = "MAX packets update both meter bars and readouts without React commits";
const MAX_DOM_DONE = "MAX DOM regression completed";
test(MAX_DOM_TEST, async () => {
  // The Maximizer keeps its engine and failed state for the life of the process.
  if (process.env.CRATEMIND_MAX_DOM_CHILD !== "1") {
    const child = Bun.spawnSync([process.execPath, "test", "./tests/masterMeter.test.ts", "--test-name-pattern", MAX_DOM_TEST], {
      cwd: import.meta.dir + "/..",
      env: { ...process.env, CRATEMIND_MAX_DOM_CHILD: "1" },
      stdout: "pipe", stderr: "pipe", timeout: 8000,
    });
    const output = child.stdout.toString();
    if (child.exitCode !== 0 || !output.split(/\r?\n/).includes(MAX_DOM_DONE)) {
      throw new Error(`MAX DOM child exited ${child.exitCode}\n${output}${child.stderr.toString()}`);
    }
    return;
  }

  const controls = await import("../src/components/MaximizerControls");
  const { MaximizerReductionBar } = controls;
  const { syncMaximizer } = await import("../src/lib/useMaximizer");
  const virtual = await import("virtual:maximizer-engine");
  const playback = await import("../src/lib/playbackAudio");
  const bus = await import("../src/lib/audio/masterBus");
  const prefs = await import("../src/lib/prefs");
  const { preferenceStorage } = await import("../src/lib/preferenceStorage");
  const { toast } = await import("sonner");
  const ctx = Object.assign(new EventTarget(), { state: "running" }) as AudioContext;
  let emit!: (packet: MaximizerMeters) => void;
  let fail!: () => void;
  const engine: Maximizer = {
    node: {} as AudioWorkletNode, ready: Promise.resolve(), set() {}, setActive() {},
    onMeters(callback) { emit = callback; },
    onError(callback) { fail = callback; },
  };
  const inserted = Promise.withResolvers<void>();
  const insert = spyOn(bus, "setMasterInsert").mockImplementation((_ctx, node) => {
    if (node === engine.node) inserted.resolve();
  });
  const errorToast = spyOn(toast, "error").mockReturnValue(0);
  const spies = [
    insert, errorToast,
    spyOn(playback, "playbackContext").mockReturnValue(ctx),
    spyOn(bus, "withMasterDip").mockImplementation(async (_ctx, atSilence) => { await atSilence(); }),
    spyOn(virtual, "loadMaximizer").mockResolvedValue(new ArrayBuffer(8)),
    spyOn(virtual, "createMaximizer").mockReturnValue(engine),
    spyOn(preferenceStorage, "getItem").mockReturnValue(null),
    spyOn(preferenceStorage, "setItem").mockImplementation(() => {}),
  ];

  let commits = 0;
  const onRender = () => { commits++; };
  const view = (showBar: boolean, showReadout: boolean, className = "") => createElement(StrictMode, null,
    createElement(Profiler, { id: "MAX", onRender },
      showBar ? createElement(MaximizerReductionBar, { className }) : null,
      showReadout ? createElement(controls.MeterReadout) : null));
  const preseed = { lufsOut: -9.1, limiterDb: -4, brickwallDb: -2 };
  const rest = { lufsOut: -70, limiterDb: 0, brickwallDb: 0 };
  const threshold = { lufsOut: -69.9, limiterDb: -4, brickwallDb: -2 };
  const capped = { lufsOut: -9.1, limiterDb: -12, brickwallDb: -1 };
  const send = (packet: MaximizerMeters) => act(() => { emit(packet); });

  try {
    prefs.setPref("maximizer", true);
    syncMaximizer();
    await inserted.promise;
    expect(renderToString(createElement(MaximizerReductionBar))).toContain('style="transform:scaleX(0.000)"');
    emit(preseed);
    await withMeter(view(true, false), async rig => {
      const bars = () => rig.find(el => "transform" in el.style);
      const readouts = () => rig.find(el => el.attributes.get("class")?.includes("tabular-nums") ?? false);
      const display = () => [...bars().map(el => el.style.transform), ...readouts().map(el => el.textContent)];
      const expected = (transform: string, gain: string, loudness: string) => [transform, transform, gain, loudness];

      expect(commits).toBe(1);
      expect(display()).toEqual(["scaleX(0.500)"]);
      await rig.render(view(true, false, "w-full"));
      expect(commits).toBe(2);
      expect(display()).toEqual(["scaleX(0.500)"]);
      // Check the standalone bar first, so React subscriptions fail at the commit counter.
      await send({ ...preseed });
      expect(commits).toBe(2);

      await rig.render(view(true, true, "w-full"));
      expect(display()).toEqual(expected("scaleX(0.500)", "6.0 dB", "-9.1 LUFS"));
      const watches = [
        ...bars().map(el => watchWrites(el.style, "transform")),
        ...readouts().map(el => watchWrites(el, "textContent")),
      ];
      const counts = () => watches.map(({ write }) => write.mock.calls.length);
      try {
        const mounted = commits;
        for (let i = 0; i < 96; i++) {
          const jitter = i / 25_000;
          await send({ ...preseed, lufsOut: -9.1 - jitter, limiterDb: -4 - jitter });
          expect(display()).toEqual(expected("scaleX(0.500)", "6.0 dB", "-9.1 LUFS"));
        }
        expect(counts()).toEqual([0, 0, 0, 0]);
        expect(commits).toBe(mounted);

        for (let i = 0; i < 96; i++) {
          const gain = 1.5 + i % 10;
          const lufs = -20 - i / 10;
          await send({ lufsOut: lufs, limiterDb: 0.5 - gain, brickwallDb: -0.5 });
          expect(display()).toEqual(expected(`scaleX(${(gain / 12).toFixed(3)})`, `${gain.toFixed(1)} dB`, `${lufs.toFixed(1)} LUFS`));
        }
        expect(counts()).toEqual([96, 96, 96, 96]);
        expect(commits).toBe(mounted);

        await send(rest);
        expect(display()).toEqual(expected("scaleX(0.000)", "0.0 dB", "—"));
        const resting = counts();
        await send(threshold);
        expect(display()).toEqual(expected("scaleX(0.500)", "6.0 dB", "—"));
        expect(counts()).toEqual(resting.map((count, i) => i === 3 ? count : count + 1));
        await send(capped);
        expect(display()).toEqual(expected("scaleX(1.000)", "13.0 dB", "-9.1 LUFS"));
        const limited = counts();
        await send({ ...capped, lufsOut: -8.1 });
        expect(display()).toEqual(expected("scaleX(1.000)", "13.0 dB", "-8.1 LUFS"));
        expect(counts()).toEqual(limited.map((count, i) => i === 3 ? count + 1 : count));
        expect(commits).toBe(mounted);

        await rig.render(view(false, true));
        const onlyReadout = counts();
        await send(rest);
        expect(display()).toEqual(["scaleX(0.000)", "0.0 dB", "—"]);
        expect(counts()).toEqual(onlyReadout.map((count, i) => i === 0 ? count : count + 1));
        await rig.render(view(false, false));
        const unmounted = counts();
        await send(preseed);
        expect(counts()).toEqual(unmounted);
      } finally {
        for (const watch of watches) watch.restore();
      }

      await rig.render(view(true, true));
      expect(display()).toEqual(expected("scaleX(0.500)", "6.0 dB", "-9.1 LUFS"));
      const remounted = commits;
      await act(fail);
      expect(insert).toHaveBeenLastCalledWith(ctx, null);
      expect(prefs.getPref("maximizer")).toBe(false);
      expect(display()).toEqual(expected("scaleX(0.000)", "—", "—"));
      await send(capped);
      expect(display()).toEqual(expected("scaleX(0.000)", "—", "—"));
      await act(fail);
      expect(errorToast.mock.calls).toEqual([["Το Maximizer δεν είναι διαθέσιμο."]]);
      expect(commits).toBe(remounted);
    });
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  console.log(MAX_DOM_DONE);
}, 10_000);

describe("the meters rest while nothing sounds", () => {
  /** The master meter over a bus whose levels the test sets. */
  async function withMaster(body: (rig: Rig, bus: { amp: number; limiting: boolean; sunk: boolean }, bar: (outside: boolean) => ReactElement) => Promise<void> | void) {
    const masterBus = await import("../src/lib/audio/masterBus");
    const playback = await import("../src/lib/playbackAudio");
    const { MasterMeterBar } = await import("../src/components/MasterMeter");
    const bus = { amp: 0, limiting: false, sunk: false };
    const spies = [
      spyOn(playback, "existingPlaybackContext").mockReturnValue({} as never),
      spyOn(masterBus, "openMasterMeter").mockReturnValue({
        read: () => ({ left: bus.amp, right: bus.amp, limiting: bus.limiting, sunk: bus.sunk, drive: [bus.amp, bus.amp] as [number, number] }),
        close() {},
      }),
    ];
    const bar = (outside: boolean) => createElement(MasterMeterBar, { live: true, outside });
    try { await withMeter(bar(false), rig => body(rig, bus, bar)); }
    finally { for (const spy of spies) spy.mockRestore(); }
  }
  const clips = (rig: Rig) => rig.find(el => "clipPath" in el.style).map(el => el.style.clipPath);
  const DARK = "inset(0 200px 0 0)";

  /** Deck A's VU over a level the test sets. */
  async function withVu(body: (rig: Rig, deck: { level: number }) => Promise<void> | void) {
    const { VuMeter } = await import("../src/components/ui/VuMeter");
    const deck = { level: 0 };
    const off = registerDeck("A", () => ({ playing: false, bpm: 0, positionMs: 0, durationMs: 0, pads: [], level: deck.level, barPhase: -1, rate: 1, keylock: false, cueSet: false, rangePct: 8, loop: false }));
    try { await withMeter(createElement(VuMeter, { deck: "A" }), rig => body(rig, deck)); }
    finally { off(); }
  }

  test("silent: one frame after mounting, then only the 250 ms timer", async () => {
    await withMaster(rig => {
      expect(rig.run(2000)).toBe(1);
      expect(rig.waiting()).toEqual({ frames: 0, timers: 1 });
    });
    await withVu(rig => {
      expect(rig.run(2000)).toBe(1);
      expect(rig.waiting()).toEqual({ frames: 0, timers: 1 });
    });
  });

  test("a deck that plays wakes them at once and keeps every frame, also through a silent passage", async () => {
    const played = (rig: Rig) => {
      rig.run(500);
      noteDeckPlaying("B", true);
      expect(rig.waiting()).toEqual({ frames: 1, timers: 0 });
      expect(rig.run(1000)).toBe(100);
      noteDeckPlaying("B", false);
      expect(rig.run(1000)).toBeLessThanOrEqual(1);
    };
    await withMaster(played);
    await withVu(played);
  });

  test("a sound no deck reports wakes them within 250 ms; they rest again only when the level and the held peak are down", async () => {
    await withMaster((rig, bus) => {
      rig.run(1000);
      bus.amp = 1;
      rig.run(250);
      expect(rig.waiting()).toEqual({ frames: 1, timers: 0 });
      expect(clips(rig)[0]).toBe("inset(0 12px 0 0)"); // 0 dBFS: 47 of 50 LEDs
      bus.amp = 0;
      expect(rig.run(1000)).toBe(100); // the held peak is still lit
      rig.run(4000);
      expect(rig.waiting()).toEqual({ frames: 0, timers: 1 });
      expect(clips(rig)).toEqual([DARK, "inset(0 100% 0 0)", DARK, "inset(0 100% 0 0)"]);
    });
    await withVu((rig, deck) => {
      rig.run(1000);
      deck.level = 1;
      rig.run(250);
      expect(rig.waiting()).toEqual({ frames: 1, timers: 0 });
      expect(clips(rig)[0]).toBe("inset(0px 0 0 0)");
      deck.level = 0;
      expect(rig.run(1000)).toBe(100);
      rig.run(4000);
      expect(rig.waiting()).toEqual({ frames: 0, timers: 1 });
      expect(clips(rig)).toEqual(["inset(120px 0 0 0)", "inset(100% 0 0 0)"]);
    });
  });

  test("the «LIM» lamp goes off before the meter rests", async () => {
    await withMaster((rig, bus) => {
      const lit = () => rig.find(el => el.attributes.has("data-on")).length;
      rig.run(500);
      bus.limiting = true;
      rig.run(250);
      expect(lit()).toBe(1);
      bus.limiting = false;
      rig.run(LIM_HOLD_MS + 20);
      expect(lit()).toBe(0);
      expect(rig.waiting()).toEqual({ frames: 0, timers: 1 });
    });
  });

  test("at rest the timer still dims the meter: «εκτός master» and the VST3 host", async () => {
    await withMaster(async (rig, bus, bar) => {
      const root = () => rig.find(el => el.attributes.get("class")?.startsWith("group ") ?? false)[0];
      rig.run(500);
      bus.sunk = true;
      rig.run(250);
      expect(root().style.opacity).toBe("0.4");
      bus.sunk = false;
      await rig.render(bar(true));
      rig.run(250);
      expect(root().style.opacity).toBe("0.4");
      expect(root().attributes.has("data-outside")).toBe(true);
      expect(rig.waiting()).toEqual({ frames: 0, timers: 1 });
    });
  });

  test("a resize at rest cuts the LEDs again in the next frame, so a wider row shows none lit", async () => {
    await withMaster(rig => {
      rig.run(500);
      rig.resize({ width: 400 });
      expect(rig.run(10)).toBe(1);
      expect(clips(rig)[0]).toBe("inset(0 400px 0 0)");
      expect(rig.waiting()).toEqual({ frames: 0, timers: 1 });
    });
    await withVu(rig => {
      rig.run(500);
      rig.resize({ height: 200 });
      expect(rig.run(10)).toBe(1);
      expect(clips(rig)[0]).toBe("inset(200px 0 0 0)");
    });
  });

  test("the first frame after the timer wakes the meter falls by that frame's time, not by the rest's", async () => {
    await withMaster((rig, bus) => {
      rig.run(3000);
      bus.amp = 1;
      while (rig.waiting().frames === 0) rig.run(10);
      bus.amp = 0;
      rig.run(10);
      // 20 dB a second: 0.2 dB in this frame, so 46 of the 47 LEDs.
      expect(clips(rig)[0]).toBe("inset(0 16px 0 0)");
    });
  });

  test("a hidden page runs no timer; shown again, the meters look at once", async () => {
    const hidden = (rig: Rig) => {
      rig.run(500);
      rig.hide(true);
      expect(rig.waiting()).toEqual({ frames: 0, timers: 0 });
      expect(rig.run(5000)).toBe(0);
      rig.hide(false);
      expect(rig.run(1000)).toBe(1);
      expect(rig.waiting()).toEqual({ frames: 0, timers: 1 });
    };
    await withMaster(hidden);
    await withVu(hidden);
  });

  test("the lit and the held LEDs are layers of their own, the unlit ones not", async () => {
    const layers = (rig: Rig) => rig.find(el => "clipPath" in el.style).every(el => el.attributes.get("class")!.includes("will-change-transform"))
      && rig.find(el => el.attributes.get("class")?.includes("opacity-[0.17]") ?? false).every(el => !el.attributes.get("class")!.includes("will-change"));
    await withMaster(rig => { expect(clips(rig)).toHaveLength(4); expect(layers(rig)).toBe(true); });
    await withVu(rig => { expect(clips(rig)).toHaveLength(2); expect(layers(rig)).toBe(true); });
  });
});
