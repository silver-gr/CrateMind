import { describe, expect, test } from "bun:test";
import { lineError, normalisePoints, pointsAt, pointsError, POINTS_MAX, samePoints } from "../src/lib/transitions/curvePoints";
import { addOnLine, halfBarUs } from "../src/lib/transitions/curveEdit";
import { eqAt, filterAt, leadBars, sampleCurves, seedLine, volumeAt, type Lane } from "../src/lib/transitions/curves";
import type { BeatGrid } from "../src/lib/beatGrid";
import { transitionFlags, type FlagLane } from "../src/lib/transitions/flags";
import { planTransition, type LaneInput } from "../src/lib/transitions/planner";
import {
  BARS_MAX, EQ_CURVES, FILTER_CURVES, VOLUME_CURVES,
  type CurveLine, type CurvePointKey, type CurvePoints, type TransitionParams,
} from "../src/lib/transitions/types";

const SIDES = ["out", "in"] as const;
const params: TransitionParams = {
  preset: "custom", bars: 16, volume_curve: "overlap", eq_curve: "none", filter_curve: "none",
  loop_beats: null, out_anchor_s: 16, in_anchor_s: 0, tempo_match: false,
};

test("pointsAt interpolates and takes the right value exactly at either step", () => {
  const line: CurveLine = [[0, 1], [0.25, 0.5], [0.25, 0.75], [0.75, 0.25], [1, 0.25], [1, 0]];
  expect([0, 0.125, 0.25, 0.5, 0.75, 0.99, 1].map(u => pointsAt(line, u)))
    .toEqual([1, 0.75, 0.75, 0.5, 0.25, 0.25, 0]);
  expect(pointsAt(line, 0.25 - 1e-8)).toBeCloseTo(0.5, 7);
});

describe("D3 point validation", () => {
  const out: CurveLine = [[0, 1], [1, 0]];
  const check = (value: unknown) => pointsError(value, "custom", [0, 0]);

  test("absent and empty shapes are valid without anchors on any preset", () => {
    for (const value of [undefined, null, {}]) expect(pointsError(value, "blend", [null, null])).toBeNull();
    expect(normalisePoints({})).toBeNull();
  });

  test("accepts one side, both sides, the inclusive ranges, two steps and the point cap", () => {
    const filter: CurveLine = [[0, -1], [0.5, -1], [0.5, 1], [1, 1], [1, 0]];
    const points = { volume: { out, in: [[0, 0], [1, 1]] }, eq_lo: { out: [[0, 0], [1, -1]] }, filter: { in: filter } };
    expect(check({ volume: { out } })).toBeNull();
    expect(check(points)).toBeNull();
    expect(lineError(filter, "filter", "in")).toBeNull();
    expect(POINTS_MAX).toBe(258);
    const capped = Array.from({ length: POINTS_MAX }, (_, i) => [i / (POINTS_MAX - 1), 0]);
    expect(lineError(capped, "volume", "out")).toBeNull();
    expect(lineError([...capped, [1, 0]], "volume", "out")).not.toBeNull();
  });

  test("requires a record of recognized, non-empty families and lines", () => {
    for (const value of [0, 1, false, true, "", "volume", [], [out], { x: { out } },
      { volume: null }, { volume: [] }, { volume: {} }, { volume: { x: out } }, { volume: { out: null } }]) {
      expect(check(value)).not.toBeNull();
    }
  });

  test("rejects malformed, non-finite, misordered and repeated points", () => {
    const invalid = [
      [[0, 1]], [[0, 1, 0], [1, 0]], [[0, 1], null, [1, 0]], [[0, true], [1, 0]],
      [[0, 1], [true, 0]], [[0, 1], [0.5, NaN], [1, 0]], [[0, 1], [Infinity, 0], [1, 0]],
      [[0, 1], [0.5, -Infinity], [1, 0]], [[0, "1"], [1, 0]],
      [[0.001, 1], [1, 0]], [[0, 1], [0.999, 0]],
      [[0, 1], [0.75, 0.8], [0.5, 0.6], [1, 0]], [[0, 1], [0, 0.5], [1, 0]],
      [[0, 1], [0.5, 1], [0.5, 0.7], [0.5, 0.3], [1, 0]],
      [[0, 1], [1, 0.7], [1, 0.3], [1, 0]],
    ];
    for (const line of invalid) {
      expect(lineError(line, "volume", "out")).not.toBeNull();
      expect(check({ volume: { out: line } })).not.toBeNull();
    }
  });

  test("rejects values beyond either limit of every family and enforces the four end locks", () => {
    for (const [family, lo, hi] of [["volume", 0, 1], ["eq_lo", -1, 0], ["filter", -1, 1]] as const) {
      for (const v of [lo - 0.001, hi + 0.001]) expect(lineError([[0, v], [1, 0]], family, "out")).not.toBeNull();
    }
    expect(lineError([[0, 1], [1, 0.001]], "volume", "out")).not.toBeNull();
    expect(lineError([[0, 0], [1, 0.999]], "volume", "in")).not.toBeNull();
    expect(lineError([[0, -1], [1, -0.001]], "eq_lo", "in")).not.toBeNull();
    expect(lineError([[0, -1], [1, 0.001]], "filter", "in")).not.toBeNull();
  });

  test("a non-empty shape needs custom and two anchors, including when one anchor is zero", () => {
    const value = { volume: { out } };
    expect(pointsError(value, "blend", [0, 0])).not.toBeNull();
    expect(pointsError(value, "auto", [0, 0])).not.toBeNull();
    expect(pointsError(value, "custom", [null, 0])).not.toBeNull();
    expect(pointsError(value, "custom", [0, null])).not.toBeNull();
    expect(pointsError(value, "custom", [0, 0])).toBeNull();
  });
});

test("normalisation drops empty sides and families, and equality compares point values", () => {
  const out: CurveLine = [[0, 1], [0.5, 1], [0.5, 0], [1, 0]];
  expect(normalisePoints({ volume: { out, in: [] }, eq_lo: {}, filter: { out: [] } })).toEqual({ volume: { out } });
  expect(normalisePoints({ eq_lo: {} })).toBeNull();
  expect(samePoints(null, undefined)).toBe(true);
  expect(samePoints({ filter: {} }, null)).toBe(true);
  expect(samePoints({ volume: { out } }, { volume: { out: out.map(([u, v]) => [u, v]) } })).toBe(true);
  expect(samePoints({ volume: { out } }, { volume: { in: out } })).toBe(false);
  expect(samePoints({ volume: { out } }, { volume: { out: [[0, 1], [0.5, 0], [0.5, 1], [1, 0]] } })).toBe(false);
  expect(samePoints({ volume: { out } }, { volume: { out: [[0, 1], [1, 0]] } })).toBe(false);
});

const namedCases = [
  ...VOLUME_CURVES.map(volume_curve => ({ ...params, volume_curve })),
  ...EQ_CURVES.map(eq_curve => ({ ...params, eq_curve })),
  ...FILTER_CURVES.map(filter_curve => ({ ...params, filter_curve })),
];

test("named curves are unchanged sample for sample with null or absent points", () => {
  for (const p of namedCases) {
    const n = 129, beat = 0.125;
    const actual = sampleCurves({ ...p, curve_points: null }, n, beat);
    expect(sampleCurves(p, n, beat)).toEqual(actual);
    for (const side of SIDES) {
      const us = Array.from({ length: n }, (_, i) => i / (n - 1));
      const namedEq = us.map(u => eqAt(p.eq_curve, u, beat)[side]);
      expect(actual[side]).toEqual({
        volume: Float32Array.from(us, u => volumeAt(p.volume_curve, u, beat)[side]),
        eqLo: Float32Array.from(namedEq, e => e.lo),
        eqMid: Float32Array.from(namedEq, e => e.mid),
        eqHi: Float32Array.from(namedEq, e => e.hi),
        filter: Float32Array.from(us, u => filterAt(p.filter_curve, u, beat)[side]),
      });
    }
  }
});

test("each stored line overrides only its own side and parameter, including LOW alone", () => {
  const p: TransitionParams = { ...params, eq_curve: "three_band", filter_curve: "lpf_in_hpf_out" };
  const base = sampleCurves(p, 3, 0.25);
  const cases: { key: CurvePointKey; laneKey: keyof Lane; out: CurveLine; in: CurveLine }[] = [
    { key: "volume", laneKey: "volume", out: [[0, 0.5], [1, 0]], in: [[0, 0], [1, 1]] },
    { key: "eq_lo", laneKey: "eqLo", out: [[0, -0.5], [1, 0]], in: [[0, -0.5], [1, 0]] },
    { key: "filter", laneKey: "filter", out: [[0, -1], [1, 1]], in: [[0, 1], [1, 0]] },
  ];
  for (const { key, laneKey, ...lines } of cases) {
    for (const side of SIDES) {
      const line = lines[side];
      const levels = Float32Array.of(line[0][1], (line[0][1] + line[1][1]) / 2, line[1][1]);
      expect(levels).not.toEqual(base[side][laneKey]);
      expect(sampleCurves({ ...p, curve_points: { [key]: { [side]: line } } }, 3, 0.25))
        .toEqual({ ...base, [side]: { ...base[side], [laneKey]: levels } });
    }
  }
});

const halfBars = (bars: number) => Array.from({ length: 2 * bars + 1 }, (_, i) => i / (2 * bars));
const checkSeed = (key: CurvePointKey, side: typeof SIDES[number], line: CurveLine, at: (u: number) => number, tolerance: number) => {
  expect(lineError(line, key, side)).toBeNull();
  let worst = 0;
  for (let i = 0; i <= 1024; i++) worst = Math.max(worst, Math.abs(pointsAt(line, i / 1024) - at(i / 1024)));
  expect(worst).toBeLessThanOrEqual(tolerance);
  for (let i = 1; i < line.length - 1; i++) {
    const [[a, av], [u, v], [b, bv]] = line.slice(i - 1, i + 2);
    if (a !== u && u !== b) expect(Math.abs(v - (av + (bv - av) * ((u - a) / (b - a))))).toBeGreaterThan(1e-12);
  }
};

test("linear and stepped seeds preserve every named shape and the end locks over 1,025 positions", () => {
  for (const side of SIDES) {
    const grid = halfBars(16);
    for (const name of VOLUME_CURVES) {
      if (name === "smooth" || name === "carry") continue;
      checkSeed("volume", side, seedLine("volume", side, { ...params, volume_curve: name }, 0.125, grid), u => volumeAt(name, u, 0.125)[side], 1e-6);
    }
    for (const name of EQ_CURVES) {
      for (const beat of name === "bass_cut_quick" ? [0.25, 0.125, 0.0625] : [0.125]) {
        checkSeed("eq_lo", side, seedLine("eq_lo", side, { ...params, eq_curve: name }, beat, grid), u => eqAt(name, u, beat)[side].lo, 1e-6);
      }
    }
    for (const name of FILTER_CURVES) {
      checkSeed("filter", side, seedLine("filter", side, { ...params, filter_curve: name }, 0.125, grid), u => filterAt(name, u, 0.125)[side], 1e-6);
    }
  }
});

test("smooth seeds follow the half-bar stride and the error bounds on straight grids", () => {
  for (const side of SIDES) {
    for (let bars = 1; bars <= BARS_MAX; bars++) {
      const grid = halfBars(bars);
      const line = seedLine("volume", side, { ...params, volume_curve: "smooth" }, 1 / (4 * bars), grid);
      const stride = Math.max(1, Math.floor(2 * bars / 6));
      expect(line.map(([u]) => u)).toEqual(grid.filter((_, i) => i % stride === 0 || i === grid.length - 1));
      checkSeed("volume", side, line, u => volumeAt("smooth", u)[side], bars === 1 ? 0.071 : bars === 2 ? 0.02 : 0.0086);
    }
  }
});

test("a recipe's seeds follow its swap at every length: «carry» within 2% of its power curve from 8 bars on, the rest exactly", () => {
  for (const side of SIDES) for (let bars = 1; bars <= BARS_MAX; bars++) {
    const beat = 1 / (4 * bars), seed = (key: CurvePointKey, p: Partial<TransitionParams>) => seedLine(key, side, { ...params, ...p }, beat, halfBars(bars), bars);
    if (bars >= 4) checkSeed("volume", side, seed("volume", { volume_curve: "carry" }), u => volumeAt("carry", u, beat, bars)[side], bars < 8 ? 0.0705 : 0.02);
    checkSeed("volume", side, seed("volume", { volume_curve: "echo_line" }), u => volumeAt("echo_line", u, beat, bars)[side], 1e-6);
    checkSeed("volume", side, seed("volume", { volume_curve: "ring" }), u => volumeAt("ring", u, beat, bars)[side], 1e-6);
    checkSeed("eq_lo", side, seed("eq_lo", { eq_curve: "bass_swap_beat" }), u => eqAt("bass_swap_beat", u, beat, bars)[side].lo, 1e-6);
    checkSeed("eq_lo", side, seed("eq_lo", { eq_curve: "bass_swap_ring" }), u => eqAt("bass_swap_ring", u, beat, bars)[side].lo, 1e-6);
    checkSeed("filter", side, seed("filter", { filter_curve: "lpf_tail" }), u => filterAt("lpf_tail", u, beat, bars)[side], 1e-6);
  }
});

test("one point on the swap, on the real half-bar lines: a drag there bends the line and a press beside it adds no twin", () => {
  const changing: BeatGrid = { kind: "list", downIndex: 0, estimated: false, overridden: false, times: Array.from({ length: 400 }, (_, i) => i * 0.4 + Math.max(0, i - 90) * 0.004) };
  for (const [name, on, start] of [["150 BPM", { ...grid, period: 0.4 }, 64], ["a tempo change", changing, 0]] as const) for (let bars = 2; bars <= BARS_MAX; bars++) {
    const us = halfBarUs(on, start, bars), beat = 1 / (4 * bars), swap = leadBars(bars) / bars;
    const line = seedLine("volume", "out", { ...params, volume_curve: "carry" }, beat, us, bars);
    expect(lineError(line, "volume", "out")).toBeNull();
    // Between the last full-volume point and the next one there is at least most of a bar.
    const full = line.filter(([u, v]) => u > 0 && v > 0.9999);
    expect([name, bars, full.length]).toEqual([name, bars, 1]);
    expect(Math.abs(full[0][0] - swap)).toBeLessThan(1e-6);
    if (name !== "150 BPM") continue;
    // The half-bar line of the swap is taken by that point, so a press just after it goes to the next free line.
    expect(us).toContain(full[0][0]);
    const pressed = addOnLine(line, swap + 0.1 / bars, us);
    if (pressed) expect(pressed.line[pressed.index][0] - swap).toBeGreaterThan(0.4 / bars);
  }
});

const grid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false } as const;
test("flags use the shaped bass and volume for their audible overlap", () => {
  const lane: FlagLane = { grid, structure: { quality: 1, sections: [{ start_s: 0, beats: 256, bass: true, level: 1 }] } };
  const flags = (curve_points?: CurvePoints) => transitionFlags(lane, lane, { key_text: "8A" }, { key_text: "3B" },
    { ...params, curve_points }, { outStartS: 16, inStartS: 0, bars: 16, rateIn: null });
  expect(flags()).toMatchObject({ bassBars: 16, keyBars: 16 });
  expect(flags({ eq_lo: { out: [[0, 0], [0.5, 0], [0.5, -1], [1, -1]] } })).toMatchObject({ bassBars: 8, keyBars: 16 });
  expect(flags({ volume: { in: [[0, 0], [0.625, 0], [0.625, 1], [1, 1]] } })).toMatchObject({ bassBars: 6, keyBars: null });
});

test("only a shaped outgoing volume line suppresses the echo exit", () => {
  const lane: LaneInput = { trackId: 1, grid, duration: 200, cues: [], rate: 1, onEngine: true };
  const plan = (curve_points: CurvePoints | null) => planTransition(lane, { ...lane, trackId: 2 },
    { ...params, volume_curve: "echo_out", curve_points });
  expect(plan(null).echo).toBeDefined();
  expect(plan({ volume: { in: [[0, 0], [1, 1]] }, eq_lo: { out: [[0, -1], [1, 0]] }, filter: { out: [[0, 0], [1, 1]] } }).echo).toBeDefined();
  const shaped = plan({ volume: { out: [[0, 1], [1, 0]] } });
  expect(shaped.kind).toBe("mix");
  expect(shaped.echo).toBeUndefined();
  expect(shaped.curves?.n).toBe(plan(null).curves?.n);
});

test("a step keeps its fractional position if the planner shortens the window", () => {
  const out: LaneInput = { trackId: 1, grid, duration: 200, cues: [], rate: 1, onEngine: true };
  const inn = { ...out, trackId: 2, duration: 6 };
  const curve_points: CurvePoints = { volume: { out: [[0, 1], [0.5, 1], [0.5, 0], [1, 0]] } };
  const plan = planTransition(out, inn, { ...params, curve_points });
  expect(plan).toMatchObject({ kind: "mix", bars: 2, windowAudioS: 4, curves: { n: 120 } });
  expect(plan.curves?.out.volume.slice(59, 61)).toEqual(Float32Array.of(1, 0));
});
