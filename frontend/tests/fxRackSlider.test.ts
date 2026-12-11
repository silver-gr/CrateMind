// The FX rack's sliders: where they stand, that each one's mark is e592d776's own number, the pure maths of
// lib/fxRack/slider.ts, and, for each slider, a measurement of the one thing it moves (and of what must not move).
// `FX_SLIDER_REPORT=1 bun test tests/fxRackSlider.test.ts` prints the measured numbers.
import { afterAll, describe, expect, test } from "bun:test";
import { DelayBlock, Svf } from "../src/lib/fxRack/blocks";
import { FxRackEngine, setupDelay, type BlockContext } from "../src/lib/fxRack/core";
import { FX_PRESETS, presetById } from "../src/lib/fxRack/presets";
import { createSlicer } from "../src/lib/fxRack/slicer";
import {
  SLIDER_CAP_PX, SLIDER_FINE, SLIDER_PAGE, SLIDER_SNAP, SLIDER_STEP, SLIDER_SWEEP_S, bpNoiseLevel, forkSlider, glideSlider,
  octavesOfQ, peakDb, qOfOctaves, readPath, sliderAt, sliderDragX, sliderKeyOffset, sliderLabel, sliderOffsetOf,
  sliderPressX, sliderRestX, sliderStep, sliderText, sliderValue, sliderX,
} from "../src/lib/fxRack/slider";
import type { FxPreset, FxSlider, QuantumClock } from "../src/lib/fxRack/types";
import { FX_PRESETS as BASE_PRESETS } from "./fxRackBase/presets";
import {
  TRACK, bestLag, burst, fpbOf, maxD2, onQ, pink, render, rms, sine, straightClock, toneAmp, voiceOf, type RigEvent,
} from "./fxRackRig";

const STEPPER = ["bandpass", "bit-crusher", "grinder", "highpass", "lofi", "lowpass", "noise-layer", "noise-sweep"];
const BESIDE = ["auto-filter", "complex-reverb", "dub-echo", "echo", "gate", "ping-pong-delay", "reverb", "simple-gate", "tape-echo"];
const sliders = FX_PRESETS.filter(p => p.slider);
const sp = (id: string): FxSlider => presetById(id)!.slider!;
const dB = (x: number) => 20 * Math.log10(x);

/** What the measurements below found, for the report. */
const measured: Record<string, unknown> = {};
afterAll(() => {
  if (process.env.FX_SLIDER_REPORT) for (const [name, value] of Object.entries(measured)) console.log(`${name}: ${JSON.stringify(value)}`);
});

/** Renders `id` engaged from frame 0 at WET `a` with its slider at offset `s` (in the preset message). */
function play(
  fs: number, id: string, o: { a?: number; s?: number; beats?: number; bpm?: number }, xl: Float32Array, xr: Float32Array = xl,
  extra: RigEvent[] = [],
) {
  const p = presetById(id)!;
  return render(FxRackEngine, createSlicer, fs, xl, xr, [
    { at: 0, msg: straightClock(fs, o.bpm) },
    { at: 0, msg: TRACK },
    { at: 0, msg: { t: "preset", id, beats: o.beats ?? p.beats?.def ?? 0, slider: o.s ?? 0 }, amount: o.a ?? 1 },
    { at: 0, msg: { t: "engage", lag: 0 } },
    ...extra,
  ]);
}

/** The gain in dB of a steady sine at `hz` through `id`, over whole periods of the last half second of 1.2 s. */
function sineGain(fs: number, id: string, o: { a: number; s: number }, hz: number): number {
  const frames = onQ(1.2 * fs), x = sine(fs, hz, frames, 0.05);
  const len = Math.round((Math.floor(0.5 * hz) * fs) / hz), from = frames - len;
  const { l } = play(fs, id, o, x);
  return dB(toneAmp(l, fs, hz, from, frames) / toneAmp(x, fs, hz, from, frames));
}

describe("which effects have a slider", () => {
  test("in BEATS' place: every effect without a length but Reverse; beside BEATS: nine with a length", () => {
    expect(sliders.filter(p => p.slider!.place === "stepper").map(p => p.id).sort()).toEqual(STEPPER);
    expect(FX_PRESETS.filter(p => !p.beats && p.id !== "reverse").map(p => p.id).sort()).toEqual(STEPPER);
    expect(sliders.filter(p => p.slider!.place === "beside").map(p => p.id).sort()).toEqual(BESIDE);
    for (const id of BESIDE) expect(presetById(id)!.beats).not.toBeNull();
    expect(presetById("reverse")!.slider).toBeUndefined();
    expect(sliders).toHaveLength(17);
  });

  test("no preset declares levelQ, and a preset without a slider has no slider key", () => {
    for (const p of FX_PRESETS) {
      expect(p.gens?.some(g => "levelQ" in g) ?? false).toBe(false);
      if (!STEPPER.includes(p.id) && !BESIDE.includes(p.id)) expect("slider" in p).toBe(false);
    }
  });

  test("names are the proposal's", () => {
    const names = Object.fromEntries(sliders.map(p => [p.id, p.slider!.name]));
    expect(names).toEqual({
      lowpass: "Αιχμή", highpass: "Αιχμή", "auto-filter": "Αιχμή", bandpass: "Εύρος", "noise-sweep": "Εύρος",
      "bit-crusher": "Κατέβασμα", lofi: "Θάμπωμα", "noise-layer": "Ουρά", grinder: "Άνοιγμα", gate: "Άνοιγμα",
      "simple-gate": "Άνοιγμα", echo: "Χρώμα", "ping-pong-delay": "Χρώμα", "dub-echo": "Χρώμα", "tape-echo": "Χρώμα",
      reverb: "Χρώμα", "complex-reverb": "Χρώμα",
    });
    for (const p of sliders) expect(p.slider!.line.length).toBeGreaterThan(20);
  });
});

describe("the mark is the preset's own value", () => {
  test("rest is read from the row, equals e592d776's number and lies strictly inside the range", () => {
    for (const p of sliders) {
      const s = p.slider!, base = BASE_PRESETS.find(b => b.id === p.id)!;
      expect(typeof s.rest).toBe("number");
      expect({ id: p.id, rest: readPath(p, s.path) }).toEqual({ id: p.id, rest: s.rest });
      expect({ id: p.id, rest: readPath(base as unknown as FxPreset, s.path) }).toEqual({ id: p.id, rest: s.rest });
      expect(s.rest).toBeGreaterThan(Math.min(s.lo, s.hi));
      expect(s.rest).toBeLessThan(Math.max(s.lo, s.hi));
    }
    for (const id of ["echo", "ping-pong-delay", "dub-echo", "tape-echo"]) expect(presetById(id)!.delay!.loop![1].type).toBe("lp");
  });

  test("apart from the slider, every row's data is e592d776's", () => {
    for (const p of FX_PRESETS.slice(0, BASE_PRESETS.length)) {
      const { slider: _slider, ...row } = p;
      expect(row as unknown).toEqual(BASE_PRESETS.find(b => b.id === p.id) as unknown);
    }
  });

  test("the work copy changes the value at the path and nothing else, and never the preset", () => {
    const table = JSON.stringify(FX_PRESETS);
    for (const p of sliders) {
      const s = p.slider!, fork = forkSlider(p), v = sliderValue(s, 1);
      fork.write(v);
      const want = JSON.parse(JSON.stringify(p));
      let o = want;
      for (const k of s.path.slice(0, -1)) o = o[k];
      o[s.path[s.path.length - 1]] = v;
      if (s.noiseLevel) want.gens[0].levelQ = s.rest;
      expect(JSON.parse(JSON.stringify(fork.work))).toEqual(want);
      expect(readPath(fork.work, s.path)).toBe(v);
      // Off the path the copy shares the preset's own objects.
      expect(fork.work.release).toBe(p.release);
      expect(fork.work.beats).toBe(p.beats);
    }
    expect(JSON.stringify(FX_PRESETS)).toBe(table);
    expect(forkSlider(presetById("noise-sweep")!).work.gens![0].levelQ).toBe(1.5);
    expect(sliders.filter(p => p.slider!.noiseLevel).map(p => p.id)).toEqual(["noise-sweep"]);
  });
});

describe("slider maths", () => {
  test("the value is the mark at 0 and the ends at ±1, on one curve along the whole track", () => {
    for (const p of sliders) {
      const s = p.slider!;
      expect(sliderValue(s, 0)).toBe(s.rest);
      expect(sliderValue(s, -1)).toBeCloseTo(s.lo, 9);
      expect(sliderValue(s, 1)).toBeCloseTo(s.hi, 9);
      for (let x = 0; x <= 1.0001; x += 0.05) {
        const want = s.scale === "log" ? s.lo * (s.hi / s.lo) ** x : s.lo + (s.hi - s.lo) * x;
        expect(Math.abs(sliderValue(s, sliderAt(s, x)) - want)).toBeLessThanOrEqual(1e-9 * Math.max(s.lo, s.hi));
      }
    }
  });

  test("offset and track position round-trip, and the mark is offset 0", () => {
    for (const p of sliders) {
      const s = p.slider!, r = sliderRestX(s);
      expect(r).toBeGreaterThan(0);
      expect(r).toBeLessThan(1);
      expect(sliderX(s, 0)).toBe(r);
      expect(sliderX(s, -1)).toBe(0);
      expect(sliderX(s, 1)).toBe(1);
      expect(sliderAt(s, r)).toBe(0);
      expect(sliderAt(s, r + 1e-10)).toBe(0);
      expect(sliderAt(s, -3)).toBe(-1);
      expect(sliderAt(s, 3)).toBe(1);
      for (const v of [-1, -0.6, -0.025, 0, 0.3, 1]) expect(sliderAt(s, sliderX(s, v))).toBeCloseTo(v, 12);
    }
    expect(sliderRestX(sp("lowpass"))).toBeCloseTo(0.8382, 4);
    expect(sliderRestX(sp("highpass"))).toBeCloseTo(0.6998, 4);
    expect(sliderRestX(sp("bandpass"))).toBeCloseTo(0.4561, 4);
    expect(sliderRestX(sp("gate"))).toBe(0.5);
    expect(sliderRestX(sp("reverb"))).toBeCloseTo(0.6111, 4);
  });

  test("a step is 1/40 of the track, clamps at the ends and stops on the mark when it would cross it", () => {
    expect(SLIDER_STEP).toBe(1 / 40);
    expect(SLIDER_FINE).toBe(1 / 200);
    expect(SLIDER_PAGE).toBe(1 / 4);
    for (const p of sliders) {
      const s = p.slider!;
      let v = -1, clicks = 0, marks = 0;
      const seen: number[] = [];
      while (v < 1 && clicks < 100) {
        const next = sliderStep(s, v, 1);
        expect(next).toBeGreaterThan(v);
        // Never more than one step along the track.
        expect(sliderX(s, next) - sliderX(s, v)).toBeLessThanOrEqual(SLIDER_STEP + 1e-12);
        v = next;
        clicks++;
        if (v === 0) marks++;
        seen.push(v);
      }
      expect({ id: p.id, marks }).toEqual({ id: p.id, marks: 1 });
      expect(v).toBe(1);
      // 40 steps, plus the stop on the mark unless the mark is itself on a step.
      expect(clicks === 40 || clicks === 41).toBe(true);
      expect(sliderStep(s, 1, 1)).toBe(1);
      expect(sliderStep(s, -1, -1)).toBe(-1);
      // And back down: the mark again, exactly.
      let down = 0;
      for (v = 1; v > -1 && down < 100; down++) {
        v = sliderStep(s, v, -1);
        if (v === 0) marks++;
      }
      expect(marks).toBe(2);
      expect(v).toBe(-1);
    }
    const lp = sp("lowpass");
    let v = -1, clicks = 0;
    for (; v < 1; clicks++) v = sliderStep(lp, v, 1);
    expect(clicks).toBe(41);
    // From the mark, one click is 1/40 of the track.
    expect(sliderX(lp, sliderStep(lp, 0, 1)) - sliderRestX(lp)).toBeCloseTo(1 / 40, 12);
    expect(sliderX(lp, sliderStep(lp, 0, -1, SLIDER_FINE)) - sliderRestX(lp)).toBeCloseTo(-1 / 200, 12);
    expect(sliderStep(lp, 0, 0)).toBe(0);
  });

  test("keys: arrows a step, Page keys a quarter, Home and End the ends, anything else nothing", () => {
    const s = sp("bandpass"), r = sliderRestX(s);
    expect(sliderKeyOffset(s, 0, "ArrowRight")).toBe(sliderStep(s, 0, 1));
    expect(sliderKeyOffset(s, 0, "ArrowUp")).toBe(sliderStep(s, 0, 1));
    expect(sliderKeyOffset(s, 0, "ArrowLeft")).toBe(sliderStep(s, 0, -1));
    expect(sliderKeyOffset(s, 0, "ArrowDown")).toBe(sliderStep(s, 0, -1));
    expect(sliderX(s, sliderKeyOffset(s, 0, "PageUp")!)).toBeCloseTo(r + 0.25, 12);
    expect(sliderX(s, sliderKeyOffset(s, 0, "PageDown")!)).toBeCloseTo(r - 0.25, 12);
    expect(sliderKeyOffset(s, -1, "PageUp")).toBeLessThan(0);
    expect(sliderKeyOffset(s, -0.2, "PageUp")).toBe(0);
    expect(sliderKeyOffset(s, 0.3, "Home")).toBe(-1);
    expect(sliderKeyOffset(s, 0.3, "End")).toBe(1);
    for (const key of ["a", "Enter", " ", "Tab", "Escape", "Delete"]) expect(sliderKeyOffset(s, 0.3, key)).toBeNull();
  });

  test("a press on the cap does not move it; elsewhere it jumps there; a drag moves by the cap's travel", () => {
    expect(SLIDER_CAP_PX).toBe(12);
    // A 132 px track at left 100: the cap's centre runs from 106 to 226 (120 px of travel).
    expect(sliderPressX(166, 100, 132, 0.5)).toBe(0.5);
    expect(sliderPressX(171, 100, 132, 0.5)).toBe(0.5);
    expect(sliderPressX(173, 100, 132, 0.5)).toBeCloseTo(67 / 120, 12);
    expect(sliderPressX(106, 100, 132, 0.5)).toBe(0);
    expect(sliderPressX(100, 100, 132, 0.5)).toBe(0);
    expect(sliderPressX(232, 100, 132, 0.5)).toBe(1);
    expect(sliderPressX(196, 100, 132, 0)).toBeCloseTo(0.75, 12);
    expect(sliderDragX(0.5, 30, 132)).toBeCloseTo(0.75, 12);
    expect(sliderDragX(0.5, -90, 132)).toBe(0);
    expect(sliderDragX(0.5, 900, 132)).toBe(1);
    // A track too narrow to measure never divides by zero.
    expect(sliderDragX(0.5, 3, 0)).toBe(1);
    expect(Number.isFinite(sliderPressX(5, 0, 0, 0.5))).toBe(true);
  });

  test("an offset from a message is finite and within ±1, or the mark", () => {
    expect(sliderOffsetOf(0.25)).toBe(0.25);
    expect(sliderOffsetOf(-3)).toBe(-1);
    expect(sliderOffsetOf(3)).toBe(1);
    for (const v of [undefined, null, "0.5", Number.NaN, Infinity, -Infinity, {}, [0.5], true]) expect(sliderOffsetOf(v)).toBe(0);
  });

  test("a glide lands exactly, never runs faster than the track in half a second, and a step settles in 70 ms", () => {
    expect(SLIDER_SWEEP_S).toBe(0.5);
    for (const fs of [44100, 48000, 96000]) {
      for (const p of sliders) {
        const s = p.slider!, lim = 128 / (SLIDER_SWEEP_S * fs);
        for (const [from, to] of [[-1, 1], [1, -1], [1, 0], [-1, 0], [0, 0.4]]) {
          let v = from, chunks = 0;
          while (v !== to && chunks < 1e4) {
            const next = glideSlider(s, v, to, 128, fs);
            const dx = sliderX(s, next) - sliderX(s, v);
            expect(Math.sign(dx)).toBe(Math.sign(sliderX(s, to) - sliderX(s, from)));
            expect(Math.abs(dx)).toBeLessThanOrEqual(lim + SLIDER_SNAP);
            v = next;
            chunks++;
          }
          expect(v).toBe(to);
          expect((chunks * 128) / fs).toBeLessThanOrEqual(0.6);
        }
        const step = sliderStep(s, 0, 1);
        let v = 0, chunks = 0;
        for (; v !== step && chunks < 1e4; chunks++) v = glideSlider(s, v, step, 128, fs);
        expect((chunks * 128) / fs).toBeLessThanOrEqual(0.07);
      }
    }
    measured.glide = Object.fromEntries([44100, 48000, 96000].map(fs => {
      const s = sp("highpass"), time = (from: number, to: number) => {
        let v = from, chunks = 0;
        for (; v !== to; chunks++) v = glideSlider(s, v, to, 128, fs);
        return Math.round((chunks * 128000) / fs);
      };
      return [fs, { stepMs: time(0, sliderStep(s, 0, 1)), endToEndMs: time(-1, 1), endToMarkMs: [time(-1, 0), time(1, 0)] }];
    }));
  });

  test("the value reads in the effect's own unit", () => {
    const full = (id: string) => [-1, 0, 1].map(s => sliderText(sp(id), s).full);
    const short = (id: string) => [-1, 0, 1].map(s => sliderText(sp(id), s).short);
    expect(full("lowpass")).toEqual(["0 dB", "+12 dB", "+15 dB"]);
    expect(full("highpass")).toEqual(["0 dB", "+10 dB", "+15 dB"]);
    expect(full("auto-filter")).toEqual(["0 dB", "+8 dB", "+15 dB"]);
    expect(full("bandpass")).toEqual(["0.2 οκτάβες", "0.6 οκτάβες", "1.9 οκτάβες"]);
    expect(full("noise-sweep")).toEqual(["0.2 οκτάβες", "0.9 οκτάβες", "2.5 οκτάβες"]);
    expect(full("bit-crusher")).toEqual(["ως 12 kHz", "ως 1.5 kHz", "ως 0.8 kHz"]);
    expect(full("lofi")).toEqual(["ως 8 kHz", "ως 3.5 kHz", "ως 1.5 kHz"]);
    expect(full("noise-layer")).toEqual(["10 ms", "40 ms", "300 ms"]);
    for (const id of ["gate", "simple-gate", "grinder"]) expect(full(id)).toEqual(["15% ανοιχτό", "50% ανοιχτό", "85% ανοιχτό"]);
    expect(full("echo")).toEqual(["1 kHz", "9 kHz", "12 kHz"]);
    expect(full("ping-pong-delay")).toEqual(["1 kHz", "7 kHz", "12 kHz"]);
    expect(full("dub-echo")).toEqual(["1 kHz", "2.5 kHz", "12 kHz"]);
    expect(full("tape-echo")).toEqual(["1 kHz", "4.5 kHz", "12 kHz"]);
    expect(full("reverb")).toEqual(["0% φωτεινό", "61% φωτεινό", "100% φωτεινό"]);
    expect(full("complex-reverb")).toEqual(["0% φωτεινό", "72% φωτεινό", "100% φωτεινό"]);
    // The pill is the short form: no «ως», «οκτ.», a bare percentage.
    expect(short("bandpass")).toEqual(["0.2 οκτ.", "0.6 οκτ.", "1.9 οκτ."]);
    expect(short("bit-crusher")).toEqual(["12 kHz", "1.5 kHz", "0.8 kHz"]);
    expect(short("grinder")).toEqual(["15%", "50%", "85%"]);
    expect(short("reverb")).toEqual(["0%", "61%", "100%"]);
    expect(short("lowpass")).toEqual(full("lowpass"));
    expect(short("noise-layer")).toEqual(full("noise-layer"));
    for (const p of sliders) for (const s of [-1, -0.37, 0, 0.5, 1]) expect(sliderText(p.slider!, s).short.length).toBeLessThanOrEqual(8);
  });

  test("the name under the slider is in capitals without accents", () => {
    expect(["Αιχμή", "Εύρος", "Κατέβασμα", "Θάμπωμα", "Ουρά", "Άνοιγμα", "Χρώμα"].map(sliderLabel))
      .toEqual(["ΑΙΧΜΗ", "ΕΥΡΟΣ", "ΚΑΤΕΒΑΣΜΑ", "ΘΑΜΠΩΜΑ", "ΟΥΡΑ", "ΑΝΟΙΓΜΑ", "ΧΡΩΜΑ"]);
    expect([...new Set(sliders.map(p => sliderLabel(p.slider!.name)))].sort())
      .toEqual(["ΑΙΧΜΗ", "ΑΝΟΙΓΜΑ", "ΕΥΡΟΣ", "ΘΑΜΠΩΜΑ", "ΚΑΤΕΒΑΣΜΑ", "ΟΥΡΑ", "ΧΡΩΜΑ"]);
  });

  test("band width, peak and noise level formulas", () => {
    expect(qOfOctaves(0.2)).toBeCloseTo(7.2077, 4);
    expect(qOfOctaves(1.9)).toBeCloseTo(0.70709, 4);
    expect(qOfOctaves(2.5)).toBeCloseTo(0.51073, 4);
    for (const n of [0.2, 0.57, 0.95, 1.9, 2.5]) expect(octavesOfQ(qOfOctaves(n))).toBeCloseTo(n, 12);
    expect(octavesOfQ(2.5)).toBeCloseTo(0.5733, 4);
    expect(octavesOfQ(1.5)).toBeCloseTo(0.9448, 4);
    expect(peakDb(0.7)).toBe(0);
    expect(peakDb(Math.SQRT1_2)).toBe(0);
    expect(peakDb(3)).toBeCloseTo(9.66, 2);
    expect(peakDb(4)).toBeCloseTo(12.11, 2);
    expect(peakDb(5.6)).toBeCloseTo(15.0, 1);
    for (const hz of [200, 1549, 12000, 30000]) for (const fs of [44100, 48000, 96000]) expect(bpNoiseLevel(1.5, 1.5, hz, fs)).toBe(1);
    // Low in the band a wide filter passes more noise, so its level comes down, and a narrow one's goes up.
    expect(bpNoiseLevel(0.51, 1.5, 300, 48000)).toBeLessThan(0.62);
    expect(bpNoiseLevel(7.2, 1.5, 300, 48000)).toBeGreaterThan(2.1);
  });
});

describe("what each slider moves (48 kHz)", () => {
  const fs = 48000, fpb = fpbOf(fs);
  const ENDS = [-1, -0.5, 0, 0.5, 1];

  test("«Αιχμή» on Lowpass and Highpass: the gain at the cutoff is the Q the sweep has reached; the pass band stays", () => {
    const out: Record<string, unknown> = {};
    for (const [id, hzOf, pass] of [
      ["lowpass", (a: number) => 20000 * (150 / 20000) ** a, 1 / 8],
      ["highpass", (a: number) => 20 * (2500 / 20) ** a, 8],
    ] as const) {
      for (const a of [0.5, 1]) {
        for (const s of ENDS) {
          const q = 0.7 + (sliderValue(sp(id), s) - 0.7) * a, fc = hzOf(a);
          const at = sineGain(fs, id, { a, s }, fc), flat = sineGain(fs, id, { a, s }, fc * pass);
          expect({ id, a, s, off: Math.abs(at - dB(q)) <= 0.05 }).toEqual({ id, a, s, off: true });
          expect({ id, a, s, pass: Math.abs(flat) <= 0.25 }).toEqual({ id, a, s, pass: true });
          if (Math.abs(s) === 1 || s === 0) out[`${id} a=${a} s=${s}`] = { cutoffDb: +at.toFixed(2), wantDb: +dB(q).toFixed(2), passDb: +flat.toFixed(2) };
        }
      }
    }
    measured.peak = out;
  });

  test("«Αιχμή» on Auto Filter: the swept filter's Q, with the cutoff's sweep as it was", () => {
    // White box: the moving filter is retargeted every 16 frames, so its response is read where the LFO is at its top.
    for (const s of [-1, 0, 1]) {
      const { engine } = play(fs, "auto-filter", { a: 1, s }, sine(fs, 440, onQ(0.5 * fs), 0.05));
      const f = voiceOf(engine).filters[0] as Svf;
      // Whatever the LFO's phase, the gain at the filter's own cutoff is its Q.
      const hz = 2 ** (f as unknown as { target: number }).target;
      f.respond(hz);
      expect(dB(Math.hypot(f.re, f.im))).toBeCloseTo(dB(sliderValue(sp("auto-filter"), s)), 6);
      expect(hz).toBeGreaterThanOrEqual(400 - 1e-6);
      expect(hz).toBeLessThanOrEqual(12000 + 1e-6);
    }
    // The same cutoff at every slider position, sample for sample of the LFO.
    const hzAt = (s: number) => {
      const { engine } = play(fs, "auto-filter", { a: 1, s }, sine(fs, 440, onQ(0.5 * fs), 0.05));
      return (voiceOf(engine).filters[0] as unknown as { target: number }).target;
    };
    expect(hzAt(1)).toBe(hzAt(0));
    expect(hzAt(-1)).toBe(hzAt(0));
  });

  test("«Εύρος» on Bandpass: the −3 dB points are that many octaves apart, the centre stays at 0 dB", () => {
    const a = 0.5, f0 = 150 * (6000 / 150) ** a, out: Record<string, unknown> = {};
    for (const s of ENDS) {
      const n = octavesOfQ(sliderValue(sp("bandpass"), s));
      const centre = sineGain(fs, "bandpass", { a, s }, f0);
      const lo = sineGain(fs, "bandpass", { a, s }, f0 * 2 ** (-n / 2)), hi = sineGain(fs, "bandpass", { a, s }, f0 * 2 ** (n / 2));
      expect({ s, centre: Math.abs(centre) <= 0.05 }).toEqual({ s, centre: true });
      expect({ s, lo: Math.abs(lo + 3.01) <= 0.1, hi: Math.abs(hi + 3.01) <= 0.1 }).toEqual({ s, lo: true, hi: true });
      out[`s=${s}`] = { octaves: +n.toFixed(3), centreDb: +centre.toFixed(3), edgesDb: [+lo.toFixed(2), +hi.toFixed(2)] };
    }
    measured.bandpass = out;
  });

  test("«Εύρος» on Noise Sweep: the band's width moves and the noise stays as loud (±1 dB), at 44.1 and 48 kHz", () => {
    const out: Record<string, unknown> = {};
    for (const rate of [44100, 48000]) {
      const silence = new Float32Array(onQ(6 * rate));
      const level = (a: number, s: number) => rms(play(rate, "noise-sweep", { a, s }, silence).l, rate, silence.length);
      for (const a of [0.3, 0.5, 0.7, 1]) {
        const mark = level(a, 0);
        expect(mark).toBeGreaterThan(0.005);
        for (const s of [-1, -0.5, 0.5, 1]) {
          const off = dB(level(a, s) / mark);
          expect({ rate, a, s, ok: Math.abs(off) <= 1 }).toEqual({ rate, a, s, ok: true });
          out[`${rate} a=${a} s=${s}`] = +off.toFixed(2);
        }
      }
    }
    measured.noiseSweepLevelDb = out;
    // White box: the noise's own filter is `octaves` wide, read at its (pre-warped) −3 dB points.
    for (const s of [-1, 0, 1]) {
      const { engine } = play(fs, "noise-sweep", { a: 0.5, s }, new Float32Array(onQ(0.3 * fs)));
      const f = voiceOf(engine).gens[0].filters[0] as Svf;
      const f0 = 200 * (12000 / 200) ** 0.5, n = octavesOfQ(sliderValue(sp("noise-sweep"), s)), g0 = Math.tan((Math.PI * f0) / fs);
      for (const side of [-1, 1]) {
        f.respond((fs / Math.PI) * Math.atan(g0 * 2 ** ((side * n) / 2)));
        expect(Math.abs(dB(Math.hypot(f.re, f.im)) + 3.01)).toBeLessThanOrEqual(0.05);
      }
      f.respond(f0);
      expect(Math.abs(dB(Math.hypot(f.re, f.im)))).toBeLessThanOrEqual(0.001);
    }
  });

  test("«Κατέβασμα» on Bit Crusher: where the rate's fall ends; the bits and the post low-pass's ratio stay", () => {
    const out: Record<string, unknown> = {};
    for (const a of [0.5, 1]) {
      for (const s of [-1, 0, 1]) {
        const { engine } = play(fs, "bit-crusher", { a, s }, sine(fs, 440, onQ(0.5 * fs), 0.3));
        const c = voiceOf(engine).crusher, v = sliderValue(sp("bit-crusher"), s);
        expect(c.rateHz / (48000 * (v / 48000) ** a)).toBeCloseTo(1, 9);
        expect(c.bits).toBeCloseTo(16 + (3 - 16) * a, 9);
        expect(c.postLp).toBe(0.45);
        out[`a=${a} s=${s}`] = Math.round(c.rateHz);
      }
    }
    measured.bitCrusherRateHz = out;
  });

  test("«Θάμπωμα» on LoFi: where the low-pass ends; the high-pass and the crusher stay", () => {
    const out: Record<string, unknown> = {};
    for (const a of [0.5, 1]) {
      for (const s of [-1, 0, 1]) {
        const { engine } = play(fs, "lofi", { a, s }, sine(fs, 440, onQ(0.5 * fs), 0.3));
        const voice = voiceOf(engine), [lp, hp] = voice.filters as Svf[], v = sliderValue(sp("lofi"), s);
        const corner = 12000 * (v / 12000) ** a;
        lp.respond(corner);
        expect(Math.abs(dB(Math.hypot(lp.re, lp.im)) + 3.0103)).toBeLessThanOrEqual(0.001);
        hp.respond(20 + (250 - 20) * a);
        expect(Math.abs(dB(Math.hypot(hp.re, hp.im)) + 3.0103)).toBeLessThanOrEqual(0.001);
        expect(voice.crusher.bits).toBeCloseTo(12 + (6 - 12) * a, 9);
        expect(voice.crusher.rateHz / (16000 * (4000 / 16000) ** a)).toBeCloseTo(1, 9);
        expect(voice.crusher.postLp).toBe(0);
        out[`a=${a} s=${s}`] = Math.round(corner);
      }
    }
    measured.lofiCornerHz = out;
  });

  test("«Ουρά» on Noise Layer: the noise's fall time after a hit, within ±10 %", () => {
    const out: Record<string, unknown> = {};
    for (const s of [-1, 0, 1]) {
      const tau = (sliderValue(sp("noise-layer"), s) * fs) / 1000;
      const hit = Math.round(0.005 * fs), gap = Math.round(6 * tau + 0.02 * fs), hits = 30, lead = onQ(0.1 * fs);
      const x = new Float32Array(onQ(lead + hits * (hit + gap) + 128));
      for (let k = 0; k < hits; k++) x.fill(0.5, lead + k * (hit + gap), lead + k * (hit + gap) + hit);
      const { l } = play(fs, "noise-layer", { a: 1, s }, x);
      // The energy one fall time on, against the next: e² ahead.
      let early = 0, late = 0;
      for (let k = 0; k < hits; k++) {
        const end = lead + k * (hit + gap) + hit;
        for (let i = Math.round(0.5 * tau); i < Math.round(1.5 * tau); i++) early += l[end + i] ** 2;
        for (let i = Math.round(1.5 * tau); i < Math.round(2.5 * tau); i++) late += l[end + i] ** 2;
      }
      const ms = (2 * tau) / Math.log(early / late) / (fs / 1000);
      expect({ s, ok: Math.abs(ms / sliderValue(sp("noise-layer"), s) - 1) <= 0.1 }).toEqual({ s, ok: true });
      out[`s=${s}`] = +ms.toFixed(1);
    }
    measured.noiseLayerFallMs = out;
  });

  test("«Άνοιγμα» on Gate, Simple Gate and Grinder: the open share of each step; steps still open on their boundary", () => {
    const out: Record<string, unknown> = {};
    for (const id of ["gate", "simple-gate", "grinder"]) {
      const p = presetById(id)!, cycle = (p.beats ? (p.beats.options[p.beats.def] as number) : 0.25) * fpb;
      for (const s of ENDS) {
        const duty = sliderValue(sp(id), s), frames = onQ(20.5 * fpb), x = new Float32Array(frames).fill(0.5);
        const { l } = play(fs, id, { a: 1, s }, x);
        const from = Math.round(4 * fpb), to = Math.round(20 * fpb);
        let sum = 0, worst = 0, opens = 0;
        for (let i = from; i < to; i++) {
          sum += l[i];
          if (l[i - 1] <= 0.25 && l[i] > 0.25) {
            worst = Math.max(worst, Math.abs(i - Math.round(i / cycle) * cycle));
            opens++;
          }
        }
        const share = sum / (to - from) / 0.5;
        expect({ id, s, share: Math.abs(share - duty) <= 0.01 }).toEqual({ id, s, share: true });
        expect({ id, s, opens }).toEqual({ id, s, opens: Math.round((to - from) / cycle) });
        expect({ id, s, onBoundary: worst <= 0.001 * fs }).toEqual({ id, s, onBoundary: true });
        if (Math.abs(s) === 1 || s === 0) out[`${id} s=${s}`] = { share: +share.toFixed(3), opensWithinFrames: +worst.toFixed(1) };
      }
    }
    measured.gateOpenShare = out;
  });

  const ctxOf = (p: FxPreset, beatsIndex: number): BlockContext => {
    const bv = p.beats!.options[beatsIndex];
    return { fs, fpb, beats: bv as number, beatsValue: bv, rootPc: 9, keyRate: 1 };
  };
  const quantum: QuantumClock = { beat: 0, beatsPerFrame: 1 / fpb, framesPerBeat: fpb, playing: true, jumped: false };

  test("«Χρώμα» on Echo and Ping-Pong: the first echo stays on its beat at every BEATS choice", () => {
    let worst = 0;
    for (const id of ["echo", "ping-pong-delay"]) {
      const p = presetById(id)!;
      for (let b = 0; b < p.beats!.options.length; b++) {
        const frames = Math.round((p.beats!.options[b] as number) * fpb), at = 2048, len = Math.round(0.02 * fs);
        const x = burst(fs, 1000, 20, 0.01, at, onQ(at + frames + len + 4096));
        const lag = (s: number) => {
          const { l } = play(fs, id, { a: 1, s, beats: b }, x);
          return bestLag(l.map((v, i) => v - x[i]), x, at, len, frames - 24, frames + 24).lag;
        };
        const mark = lag(0);
        for (const s of [-1, 1]) {
          const got = lag(s);
          expect({ id, b, s, onBeat: Math.abs(got - frames) <= 1 }).toEqual({ id, b, s, onBeat: true });
          expect({ id, b, s, asMark: Math.abs(got - mark) <= 0.05 }).toEqual({ id, b, s, asMark: true });
          worst = Math.max(worst, Math.abs(got - mark));
        }
      }
    }
    measured.echoLagShiftFrames = +worst.toFixed(4);
  });

  test("«Χρώμα» on the four echoes: each repeat loses what the loop's low-pass takes at 3 kHz", () => {
    const out: Record<string, unknown> = {};
    for (const id of ["echo", "ping-pong-delay", "dub-echo", "tape-echo"]) {
      const p = presetById(id)!, b = p.beats!.def;
      for (const s of [-1, 0, 1]) {
        // The loop as the engine sets it up for this slider position.
        const fork = forkSlider(p);
        fork.write(sliderValue(p.slider!, s));
        const block = new DelayBlock(fs), FULL = { a: 1, m: 1, rho: 1, t: 1e6 };
        setupDelay(block, fork.work.delay!, FULL, ctxOf(p, b), quantum, true);
        const loss = block.loopMagnitude(3000);
        out[`${id} s=${s}`] = +dB(loss).toFixed(1);
        if (id !== "echo") continue;
        const frames = Math.round(0.75 * fpb), at = onQ(0.3 * fs), len = Math.round(0.02 * fs);
        const x = burst(fs, 3000, 20, 0.01, at, onQ(at + 4 * frames + len + 2048));
        const { l } = play(fs, id, { a: 1, s, beats: b }, x);
        const wet = l.map((v, i) => v - x[i]);
        const e1 = bestLag(wet, x, at, len, frames - 24, frames + 24).value;
        const e2 = bestLag(wet, x, at, len, 2 * frames - 24, 2 * frames + 24).value;
        expect({ s, ok: Math.abs(e2 / e1 / (0.78 * loss) - 1) <= 0.02 }).toEqual({ s, ok: true });
      }
      // Darker to the left, brighter to the right.
      const [dark, mark, bright] = [-1, 0, 1].map(s => out[`${id} s=${s}`] as number);
      expect(dark).toBeLessThan(mark - 3);
      expect(bright).toBeGreaterThanOrEqual(mark);
    }
    measured.echoLoopAt3kHzDb = out;
  });

  test("«Χρώμα» on Reverb and Complex Reverb: the late tail's tilt rises with the slider; the decay time stays", () => {
    const out: Record<string, unknown> = {};
    // The tail a 100 ms tone burst leaves between 1.5 and 3 s, in dB: the plate's level at that frequency.
    const late = (id: string, beats: number, s: number, hz: number) => {
      const x = burst(fs, hz, 100, 0.25, onQ(0.05 * fs), onQ(3.05 * fs));
      const { l, r, engine } = play(fs, id, { a: 1, s, beats }, x);
      const from = Math.round(1.5 * fs), to = Math.round(3 * fs), reverb = voiceOf(engine).reverb;
      return { db: dB(Math.hypot(rms(l, from, to), rms(r, from, to))), decay: [reverb.decayGain(0), reverb.decayGain(1)], t60: reverb.t60 as number };
    };
    for (const id of ["reverb", "complex-reverb"]) {
      const p = presetById(id)!, beats = p.beats!.options.length - 1;
      const rows = ENDS.map(s => {
        const low = late(id, beats, s, 300), high = late(id, beats, s, 4000);
        return { s, low: low.db, tilt: high.db - low.db, decay: low.decay, t60: low.t60 };
      });
      for (let i = 1; i < rows.length; i++) {
        expect({ id, s: rows[i].s, rises: rows[i].tilt > rows[i - 1].tilt }).toEqual({ id, s: rows[i].s, rises: true });
        expect(rows[i].decay).toEqual(rows[0].decay);
        expect(rows[i].t60).toBe(rows[0].t60);
      }
      expect(rows[4].tilt - rows[0].tilt).toBeGreaterThanOrEqual(30);
      const lows = rows.map(r => r.low);
      expect(Math.max(...lows) - Math.min(...lows)).toBeLessThanOrEqual(4);
      out[id] = rows.map(r => ({ s: r.s, tiltDb: +r.tilt.toFixed(1), lowDb: +r.low.toFixed(1) }));
    }
    measured.reverbLateTilt = out;
  });
});

describe("moving a slider", () => {
  test("a jump to either end and back to the mark does not click, at 48 and 96 kHz", () => {
    const out: Record<string, number> = {};
    for (const fs of [48000, 96000]) {
      const fpb = fpbOf(fs), at = (beat: number) => onQ(beat * fpb);
      const x = sine(fs, 440, at(20)), dry = maxD2(x);
      for (const p of sliders) {
        // What the effect does by itself at the mark and at both ends.
        const steady = [-1, 0, 1].map(s => {
          const { l, r } = play(fs, p.id, { a: 1, s }, x.subarray(0, at(8)));
          return Math.max(maxD2(l, at(4), at(8)), maxD2(r, at(4), at(8)));
        });
        const bound = 2 * Math.max(dry, ...steady);
        const { l, r, msgs } = play(fs, p.id, { a: 1 }, x, x, [
          { at: at(4), msg: { t: "slider", value: 1 } },
          { at: at(10), msg: { t: "slider", value: -1 } },
          { at: at(16), msg: { t: "slider", value: 0 } },
        ]);
        const worst = Math.max(maxD2(l, at(2), at(20)), maxD2(r, at(2), at(20)));
        expect({ fs, id: p.id, click: worst > bound }).toEqual({ fs, id: p.id, click: false });
        expect(msgs.some(m => m.t === "fault")).toBe(false);
        out[`${fs} ${p.id}`] = +(worst / bound * 2).toFixed(2);
      }
    }
    measured.moveVsSteadyD2 = out;
  }, 120000);

  test("a fast «Άνοιγμα» move on a long gate step does not click: Home and a return from the right end", () => {
    // A long step moves its closing edge slowly, so a duty gliding toward it at full speed used to squeeze the edge
    // into the gate's slew limit (a straight 1 ms ramp with a corner). Several move times, so one lands on an edge.
    const out: Record<string, number> = {};
    const cases = [
      { id: "simple-gate", beats: 2, bpms: [118, 128, 145] }, // 1 beat
      { id: "gate", beats: 3, bpms: [118] }, // 1/2 beat
    ];
    for (const fs of [44100, 48000, 96000]) for (const c of cases) for (const bpm of c.bpms) {
      const fpb = fpbOf(fs, bpm), at = (beat: number) => onQ(beat * fpb), span = Math.round(0.7 * fs);
      const x = sine(fs, 440, at(8), 0.4), dry = maxD2(x), o = { a: 1, beats: c.beats, bpm };
      const steady = [-1, 0, 1].map(s => maxD2(play(fs, c.id, { ...o, s }, x).l, at(2), at(8)));
      const bound = 2 * Math.max(dry, ...steady);
      let worst = 0;
      for (const [from, to] of [[0, -1], [1, 0]]) for (let k = 0; k < 7; k++) {
        const t = at(4 + k / 7);
        const { l, r } = play(fs, c.id, { ...o, s: from }, x, x, [{ at: t, msg: { t: "slider", value: to } }]);
        worst = Math.max(worst, maxD2(l, t, t + span), maxD2(r, t, t + span));
      }
      expect({ fs, id: c.id, bpm, click: worst > bound }).toEqual({ fs, id: c.id, bpm, click: false });
      out[`${fs} ${c.id} ${bpm}`] = +(worst / bound * 2).toFixed(2);
    }
    measured.fastOpeningMoveVsSteadyD2 = out;
  }, 120000);

  test("after a move back to the mark the effect plays the preset itself again", () => {
    const fs = 48000, x = pink(onQ(3 * fs), 31);
    for (const p of sliders) {
      const moved = play(fs, p.id, { a: 1 }, x, x, [
        { at: onQ(0.5 * fs), msg: { t: "slider", value: p.slider!.place === "stepper" ? 1 : -1 } },
        { at: onQ(1 * fs), msg: { t: "slider", value: 0 } },
      ]);
      const voice = voiceOf(moved.engine) as { s: number; sTarget: number };
      expect({ id: p.id, s: voice.s, target: voice.sTarget }).toEqual({ id: p.id, s: 0, target: 0 });
    }
  });

  test("a new voice starts on its slider's position, without a glide", () => {
    const fs = 48000, x = sine(fs, 150, onQ(1.2 * fs), 0.05);
    // Lowpass at full WET: the gain at 150 Hz is the Q at the slider's end from the first settled frames on.
    const a = play(fs, "lowpass", { a: 1, s: 1 }, x);
    expect((voiceOf(a.engine) as { s: number }).s).toBe(1);
    // The same position reached by a move sounds the same once the glide has landed.
    const b = play(fs, "lowpass", { a: 1 }, x, x, [{ at: 0, msg: { t: "slider", value: 1 } }]);
    const from = onQ(1 * fs);
    expect(rms(a.l, from) / rms(b.l, from)).toBeCloseTo(1, 4);
  });
});

describe("voices and their sliders", () => {
  type Slot = { state: number; preset: { id: string } | null; s: number; sTarget: number };
  const slots = (engine: unknown) => (engine as { voices: Slot[] }).voices;

  test("a switch leaves the old voice on its own offset; the new one starts on its preset's and takes the moves", () => {
    const fs = 48000, x = pink(onQ(0.65 * fs), 33);
    const { engine } = play(fs, "lowpass", { a: 1, s: 1 }, x, x, [
      { at: onQ(0.5 * fs), msg: { t: "preset", id: "highpass", beats: 0 } },
      { at: onQ(0.6 * fs), msg: { t: "slider", value: -0.5 } },
    ]);
    const active = slots(engine).find(v => v.state === 1)!, ringing = slots(engine).find(v => v.state === 2)!;
    expect([ringing.preset!.id, ringing.s, ringing.sTarget]).toEqual(["lowpass", 1, 1]);
    expect([active.preset!.id, active.sTarget]).toEqual(["highpass", -0.5]);
    expect(active.s).toBeLessThan(0);
    expect(active.s).toBeGreaterThanOrEqual(-0.5);
  });

  test("an offset set while the effect is off is the one the next engage starts on", () => {
    const fs = 48000, x = pink(onQ(0.3 * fs), 34);
    const { engine } = render(FxRackEngine, createSlicer, fs, x, x, [
      { at: 0, msg: straightClock(fs) },
      { at: 0, msg: TRACK },
      { at: 0, msg: { t: "preset", id: "bandpass", beats: 0 }, amount: 1 },
      { at: 0, msg: { t: "slider", value: 0.75 } },
      { at: onQ(0.1 * fs), msg: { t: "engage", lag: 0 } },
    ]);
    expect([voiceOf(engine).s, voiceOf(engine).sTarget]).toEqual([0.75, 0.75]);
    // A preset message without a slider puts the next engage back on the mark.
    const back = render(FxRackEngine, createSlicer, fs, x, x, [
      { at: 0, msg: straightClock(fs) },
      { at: 0, msg: TRACK },
      { at: 0, msg: { t: "preset", id: "bandpass", beats: 0, slider: 0.75 }, amount: 1 },
      { at: 0, msg: { t: "preset", id: "bandpass", beats: 0 } },
      { at: onQ(0.1 * fs), msg: { t: "engage", lag: 0 } },
    ]);
    expect([voiceOf(back.engine).s, voiceOf(back.engine).sTarget]).toEqual([0, 0]);
    // Rubbish in a message is the mark; out of range is the end.
    for (const [value, want] of [["x", 0], [Number.NaN, 0], [9, 1], [-9, -1]] as const) {
      const r = render(FxRackEngine, createSlicer, fs, x, x, [
        { at: 0, msg: straightClock(fs) },
        { at: 0, msg: { t: "preset", id: "bandpass", beats: 0, slider: value }, amount: 1 },
        { at: 0, msg: { t: "engage", lag: 0 } },
      ]);
      expect(voiceOf(r.engine).s).toBe(want);
    }
  });
});

describe("levels with a slider at an end", () => {
  test("on pink noise at full WET, output RMS ≤ +3 dB over dry and the clip acts on < 1 % of samples", () => {
    const fs = 48000, x = pink(fs * 6, 7, 0.1), out: Record<string, number> = {};
    for (const p of sliders) {
      if (p.gens) continue;
      for (const s of [-1, 1]) {
        const { l, r, clipped } = play(fs, p.id, { a: 1, s }, x);
        const gain = dB((rms(l, fs) + rms(r, fs)) / (2 * rms(x, fs)));
        expect({ id: p.id, s, over: gain > 3 }).toEqual({ id: p.id, s, over: false });
        expect({ id: p.id, s, clip: clipped / x.length >= 0.01 }).toEqual({ id: p.id, s, clip: false });
        out[`${p.id} s=${s}`] = +gain.toFixed(2);
      }
    }
    expect(Object.keys(out)).toHaveLength(30);
    measured.pinkOverDryDb = out;
  });

  test("hot input (peak 4) never trips the fault guard with the resonance at its top or the band at its narrowest", () => {
    const fs = 48000, out: Record<string, number> = {};
    for (const [id, s] of [["lowpass", 1], ["highpass", 1], ["auto-filter", 1], ["bandpass", -1], ["noise-sweep", -1]] as const) {
      // 220 Hz, and a sine right on the cutoff the filter ends on, where the resonance does the most.
      for (const hz of [220, id === "lowpass" ? 150 : id === "highpass" ? 2500 : 6000]) {
        const { msgs, prePeak } = play(fs, id, { a: 1, s }, sine(fs, hz, fs, 4));
        expect({ id, hz, fault: msgs.some(m => m.t === "fault") }).toEqual({ id, hz, fault: false });
        expect(prePeak).toBeLessThan(16);
        out[`${id} ${hz} Hz`] = +prePeak.toFixed(1);
      }
    }
    measured.hotPrePeak = out;
  });
});
