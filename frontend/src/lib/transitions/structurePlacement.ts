// Where a transition window sits when it is timed from the tracks' measured structure (pure): the incoming track's first
// bass lands on the bass swap, and the swap sits on the outgoing phrase line where its bass stops. Times are source seconds.
import { beatPosition, snapToBar, timeAfterBars, timeAtBeat, type BeatGrid } from "../beatGrid";
import { sectionKinds, type TrackStructure } from "../trackStructure";
import { leadBars, ringLeadBars } from "./curves";
import type { EqCurve, FilterCurve, VolumeCurve } from "./types";

/** What the planner reads of a structure; the phrase lines come from the lane's own grid (`grid.phrases`). */
export type LaneStructure = Pick<TrackStructure, "sections"> & { quality?: number };

const EPS = 1e-6;

/**
 * A measured point as the planner times it: on its nearest bar line when it sits a beat or less off it; two beats off,
 * it keeps its own beat, because there the phrase really starts in the middle of a bar.
 */
export function structureLine(grid: BeatGrid, t: number): number {
  const beat = Math.round(beatPosition(grid, t));
  return timeAtBeat(grid, beat % 2 === 0 ? beat : 4 * Math.round(beat / 4));
}

/**
 * The bars after the window start at which the incoming bass is heard. An incoming high-pass opens only at the end,
 * whatever the EQ does; curves without a bass swap count the window end as theirs (a decision, not read from the curves).
 * A recipe's swap is where its curves have it; «Έξοδος με echo» cuts at the middle, which only its volume says.
 */
export function swapBar(eq: EqCurve, filter: FilterCurve, bars: number, volume?: VolumeCurve): number {
  if (filter === "hpf_in" || filter === "hpf_in_hpf_out" || filter === "hpf_in_lpf_out") return bars;
  if (eq === "bass_swap_start" || eq === "fade_out_start") return 0;
  if (eq === "bass_swap_beat") return leadBars(bars);
  if (eq === "bass_swap_ring") return ringLeadBars(bars);
  if (volume === "echo_line") return Math.floor(bars / 2);
  if (eq === "bass_swap_center" || eq === "bass_swap_staged" || eq === "three_band") return Math.floor(bars / 2);
  return bars;
}

/** «Εισαγωγή» keeps the longest window it had when it was built, so a saved intro choice places its pairs as before. */
const INTRO_BARS_MAX = 32;
/** Smallest supported window with `k` bars before its swap; a swap at the start cannot hold an intro. */
export function barsForIntro(k: number, eq: EqCurve, filter: FilterCurve): number | null {
  if (!Number.isInteger(k) || k < 1) return null;
  for (let bars = 1; bars <= INTRO_BARS_MAX; bars++) if (swapBar(eq, filter, bars) === k) return bars;
  return null;
}

/** A section's start as the planner times it. The analysis can count from the bar line two beats from the section's start, where the bass really enters. */
export function sectionLine(grid: BeatGrid, startS: number): number {
  return phraseBars(grid).find(line => Math.abs(beatPosition(grid, line) - beatPosition(grid, startS)) < 2.5) ?? structureLine(grid, startS);
}

/**
 * The line where the bass first comes in, when an intro precedes it and it is in the track's first half; else null.
 * With a build-up before it, this is the drop: the build-up's bass plays through the lead-in, as an intro would.
 */
export function bassEntryS(s: LaneStructure, grid: BeatGrid, duration: number): number | null {
  const first = sectionKinds(s.sections).indexOf("main");
  if (first < 1) return null;
  const t = sectionLine(grid, s.sections[first].start_s);
  return t <= duration / 2 ? t : null;
}

/** Where the bass stops for good (the outro's start); null when the track ends with bass. */
export function bassStopS(s: LaneStructure): number | null {
  const outro = sectionKinds(s.sections).indexOf("outro");
  return outro < 0 ? null : s.sections[outro].start_s;
}

/** The grid's phrase lines where the planner puts them (`structureLine`), sorted, without duplicates. */
export function phraseBars(grid: BeatGrid): number[] {
  const lines = (grid.phrases ?? []).map(t => structureLine(grid, t)).sort((a, b) => a - b);
  return lines.filter((t, i) => i === 0 || t - lines[i - 1] > EPS);
}

/** The phrase lines a swap can sit on, latest first: in the track's second half, at or before the bass stop (a bass that
 *  stops up to two beats early still ends on its line). */
export function outgoingLines(grid: BeatGrid, duration: number, s: LaneStructure): number[] {
  const stop = bassStopS(s);
  const limit = stop == null ? Infinity : timeAfterBars(grid, structureLine(grid, stop), 0.5);
  return phraseBars(grid).filter(t => t >= duration / 2 - EPS && t <= limit + EPS).reverse();
}

/**
 * The outgoing window start that puts the swap (`k` bars in) on the latest of the `outgoingLines` whose whole window is
 * inside the track and not before `notBeforeS`; null when no line qualifies.
 */
export function structureOutStart(grid: BeatGrid, duration: number, s: LaneStructure, bars: number, k: number, notBeforeS?: number): number | null {
  const earliest = Math.max(snapToBar(grid, 0, "up"), notBeforeS ?? -Infinity);
  for (const line of outgoingLines(grid, duration, s)) {
    const w = timeAfterBars(grid, line, -k);
    if (w >= earliest - EPS && timeAfterBars(grid, w, bars) <= duration + EPS) return w;
  }
  return null;
}

/** The incoming start about `leadS` before the first bass, a whole number of bars before it; null without a bass entry or when it is before today's start. */
export function structureInStart(grid: BeatGrid, duration: number, s: LaneStructure, leadS: number, todayStartS: number): number | null {
  const entry = bassEntryS(s, grid, duration);
  if (entry == null) return null;
  const beat = Math.round(beatPosition(grid, entry));
  const start = timeAtBeat(grid, beat + 4 * Math.round((beatPosition(grid, entry - leadS) - beat) / 4));
  return start >= todayStartS - EPS ? start : null;
}
