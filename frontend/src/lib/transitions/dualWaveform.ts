// Geometry of the dual transition waveform (the editor's two stacked lanes). Pure: no DOM, no React.
//
// The shared horizontal axis is AUDIO time: seconds of the mixed output, 0 at the window start. Each lane maps its own
// source seconds onto it, `audio = (source − anchorS) / rate`, so the outgoing lane (anchor = window start, rate = rateOut)
// and the incoming lane (anchor = inStartS, rate = rateIn ?? 1) line up at the window start and their bar lines stay
// aligned at unequal rates.
import type { DetailWaveform } from "../detailWaveform";
import { sampleBands } from "../deckScroll";
import { barIndexAt, barSeconds, beatsInRange, snapToBar, timeAfterBars, type BeatGrid, type GridBeat } from "../beatGrid";
import { CONTROL_COPY } from "./copy";
import type { LaneParts } from "./laneParts";
import { EARLY_BAR_S } from "./structurePlacement";
import { BARS_MAX, BARS_MIN } from "./types";

/** One lane of the editor: which track, its grid and how its source seconds map onto the audio axis. */
export interface LaneSpec {
  trackId: number; revision: number | null | undefined; grid: BeatGrid; duration: number; rate: number; anchorS: number;
  parts?: LaneParts | null;
  /** Amber markers on the lane, in source seconds («Πρώτο μπάσο», «Τέλος μπάσου»). */
  marks?: readonly { timeS: number; label: string }[];
}
export type LaneMap = Pick<LaneSpec, "anchorS" | "rate">;
export type LaneBounds = Pick<LaneSpec, "grid" | "duration" | "rate">;
export interface WindowState { outStartS: number; bars: number; inStartS: number }
export interface TransitionView { bars: number; centerAudioS: number }

export const EDGE_HIT_PX = 10;
export const NARROW_WINDOW_PX = 40;
export const DRAG_THRESHOLD_PX = 4;
export const VIEW_MIN_BARS = 2;
export const VIEW_MAX_FLOOR = 32;
export const BAR_STEPS = [1, 2, 4, 8, 16, 32, 64] as const;

/** CSS px between the outgoing (top) and incoming (bottom) lanes: the rail, with the window's bar and grips, the length,
 *  the preview, the warnings and «Εισαγωγή». */
export const LANE_GAP = 36;
/** The bar numbers and part tags stand on a row outside each lane: above the outgoing one, below the incoming one. */
export const LABEL_ROW = 22;
/** The stage's 1 px frame, top and bottom, inside its height. */
export const STAGE_BORDER = 2;
export const stageHeight = (lane: number) => 2 * lane + 2 * LABEL_ROW + LANE_GAP + STAGE_BORDER;

/** Left edge of a mark's label box. Prefer the right of the line, then the left, while clearing the padded play box. */
export function markLabelPlacement(lineX: number, gap: number, width: number,
  label: { width: number; top: number; bottom: number },
  play?: { left: number; right: number; top: number; bottom: number },
): number | null {
  const overlapsVertically = play && label.top < play.bottom && label.bottom > play.top;
  for (const left of [lineX + gap, lineX - gap - label.width]) {
    const right = left + label.width;
    if (left < 0 || right > width) continue;
    if (play && overlapsVertically && left < play.right && right > play.left) continue;
    return left;
  }
  return null;
}

/** Enough outgoing bars to show the entire pair, rounded up to keep both ends in view. */
export function viewMaxBars(pairSpan: number, barAudioS: number): number {
  const bars = Math.ceil(pairSpan / barAudioS);
  return Number.isFinite(bars) && barAudioS > 0 ? Math.max(VIEW_MAX_FLOOR, bars) : VIEW_MAX_FLOOR;
}

/** The view's zoom, 2..max bars of the outgoing lane. */
export const clampViewBars = (bars: number, max: number): number => clamp(Number.isNaN(bars) ? 8 : bars, VIEW_MIN_BARS, max);

export function fitView(view: TransitionView, max: number, pairCentre: number): TransitionView {
  const bars = clampViewBars(view.bars, max);
  const centerAudioS = bars === max ? pairCentre : view.centerAudioS;
  // Keep the original report when fitting changes neither field, so the stage can recognise it by identity.
  return bars === view.bars && centerAudioS === view.centerAudioS ? view : { bars, centerAudioS };
}

/** One zoom step: √2, so two steps halve or double the view. `dir` 1 shows more bars (zoom out), -1 fewer. Rounded to
 *  a millionth, so eight steps from 32 land on 2 exactly and the ends' buttons turn off. */
export const ZOOM_STEP = Math.SQRT2;
export const zoomStep = (bars: number, dir: 1 | -1, max: number): number =>
  clampViewBars(Math.round(bars * ZOOM_STEP ** dir * 1e6) / 1e6, max);

interface ViewLimits { max: number; pairCentre: number; windowCentre: number }
export type WheelAction = { kind: "factor"; by: number } | { kind: "step"; dir: 1 | -1 } | { kind: "pan"; audioS: number };

/** The first zoom in from the whole pair puts the transition back in the middle. */
export function zoomView(now: TransitionView, bars: number, { max, pairCentre, windowCentre }: ViewLimits): TransitionView {
  const nextBars = clampViewBars(bars, max);
  if (nextBars === now.bars) return fitView(now, max, pairCentre);
  const centerAudioS = now.bars === max && nextBars < max ? windowCentre : now.centerAudioS;
  return fitView({ bars: nextBars, centerAudioS }, max, pairCentre);
}

export function applyWheel(now: TransitionView, action: WheelAction, limits: ViewLimits): TransitionView {
  if (action.kind === "pan") {
    if (now.bars === limits.max || action.audioS === 0) return now;
    return fitView({ bars: now.bars, centerAudioS: now.centerAudioS + action.audioS }, limits.max, limits.pairCentre);
  }
  const bars = action.kind === "factor" ? now.bars * action.by : zoomStep(now.bars, action.dir, limits.max);
  return zoomView(now, bars, limits);
}

/** The editor's log slider runs from the whole pair (0) to 2 bars (1). */
export const viewZoomToSlider = (bars: number, max: number) => Math.log(max / clampViewBars(bars, max)) / Math.log(max / VIEW_MIN_BARS);
export const sliderToViewZoom = (s: number, max: number) =>
  clampViewBars(max * (VIEW_MIN_BARS / max) ** clamp01(s), max);

export function viewZoomText(bars: number, max: number): string {
  const zoom = clampViewBars(bars, max);
  if (zoom === max) return `${CONTROL_COPY.zoomAll} · ${barsLabel(max)}`;
  const rounded = Math.round(zoom * 10) / 10;
  return `${String(rounded).replace(".", ",")} bars`;
}

/**
 * Which grid lines a lane draws, from a bar's width in CSS pixels (independent of the canvas's device pixel ratio):
 * every beat, every bar, every 4th bar, then every 16th. A line with its halo is 3 px wide, so lines stay at least
 * 10 px apart (20 px once they are 4 bars apart): closer than that they hide the waveform behind a fence. The measured
 * phrase lines are drawn at every density.
 */
export const gridDensity = (barPx: number) => barPx >= 24 ? "beats" : barPx >= 10 ? "bars" : barPx >= 5 ? "fours" : "sixteens";
/** The bar-line stride of each density, in bars. */
export const GRID_BAR_EVERY = { beats: 1, bars: 1, fours: 4, sixteens: 16 } as const;

/** Label every bar when it fits, then every 4, 8, 16, … bars with at least 34 px between labels. */
export function editorLabelEvery(barPx: number): number {
  if (!(barPx > 0) || barPx >= 34) return 1;
  return 2 ** Math.max(2, Math.ceil(Math.log2(34 / barPx)));
}

/** A wheel gesture for Shift + wheel zoom: the time of its last event and the travel not yet stepped. */
export interface WheelGesture { at: number; travel: number }

/**
 * The decks' knobs' wheel rule, pure: an event more than `gapMs` after the previous one starts a gesture and steps by
 * its sign at once; within a gesture the travel adds up and steps once per `stepPx`, at most one step per event, keeping
 * a remainder under one step (so a reversed event never steps the old way). `px` 0 is no event (the gesture is left as
 * it was). Returns the step: 1 (more bars), -1 or 0.
 */
export function wheelGate(g: WheelGesture, px: number, t: number, gapMs: number, stepPx: number): -1 | 0 | 1 {
  if (!px) return 0;
  const fresh = t - g.at > gapMs;
  g.at = t;
  if (fresh) {
    g.travel = 0;
    return px > 0 ? 1 : -1;
  }
  g.travel += px;
  if (Math.abs(g.travel) < stepPx) return 0;
  const dir = g.travel > 0 ? 1 : -1;
  g.travel %= stepPx;
  return dir;
}

/** Waveform-only copy (the rest of the editor's strings live in `copy.ts`). */
export const WAVEFORM_COPY = {
  label: "Παράθυρο μετάβασης",
  hint: "Σύρε το παράθυρο ή τα άκρα του. Βέλη: 1 beat, Shift: 1 bar, Alt: είσοδος, [ ]: διάρκεια. Ροδέλα: μετακίνηση προβολής, Shift + ροδέλα: ζουμ.",
} as const;

const EPS = 1e-6;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const clamp01 = (x: number) => clamp(x, 0, 1);
const safeRate = (r: number) => (Number.isFinite(r) && r > 0 ? r : 1);

export const sourceToAudio = (lane: LaneMap, sourceS: number) => (sourceS - lane.anchorS) / safeRate(lane.rate);
export const audioToSource = (lane: LaneMap, audioS: number) => lane.anchorS + audioS * safeRate(lane.rate);

export interface ViewGeometry { centerAudioS: number; width: number; pxPerSec: number }

/** `bars` bars of the outgoing lane (each `barAudioS` audio seconds) fill `width` CSS px, centred on `centerAudioS`. */
export function viewGeometry(view: TransitionView, barAudioS: number, width: number): ViewGeometry {
  const span = Math.max(1, view.bars) * (Number.isFinite(barAudioS) && barAudioS > 0 ? barAudioS : 2);
  return { centerAudioS: view.centerAudioS, width, pxPerSec: Math.max(1, width) / span };
}
export const audioToX = (g: ViewGeometry, audioS: number) => g.width / 2 + (audioS - g.centerAudioS) * g.pxPerSec;
export const xToAudio = (g: ViewGeometry, x: number) => g.centerAudioS + (x - g.width / 2) / g.pxPerSec;

/** Audio length of the window: its bars counted on the outgoing grid in source seconds, played at `rateOut`. */
export const windowAudioS = (outGrid: BeatGrid, outStartS: number, bars: number, rateOut: number) =>
  (timeAfterBars(outGrid, outStartS, bars) - outStartS) / safeRate(rateOut);

/** Playhead x of each lane from its own source position. */
export function playheadXs(g: ViewGeometry, out: LaneMap, inn: LaneMap, p: { outS: number; inS: number }): { out: number; in: number } {
  return { out: audioToX(g, sourceToAudio(out, p.outS)), in: audioToX(g, sourceToAudio(inn, p.inS)) };
}

export interface AudioBeat extends GridBeat { audio: number }

/** A lane's beats inside the audio range [audio0, audio1], each with its audio time. */
export function laneBeats(lane: LaneMap & { grid: BeatGrid }, audio0: number, audio1: number): AudioBeat[] {
  return beatsInRange(lane.grid, audioToSource(lane, audio0), audioToSource(lane, audio1)).map(b => ({ ...b, audio: sourceToAudio(lane, b.time) }));
}

/** 0..1 height of a curve sample: full volume and flat EQ at the top, neutral filter at the middle. */
export function curveLevel(kind: "volume" | "eq" | "filter", v: number): number {
  if (kind === "volume") return clamp01(v);
  if (kind === "eq") return clamp01(1 + Math.min(0, v));
  return clamp01((v + 1) / 2);
}

/** Flat [x, y, x, y, …] for 0..1 levels spread evenly over [x0, x1]: 1 → `top`, 0 → `bottom`. */
export function curvePolyline(levels: ArrayLike<number>, x0: number, x1: number, top: number, bottom: number): number[] {
  const n = levels.length;
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    pts.push(n === 1 ? x0 : x0 + ((x1 - x0) * i) / (n - 1), bottom + (top - bottom) * clamp01(levels[i]));
  }
  return pts;
}

export type WindowHit = "start" | "end" | "body" | null;

/** Narrow brackets have a 40 px body target. Wider brackets keep the usual ±`edge` px edge targets. */
export function hitTestWindow(x: number, x0: number, x1: number, edge = EDGE_HIT_PX): WindowHit {
  if (x1 - x0 < NARROW_WINDOW_PX) return Math.abs(x - (x0 + x1) / 2) <= NARROW_WINDOW_PX / 2 ? "body" : null;
  const d0 = Math.abs(x - x0), d1 = Math.abs(x - x1);
  if (d0 <= edge || d1 <= edge) return d0 <= d1 ? "start" : "end";
  return x > x0 && x < x1 ? "body" : null;
}

/** Apple's rubber-band: past a bound the element follows less and less, never more than `dimension`. Sign kept. */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  if (overshoot === 0 || !(dimension > 0)) return 0;
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/** The beat at or before (`down`), nearest to, or at or after (`up`) `t`; list grids use their real beats inside the bar. */
export function snapToBeat(grid: BeatGrid, t: number, dir: "down" | "nearest" | "up"): number {
  if (grid.kind === "straight") {
    const x = (t - grid.anchor) / grid.period;
    const n = dir === "down" ? Math.floor(x + EPS) : dir === "up" ? Math.ceil(x - EPS) : Math.round(x);
    return grid.anchor + n * grid.period;
  }
  const bar0 = snapToBar(grid, t, "down");
  const bar1 = timeAfterBars(grid, bar0, 1);
  const inside = beatsInRange(grid, bar0 + EPS, bar1 - EPS).map(b => b.time);
  const cands = inside.length === 3 ? [bar0, ...inside, bar1] : [0, 1, 2, 3, 4].map(k => bar0 + ((bar1 - bar0) * k) / 4);
  if (dir === "down") return [...cands].reverse().find(c => c <= t + EPS) ?? bar0;
  if (dir === "up") return cands.find(c => c >= t - EPS) ?? bar1;
  return cands.reduce((best, c) => (Math.abs(c - t) < Math.abs(best - t) ? c : best), cands[0]);
}

/** One beat after (`dir` 1) or before (−1) the beat nearest `t`. */
export function stepBeat(grid: BeatGrid, t: number, dir: 1 | -1): number {
  const at = snapToBeat(grid, t, "nearest");
  return snapToBeat(grid, dir > 0 ? at + EPS * 10 : at - EPS * 10, dir > 0 ? "up" : "down");
}

/** The incoming entry after nudging its lane one beat on screen: → (`dir` 1) moves the lane right, so the entry comes a
 *  beat earlier in the track, as when dragging it. Shared by Alt+←/→ and the «Είσοδος» buttons. */
export const nudgeInLane = (grid: BeatGrid, inStartS: number, dir: 1 | -1) => stepBeat(grid, inStartS, dir === 1 ? -1 : 1);

/** The same lane direction for a whole bar, following the incoming grid's tempo and keeping the place in the bar. */
export const nudgeInLaneBar = (grid: BeatGrid, inStartS: number, dir: 1 | -1) => timeAfterBars(grid, inStartS, dir === 1 ? -1 : 1);

/**
 * The window snapped onto the grids and kept inside both tracks, in source time:
 * the outgoing start on a bar (`unit` "bar") or beat line, `bars` a whole number in 1..64, the outgoing end ≤ its duration,
 * the incoming start inside its track with `inStartS + window audio · rateIn ≤ in.duration`. When a track is
 * shorter than the window, bars shrink one at a time.
 *
 * The incoming start keeps its place between two beats: a recipe counts it back from the bass, which at the track's own
 * tempo («Έξοδος με echo») or on uneven beats is on none, and moving it takes the bass off the change. The caller that
 * picks a new one by hand (the entry's drag, `[`) puts it on a beat first.
 */
export function snapWindow(w: WindowState, out: LaneBounds, inn: LaneBounds, unit: "bar" | "beat" = "bar"): WindowState {
  const snapOut = (t: number, dir: "down" | "nearest" | "up") => (unit === "bar" ? snapToBar(out.grid, t, dir) : snapToBeat(out.grid, t, dir));
  const outLo = snapOut(0, "up");
  // A first beat a few ms before 0:00 is the track's beginning (as `firstBarLine`), not the beat after it.
  const inLo = Math.max(0, snapToBeat(inn.grid, -EARLY_BAR_S, "up"));
  const wanted = clamp(Math.round(Number.isFinite(w.bars) ? w.bars : BARS_MIN), BARS_MIN, BARS_MAX);
  for (let bars = wanted; bars >= BARS_MIN; bars--) {
    let outStart = Math.max(outLo, snapOut(w.outStartS, "nearest"));
    if (timeAfterBars(out.grid, outStart, bars) > out.duration + EPS) outStart = snapOut(timeAfterBars(out.grid, out.duration, -bars), "down");
    if (outStart < outLo - EPS || timeAfterBars(out.grid, outStart, bars) > out.duration + EPS) continue;
    const inSpan = windowAudioS(out.grid, outStart, bars, out.rate) * safeRate(inn.rate);
    let inStart = w.inStartS >= 0 ? w.inStartS : inLo;
    if (inStart + inSpan > inn.duration + EPS) {
      inStart = snapToBeat(inn.grid, inn.duration - inSpan, "down");
      if (inStart < inLo - EPS) continue;
    }
    return { outStartS: outStart, bars, inStartS: inStart };
  }
  return { outStartS: Math.max(outLo, w.outStartS), bars: BARS_MIN, inStartS: w.inStartS >= 0 ? w.inStartS : inLo };
}

/** `[`/`]`: the next length on 1, 2, 4, 8, 16, 32, 64 (a value between two steps goes to the neighbour in that direction). */
export function stepBars(bars: number, dir: 1 | -1): number {
  if (dir > 0) return BAR_STEPS.find(s => s > bars) ?? BAR_STEPS[BAR_STEPS.length - 1];
  return [...BAR_STEPS].reverse().find(s => s < bars) ?? BAR_STEPS[0];
}

export const barsLabel = (bars: number) => (bars === 1 ? "1 bar" : `${bars} bars`);

/** «μπάρες 51–58 · 8 bars»: the outgoing track's bars under the window (for screen readers). */
export function windowDescription(outGrid: BeatGrid, outStartS: number, bars: number): string {
  const a = Math.max(1, barIndexAt(outGrid, outStartS));
  const b = Math.max(a, barIndexAt(outGrid, timeAfterBars(outGrid, outStartS, bars) - barSeconds(outGrid, outStartS) / 16));
  return a === b ? `μπάρα ${a} · ${barsLabel(bars)}` : `μπάρες ${a}–${b} · ${barsLabel(bars)}`;
}

/** Per-column [rms, peak, r, g, b] of a lane's source range [t0, t1] split into `width` columns. */
export function laneColumns(detail: DetailWaveform, sourceT0: number, sourceT1: number, width: number): number[][] {
  const cols: number[][] = [];
  const n = Math.max(0, Math.floor(width));
  const step = (sourceT1 - sourceT0) / Math.max(1, n);
  for (let x = 0; x < n; x++) cols.push(sampleBands(detail, sourceT0 + x * step, sourceT0 + (x + 1) * step, [0, 0, 0, 0, 0]));
  return cols;
}
