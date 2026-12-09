// A fake AudioWorklet scope that runs the real vendored Signalsmith processor (its WASM is inlined) under bun, quantum
// by quantum, plain or wrapped by withPurePlay. Not a test file itself: purePlay.test.ts and the measurement scripts use it.
import { PURE_PARAM, withPurePlay, type PurePath } from "../src/lib/audio/purePlay";

const g = globalThis as any;
export const QUANTUM = 128;

class FakeProcessor {
  port = { onmessage: null as null | ((event: { data: unknown[] }) => void), postMessage(_: unknown) {} };
}

let stretchClass: any = null;
/** The vendored processor class, registered once into the fake scope. */
export async function vendoredProcessor(): Promise<any> {
  if (stretchClass) return stretchClass;
  const register = g.registerProcessor, awp = g.AudioWorkletProcessor;
  g.AudioWorkletProcessor = FakeProcessor;
  g.registerProcessor = (name: string, cls: unknown) => { if (name === "signalsmith-stretch") stretchClass = cls; };
  g.sampleRate ??= 48000;
  try { await import("../src/lib/audio/vendor/SignalsmithStretch.mjs"); } finally { g.registerProcessor = register; g.AudioWorkletProcessor = awp; }
  if (!stretchClass) throw new Error("the vendored module registered no processor");
  return stretchClass;
}

export type Proc = {
  wasmReady: boolean; inputLatencySeconds: number; outputLatencySeconds: number; port: FakeProcessor["port"];
  process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean;
  purePath?: PurePath;
};

/** A ready processor at `sampleRate`: the vendored one, or (pure) the wrapped one. */
export async function makeProcessor(sampleRate: number, pure: boolean): Promise<Proc> {
  const Base = await vendoredProcessor();
  g.sampleRate = sampleRate;
  const env = { sampleRate: () => sampleRate, frame: () => g.currentFrame as number };
  const Cls = pure ? withPurePlay(Base, env) : Base;
  const p: Proc = new Cls({ numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
  for (let i = 0; i < 400 && !p.wasmReady; i++) await new Promise(resolve => setTimeout(resolve, 2));
  if (!p.wasmReady) throw new Error("WASM not ready");
  return p;
}

/** Calls a remote method the way the node's port does. */
export function send(p: Proc, method: string, ...args: unknown[]) {
  p.port.onmessage!({ data: [0, method, ...args] });
}
export const schedule = (p: Proc, event: Record<string, unknown>) => send(p, "schedule", event);
export const addBuffers = (p: Proc, channels: Float32Array[]) => send(p, "addBuffers", channels);

export type RenderOptions = {
  /** The pure param per quantum (by its first frame); omitted = no param passed at all (the plain processor). */
  pure?: (frame: number) => number;
  /** Called before each quantum (schedules, as the main thread would between quanta). */
  before?: (frame: number) => void;
  /** Wall time of each process() call is added here (ms). */
  timings?: number[];
};

/** Renders `frames` (a multiple of QUANTUM) from output frame `from`; returns [left, right]. */
export function render(p: Proc, sampleRate: number, from: number, frames: number, options: RenderOptions = {}): [Float32Array, Float32Array] {
  const left = new Float32Array(frames), right = new Float32Array(frames);
  for (let f = 0; f < frames; f += QUANTUM) {
    const frame = from + f;
    g.sampleRate = sampleRate;
    g.currentFrame = frame;
    g.currentTime = frame / sampleRate;
    options.before?.(frame);
    const out = [new Float32Array(QUANTUM), new Float32Array(QUANTUM)];
    const parameters: Record<string, Float32Array> = options.pure ? { [PURE_PARAM]: new Float32Array([options.pure(frame)]) } : {};
    const t0 = options.timings ? performance.now() : 0;
    p.process([[]], [out], parameters);
    if (options.timings) options.timings.push(performance.now() - t0);
    left.set(out[0], f);
    right.set(out[1], f);
  }
  return [left, right];
}

/** A deterministic test track: a kick every half second, a bass line, hats and noise, left and right different. */
export function testTrack(sampleRate: number, seconds: number): [Float32Array, Float32Array] {
  const n = Math.round(sampleRate * seconds);
  const left = new Float32Array(n), right = new Float32Array(n);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const beat = t % 0.5;
    const kick = Math.sin(2 * Math.PI * (50 + 120 * Math.exp(-beat * 30)) * beat) * Math.exp(-beat * 8) * 0.5;
    const bass = Math.sin(2 * Math.PI * 55 * t) * 0.2 * (beat > 0.12 ? 1 : 0);
    const hat = (t % 0.125) < 0.02 ? rnd() * 0.15 * Math.exp(-(t % 0.125) * 200) : 0;
    const noise = rnd() * 0.01;
    left[i] = kick + bass + hat + noise;
    right[i] = kick + bass * 0.9 - hat + noise * 0.5;
  }
  return [left, right];
}
