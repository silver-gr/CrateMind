// The presets appended after the frozen engine copy's 66 rows, which the null test cannot cover. The comments give the
// values measured on 2026-12-09.
import { describe, expect, test } from "bun:test";
import { DelayBlock, GEN_KINDS, Generator } from "../src/lib/fxRack/blocks";
import { FxRackEngine, setupDelay } from "../src/lib/fxRack/core";
import { FX_PRESETS, presetById } from "../src/lib/fxRack/presets";
import { createSlicer } from "../src/lib/fxRack/slicer";
import { N, TRACK, bestLag, burst, fpbOf, kicks, maxD2, onQ, pink, render, rms, sameBits, sine, straightClock, voiceOf, wetWalk } from "./fxRackRig";

const fs = 48000, fpb = fpbOf(fs);

/** Amplitude of `hz` in y over `len` frames centred on `centre` (Hann window). */
function probe(y: ArrayLike<number>, rate: number, hz: number, centre: number, len = 2048): number {
  let re = 0, im = 0;
  const from = centre - len / 2, w = (2 * Math.PI * hz) / rate;
  for (let i = 0; i < len; i++) {
    const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / len);
    re += h * y[from + i] * Math.cos(w * i);
    im += h * y[from + i] * Math.sin(w * i);
  }
  return (4 * Math.hypot(re, im)) / len;
}
/** The strongest frequency within ±10 % of `near` (0.25 % steps), and its amplitude. */
function peakNear(y: ArrayLike<number>, rate: number, near: number, centre: number): { hz: number; amp: number } {
  let amp = 0, hz = 0;
  for (let s = -40; s <= 40; s++) {
    const f = near * 1.0025 ** s, a = probe(y, rate, f, centre);
    if (a > amp) [amp, hz] = [a, f];
  }
  return { hz, amp };
}

describe("Shepard Tone: the generator alone", () => {
  const cycle = 4 * fpb, none = new Float32Array(N);
  /** Kind 4 at 55 Hz, 8 partials, 4 beats per octave, on a straight 145 BPM clock (`bpf` 0: no tempo). */
  function tone(frames: number, bpf = 1 / fpb): Float32Array {
    const g = new Generator(fs), out = new Float32Array(frames), l = new Float32Array(N), r = new Float32Array(N);
    g.reset(1);
    g.kind = GEN_KINDS.shepard;
    g.f1 = 55;
    g.partials = 8;
    g.cycleBeats = 4;
    for (let off = 0; off < frames; off += N) {
      g.process(l, r, N, { beat: off * bpf, beatsPerFrame: bpf, framesPerBeat: bpf > 0 ? 1 / bpf : 0, playing: bpf > 0, jumped: false }, none, none);
      out.set(l, off);
    }
    return out;
  }
  const y = tone(onQ(5.2 * cycle));

  test("finite, inside ±1, at a steady level", () => {
    expect(y.every(v => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
    // Eight partials under the bell: RMS √1.5/4 = 0.3062 (measured within 0.3 %).
    for (const q of [0.1, 0.25, 0.5, 0.75]) for (const c of [0, 1, 2]) {
      const at = Math.round((c + q) * cycle);
      expect(Math.abs(rms(y, at, at + 4096) / 0.3062 - 1)).toBeLessThan(0.02);
    }
  });

  test("a partial rises an octave per cycle under the bell, and every cycle repeats it", () => {
    for (const c of [0, 1, 2]) {
      let last = 0;
      for (const p of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const want = 55 * 2 ** (3 + p), got = peakNear(y, fs, want, Math.round((c + p) * cycle));
        expect(Math.abs(got.hz / want - 1)).toBeLessThan(0.01);
        expect(Math.abs(got.amp / (0.25 * (0.5 - 0.5 * Math.cos((2 * Math.PI * (3 + p)) / 8))) - 1)).toBeLessThan(0.05);
        expect(got.hz).toBeGreaterThan(last);
        last = got.hz;
      }
    }
  });

  test("no click where the cycle wraps", () => {
    // Measured 0.99 to 1.00 of the cycle's own largest |Δ²y|; without the phase hand-over 1.46 to 2.97 at wraps 2 to 5,
    // but 1.00 at the first, so one wrap proves nothing.
    for (let wrap = 1; wrap <= 5; wrap++) {
      const at = Math.round(wrap * cycle), body = maxD2(y, Math.round((wrap - 1) * cycle) + 256, at - 256);
      expect({ wrap, ok: maxD2(y, at - 128, at + 128) <= 1.2 * body }).toEqual({ wrap, ok: true });
    }
  });

  test("a reset gives the same bits again, and without a tempo the chord stands still", () => {
    expect(sameBits(tone(onQ(1.5 * cycle)), y.subarray(0, onQ(1.5 * cycle)))).toBe(-1);
    const still = tone(onQ(fs), 0);
    for (const at of [8192, 24000, 40000]) expect(Math.abs(peakNear(still, fs, 440, at).hz / 440 - 1)).toBeLessThan(0.005);
  });
});

describe("Shepard Tone: through the engine", () => {
  test("it sounds, never clips or faults, and the node is dry again after its tail", () => {
    for (const rate of [48000, 44100]) {
      const frames = onQ(8 * rate), k = kicks(rate, frames), from = onQ(6 * rate);
      const xl = pink(frames, 11).map((v, i) => v + k[i]), xr = pink(frames, 12).map((v, i) => v + k[i]);
      for (const beats of [0, 1, 2]) {
        const out = render(FxRackEngine, createSlicer, rate, xl, xr, wetWalk(rate, { id: "shepard-tone", beats }));
        // Released at 1.75 s; the last frame that differs from the input: 4.48 to 4.59 s.
        expect(sameBits(out.l.subarray(0, from), xl.subarray(0, from))).toBeGreaterThan(onQ(0.5 * rate));
        expect([sameBits(out.l.subarray(from), xl.subarray(from)), sameBits(out.r.subarray(from), xr.subarray(from))]).toEqual([-1, -1]);
        expect(out.clipped).toBe(0);
        expect(out.msgs.map(m => m.t)).toEqual(["ready", "state", "state", "state"]);
        expect(out.msgs.at(-1)).toEqual({ t: "state", engaged: false, tail: false });
      }
    }
  });

  test("its octaves sit on the track's root, or on A without a key, one octave per BEATS", () => {
    const eng = onQ(0.5 * fs), frames = onQ(3 * fs), silent = new Float32Array(frames);
    for (const [rootPc, base] of [[9, 55], [0, (440 * 2 ** (-9 / 12)) / 8], [null, 55]] as const) {
      for (const [beats, perOctave] of [[0, 4], [1, 8], [2, 16]] as const) {
        const out = render(FxRackEngine, createSlicer, fs, silent, silent, [
          { at: 0, msg: straightClock(fs) },
          { at: 0, msg: { ...TRACK, rootPc } },
          { at: 0, msg: { t: "preset", id: "shepard-tone", beats }, amount: 1 },
          { at: eng, msg: { t: "engage", lag: 0 } },
        ]);
        expect(sameBits(out.l.subarray(0, eng), silent.subarray(0, eng))).toBe(-1);
        for (const sec of [1, 1.6, 2.4]) {
          const c = onQ(sec * fs), p = (c - eng) / fpb / perOctave, want = base * 2 ** (4 + p - Math.floor(p));
          const got = peakNear(out.l, fs, want, c);
          // Measured within 0.75 % (its reverb smears it), at 0.039 to 0.087.
          expect({ rootPc, beats, sec, ok: Math.abs(got.hz / want - 1) < 0.02 && got.amp > 0.02 }).toEqual({ rootPc, beats, sec, ok: true });
        }
      }
    }
  });
});

describe("Elastic Echo", () => {
  const el = presetById("elastic-echo")!;
  const quantum = { beat: 0, beatsPerFrame: 1 / fpb, framesPerBeat: fpb, playing: true, jumped: false };
  const ctx = (beats: number) => ({ fs, fpb, beats, beatsValue: beats, rootPc: 9, keyRate: 1 });
  const wet = (a: number) => ({ a, m: a, rho: 1, t: 1e6 });

  test("rows 67 and 68 close the table", () => {
    expect(FX_PRESETS.slice(66).map(p => [p.n, p.id, p.name, p.family])).toEqual([
      [67, "shepard-tone", "Shepard Tone", "noise"], [68, "elastic-echo", "Elastic Echo", "reverb-echo"],
    ]);
    const s = presetById("shepard-tone")!;
    expect([s.phrase, s.key, s.noBpm, s.macro, s.slider, s.release.kind, s.beats]).toEqual([true, true, false, false, undefined, "C", { options: [4, 8, 16], def: 1 }]);
    expect([el.phrase, el.key, el.noBpm, el.macro, el.slider, el.release.kind, el.beats]).toEqual([false, false, false, false, undefined, "T", { options: [1 / 2, 3 / 4, 1, 1.5], def: 1 }]);
    expect(el.delay!.timeMul).toEqual({ c: "E", from: 1, to: 0.5 });
    for (const p of [s, el]) expect(p.line).toMatch(/[Ͱ-Ͽ]/);
  });

  test("the read length is BEATS × 0.5^WET, and a delay without timeMul keeps its own", () => {
    for (const beats of el.beats!.options as number[]) for (const a of [0, 0.25, 0.5, 1]) {
      const b = new DelayBlock(fs);
      setupDelay(b, el.delay!, wet(a), ctx(beats), quantum, true);
      expect(Math.abs(b.tap0.cur - (beats * fpb * 0.5 ** a - b.phaseDelay(1000)))).toBeLessThan(1e-6);
      expect(b.tap1.cur).toBe(b.tap0.cur);
    }
    const b = new DelayBlock(fs);
    setupDelay(b, presetById("tape-echo")!.delay!, wet(1), ctx(0.5), quantum, true);
    expect(b.tap0.cur).toBe(0.5 * fpb - b.phaseDelay(1000));
  });

  /** The first echo's lag behind a 1 kHz burst `after` s into a voice engaged at 0.5 s, at WET `a`. */
  function firstEcho(rate: number, a: number, beatsIndex: number, after: number) {
    const want = (el.beats!.options[beatsIndex] as number) * fpbOf(rate) * 0.5 ** a;
    const start = onQ(0.5 * rate) + onQ(after * rate), len = Math.round(0.02 * rate);
    const x = burst(rate, 1000, 20, 0.01, start, onQ(start + want + len + 4096));
    const out = render(FxRackEngine, createSlicer, rate, x, x, [
      { at: 0, msg: straightClock(rate) },
      { at: 0, msg: TRACK },
      // WET from frame 0: smoothed also while idle, so the voice starts on the settled value, its head on the time.
      { at: 0, msg: { t: "preset", id: "elastic-echo", beats: beatsIndex }, amount: a },
      { at: onQ(0.5 * rate), msg: { t: "engage", lag: 0 } },
    ]);
    const heard = out.l.map((v, i) => v - x[i]);
    return { want, lag: bestLag(heard, x, start, len, Math.round(want) - 80, Math.round(want) + 80).lag, out };
  }

  test("at full WET the first echo comes in half the time", () => {
    // The read length is already short by the loop's phase delay, so the echo lands on BEATS × 0.5^WET give or take
    // the wow's ±1 ms (48 frames at 48 kHz; measured up to 47.7). The ratio: within 0.6 %.
    for (const rate of [48000, 44100]) for (let b = 0; b < 4; b++) for (const after of [0.25, 1]) {
      const full = firstEcho(rate, 1, b, after), low = firstEcho(rate, 0.001, b, after);
      for (const e of [full, low]) {
        expect(Math.abs(e.lag - e.want)).toBeLessThan(60);
        expect(e.out.clipped).toBe(0);
        expect(e.out.msgs.some(m => m.t === "fault")).toBe(false);
      }
      expect(Math.abs(full.lag / low.lag / (0.5 / 0.5 ** 0.001) - 1)).toBeLessThan(0.02);
    }
  });

  test("a jump of WET glides the read head there: no step, no click", () => {
    const x = sine(fs, 440, onQ(4 * fs), 0.05), step = onQ(2 * fs), until = step + onQ(0.7 * fs);
    const run = (from: number, to: number) => {
      const curs: number[] = [];
      const out = render(FxRackEngine, createSlicer, fs, x, x, [
        { at: 0, msg: straightClock(fs) },
        { at: 0, msg: TRACK },
        { at: 0, msg: { t: "preset", id: "elastic-echo", beats: 1 }, amount: from },
        { at: onQ(0.5 * fs), msg: { t: "engage", lag: 0 } },
        { at: step, amount: to },
      ], (_frame, engine) => curs.push(voiceOf(engine)?.delay.tap0.cur ?? Number.NaN));
      return { out, curs };
    };
    const glide = run(0.001, 1), steady = run(1, 1);
    const i0 = step / N, long = 0.75 * fpb * 0.5 ** 0.001, short = 0.75 * fpb * 0.5, end = glide.curs.at(-1)!;
    expect(Math.abs(glide.curs[i0 - 1] - long)).toBeLessThan(1);
    expect(Math.abs(end - short)).toBeLessThan(1);
    for (let i = i0; i < glide.curs.length; i++) {
      // Never back; per quantum at most 128 frames' share of the 250 ms slew over the whole way (80; measured 70).
      const moved = glide.curs[i - 1] - glide.curs[i];
      expect(moved >= 0 && moved <= (N / (0.25 * fs)) * (long - short) + 1).toBe(true);
    }
    const seconds = ((glide.curs.indexOf(end) - i0) * N) / fs;
    expect(seconds > 0.25 && seconds < 0.7).toBe(true); // measured 0.47 s
    const d2 = (o: { l: Float32Array; r: Float32Array }) => Math.max(maxD2(o.l, step, until), maxD2(o.r, step, until));
    // Measured 4.6 × the steady run (echoes up to 1.55 × faster while the head moves); a head that jumps: 340 ×.
    expect(d2(glide.out)).toBeLessThan(10 * d2(steady.out));
    expect(glide.out.clipped).toBe(0);
    expect(glide.out.l.every(Number.isFinite)).toBe(true);
    expect(glide.out.msgs.some(m => m.t === "fault")).toBe(false);
  });
});
