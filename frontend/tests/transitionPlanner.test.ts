import { describe, expect, test } from "bun:test";
import { barSeconds, beatPosition, timeAfterBars, type BeatGrid } from "../src/lib/beatGrid";
import { offPhrase } from "../src/lib/transitions/flags";
import { planTransition, resolveAnchors, tempoMatchRate, type LaneInput } from "../src/lib/transitions/planner";
import { bassEntryS, swapBar } from "../src/lib/transitions/structurePlacement";
import type { TransitionParams } from "../src/lib/transitions/types";
import type { TrackCue } from "../src/lib/types";

/** Straight grid, bar = 4 beats; 120 BPM → 2 s bars. */
const straight = (bpm = 120, anchor = 0, estimated = false): BeatGrid => ({ kind: "straight", anchor, period: 60 / bpm, estimated, overridden: false });
const cue = (kind: TrackCue["kind"], s: number, id = Math.round(s * 1000)) => ({ id, track_id: 1, kind, position_ms: s * 1000, label: null, created_at: "", updated_at: "" }) as TrackCue;
const lane = (o: Partial<LaneInput> = {}): LaneInput => ({ trackId: 1, grid: straight(), duration: 200, cues: [], rate: 1, onEngine: true, ...o });
const params = (o: Partial<TransitionParams> = {}): TransitionParams => ({
  preset: "blend", bars: 8, volume_curve: "overlap", eq_curve: "three_band", filter_curve: "none", loop_beats: null,
  out_anchor_s: null, in_anchor_s: null, tempo_match: true, ...o,
});

describe("tempoMatchRate: the incoming deck's rate, octave-folded", () => {
  test("values", () => {
    expect(tempoMatchRate(140, 1, 147)!).toBeCloseTo(0.9524, 4);
    expect(tempoMatchRate(80, 1, 160)).toBe(1);
    expect(tempoMatchRate(98, 1, 160)).toBeNull();
    expect(tempoMatchRate(140, 1.05, 140)!).toBeCloseTo(1.05, 9);
    expect(tempoMatchRate(140, 1, 120)).toBeNull();
    expect(tempoMatchRate(120, 1, 140)!).toBeCloseTo(0.8571, 4);
  });
  test("upper and lower boundaries", () => {
    expect(tempoMatchRate(140, 1, 121)).not.toBeNull();
    expect(tempoMatchRate(140, 1, 120.5)).toBeNull();
    expect(tempoMatchRate(117.7, 1, 140)).not.toBeNull();
    expect(tempoMatchRate(117.5, 1, 140)).toBeNull();
  });
  test("bad input is null", () => {
    expect(tempoMatchRate(0, 1, 120)).toBeNull();
    expect(tempoMatchRate(120, 1, Number.NaN)).toBeNull();
  });
});

describe("resolveAnchors", () => {
  test("the last exit cue after the midpoint wins; an early one is ignored", () => {
    const out = lane({ cues: [cue("exit", 60), cue("exit", 150.2), cue("exit", 170.1), cue("entry", 5)] });
    const r = resolveAnchors(out, lane(), params());
    expect(r.outStartS).toBe(170);
    expect(r.reasons).toContain("exit_cue");
  });
  test("only an early exit cue → the default anchor (duration − window − 1 bar, snapped down)", () => {
    const r = resolveAnchors(lane({ cues: [cue("exit", 60)] }), lane(), params());
    expect(r.outStartS).toBe(182);
    expect(r.bars).toBe(8);
    expect(r.reasons).not.toContain("exit_cue");
  });
  test("the default anchor snaps down to a bar line and the window fits", () => {
    // 199.3 s: 199.3 − 18 = 181.3 → 180; 180 + 16 = 196 ≤ 199.3.
    const r = resolveAnchors(lane({ duration: 199.3 }), lane(), params());
    expect(r.outStartS).toBe(180);
    expect(timeAfterBars(straight(), r.outStartS, r.bars)).toBeLessThanOrEqual(199.3);
  });
  test("first entry cue, snapped to the incoming grid", () => {
    const r = resolveAnchors(lane(), lane({ cues: [cue("entry", 30), cue("entry", 8.1), cue("exit", 2)] }), params());
    expect(r.inStartS).toBe(8);
    expect(r.reasons).toContain("entry_cue");
  });
  test("no entry cue → the first downbeat at or after 0", () => {
    const r = resolveAnchors(lane(), lane({ grid: straight(120, 1.3) }), params());
    expect(r.inStartS).toBeCloseTo(1.3, 9);
    expect(r.reasons).not.toContain("entry_cue");
  });
  test("grid_estimated when either grid is an estimate", () => {
    expect(resolveAnchors(lane(), lane({ grid: straight(120, 0, true) }), params()).reasons).toContain("grid_estimated");
    expect(resolveAnchors(lane(), lane(), params()).reasons).not.toContain("grid_estimated");
  });
  test("the user's saved anchors are kept as they are", () => {
    const r = resolveAnchors(lane({ cues: [cue("exit", 170)] }), lane({ cues: [cue("entry", 8)] }), params({ out_anchor_s: 150, in_anchor_s: 12.25 }));
    expect(r.outStartS).toBe(150);
    expect(r.inStartS).toBe(12.25);
    expect(r.reasons).not.toContain("exit_cue");
  });
});

describe("planTransition: bounds in source time", () => {
  test("a fast outgoing deck: the window is 8 source bars, the audio window is shorter", () => {
    const p = planTransition(lane({ duration: 100, rate: 1.16 }), lane(), params({ tempo_match: false }));
    expect(p.kind).toBe("mix");
    expect(p.bars).toBe(8);
    expect(p.outEndS - p.outStartS).toBeCloseTo(16, 9);
    expect(p.outEndS).toBeLessThanOrEqual(100);
    expect(p.windowAudioS).toBeCloseTo(16 / 1.16, 9);
    expect(p.inEndS).toBeCloseTo(p.inStartS + p.windowAudioS, 9);
  });
  test("an exit cue too close to the end halves the bars instead of running past the end", () => {
    const p = planTransition(lane({ duration: 100, cues: [cue("exit", 90)] }), lane(), params());
    expect(p.outStartS).toBe(90);
    expect(p.bars).toBe(4);
    expect(p.outEndS).toBeLessThanOrEqual(100);
  });
  test("the incoming bound halves 8 → 4, and a track too short for 1 bar is a cut", () => {
    const four = planTransition(lane(), lane({ duration: 10 }), params());
    expect(four.kind).toBe("mix");
    expect(four.bars).toBe(4);
    expect(four.inEndS).toBeLessThanOrEqual(10);
    const none = planTransition(lane(), lane({ duration: 1 }), params());
    expect(none.kind).toBe("cut");
    expect(none.reasons).toContain("no_room");
  });
  test("the incoming bound uses rateIn: a faster incoming deck consumes more source", () => {
    // 140 → 147: rateIn 0.9524 < 1, so 16 s of audio consume 15.24 s of source.
    const p = planTransition(lane({ grid: straight(140) }), lane({ grid: straight(147), duration: 300 }), params());
    expect(p.rateIn!).toBeCloseTo(0.9524, 4);
    expect(p.inEndS - p.inStartS).toBeCloseTo(p.windowAudioS * p.rateIn!, 9);
  });
  test("tempo match off near the incoming end never consumes past it", () => {
    const p = planTransition(lane(), lane({ duration: 100 }), params({ tempo_match: false, in_anchor_s: 99 }));
    // 16 → 115, 8 → 107, 4 → 103, 2 → 101: nothing fits.
    expect(p.kind).toBe("cut");
    expect(p.reasons).toContain("no_room");
  });
  test("an irregular list grid counts bars with timeAfterBars", () => {
    const times = Array.from({ length: 400 }, (_, i) => i * 0.5 + (i % 3 === 0 ? 0.02 : 0) + (i > 200 ? (i - 200) * 0.004 : 0));
    const grid: BeatGrid = { kind: "list", times, downIndex: 2, estimated: false, overridden: false };
    const p = planTransition(lane({ grid, duration: 260 }), lane(), params({ tempo_match: false }));
    expect(p.kind).toBe("mix");
    expect(p.outEndS).toBeCloseTo(timeAfterBars(grid, p.outStartS, p.bars), 9);
    expect(p.outEndS).toBeLessThanOrEqual(260);
  });
});

describe("planTransition: cut plans", () => {
  test("missing grid → cut at the end, entry cue or 0", () => {
    const withEntry = planTransition(lane({ grid: null }), lane({ cues: [cue("entry", 7.3)] }), params());
    expect(withEntry).toMatchObject({ kind: "cut", outStartS: 200, outEndS: 200, inStartS: 7.3, windowAudioS: 0, rateIn: null, curves: null, loop: null });
    expect(withEntry.reasons).toContain("no_grid");
    expect(planTransition(lane(), lane({ grid: null }), params()).inStartS).toBe(0);
  });
  test("preset none is a cut", () => {
    const p = planTransition(lane(), lane(), params({ preset: "none", bars: 0 }));
    expect(p.kind).toBe("cut");
    expect(p.outStartS).toBe(p.outEndS);
    expect(p.windowAudioS).toBe(0);
  });
  test("an element deck on either side is a cut", () => {
    expect(planTransition(lane({ onEngine: false }), lane(), params()).kind).toBe("cut");
    expect(planTransition(lane(), lane({ onEngine: false }), params()).kind).toBe("cut");
  });
});

describe("planTransition: mix details", () => {
  test("loop region at the window start, loop_beats long", () => {
    const p = planTransition(lane(), lane(), params({ loop_beats: 4 }));
    expect(p.loop).toEqual({ start: p.outStartS, end: p.outStartS + 2 });
    expect(planTransition(lane(), lane(), params()).loop).toBeNull();
  });
  test("curves: n = max(64, round(windowAudioS·30))", () => {
    expect(planTransition(lane(), lane(), params()).curves!.n).toBe(480);
    const one = planTransition(lane(), lane(), params({ bars: 1 }));
    expect(one.curves!.n).toBe(64);
    expect(one.curves!.out.volume).toBeInstanceOf(Float32Array);
    expect(one.rampBackBars).toBe(8);
  });
  test("rateIn comes from the grid periods at the anchors, times the outgoing rate", () => {
    const p = planTransition(lane({ grid: straight(140), rate: 1.02 }), lane({ grid: straight(147), duration: 300 }), params());
    expect(p.rateIn!).toBeCloseTo((140 * 1.02) / 147, 9);
    expect(planTransition(lane({ grid: straight(140) }), lane({ grid: straight(147) }), params({ tempo_match: false })).rateIn).toBeNull();
  });
  test("near-octave pairs: 80 → 160 matches at 1.0; 98 → 160 (backend: slam, 1 bar, tempo off) has no rateIn", () => {
    expect(planTransition(lane({ grid: straight(80) }), lane({ grid: straight(160) }), params()).rateIn).toBe(1);
    const slam = planTransition(lane({ grid: straight(98) }), lane({ grid: straight(160) }), params({ preset: "slam", bars: 1, volume_curve: "center_cut", eq_curve: "bass_cut_quick", tempo_match: false }));
    expect(slam).toMatchObject({ kind: "mix", bars: 1, rateIn: null });
  });
  test("tempo match on but out of range → no rateIn, bpm_out_of_range", () => {
    const p = planTransition(lane({ grid: straight(98) }), lane({ grid: straight(160) }), params());
    expect(p.rateIn).toBeNull();
    expect(p.reasons).toContain("bpm_out_of_range");
  });
});

describe("planTransition: timed from the structure", () => {
  /** Sections from [start_s, bass] pairs. */
  const sections = (...parts: [number, boolean][]) => ({ quality: 1, sections: parts.map(([start_s, bass]) => ({ start_s, beats: 64, bass, level: bass ? 1 : 0 })) });
  /** A straight grid with a phrase line every 8 bars from its anchor up to `to`. */
  const phrased = (bpm = 120, to = 200): BeatGrid => ({ ...straight(bpm), phrases: Array.from({ length: Math.floor(to / (1920 / bpm)) + 1 }, (_, i) => i * (1920 / bpm)) });
  /** Outgoing: bass stops at 160 s of 200. Incoming: 16 bars of intro, first bass at 32 s. */
  const outS = (o: Partial<LaneInput> = {}) => lane({ grid: phrased(), structure: sections([0, false], [32, true], [160, false]), ...o });
  const inS = (o: Partial<LaneInput> = {}) => lane({ grid: phrased(), structure: sections([0, false], [32, true], [160, false]), ...o });
  const curves = (eq_curve: TransitionParams["eq_curve"], filter_curve: TransitionParams["filter_curve"] = "none", o: Partial<TransitionParams> = {}) =>
    params({ preset: "custom", eq_curve, filter_curve, ...o });
  /** Seconds of window audio until the incoming deck reaches `bassInS`. */
  const bassAt = (p: { inStartS: number; rateIn: number | null }, bassInS: number) => (bassInS - p.inStartS) / (p.rateIn ?? 1);

  test("both sides: the swap on the phrase line where the bass stops, the first bass on the swap", () => {
    const p = planTransition(outS(), inS(), params());
    expect(p).toMatchObject({ kind: "mix", bars: 8, outStartS: 152, outEndS: 168, inStartS: 24, rateIn: 1 });
    expect(p.reasons).toEqual(["structure_out", "structure_in"]);
  });
  test("no structure on a side (or still loading): that side keeps today's rule", () => {
    const today = planTransition(lane(), lane(), params());
    expect(planTransition(outS({ structure: null }), inS({ structure: null }), params())).toEqual(today);
    expect(planTransition(outS(), inS({ structure: undefined }), params())).toMatchObject({ outStartS: 152, inStartS: 0, reasons: ["structure_out"] });
    expect(planTransition(outS({ structure: null }), inS(), params())).toMatchObject({ outStartS: 182, inStartS: 24, reasons: ["structure_in"] });
  });
  test("a grid without phrase lines (estimated, djay) gives today's plan", () => {
    const bare = { grid: straight() };
    expect(planTransition(outS(bare), inS(bare), params())).toEqual(planTransition(lane(), lane(), params()));
    const est = { grid: straight(120, 0, true) };
    expect(planTransition(outS(est), inS(est), params())).toEqual(planTransition(lane(est), lane(est), params()));
  });
  test("incoming bass from the first beat, past the half or closer than the lead-in: today's start", () => {
    for (const structure of [sections([0, true], [160, false]), sections([0, false], [102, true]), sections([0, false], [6, true])]) {
      const p = planTransition(outS(), inS({ structure }), params());
      expect(p.inStartS).toBe(0);
      expect(p.reasons).toEqual(["structure_out"]);
    }
  });
  test("an intro longer than the lead-in starts k bars before its bass", () => {
    const p = planTransition(outS(), inS({ structure: sections([0, false], [64, true]) }), curves("bass_swap_end"));
    expect(p.inStartS).toBe(48);
  });
  test("outgoing bass that never stops, or stops too close to the end: the latest phrase line that qualifies", () => {
    // Swap on the line at 192 (the window ends with the track); one second shorter and it is the line at 176.
    expect(planTransition(outS({ structure: sections([0, false], [32, true]) }), inS(), params()).outStartS).toBe(184);
    expect(planTransition(outS({ duration: 199, structure: sections([0, false], [32, true]) }), inS(), params()).outStartS).toBe(168);
    expect(planTransition(outS({ duration: 199, structure: sections([0, false], [32, true], [192, false]) }), inS(), params()).outStartS).toBe(168);
  });
  test("no qualifying line (none in the second half): today's default", () => {
    const p = planTransition(outS({ structure: sections([0, false], [32, true], [96, false]) }), inS(), params());
    expect(p.outStartS).toBe(182);
    expect(p.reasons).toEqual(["structure_in"]);
  });
  test("a window start behind the playhead: today's default", () => {
    expect(planTransition(outS({ notBeforeS: 152 }), inS(), params()).outStartS).toBe(152);
    const p = planTransition(outS({ notBeforeS: 153 }), inS(), params());
    expect(p.outStartS).toBe(182);
    expect(p.reasons).toEqual(["structure_in"]);
  });
  test("incoming too short from the structure start: today's in-start at the same bars", () => {
    // Swap at the start: the window would run 14 → 30 of a 28 s track; from 0 it fits.
    const p = planTransition(outS(), inS({ duration: 28, structure: sections([0, false], [14, true]) }), curves("bass_swap_start"));
    expect(p).toMatchObject({ bars: 8, outStartS: 160, inStartS: 0 });
    expect(p.reasons).toEqual(["structure_out"]);
  });
  test("halving recomputes the swap bar and both starts", () => {
    // 8 bars: the lead (4 bars) is longer than the intro and 16 s do not fit in 14. 4 bars: swap 2 bars in.
    const p = planTransition(outS(), inS({ duration: 14, structure: sections([0, false], [6, true]) }), params());
    expect(p).toMatchObject({ bars: 4, outStartS: 156, inStartS: 2 });
    expect(p.reasons).toEqual(["structure_out", "structure_in"]);
  });
  test("no_room and every cut keep today's in-start", () => {
    const short = inS({ duration: 1.5, grid: { ...phrased(), anchor: 0.25 }, structure: sections([0, false], [0.25, true]) });
    const none = planTransition(outS(), short, params());
    expect(none).toEqual(planTransition(lane(), lane({ duration: 1.5, grid: straight(120, 0.25) }), params()));
    expect(none.reasons).toEqual(["no_room"]);
    for (const p of [params({ preset: "none", bars: 0 }), params()]) {
      const o = p.preset === "none" ? {} : { onEngine: false };
      expect(planTransition(outS(o), inS(), p)).toEqual(planTransition(lane(o), lane(), p));
    }
    expect(planTransition(outS({ grid: null }), inS(), params())).toEqual(planTransition(lane({ grid: null }), lane(), params()));
  });
  test("per preset family the incoming bass lands on the swap bar", () => {
    const cases: [TransitionParams, number][] = [
      [curves("bass_swap_center", "lpf_in_lpf_out"), 4], [curves("bass_swap_center"), 4], [curves("three_band"), 4],   // «Κύμα», «Απόηχος», «Ανάμειξη»
      [curves("bass_swap_end", "lpf_in_hpf_out"), 8], [curves("bass_swap_end", "hpf_half_out"), 8],                    // «Άνοδος», «Διάλυση»
      [curves("bass_swap_start", "hpf_in", { bars: 4 }), 4], [curves("bass_swap_center", "hpf_in_hpf_out"), 8],         // «Έκρηξη», «Λιώσιμο»: the window end
      [curves("none", "none", { bars: 4 }), 4], [curves("bass_cut_quick", "none", { bars: 1 }), 1],                    // «Ξεθώριασμα», «Κόψιμο»
      [curves("bass_swap_start"), 0], [curves("fade_out_start"), 0],
    ];
    for (const [p, k] of cases) {
      const plan = planTransition(outS(), inS(), p);
      expect(plan.outStartS).toBe(160 - 2 * k);
      expect(bassAt(plan, 32)).toBeCloseTo((k / plan.bars) * plan.windowAudioS, 9);
      expect(plan.reasons).toEqual(["structure_out", "structure_in"]);
    }
  });
  test("a saved anchor or a cue beats the structure, each side on its own", () => {
    const saved = planTransition(outS(), inS(), params({ out_anchor_s: 150, in_anchor_s: 12.25 }));
    expect(saved).toEqual(planTransition(lane(), lane(), params({ out_anchor_s: 150, in_anchor_s: 12.25 })));
    expect(planTransition(outS(), inS(), params({ out_anchor_s: 150 }))).toMatchObject({ outStartS: 150, inStartS: 24, reasons: ["structure_in"] });
    expect(planTransition(outS(), inS(), params({ in_anchor_s: 12.25 }))).toMatchObject({ outStartS: 152, inStartS: 12.25, reasons: ["structure_out"] });
    const cued = planTransition(outS({ cues: [cue("exit", 170)] }), inS({ cues: [cue("entry", 8)] }), params());
    expect(cued).toMatchObject({ outStartS: 170, inStartS: 8, reasons: ["entry_cue", "exit_cue"] });
  });
  test("tempo match on: the lead is exactly k incoming bars", () => {
    const inn = inS({ grid: phrased(126), structure: sections([0, false], [(16 * 240) / 126, true]) });
    const p = planTransition(outS(), inn, params());
    expect(p.inStartS).toBeCloseTo((12 * 240) / 126, 9);
    expect(bassAt(p, (16 * 240) / 126)).toBeCloseTo(8, 9);
  });
  test("tempo match off or out of range: the bass lands within half an incoming bar of the swap", () => {
    for (const [bpm, o] of [[126, { tempo_match: false }], [160, {}]] as [number, Partial<TransitionParams>][]) {
      const bass = (16 * 240) / bpm;
      const p = planTransition(outS(), inS({ grid: phrased(bpm), structure: sections([0, false], [bass, true]) }), params(o));
      expect(p.rateIn).toBeNull();
      expect(p.reasons).toContain("structure_in");
      expect(Math.abs(bassAt(p, bass) - 8)).toBeLessThanOrEqual(120 / bpm + 1e-9);
    }
  });
  test("a folded 75 → 150 pair", () => {
    const out = lane({ duration: 300, grid: phrased(75, 300), structure: sections([0, false], [51.2, true], [256, false]) });
    const p = planTransition(out, inS({ grid: phrased(150), structure: sections([0, false], [51.2, true]) }), params());
    expect(p.outStartS).toBeCloseTo(243.2, 9);
    expect(p.windowAudioS).toBeCloseTo(25.6, 9);
    expect(p.inStartS).toBeCloseTo(38.4, 9);
    expect(p.rateIn).toBe(1);
  });
  test("list grids, and the round trip: a structure plan's two starts as saved anchors give the same window and rate", () => {
    const times = Array.from({ length: 520 }, (_, i) => i * 0.5 + (i % 3 === 0 ? 0.02 : 0) + (i > 200 ? (i - 200) * 0.004 : 0));
    const grid: BeatGrid = { kind: "list", times, downIndex: 2, estimated: false, overridden: false, phrases: Array.from({ length: 16 }, (_, j) => times[2 + 32 * j]) };
    const out = lane({ grid, duration: 262, rate: 1.03, structure: sections([0, false], [times[66], true], [times[450] + 0.3, false]) });
    const inn = lane({ grid, duration: 262, structure: sections([0, false], [times[162] - 0.2, true]) });
    for (const p of [params(), curves("bass_swap_end"), curves("bass_swap_start")]) {
      const plan = planTransition(out, inn, p);
      const k = p.eq_curve === "three_band" ? 4 : p.eq_curve === "bass_swap_end" ? 8 : 0;
      expect(plan.reasons).toEqual(["structure_out", "structure_in"]);
      expect(plan.outStartS).toBeCloseTo(times[450 - 4 * k], 9);
      expect(plan.inStartS).toBeCloseTo(times[162 - 4 * k], 9);
      const again = planTransition(out, inn, { ...p, out_anchor_s: plan.outStartS, in_anchor_s: plan.inStartS });
      expect({ ...again, reasons: plan.reasons }).toEqual(plan);
      expect(resolveAnchors(out, inn, p)).toEqual({ outStartS: plan.outStartS, inStartS: plan.inStartS, bars: 8, reasons: plan.reasons });
    }
  });

  test("a phrase two beats inside the bars, on either track: the entry lands on the line and nothing is off the phrase", () => {
    const shifted = (bpm: number): BeatGrid => ({ ...phrased(bpm), phrases: phrased(bpm).phrases!.map(t => t + 120 / bpm) });
    const outOf = { bar: outS(), half: outS({ grid: shifted(120), structure: sections([0, false], [33, true], [161, false]) }) };
    const bar126 = 240 / 126;
    const inOf = {
      bar: inS({ grid: phrased(126), structure: sections([0, false], [16 * bar126, true]) }),
      half: inS({ grid: shifted(126), structure: sections([0, false], [16.5 * bar126, true]) }),
    };
    for (const o of ["bar", "half"] as const) for (const i of ["bar", "half"] as const) for (const introBars of [undefined, 16] as const) {
      const out = outOf[o], inn = { ...inOf[i], introBars };
      for (const p of [params(), curves("bass_swap_end")]) {
        const plan = planTransition(out, inn, p);
        const k = swapBar(p.eq_curve, p.filter_curve, plan.bars);
        const line = o === "bar" ? 160 : 161, bass = (i === "bar" ? 16 : 16.5) * bar126;
        expect(timeAfterBars(out.grid!, plan.outStartS, k)).toBeCloseTo(line, 9);
        expect(bassAt(plan, bass)).toBeCloseTo(2 * k, 9);   // the bass is heard exactly on the outgoing line
        expect(plan.reasons).toContain("structure_out");
        expect(plan.reasons).toContain("structure_in");
        if (introBars) expect(plan.reasons).toContain("structure_intro");
        expect(offPhrase({ grid: out.grid, structure: out.structure as never }, { grid: inn.grid, structure: inn.structure as never }, p, plan)).toBe(false);
        // Saved as they are, the two starts give the same window again.
        const again = planTransition(out, inn, { ...p, bars: plan.bars, out_anchor_s: plan.outStartS, in_anchor_s: plan.inStartS });
        expect({ ...again, reasons: plan.reasons }).toEqual(plan);
      }
    }
  });

  /** An intro is counted on the incoming grid, while the swap's elapsed audio follows the outgoing grid. */
  const expectIntro = (out: LaneInput, inn: LaneInput, p: TransitionParams, intro: number) => {
    const plan = planTransition(out, inn, p);
    const bass = bassEntryS(inn.structure!, inn.grid!, inn.duration)!;
    const k = swapBar(p.eq_curve, p.filter_curve, plan.bars);
    expect(plan.kind).toBe("mix");
    expect(plan.reasons).toContain("structure_intro");
    expect(plan.reasons).toContain("structure_in");
    expect(plan.reasons).not.toContain("intro_skipped");
    expect((beatPosition(inn.grid!, bass) - beatPosition(inn.grid!, plan.inStartS)) / 4).toBeCloseTo(intro, 9);
    expect(plan.inStartS).toBeGreaterThanOrEqual(0);
    const swapAudio = (timeAfterBars(out.grid!, plan.outStartS, k) - plan.outStartS) / out.rate;
    expect(Math.abs(bassAt(plan, bass) - swapAudio)).toBeLessThanOrEqual(barSeconds(inn.grid!, bass) / (2 * (plan.rateIn ?? 1)) + 1e-9);
    expect(Math.abs(bassAt(plan, bass) - (k / plan.bars) * plan.windowAudioS)).toBeLessThanOrEqual(barSeconds(inn.grid!, bass) / (2 * (plan.rateIn ?? 1)) + 1e-9);
    expect(resolveAnchors(out, inn, p)).toEqual({ outStartS: plan.outStartS, inStartS: plan.inStartS, bars: plan.bars, reasons: plan.reasons, intro });
    return plan;
  };
  const expectSkipped = (out: LaneInput, inn: LaneInput, p = params()) => {
    const plan = planTransition(out, inn, p);
    const today = planTransition(out, { ...inn, introBars: undefined }, p);
    expect(plan.reasons).toContain("intro_skipped");
    expect({ ...plan, reasons: plan.reasons.filter(r => r !== "intro_skipped") }).toEqual(today);
    expect(resolveAnchors(out, inn, p).intro).toBeUndefined();
  };

  test("a marked incoming track plays its 16-bar intro at the matched tempo, including an octave pair", () => {
    for (const outBpm of [120, 75]) {
      const inBpm = outBpm === 75 ? 150 : 126;
      const bass = 32 * 240 / inBpm;
      const out = outS({ grid: phrased(outBpm, 400), duration: 400, structure: sections([0, false], [32, true], [320, false]) });
      const inn = inS({ grid: phrased(inBpm), structure: sections([0, false], [bass, true]), introBars: 16 });
      const p = curves("bass_swap_end");
      const plan = expectIntro(out, inn, p, 16);
      expect(bassAt(plan, bass)).toBeCloseTo(plan.windowAudioS, 9);
      expect(plan.bars).toBe(outBpm === 75 ? 8 : 16);
    }
  });
  test("a short intro plays whole, and a centre swap asked for 32 incoming bars plays 16", () => {
    const short = inS({ introBars: 16, structure: sections([0, false], [20, true]) });
    expect(expectIntro(outS(), short, params(), 10).bars).toBe(20);
    const long = inS({ introBars: 32, structure: sections([0, false], [64, true]) });
    expect(expectIntro(outS(), long, params(), 16).bars).toBe(32);
  });
  test("a saved outgoing anchor still allows an incoming intro", () => {
    const plan = expectIntro(outS(), inS({ introBars: 16 }), params({ out_anchor_s: 130 }), 16);
    expect(plan.outStartS).toBe(130);
  });
  test("tempo match off with tempos five percent apart still places the intro", () => {
    const bass = 16 * 240 / 126;
    const plan = expectIntro(outS(), inS({ grid: phrased(126), structure: sections([0, false], [bass, true]), introBars: 16 }), params({ tempo_match: false }), 16);
    expect(plan.rateIn).toBeNull();
  });
  test("a list-grid tempo change at the chosen outgoing start uses the final rate and real swap time", () => {
    const times = Array.from({ length: 801 }, (_, i) => i <= 600 ? i * 0.5 : 300 + (i - 600) * 0.49);
    const grid: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false,
      phrases: Array.from({ length: 25 }, (_, i) => times[i * 32]) };
    const out = outS({ grid, duration: 398, structure: sections([0, false], [32, true], [times[640], false]) });
    const plan = expectIntro(out, inS({ introBars: 16 }), curves("bass_swap_end"), 16);
    expect(plan.outStartS).toBe(288);
    // Today's eight-bar anchor is after the change; the chosen intro starts before it, where the match rate is 1.
    expect(plan.rateIn).toBe(1);
  });
  test("a larger tempo change that moves the real swap beyond half an incoming bar skips the intro", () => {
    const times = Array.from({ length: 801 }, (_, i) => i <= 600 ? i * 0.5 : 300 + (i - 600) * 0.4);
    const grid: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false,
      phrases: Array.from({ length: 25 }, (_, i) => times[i * 32]) };
    const out = outS({ grid, duration: 380, structure: sections([0, false], [32, true], [times[640], false]) });
    expectSkipped(out, inS({ introBars: 16 }), curves("bass_swap_end"));
  });
  test("a matching bar-line swap still skips when a later tempo change moves the audible centre swap", () => {
    const times = Array.from({ length: 801 }, (_, i) => i <= 640 ? i * 0.5 : 320 + (i - 640) * 0.25);
    const grid: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false,
      phrases: Array.from({ length: 25 }, (_, i) => times[i * 32]) };
    const out = outS({ grid, duration: 360, structure: sections([0, false], [32, true], [320, false]) });
    // The prospective 32-bar window is 288–336 s: bass and bar 16 at +32 s, but its curves swap at +24 s.
    expect(timeAfterBars(grid, 288, 16) - 288).toBe(32);
    expect((timeAfterBars(grid, 288, 32) - 288) / 2).toBe(24);
    expectSkipped(out, inS({ introBars: 16 }));
  });
  test("unsure or missing quality, no bass, too little intro and start swaps keep today's placement", () => {
    for (const structure of [
      { ...sections([0, false], [32, true]), quality: 0.79 },
      { sections: sections([0, false], [32, true]).sections },
      sections([0, true]), sections([0, false], [6, true]),
    ]) expectSkipped(outS(), inS({ introBars: 16, structure }));
    expectSkipped(outS(), inS({ introBars: 16 }), curves("bass_swap_start"));
  });
  test("silent incoming curves skip, including the cut boundary at an end swap", () => {
    for (const volume_curve of ["lull_drop", "center_cut", "echo_out"] as const) for (const eq_curve of ["three_band", "bass_swap_end"] as const) {
      expectSkipped(outS(), inS({ introBars: 16 }), params({ volume_curve, eq_curve }));
    }
  });
  test("no room for the whole intro, or a start behind the set playhead, falls back without shortening it", () => {
    expectSkipped(outS({ cues: [cue("exit", 190)] }), inS({ introBars: 16 }));
    // At 126 → 120 without matching, the rounded centre-swap window consumes 49.52 s of a 48 s track.
    expectSkipped(outS({ grid: phrased(126) }), inS({ duration: 48, structure: sections([0, false], [24, true]), introBars: 16 }), params({ tempo_match: false }));
    // Both the structure placement and the last-bar fallback for 32 bars start behind this playhead.
    expectSkipped(outS({ notBeforeS: 150 }), inS({ introBars: 16 }));
  });
  test("an entry cue or incoming saved anchor ignores the intro choice without a skip reason", () => {
    for (const [inn, p] of [
      [inS({ introBars: 16, cues: [cue("entry", 8)] }), params()],
      [inS({ introBars: 16 }), params({ in_anchor_s: 10 })],
    ] as [LaneInput, TransitionParams][]) {
      expect(planTransition(outS(), inn, p)).toEqual(planTransition(outS(), { ...inn, introBars: undefined }, p));
      expect(resolveAnchors(outS(), inn, p).intro).toBeUndefined();
    }
    // The preference belongs only to the incoming lane.
    expect(planTransition(outS({ introBars: 16 }), inS(), params())).toEqual(planTransition(outS(), inS(), params()));
  });
  test("cut and unavailable-engine windows ignore the intro even through resolveAnchors", () => {
    for (const [out, inn, p] of [
      [outS(), inS({ introBars: 16 }), params({ preset: "none", bars: 0 })],
      [outS({ onEngine: false }), inS({ introBars: 16 }), params()],
      [outS(), inS({ introBars: 16, onEngine: false }), params()],
    ] as [LaneInput, LaneInput, TransitionParams][]) {
      expect(resolveAnchors(out, inn, p)).toEqual(resolveAnchors(out, { ...inn, introBars: undefined }, p));
      expect(planTransition(out, inn, p)).toEqual(planTransition(out, { ...inn, introBars: undefined }, p));
    }
  });
});

describe("planTransition: a file that ends in silence", () => {
  const none = params({ preset: "none", bars: 0 });
  test("every cut lands on the first bar line at or after the sound end", () => {
    for (const [soundEndS, at] of [[190, 190], [190.3, 192], [187.5, 188]]) {
      expect(planTransition(lane({ soundEndS }), lane(), none)).toMatchObject({ kind: "cut", outStartS: at, outEndS: at, inStartS: 0 });
      expect(planTransition(lane({ soundEndS, onEngine: false }), lane(), params())).toMatchObject({ kind: "cut", outEndS: at });
      expect(planTransition(lane({ soundEndS }), lane({ onEngine: false }), params())).toMatchObject({ kind: "cut", outEndS: at });
      expect(planTransition(lane({ soundEndS }), lane({ grid: null }), params())).toMatchObject({ kind: "cut", outEndS: at, reasons: ["no_grid"] });
      expect(planTransition(lane({ soundEndS }), lane({ duration: 1 }), params())).toMatchObject({ kind: "cut", outEndS: at, reasons: ["no_room"] });
      expect(resolveAnchors(lane({ soundEndS }), lane({ duration: 1 }), params())).toMatchObject({ outStartS: at, bars: 0 });
    }
  });
  test("without an outgoing grid the cut is the sound end itself; the bar line never passes the file's end", () => {
    expect(planTransition(lane({ soundEndS: 190.3, grid: null }), lane(), params()).outEndS).toBe(190.3);
    expect(planTransition(lane({ soundEndS: 196.4, duration: 197.6 }), lane(), none).outEndS).toBe(197.6);
  });
  test("the default window is measured back from the sound end", () => {
    const p = planTransition(lane({ soundEndS: 190 }), lane(), params());
    expect(p).toMatchObject({ kind: "mix", outStartS: 172, outEndS: 188, bars: 8 });
    // The same window as a file that stops where the sound does, but for nothing else.
    expect(p).toEqual(planTransition(lane({ duration: 190 }), lane(), params()));
    const times = Array.from({ length: 440 }, (_, i) => i * 0.5 + (i > 300 ? (i - 300) * 0.02 : 0));
    const grid: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false };
    expect(planTransition(lane({ grid, duration: 222, soundEndS: 205 }), lane(), params()).outEndS).toBeLessThanOrEqual(205);
  });
  test("less than 1 s of silence, an unknown or a senseless end: today's plan", () => {
    for (const soundEndS of [undefined, null, 199.01, 200, 210, NaN]) {
      for (const p of [params(), none]) expect(planTransition(lane({ soundEndS }), lane(), p)).toEqual(planTransition(lane(), lane(), p));
    }
    expect(planTransition(lane({ soundEndS: 199 }), lane(), none).outEndS).toBe(200);   // the bar line after 199
    expect(planTransition(lane({ soundEndS: 198 }), lane(), none).outEndS).toBe(198);
  });
  test("a saved window that ends inside the silent tail keeps its bars and its place; so does an exit cue's", () => {
    for (const p of [params({ out_anchor_s: 183.25 }), params({ out_anchor_s: 184, in_anchor_s: 12.25 }), params({ out_anchor_s: 196, bars: 2 })]) {
      const plan = planTransition(lane({ soundEndS: 190 }), lane(), p);
      expect(plan).toEqual(planTransition(lane(), lane(), p));
      expect(plan).toMatchObject({ kind: "mix", outStartS: p.out_anchor_s!, bars: p.bars });
      expect(plan.outEndS).toBeGreaterThan(190);
    }
    const cued = { cues: [cue("exit", 182)] };
    expect(planTransition(lane({ ...cued, soundEndS: 190 }), lane(), params())).toEqual(planTransition(lane(cued), lane(), params()));
  });
  test("the incoming track's silent ending changes nothing", () => {
    expect(planTransition(lane(), lane({ soundEndS: 190 }), params())).toEqual(planTransition(lane(), lane(), params()));
  });
});
