// Shared rig of the FX rack's render tests (fxRackNull, fxRackSlider): signals, a straight clock, and one render loop
// that drives any engine build (the live one, or the frozen copy in tests/fxRackBase) with the same event stream.
// Not a test file.

export const N = 128;
export const BPM = 145;
export const fpbOf = (fs: number, bpm = BPM) => (fs * 60) / bpm;
/** Events land on quantum starts. */
export const onQ = (frame: number) => Math.round(frame / N) * N;

/** A straight 145 BPM clock from frame 0 (B = 0 there), on a trusted grid. */
export const straightClock = (fs: number, bpm = BPM) => ({
  t: "clock" as const, validFrom: 0, playing: true, knots: [0, 0, fpbOf(fs, bpm) * 1e6, 1e6], bpm, rate: 1, trusted: true, seek: false,
});

/** Seeded PRNG (mulberry32) in [0, 1). */
export function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const rms = (x: ArrayLike<number>, from = 0, to = x.length) => {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i] * x[i];
  return Math.sqrt(e / (to - from));
};

/** The largest second difference of y over [from, to): what a click raises. */
export const maxD2 = (y: ArrayLike<number>, from = 0, to = y.length) => {
  let m = 0;
  for (let i = Math.max(2, from); i < Math.min(y.length, to); i++) m = Math.max(m, Math.abs(y[i] - 2 * y[i - 1] + y[i - 2]));
  return m;
};

/** Pink-ish noise (three one-pole sums over seeded white), scaled to `level` RMS. */
export function pink(frames: number, seed: number, level = 0.1): Float32Array {
  const r = prng(seed), x = new Float32Array(frames);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < frames; i++) {
    const w = 2 * r() - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    x[i] = b0 + b1 + b2 + w * 0.1848;
  }
  const k = level / rms(x);
  for (let i = 0; i < frames; i++) x[i] *= k;
  return x;
}

/** Seeded white noise in ±`amp`. */
export function white(frames: number, seed: number, amp = 0.25): Float32Array {
  const r = prng(seed);
  return Float32Array.from({ length: frames }, () => amp * (2 * r() - 1));
}

/** A kick on every beat of the straight clock: 0.5·sin(2π·55t)·e^(−t/0.06) for 0.15 s. */
export function kicks(fs: number, frames: number): Float32Array {
  const x = new Float32Array(frames), fpb = fpbOf(fs), len = Math.round(0.15 * fs);
  for (let b = 0; Math.round(b * fpb) < frames; b++) {
    const at = Math.round(b * fpb);
    for (let i = 0; i < len && at + i < frames; i++) {
      const t = i / fs;
      x[at + i] += 0.5 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-t / 0.06);
    }
  }
  return x;
}

export const sine = (fs: number, hz: number, frames: number, amp = 0.5) =>
  Float32Array.from({ length: frames }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / fs));

/** A Hann-windowed tone burst of `ms` at `hz`, placed at `at` in a buffer of `frames`. */
export function burst(fs: number, hz: number, ms: number, amp: number, at: number, frames: number): Float32Array {
  const x = new Float32Array(frames), len = Math.round((ms * fs) / 1000);
  for (let i = 0; i < len; i++) x[at + i] = amp * Math.sin((2 * Math.PI * hz * i) / fs) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / len));
  return x;
}

/** Cross-correlation of `ref` (its `len` samples from `at`) against y: the best lag within [lo, hi], parabolic-refined. */
export function bestLag(y: ArrayLike<number>, ref: ArrayLike<number>, at: number, len: number, lo: number, hi: number): { lag: number; value: number } {
  let best = -Infinity, bestK = lo;
  const corr = (k: number) => {
    let s = 0;
    for (let i = 0; i < len; i++) s += ref[at + i] * y[at + i + k];
    return s;
  };
  for (let k = lo; k <= hi; k++) {
    const c = corr(k);
    if (c > best) {
      best = c;
      bestK = k;
    }
  }
  const a = corr(bestK - 1), b = best, c = corr(bestK + 1), den = a - 2 * b + c;
  return { lag: bestK + (den !== 0 ? (0.5 * (a - c)) / den : 0), value: best };
}

/** The amplitude of `hz` in y over [from, to) (a single-bin Fourier sum; pick a span of whole periods). */
export function toneAmp(y: ArrayLike<number>, fs: number, hz: number, from: number, to: number): number {
  let re = 0, im = 0;
  const w = (2 * Math.PI * hz) / fs;
  for (let i = from; i < to; i++) {
    re += y[i] * Math.cos(w * i);
    im += y[i] * Math.sin(w * i);
  }
  return (2 * Math.hypot(re, im)) / (to - from);
}

/** One step of a render: at frame `at` (a multiple of 128), before that quantum, a message and/or a new WET amount. */
export type RigEvent = { at: number; msg?: unknown; amount?: number };

type AnyEngine = {
  message(msg: never): void;
  process(input: Float32Array[], output: Float32Array[], params: { amount: Float32Array; fader: Float32Array }, frame: number): void;
  prePeak: number;
  clipped: number;
};
type EngineCtor<E extends AnyEngine> = new (fs: number, post: (msg: never) => void, options: { createSlicer: never }) => E;

/**
 * Renders xl/xr through a new `Engine` in quanta of 128 at fader 1, applying `events` in their order. Returns the
 * output, the engine (for white-box reads), what it posted, the largest pre-clip peak and the count of clipped samples.
 */
export function render<E extends AnyEngine>(
  Engine: EngineCtor<E>, createSlicer: unknown, fs: number, xl: Float32Array, xr: Float32Array, events: readonly RigEvent[],
  hook?: (frame: number, engine: E) => void,
): { l: Float32Array; r: Float32Array; engine: E; msgs: { t: string }[]; prePeak: number; clipped: number } {
  const msgs: { t: string }[] = [];
  const engine = new Engine(fs, ((m: { t: string }) => msgs.push(m)) as never, { createSlicer: createSlicer as never });
  const frames = xl.length, l = new Float32Array(frames), r = new Float32Array(frames);
  const params = { amount: new Float32Array([0]), fader: new Float32Array([1]) };
  let next = 0, prePeak = 0, clipped = 0;
  for (const ev of events) if (ev.at % N !== 0) throw new Error(`event at ${ev.at} is not on a quantum`);
  for (let off = 0; off < frames; off += N) {
    for (; next < events.length && events[next].at <= off; next++) {
      const ev = events[next];
      if (ev.msg !== undefined) engine.message(ev.msg as never);
      if (ev.amount !== undefined) params.amount[0] = ev.amount;
    }
    const len = Math.min(N, frames - off);
    engine.process([xl.subarray(off, off + len), xr.subarray(off, off + len)], [l.subarray(off, off + len), r.subarray(off, off + len)], params, off);
    if (engine.prePeak > prePeak) prePeak = engine.prePeak;
    clipped += engine.clipped;
    hook?.(off + len, engine);
  }
  return { l, r, engine, msgs, prePeak, clipped };
}

/** The key every render uses: A minor with key lock. */
export const TRACK = { t: "track" as const, rootPc: 9, minor: true, keylock: true };

/** The length of the walk below, in seconds. */
export const WALK_SECONDS = 2.15;
/**
 * The WET walk every null comparison plays: engage at 0.5 s (so that Reverse and a two-beat Roll have something in the
 * capture ring: engaged at 0.1 s they stay dry), WET 0 → 0.15 → 0.5 → 0.7 → 1 a quarter of a second apart, release at
 * 1.75 s, and 0.4 s of tail. `extra` events are merged in by frame, after the walk's own at the same frame.
 */
export function wetWalk(fs: number, preset: Record<string, unknown>, extra: RigEvent[] = []): RigEvent[] {
  const at = (s: number) => onQ(s * fs);
  const events: RigEvent[] = [
    { at: 0, msg: straightClock(fs) },
    { at: 0, msg: TRACK },
    { at: 0, msg: { t: "preset", ...preset } },
    { at: at(0.5), msg: { t: "engage", lag: 0 }, amount: 0 },
    { at: at(0.75), amount: 0.15 },
    { at: at(1), amount: 0.5 },
    { at: at(1.25), amount: 0.7 },
    { at: at(1.5), amount: 1 },
    { at: at(1.75), msg: { t: "release", atBeat: null } },
    ...extra,
  ];
  return events.map((e, i) => ({ e, i })).sort((a, b) => a.e.at - b.e.at || a.i - b.i).map(x => x.e);
}

/** The first index at which two Float32Arrays differ in their bits (−0 ≠ +0, NaN payloads count), or −1. */
export function sameBits(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return Math.min(a.length, b.length);
  const ua = new Uint32Array(a.buffer, a.byteOffset, a.length), ub = new Uint32Array(b.buffer, b.byteOffset, b.length);
  for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) return i;
  return -1;
}

/** White box: the engine's active voice (its blocks: `crusher`, `filters`, `gate`, `gens`, `delay`, `reverb`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const voiceOf = (engine: unknown): any => (engine as { voices: { state: number }[] }).voices.find(v => v.state === 1);
