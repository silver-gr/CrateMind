// Runs the real public/projectm/4.1.8-1/projectm-worker.js under bun, with a fake `self`, `importScripts` and a fake
// CrateMindProjectM that records every heap call, fed messages built by lib/projectm.ts (the twin rule).
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FROM_WORKER_TYPES, PCM_SAMPLES, PROBE_FRAMES, STILL_FRAMES, TO_WORKER_TYPES, pcmMessages, type FromWorker } from "../src/lib/projectm";

const root = join(import.meta.dir, "..");
const engine = join(root, "public/projectm/4.1.8-1");
const workerSource = readFileSync(join(engine, "projectm-worker.js"), "utf8");
const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

interface FakeModule {
  HEAPU8: Uint8Array;
  _malloc(n: number): number;
  _free(ptr: number): void;
  _pm_init(selector: number, w: number, h: number): number;
  _pm_texture(name: number, bytes: number, size: number): number;
  _pm_load(ptr: number): number;
  _pm_pcm(ptr: number, count: number): void;
  _pm_render(): number;
  _pm_fps(fps: number): void;
  _pm_resize(w: number, h: number): number;
  _pm_destroy(): void;
  cwrap(): never;
}

function boot(opts: { abortOn?: string; refuse?: string; renderAbortAfter?: number; renderFailsAfter?: number } = {}) {
  const posted: FromWorker[] = [];
  const raf: (() => void)[] = [];
  const log = { mallocs: [] as number[], frees: [] as number[], loads: [] as string[], loadBytes: [] as number[], pcm: [] as Float32Array[], renders: 0,
    times: [] as number[], resizes: [] as number[][], textures: [] as [string, number[]][], fps: [] as number[], cwrap: 0, grew: 0, documentAtInit: false, selector: "" };
  let clock = 1000;
  const perf = { now: () => clock };
  const self: Record<string, unknown> = {
    postMessage: (message: FromWorker) => posted.push(message),
    requestAnimationFrame: (callback: () => void) => { raf.push(callback); return raf.length; },
    cancelAnimationFrame: () => {},
    close: () => { self.closed = true; },
  };
  let next = 16;
  const M: FakeModule = {
    HEAPU8: new Uint8Array(64 * 1024),
    _malloc(n) {
      log.mallocs.push(n);
      const ptr = next;
      next += Math.ceil((n + 1) / 16) * 16; // aligned as dlmalloc aligns
      if (next > M.HEAPU8.length) { // memory growth: the old view goes stale
        const grown = new Uint8Array(Math.max(next * 2, M.HEAPU8.length * 2));
        grown.set(M.HEAPU8);
        M.HEAPU8 = grown;
        log.grew++;
      }
      return ptr;
    },
    _free: ptr => { log.frees.push(ptr); },
    _pm_init(selector) {
      log.documentAtInit = typeof (self.document as { querySelector?: unknown } | undefined)?.querySelector === "function";
      log.selector = cString(M.HEAPU8, selector);
      return 0;
    },
    _pm_texture(name, bytes, size) {
      log.textures.push([cString(M.HEAPU8, name), [...M.HEAPU8.slice(bytes, bytes + size)]]);
      return 0;
    },
    _pm_fps: fps => { log.fps.push(fps); },
    _pm_load(ptr) {
      const text = cString(M.HEAPU8, ptr);
      log.loads.push(text);
      log.loadBytes.push(text.length);
      if (opts.abortOn && text.includes(opts.abortOn)) throw new Error("RuntimeError: Aborted()");
      return opts.refuse && text.includes(opts.refuse) ? 1 : 0;
    },
    _pm_pcm(ptr, count) { log.pcm.push(new Float32Array(M.HEAPU8.buffer.slice(ptr, ptr + count * 4))); },
    _pm_render() {
      log.renders++;
      log.times.push(perf.now());
      if (opts.renderAbortAfter !== undefined && log.renders > opts.renderAbortAfter) throw new Error("RuntimeError: Aborted()");
      return opts.renderFailsAfter !== undefined && log.renders > opts.renderFailsAfter ? -1 : 0;
    },
    _pm_resize: (w, h) => { log.resizes.push([w, h]); return 0; },
    _pm_destroy: () => {},
    cwrap: () => { log.cwrap++; throw new Error("cwrap must not be used"); },
  };
  const imported: string[] = [];
  const run = new Function("self", "importScripts", "performance", "CrateMindProjectM", "TextEncoder", workerSource);
  run(self, (url: string) => imported.push(url), perf, async () => M, TextEncoder);
  const send = async (message: unknown) => {
    (self.onmessage as (event: { data: unknown }) => void)({ data: message });
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  const frame = (ms = 17) => { clock += ms; const callbacks = raf.splice(0); for (const callback of callbacks) callback(); };
  return { self, posted, log, send, frame, imported, M };
}

function cString(heap: Uint8Array, ptr: number): string {
  let end = ptr;
  while (heap[end] !== 0) end++;
  return new TextDecoder().decode(heap.subarray(ptr, end));
}

const canvas = () => ({ width: 0, height: 0, addEventListener: () => {} });
const init = { type: "init", canvas: canvas(), width: 640, height: 360, fps: 60 };

describe("the engine files", () => {
  test("our build is vendored byte for byte (SHA-256 pinned; frontend/projectm-source/README.md)", () => {
    expect(sha256(join(engine, "projectm.wasm"))).toBe("0c9dc8e4389d6bb6df39c7c812a9ef160e479e5317fc3ffd17d9f6212755f81a");
    expect(sha256(join(engine, "projectm.js"))).toBe("b6b7378094ceafaa98f1d4ec66475784158a09014cf1bb3d310809ccd5a4cf82");
    const readme = readFileSync(join(root, "projectm-source/README.md"), "utf8");
    expect(readme).toContain("0c9dc8e4389d6bb6df39c7c812a9ef160e479e5317fc3ffd17d9f6212755f81a");
    expect(readme).toContain("4967dc003e5206d7df3ff447287f7609c47d2343");
    expect(readFileSync(join(root, "projectm-source/COPYING"), "utf8")).toContain("GNU LESSER GENERAL PUBLIC LICENSE");
  });

  test("the licence file ships the LGPL and every linked notice", () => {
    const text = readFileSync(join(root, "public/licenses/projectm.txt"), "utf8");
    for (const part of ["GNU LESSER GENERAL PUBLIC LICENSE", "hlslparser", "projectm-eval", "SOIL2", "stb_image", "OpenGL Mathematics",
      "University of Illinois/NCSA", "musl", "LLVM Exceptions", "dlmalloc", "LGPL-2.1", "e138270f36a5584220248ec9906b7726b79bf513"]) {
      expect(text).toContain(part);
    }
  });
});

describe("the worker", () => {
  test("loads the glue with importScripts and handles every page message type; posts only the listed ones", async () => {
    const w = boot();
    expect(w.imported).toEqual(["projectm.js"]);
    for (const type of TO_WORKER_TYPES) expect(workerSource).toMatch(new RegExp(`"${type}"`));
    await w.send(init);
    expect(w.posted).toEqual([{ type: "ready" }]);
    expect(w.log.selector).toBe("#c");
    expect(w.log.documentAtInit).toBe(true);
    expect(w.self.document).toBeUndefined(); // lent for the one call only
    for (const message of w.posted) expect(FROM_WORKER_TYPES).toContain(message.type);
  });

  test("a 168 KB preset goes through the heap (_malloc, HEAPU8, NUL, _free), never through cwrap strings", async () => {
    const w = boot();
    await w.send(init);
    const big = "x".repeat(168_391);
    const bytes = new TextEncoder().encode(`[preset00]\n${big}`).buffer;
    await w.send({ type: "load", id: 7, name: "big.milk", bytes, probeFrames: PROBE_FRAMES });
    expect(w.log.cwrap).toBe(0);
    expect(workerSource).not.toMatch(/cwrap\(|\bccall\(/);
    expect(w.log.grew).toBeGreaterThan(0); // the heap grew inside _malloc: the worker read HEAPU8 again after it
    expect(w.log.loadBytes.at(-1)).toBe(bytes.byteLength);
    expect(w.log.mallocs).toContain(bytes.byteLength + 1);
    expect(w.log.frees.length).toBeGreaterThanOrEqual(2); // the selector and the preset
    expect(w.posted.at(-1)).toEqual({ type: "loaded", id: 7 });
  });

  test("probe frames draw inside the load message on a virtual clock 1/fps apart, and the clock never runs back", async () => {
    const w = boot();
    await w.send(init);
    await w.send({ type: "load", id: 1, name: "a", bytes: new TextEncoder().encode("a").buffer, probeFrames: PROBE_FRAMES });
    expect(w.log.renders).toBe(PROBE_FRAMES);
    const steps = w.log.times.slice(1).map((t, i) => t - w.log.times[i]);
    for (const step of steps) expect(step).toBeCloseTo(1000 / 60);
    await w.send({ type: "still", id: 2, frames: STILL_FRAMES, fps: 30 });
    expect(w.posted.at(-1)).toEqual({ type: "drawn", id: 2 });
    expect(w.log.renders).toBe(PROBE_FRAMES + STILL_FRAMES);
    await w.send({ type: "run", fps: 60 });
    w.frame();
    const times = w.log.times;
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
  });

  test("no made-up sound: silence until the page sends samples, and a still is always silence", async () => {
    const w = boot();
    await w.send(init);
    await w.send({ type: "load", id: 1, name: "a", bytes: new TextEncoder().encode("a").buffer, probeFrames: 2 });
    expect(w.log.pcm.every(frame => frame.every(v => v === 0))).toBe(true);
    expect(w.log.pcm[0]).toHaveLength(PCM_SAMPLES);
    const loud = new Float32Array(PCM_SAMPLES).fill(0.25);
    await w.send(pcmMessages(loud, 1)[0].message);
    await w.send({ type: "run", fps: 30 });
    w.frame(40);
    expect(w.log.pcm.at(-1)?.[0]).toBeCloseTo(0.25);
    await w.send({ type: "pause" });
    await w.send({ type: "still", id: 3, frames: 3, fps: 30 });
    expect(w.log.pcm.slice(-3).every(frame => frame.every(v => v === 0))).toBe(true);
    expect(workerSource).not.toMatch(/Math\.sin|synth/);
  });

  test("an abort while loading answers `aborted` with the id; the worker then ignores everything", async () => {
    const w = boot({ abortOn: "BOOM" });
    await w.send(init);
    await w.send({ type: "load", id: 4, name: "bad", bytes: new TextEncoder().encode("BOOM").buffer, probeFrames: 10 });
    expect(w.posted.at(-1)).toEqual({ type: "aborted", id: 4, during: "load" });
    const before = w.posted.length;
    await w.send({ type: "load", id: 5, name: "ok", bytes: new TextEncoder().encode("ok").buffer, probeFrames: 10 });
    expect(w.posted.length).toBe(before);
  });

  test("a preset projectM refuses, and a frame that fails, end like an abort", async () => {
    const refused = boot({ refuse: "BAD" });
    await refused.send(init);
    await refused.send({ type: "load", id: 4, name: "bad", bytes: new TextEncoder().encode("BAD").buffer, probeFrames: 10 });
    expect(refused.posted.at(-1)).toEqual({ type: "aborted", id: 4, during: "load" });
    expect(refused.log.renders).toBe(0);
    const failing = boot({ renderFailsAfter: 3 });
    await failing.send(init);
    await failing.send({ type: "load", id: 1, name: "a", bytes: new TextEncoder().encode("a").buffer, probeFrames: 1 });
    await failing.send({ type: "run", fps: 60 });
    for (let i = 0; i < 6; i++) failing.frame();
    expect(failing.posted.at(-1)).toEqual({ type: "aborted", during: "render" });
  });

  test("images reach projectM by name with their own bytes, and their heap is freed", async () => {
    const w = boot();
    await w.send(init);
    const frees = w.log.frees.length;
    await w.send({ type: "textures", textures: [{ name: "worms.jpg", bytes: new Uint8Array([255, 0, 7]).buffer }, { name: "sky.png", bytes: new Uint8Array([9]).buffer }] });
    expect(w.log.textures).toEqual([["worms.jpg", [255, 0, 7]], ["sky.png", [9]]]);
    expect(w.log.frees.length - frees).toBe(4);
    expect(w.posted).toHaveLength(1); // nothing to answer
  });

  test("the presets are told the rate they are drawn at: the run's, and a still's own", async () => {
    const w = boot();
    await w.send(init);
    await w.send({ type: "load", id: 1, name: "a", bytes: new TextEncoder().encode("a").buffer, probeFrames: 1 });
    await w.send({ type: "run", fps: 30 });
    await w.send({ type: "still", id: 2, frames: 1, fps: 24 });
    expect(w.log.fps).toEqual([60, 30, 24]);
  });

  test("an abort in the running loop answers `aborted` during render and stops the loop", async () => {
    const w = boot({ renderAbortAfter: 3 });
    await w.send(init);
    await w.send({ type: "load", id: 1, name: "a", bytes: new TextEncoder().encode("a").buffer, probeFrames: 1 });
    await w.send({ type: "run", fps: 60 });
    for (let i = 0; i < 6; i++) w.frame();
    expect(w.posted.at(-1)).toEqual({ type: "aborted", during: "render" });
    const renders = w.log.renders;
    w.frame();
    expect(w.log.renders).toBe(renders);
  });

  test("size resizes the canvas and projectM; dispose closes the worker", async () => {
    const w = boot();
    const c = canvas();
    await w.send({ ...init, canvas: c });
    await w.send({ type: "size", width: 320, height: 180 });
    expect([c.width, c.height]).toEqual([320, 180]);
    expect(w.log.resizes).toEqual([[320, 180]]);
    await w.send({ type: "dispose" });
    expect(w.self.closed).toBe(true);
  });
});
