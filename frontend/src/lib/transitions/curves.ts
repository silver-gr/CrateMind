// Transition automation curves (plan Appendix B), sampled for `AudioParam.setValueCurveAtTime`.
// u ∈ [0,1] across the window; volume is amplitude 0..1, EQ/filter are mixer knob values −1..1 (eqDb / filterParams).
import { ECHO_CUT_U, echoLineCutU } from "./echoOut";
import { lockedEnd, pointsAt } from "./curvePoints";
import type { CurveLine, CurvePoint, CurvePointKey, CurveShape, EqCurve, FilterCurve, TransitionParams, VolumeCurve } from "./types";

type CurveParams = Pick<TransitionParams, "volume_curve" | "eq_curve" | "filter_curve" | "curve_points">;
type Side = keyof CurveShape;

export interface Lane { volume: Float32Array; eqLo: Float32Array; eqMid: Float32Array; eqHi: Float32Array; filter: Float32Array }
export interface CurveSet { out: Lane; in: Lane; n: number }
export interface Eq { lo: number; mid: number; hi: number }

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** 0 before `a`, 1 after `b`, linear between. */
const ramp = (u: number, a: number, b: number) => (b > a ? clamp01((u - a) / (b - a)) : u >= b ? 1 : 0);
/** 0 − x, never −0 (a cut-to-zero knob reads as a plain 0). */
const neg = (x: number) => 0 - x;

/** Bars of a recipe's window before its bass swap: whole 8-bar phrases from 16 bars on (16: 8, 24 and 32: 16, 48 and 64: 32 and 40), else half. */
export const leadBars = (bars: number) => (bars >= 16 ? 8 * Math.floor(bars / 12) : Math.max(1, Math.floor(bars / 2)));
/** The same for «Ταξίδι»: the outro keeps 16, 8 or 4 bars after the swap, so the bars before it can be any number and the incoming
 *  track starts from its own beginning on the common 8-bar count. */
export const ringLeadBars = (bars: number) => bars - (bars >= 24 ? 16 : bars >= 12 ? 8 : bars >= 5 ? 4 : Math.floor(bars / 2));
/** The window's bars from one beat's share of it, for a caller that does not know them (exact on a steady grid). */
const barsOf = (beatFraction: number) => Math.max(1, Math.round(1 / (4 * beatFraction)));
/** The bass swap as a fraction of the window. */
const swapU = (bars: number, lead = leadBars) => lead(bars) / bars;
/** The knob value (−1..0 is −26..0 dB) that gives an amplitude: two of them at cos and sin keep the power. */
const knob = (amplitude: number) => Math.max(-1, (20 * Math.log10(Math.max(amplitude, 1e-4))) / 26);

/** «Ηρεμία και drop»: the lull is the window's last sixteenth (one bar of the preset's 16), the outgoing deck at this level. */
export const LULL_U = 1 / 16;
export const LULL_LEVEL = 0.25;

/** `beatFraction` places a recipe's swap and its silent last beat; the older curves do not read it. */
export function volumeAt(c: VolumeCurve, u: number, beatFraction = 1 / 64, bars = barsOf(beatFraction)): { out: number; in: number } {
  switch (c) {
    // «Αλλαγή μπάσου»: the incoming deck rises under the groove, the outgoing one leaves at constant power after the swap.
    case "carry": { const s = swapU(bars); return { out: u < 1 ? Math.cos((ramp(u, s, 1) * Math.PI) / 2) : 0, in: 0.35 + 0.65 * ramp(u, 0, 0.75 * s) }; }
    // «Ταξίδι»: the outro rings by itself and only its last part is faded.
    case "ring": { const s = swapU(bars, ringLeadBars); return { out: 1 - ramp(u, s + 0.6 * (1 - s), 1), in: 0.4 + 0.6 * ramp(u, 0, s) }; }
    // The incoming deck is silent up to the window's end and enters there; the outgoing one is silent for the last beat.
    case "enter_end": return { out: u < 1 - beatFraction ? 1 : 0, in: u < 1 ? 0 : 1 };
    // «Ξένο drop»: the same without the pause, because the outgoing build leads into it.
    case "enter_build": return { out: u < 1 ? 1 : 0, in: u < 1 ? 0 : 1 };
    case "smooth": return { out: Math.cos((u * Math.PI) / 2), in: Math.sin((u * Math.PI) / 2) };
    case "linear": return { out: 1 - u, in: u };
    case "overlap": return { out: u < 1 ? 1 : 0, in: 1 };
    case "fade_fade": return { out: 1 - u, in: Math.min(1, 2 * u) };
    case "cut_fade": return { out: 1 - u, in: 1 };
    case "fade_cut": return { out: u < 1 ? 1 : 0, in: Math.min(1, 2 * u) };
    case "center_cut":
    case "echo_line":
    case "echo_out": return u < (c === "echo_line" ? echoLineCutU(bars) : ECHO_CUT_U) ? { out: 1, in: 0 } : { out: 0, in: 1 }; // the echo itself is the plan's `echo`
    case "fade_fast": return { out: u < 0.75 ? 1 : 1 - (u - 0.75) / 0.25, in: u };
    // The outgoing deck falls over the second half to the lull level, holds it through the lull and stops at the end,
    // where the incoming deck (silent until then) comes in at full weight.
    case "lull_drop": return u < 1 ? { out: 1 - (1 - LULL_LEVEL) * ramp(u, 0.5, 1 - LULL_U), in: 0 } : { out: 0, in: 1 };
  }
}

const flat = (): Eq => ({ lo: 0, mid: 0, hi: 0 });
const bassSwap = (s: number) => ({ out: { lo: neg(s), mid: 0, hi: 0 }, in: { lo: s - 1, mid: 0, hi: 0 } });

/** `beatFraction` = one beat as a fraction of the window (for `bass_cut_quick`). */
export function eqAt(c: EqCurve, u: number, beatFraction: number, bars = barsOf(beatFraction)): { out: Eq; in: Eq } {
  switch (c) {
    case "bass_swap_center": return bassSwap(ramp(u, 0.45, 0.55));
    case "bass_swap_end": return bassSwap(ramp(u, 0.9, 1));
    case "bass_swap_start": return bassSwap(ramp(u, 0, 0.1));
    case "bass_swap_staged": {
      // The incoming deck comes in without its lows, the basses swap at the middle, the outgoing mids and highs leave last.
      const s = ramp(u, 0.45, 0.55), top = neg(ramp(u, 0.75, 1));
      return { out: { lo: neg(s), mid: top, hi: top }, in: { lo: s - 1, mid: 0, hi: 0 } };
    }
    case "band_by_band": {
      // One band after another: highs over the first quarter, mids over the middle half, lows at the window's end.
      const hi = ramp(u, 0, 0.25), mid = ramp(u, 0.25, 0.75), lo = u < 1 ? 0 : 1;
      return { out: { lo: neg(lo), mid: neg(mid), hi: neg(hi) }, in: { lo: lo - 1, mid: mid - 1, hi: hi - 1 } };
    }
    // Inside the one beat before the swap, so the new bass is whole on the line.
    case "bass_swap_beat": { const s = swapU(bars); return bassSwap(ramp(u, s - beatFraction, s)); }
    case "bass_swap_ring": { const s = swapU(bars, ringLeadBars); return bassSwap(ramp(u, s - beatFraction, s)); }
    case "bass_out_last": return { out: { lo: u < 1 - 2 * beatFraction ? 0 : -1, mid: 0, hi: 0 }, in: flat() };
    case "top_first": {
      // Highs, then mids, each at constant power, and the bass inside the last beat.
      const hi = (ramp(u, 0, 0.3) * Math.PI) / 2, mid = (ramp(u, 0.3, 0.8) * Math.PI) / 2, lo = ramp(u, 1 - beatFraction, 1);
      return { out: { lo: neg(lo), mid: knob(Math.cos(mid)), hi: knob(Math.cos(hi)) }, in: { lo: lo - 1, mid: knob(Math.sin(mid)), hi: knob(Math.sin(hi)) } };
    }
    case "three_band": return { out: { lo: neg(u), mid: neg(u), hi: neg(u) }, in: { lo: u - 1, mid: u - 1, hi: u - 1 } };
    case "bass_cut_quick": return { out: { lo: u < beatFraction ? 0 : -1, mid: 0, hi: 0 }, in: flat() };
    case "bass_cut_long":
    case "bass_fade_out": return { out: { lo: neg(u), mid: 0, hi: 0 }, in: flat() };
    case "fade_out_start": return { out: { lo: -1, mid: neg(u), hi: neg(u) }, in: flat() };
    case "none": return { out: flat(), in: flat() };
  }
}

/** Knob: negative = low-pass sweep, positive = high-pass sweep (see `filterParams`). */
/** `beatFraction` places a recipe's swap, as in `volumeAt`. */
export function filterAt(c: FilterCurve, u: number, beatFraction = 1 / 64, bars = barsOf(beatFraction)): { out: number; in: number } {
  const lpOut = neg(u), hpOut = u, lpIn = u - 1, hpIn = 1 - u;
  switch (c) {
    case "lpf_out": return { out: lpOut, in: 0 };
    case "lpf_in": return { out: 0, in: lpIn };
    case "lpf_in_lpf_out": return { out: lpOut, in: lpIn };
    case "lpf_in_hpf_out": return { out: hpOut, in: lpIn };
    case "hpf_out": return { out: hpOut, in: 0 };
    case "hpf_in": return { out: 0, in: hpIn };
    case "hpf_in_hpf_out": return { out: hpOut, in: hpIn };
    case "hpf_in_lpf_out": return { out: lpOut, in: hpIn };
    case "hpf_half_out": return { out: 0.5 * u, in: 0 };
    case "lpf_tail": return { out: neg(0.35 * ramp(u, swapU(bars, ringLeadBars), 1)), in: 0 };
    case "none": return { out: 0, in: 0 };
  }
}

/** The named shapes with each stored line applied to its own side and band. */
export function curvesAt(p: CurveParams, u: number, beatFraction: number, bars = barsOf(beatFraction)) {
  const volume = volumeAt(p.volume_curve, u, beatFraction, bars);
  const eq = eqAt(p.eq_curve, u, beatFraction, bars);
  const filter = filterAt(p.filter_curve, u, beatFraction, bars);
  const points = p.curve_points;
  if (points) {
    for (const side of ["out", "in"] as const) {
      const gain = points.volume?.[side], bass = points.eq_lo?.[side], tone = points.filter?.[side];
      if (gain) volume[side] = pointsAt(gain, u);
      if (bass) eq[side].lo = pointsAt(bass, u);
      if (tone) filter[side] = pointsAt(tone, u);
    }
  }
  return { volume, eq, filter };
}

type Breakpoint = number | { stepAt: number };
type SeedBreaks = Partial<Record<Side, readonly Breakpoint[]>>;
const step = (stepAt: number): Breakpoint => ({ stepAt });
const CUT: SeedBreaks = { out: [step(ECHO_CUT_U)], in: [step(ECHO_CUT_U)] };
const VOLUME_BREAKS: Partial<Record<VolumeCurve, SeedBreaks>> = {
  overlap: { out: [step(1)] },
  fade_fade: { in: [0.5] },
  fade_cut: { out: [step(1)], in: [0.5] },
  center_cut: CUT,
  echo_out: CUT,
  fade_fast: { out: [0.75] },
  lull_drop: { out: [0.5, 1 - LULL_U, step(1)], in: [step(1)] },
};
const EQ_BREAKS: Partial<Record<EqCurve, readonly Breakpoint[]>> = {
  bass_swap_center: [0.45, 0.55],
  bass_swap_staged: [0.45, 0.55],
  bass_swap_end: [0.9],
  bass_swap_start: [0.1],
  band_by_band: [step(1)],
};

/** A recipe's breakpoints depend on the window's length. */
function recipeBreaks(key: CurvePointKey, side: Side, p: CurveParams, beatFraction: number, halfBars: readonly number[], bars: number): readonly Breakpoint[] | null {
  const s = swapU(bars), r = swapU(bars, ringLeadBars);
  if (key === "volume") switch (p.volume_curve) {
    // The bar lines after the swap's own, counted and not compared: the swap is there already, and `halfBarUs` rounds.
    case "carry": return side === "in" ? [0.75 * s] : s === 1 ? [step(1)] : [s, ...halfBars.filter((u, i) => i > 2 * leadBars(bars) && i % 2 === 0 && u > s && u < 1)];
    case "ring": return side === "in" ? [r] : [r < 1 ? r + 0.6 * (1 - r) : step(1)];
    case "enter_end": return side === "in" ? [step(1)] : [step(1 - beatFraction)];
    case "enter_build": return [step(1)];
    case "echo_line": return [step(echoLineCutU(bars))];
  }
  if (key === "eq_lo") switch (p.eq_curve) {
    case "bass_swap_beat": return [s - beatFraction, s];
    case "bass_swap_ring": return [r - beatFraction, r];
    case "bass_out_last": return side === "out" ? [step(1 - 2 * beatFraction)] : [];
    case "top_first": return [1 - beatFraction];
  }
  return key === "filter" && p.filter_curve === "lpf_tail" ? [r < 1 ? r : step(1)] : null;
}

/** Seed one editable line from its base name, including both values at a hard cut. */
export function seedLine(key: CurvePointKey, side: Side, p: CurveParams, beatFraction: number, halfBars: readonly number[], bars = barsOf(beatFraction)): CurveLine {
  const at = (u: number) => key === "volume" ? volumeAt(p.volume_curve, u, beatFraction, bars)[side]
    : key === "eq_lo" ? eqAt(p.eq_curve, u, beatFraction, bars)[side].lo : filterAt(p.filter_curve, u, beatFraction, bars)[side];
  let breaks: readonly Breakpoint[] = [];
  if (key === "volume") {
    breaks = VOLUME_BREAKS[p.volume_curve]?.[side] ?? [];
    if (p.volume_curve === "smooth") {
      const stride = Math.max(1, Math.floor((halfBars.length - 1) / 6));
      breaks = halfBars.filter((_, i) => i > 0 && i < halfBars.length - 1 && i % stride === 0);
    }
  } else if (key === "eq_lo") {
    breaks = EQ_BREAKS[p.eq_curve] ?? [];
    if (p.eq_curve === "bass_cut_quick" && side === "out" && beatFraction > 0 && beatFraction <= 1) breaks = [step(beatFraction)];
  }
  breaks = (recipeBreaks(key, side, p, beatFraction, halfBars, bars) ?? breaks).filter(b => { const u = typeof b === "number" ? b : b.stepAt; return u > 0 && (typeof b !== "number" || u < 1); });
  const end = lockedEnd(key, side) ?? at(1);
  const points: CurvePoint[] = [[0, at(0)]];
  for (const breakpoint of breaks) {
    const exact = typeof breakpoint === "number" ? breakpoint : breakpoint.stepAt;
    const v = exact === 1 ? end : at(exact);
    // On a half-bar line the point takes that line's own rounded number, or a press beside it would add a second one there.
    const u = halfBars.find(h => Math.abs(h - exact) < 1e-6) ?? exact;
    if (typeof breakpoint !== "number") {
      // Each named step is flat on the segment immediately before the cut.
      const before = points[points.length - 1][1];
      if (before !== v) points.push([u, before]);
    }
    points.push([u, v]);
  }
  if (points[points.length - 1][0] !== 1) points.push([1, end]);
  const line: CurvePoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, av] = line[line.length - 1], [u, v] = points[i], [b, bv] = points[i + 1];
    if (a === u || u === b || Math.abs(v - (av + (bv - av) * ((u - a) / (b - a)))) > 1e-12) line.push(points[i]);
  }
  line.push(points[points.length - 1]);
  return line;
}

const lane = (n: number): Lane => ({
  volume: new Float32Array(n), eqLo: new Float32Array(n), eqMid: new Float32Array(n), eqHi: new Float32Array(n), filter: new Float32Array(n),
});

/** `n` samples at u = i/(n−1), so the first is the window start and the last its end (n ≥ 2). */
export function sampleCurves(p: CurveParams, n: number, beatFraction: number, bars = barsOf(beatFraction)): CurveSet {
  if (!Number.isInteger(n) || n < 2) throw new RangeError(`sampleCurves needs at least 2 samples, got ${n}`);
  const out = lane(n), inn = lane(n);
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const { volume: v, eq: e, filter: f } = curvesAt(p, u, beatFraction, bars);
    out.volume[i] = v.out; inn.volume[i] = v.in;
    out.eqLo[i] = e.out.lo; out.eqMid[i] = e.out.mid; out.eqHi[i] = e.out.hi;
    inn.eqLo[i] = e.in.lo; inn.eqMid[i] = e.in.mid; inn.eqHi[i] = e.in.hi;
    out.filter[i] = f.out; inn.filter[i] = f.in;
  }
  return { out, in: inn, n };
}
