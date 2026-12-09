// The presets appended after the frozen engine copy's 66 rows, which the null test cannot cover. The comments give the
// values measured on 2026-12-09.
import { describe, expect, test } from "bun:test";
import { GEN_KINDS, Generator } from "../src/lib/fxRack/blocks";
import { FxRackEngine } from "../src/lib/fxRack/core";
import { createSlicer } from "../src/lib/fxRack/slicer";
import { N, TRACK, fpbOf, kicks, maxD2, onQ, pink, render, rms, sameBits, straightClock, wetWalk } from "./fxRackRig";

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
