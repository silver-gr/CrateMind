// Runs MilkDropScene's real effect body (cut out of its source, types stripped) against a fake Butterchurn: the component
// itself does not load under bun (React, WebGL), so this is the one way to see what the scene does on a load, a draw that
// throws, a shader that does not link and a still frame. The fake keeps Butterchurn's own shape: `createVisualizer` takes the
// visible canvas's 2D context, `setCanvas` swaps it, and every `render` copies the internal canvas onto it.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as md from "../src/lib/milkdrop";

const source = readFileSync(new URL("../src/components/visuals/MilkDropScene.tsx", import.meta.url), "utf8");
const head = "  useEffect(() => {\n    const el = box.current;";
const start = source.indexOf(head);
const end = source.indexOf("  }, [paused]);", start);
if (start < 0 || end < 0) throw new Error("the scene's main effect was not found");
const body = new Bun.Transpiler({ loader: "ts" })
  .transformSync(`function effect() {${source.slice(start + "  useEffect(() => {".length, end)}}`);

interface Run {
  failed: boolean;
  loads: string[];
  prefs: Record<string, unknown>;
  views: md.MilkdropView[];
  /** drawImage calls on the visible canvas. */
  shownCopies: number;
  /** The blend each load asked for. */
  blends: number[];
  /** setRendererSize calls. */
  resizes: number;
  /** Lets a held load land. */
  release: () => void;
  frames: (n: number) => Promise<void>;
  resize: (w: number, h: number) => Promise<void>;
  /** The box takes a new size and the observer hears it, with no time passing. */
  observe: (w: number, h: number) => void;
  cleanup: () => void;
}

interface Opts {
  paused?: boolean;
  remembered?: string;
  /** A render of `name` (its `nth` draw) throws. */
  renderThrows?: (name: string, nth: number) => boolean;
  /** `name`'s shaders do not link. */
  unlinked?: (name: string) => boolean;
  auto?: boolean;
  /** Loads land only when `release` is called. */
  held?: boolean;
}

function run(opts: Opts = {}): Run {
  const names = Array.from({ length: 20 }, (_, i) => `p${i}`);
  const pack = Object.fromEntries(names.map(n => [n, { n }]));
  const r: Run = {
    failed: false, loads: [], prefs: { visualsMilkdropPreset: opts.remembered ?? "" }, views: [], shownCopies: 0,
    blends: [], resizes: 0, release: () => {}, frames: async () => {}, resize: async () => {}, observe: () => {},
    cleanup: () => {},
  };
  const ctx2d = (counts: boolean) => ({ drawImage: () => { if (counts) r.shownCopies++; } });
  const shownCtx = ctx2d(true);
  const canvas = { width: 0, height: 0, getContext: () => shownCtx };
  const el = { clientWidth: 800, clientHeight: 600 };
  let current = "";
  const draws = new Map<string, number>();
  const programs = new Map<object, string>();
  const LINK_STATUS = 0x8b82;
  const program = (name: string) => { const p = {}; programs.set(p, name); return p; };
  const renderer = { warpShader: { shaderProgram: program("") }, compShader: { shaderProgram: program("") } };
  let output = shownCtx as { drawImage: (...a: unknown[]) => void };
  const viz = {
    gl: {
      isContextLost: () => false,
      getProgramParameter: (p: object, what: number) => what === LINK_STATUS && !opts.unlinked?.(programs.get(p) ?? ""),
      LINK_STATUS,
    },
    renderer,
    internalCanvas: {},
    loadPreset: (p: { n: string }, blend: number) => {
      r.loads.push(p.n);
      r.blends.push(blend);
      current = p.n;
      renderer.warpShader.shaderProgram = program(p.n);
      renderer.compShader.shaderProgram = program(p.n);
      if (!opts.held) return Promise.resolve();
      return new Promise<void>(res => { r.release = res; });
    },
    render: () => {
      const nth = (draws.get(current) ?? 0) + 1;
      draws.set(current, nth);
      if (opts.renderThrows?.(current, nth)) throw new Error("trap");
      output.drawImage(viz.internalCanvas, 0, 0);
    },
    setCanvas: (c: { getContext: () => typeof output }) => { output = c.getContext(); },
    setRendererSize() { r.resizes++; },
    loseGLContext() {},
  };
  let frameQueue: ((t: number) => void)[] = [];
  // One manual clock for frames and timers.
  let t = 0;
  let timers: { id: number; due: number; fn: () => void }[] = [];
  let timerId = 0;
  const runTimers = () => {
    for (;;) {
      const due = timers.filter(x => x.due <= t).sort((a, b) => a.due - b.due)[0];
      if (!due) return;
      timers = timers.filter(x => x !== due);
      due.fn();
    }
  };
  let observed: (() => void) | null = null;
  const scope: Record<string, unknown> = {
    ...md,
    box: { current: el },
    canvasRef: { current: canvas },
    butterchurn: { createVisualizer: () => viz },
    pack,
    paused: opts.paused ?? false,
    auto: { current: opts.auto ?? false },
    waveRef: { current: () => ({}) },
    setFailed: () => { r.failed = true; },
    getPref: (k: string) => r.prefs[k],
    setPref: (k: string, v: unknown) => { r.prefs[k] = v; },
    silentWave: () => ({}),
    publishMilkdropView: (v: md.MilkdropView) => { r.views.push(v); },
    requestAnimationFrame: (f: (t: number) => void) => { frameQueue.push(f); return frameQueue.length; },
    cancelAnimationFrame: () => {},
    document: {
      hidden: false, addEventListener() {}, removeEventListener() {},
      createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d(false) }),
    },
    performance: { now: () => t },
    window: { setTimeout: (fn: () => void, ms: number) => { timers.push({ id: ++timerId, due: t + ms, fn }); return timerId; } },
    clearTimeout: (id: number) => { timers = timers.filter(x => x.id !== id); },
    ResizeObserver: class { constructor(fn: () => void) { observed = fn; } observe() {} disconnect() {} },
  };
  const effect = new Function(...Object.keys(scope), `${body}\nreturn effect;`)(...Object.values(scope)) as () => (() => void) | void;
  const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
  r.frames = async (n: number) => {
    for (let i = 0; i < n && !r.failed; i++) {
      await settle();
      const queue = frameQueue;
      frameQueue = [];
      t += 40;
      runTimers();
      for (const f of queue) f(t);
    }
    await settle();
  };
  r.observe = (w: number, h: number) => { el.clientWidth = w; el.clientHeight = h; observed?.(); };
  // The box takes its new size; the observer's settle timer then runs.
  r.resize = async (w: number, h: number) => {
    r.observe(w, h);
    t += md.MILKDROP_RESIZE_SETTLE_MS;
    runTimers();
    await settle();
  };
  r.cleanup = effect() ?? (() => {});
  return r;
}

describe("a preset counts as working only once it drew", () => {
  test("presets that load and then throw on their first draw fail the scene after MILKDROP_MAX_FAILURES", async () => {
    const r = run({ renderThrows: () => true });
    await r.frames(200);
    expect(r.failed).toBe(true);
    expect(r.loads.length).toBe(md.MILKDROP_MAX_FAILURES);
    expect(r.views.at(-1)).toEqual({ preset: null, state: "failed" });
    r.cleanup();
  });

  test("a hand pick that throws on its first draw is not remembered", async () => {
    const r = run({ remembered: "p0", renderThrows: (name) => name !== "p0" });
    await r.frames(5);
    md.stepMilkdrop(1);
    await r.frames(10);
    expect(r.loads.length).toBeGreaterThanOrEqual(3);
    expect(r.prefs.visualsMilkdropPreset).toBe("p0");
    r.cleanup();
  });

  test("a hand pick that draws is remembered", async () => {
    const r = run({ remembered: "p0" });
    await r.frames(5);
    md.stepMilkdrop(1);
    await r.frames(10);
    expect(r.prefs.visualsMilkdropPreset).toBe(r.loads[1]);
    r.cleanup();
  });
});

describe("a preset whose shaders do not link", () => {
  test("is skipped, never shown as ready and never remembered", async () => {
    const r = run({ remembered: "p0", unlinked: (name) => name === "p0" });
    await r.frames(5);
    expect(r.loads[0]).toBe("p0");
    expect(r.loads.length).toBe(2);
    expect(r.views.some(v => v.preset === "p0")).toBe(false);
    expect(r.views.at(-1)).toEqual({ preset: r.loads[1], state: "ready" });
    expect(r.failed).toBe(false);
    r.cleanup();
  });

  test("five in a row fail the scene", async () => {
    const r = run({ unlinked: () => true });
    await r.frames(20);
    expect(r.failed).toBe(true);
    expect(r.loads.length).toBe(md.MILKDROP_MAX_FAILURES);
    r.cleanup();
  });
});

describe("under reduced motion the picture never moves", () => {
  test("the still is built off screen and shown once", async () => {
    const r = run({ paused: true });
    await r.frames(60);
    expect(r.shownCopies).toBe(1);
    r.cleanup();
  });

  test("a hand step keeps the old still until the new one is ready", async () => {
    const r = run({ paused: true });
    await r.frames(60);
    md.stepMilkdrop(1);
    await r.frames(60);
    expect(r.shownCopies).toBe(2);
    r.cleanup();
  });

  test("a resize shows the same still at the new size at once, with no new still", async () => {
    const r = run({ paused: true });
    await r.frames(60);
    await r.resize(1000, 700);
    expect(r.shownCopies).toBe(2);
    await r.frames(60);
    expect(r.shownCopies).toBe(2);
    r.cleanup();
  });
});

describe("changes", () => {
  test("presses during a load make one more load, in the latest direction", async () => {
    const r = run({ held: true });
    md.stepMilkdrop(1); md.stepMilkdrop(1); md.stepMilkdrop(-1);
    r.release();
    await r.frames(10);
    expect(r.loads.length).toBe(2);
    r.release();
    await r.frames(10);
    expect(r.loads.length).toBe(2);
    r.cleanup();
  });

  test("hand steps come at most once every MILKDROP_STEP_GAP_MS after a landing, the latest press winning", async () => {
    const r = run();
    await r.frames(1);
    // Ten presses a second for two seconds (Enter held on «Επόμενο» repeats faster still).
    for (let i = 0; i < 20; i++) { md.stepMilkdrop(1); await r.frames(3); }
    await r.frames(20);
    const changes = r.loads.length - 1;
    expect(changes).toBeGreaterThan(0);
    // 2.8 s of presses and the last one's wait: a change no sooner than MILKDROP_STEP_GAP_MS after the one before.
    expect(changes).toBeLessThanOrEqual(Math.ceil((20 * 3 * 40 + 20 * 40) / md.MILKDROP_STEP_GAP_MS));
    r.cleanup();
  });

  test("the automatic change comes after 30 s of drawn time, blended, and is not remembered", async () => {
    const r = run({ auto: true, remembered: "p0" });
    await r.frames(740);
    expect(r.loads.length).toBe(1);
    await r.frames(20);
    expect(r.loads.length).toBe(2);
    expect(r.blends[1]).toBe(md.MILKDROP_BLEND_AUTO_S);
    expect(r.prefs.visualsMilkdropPreset).toBe("p0");
    r.cleanup();
  });

  test("a box resized many times in a row resizes the renderer once", async () => {
    const r = run();
    await r.frames(2);
    for (let i = 0; i < 30; i++) r.observe(810 + i, 610 + i);
    expect(r.resizes).toBe(0);
    await r.resize(900, 700);
    expect(r.resizes).toBe(1);
    r.cleanup();
  });
});
