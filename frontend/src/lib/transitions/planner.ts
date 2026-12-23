// Plans one transition from the two decks' grids and cues (pure). Bars are counted on the outgoing grid in SOURCE seconds;
// the window lasts `windowAudioS` of audio at the outgoing rate, during which the incoming deck consumes source at `rateIn ?? 1`.
import { barSeconds, beatPosition, snapToBar, timeAfterBars, type BeatGrid } from "../beatGrid";
import { STRUCTURE_SURE } from "../trackStructure";
import type { TrackCue } from "../types";
import { curvesAt, sampleCurves, type CurveSet } from "./curves";
import { ECHO_CUT_U, echoLineCutU, echoWindow, type EchoWindow } from "./echoOut";
import { recipeOf, recipeWindow } from "./recipePlacement";
import { barsForIntro, bassEntryS, structureInStart, structureOutStart, swapBar, type LaneStructure } from "./structurePlacement";
import { BARS_MAX, BARS_MIN, type TransitionParams } from "./types";

export interface LaneInput {
  trackId: number; grid: BeatGrid | null; duration: number; cues: TrackCue[]; rate: number; onEngine: boolean;
  /** The track's measured sections: with them (and phrase lines on the grid) an unsaved window is timed from the structure. */
  structure?: LaneStructure | null;
  /** Outgoing lane: a structure window may not start before this (the playhead in a set mix). */
  notBeforeS?: number;
  /** Outgoing lane: where its last audible sound ends (a file can end in silence); unknown: the file's end. */
  soundEndS?: number | null;
  /** Incoming lane: whole bars of intro to play before its first bass, when structure timing can place them. */
  introBars?: 16 | 32;
}

export interface TransitionPlan {
  kind: "mix" | "cut";
  /** Source seconds on the outgoing track; equal on a cut (the cut point). */
  outStartS: number;
  outEndS: number;
  /** Source seconds the incoming deck starts at and has reached by the window's end. */
  inStartS: number;
  inEndS: number;
  windowAudioS: number;
  bars: number;
  rateIn: number | null;
  rampBackBars: 8;
  loop: { start: number; end: number } | null;
  curves: CurveSet | null;
  reasons: string[];
  /** Only with the volume curves that cut under an echo: when the outgoing deck's Echo rises. */
  echo?: EchoWindow;
}

/** Largest incoming rate change a tempo match may use (same limit as the backend's resolver). */
export const MAX_TEMPO_DEVIATION = 0.16;
const EPS = 1e-6;

/**
 * The incoming deck's rate that matches the outgoing deck's tempo: fold(outGridTempo·rateOut / inGridTempo) into
 * [0.7071, 1.4142); null when it is more than 16 % from 1 (the backend's `tempo_match_rate` is the same quantity).
 */
export function tempoMatchRate(outGridTempo: number, rateOut: number, inGridTempo: number): number | null {
  if (![outGridTempo, rateOut, inGridTempo].every(x => Number.isFinite(x) && x > 0)) return null;
  let r = (outGridTempo * rateOut) / inGridTempo;
  while (r >= Math.SQRT2) r /= 2;
  while (r < Math.SQRT1_2) r *= 2;
  return Math.abs(r - 1) > MAX_TEMPO_DEVIATION ? null : r;
}

/** The most «Αυτόματο» lets two tempos that do not match run side by side: 24 to 48 bars of it are 40 to 80 seconds. */
const UNMATCHED_BARS = 8;

/** Above this much stretch a pair gets a warning chip (the match itself is allowed up to MAX_TEMPO_DEVIATION). */
export const STRETCH_WARN = 0.08;

/** How far the incoming tempo must move to match the outgoing one: |fold(out / in) − 1|, uncapped; null on bad input. */
export function tempoDeviation(outTempo: number, inTempo: number): number | null {
  if (![outTempo, inTempo].every(x => Number.isFinite(x) && x > 0)) return null;
  let r = outTempo / inTempo;
  while (r >= Math.SQRT2) r /= 2;
  while (r < Math.SQRT1_2) r *= 2;
  return Math.abs(r - 1);
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const cueTimes = (cues: TrackCue[], kind: TrackCue["kind"]) =>
  cues.filter(c => c.kind === kind).map(c => c.position_ms / 1000).filter(Number.isFinite).sort((a, b) => a - b);
const beatS = (grid: BeatGrid, t: number) => barSeconds(grid, t) / 4;

/** The first entry cue on its bar (raw when `grid` is null); null without one. */
export function entryCueS(inn: LaneInput, grid: BeatGrid | null): number | null {
  const entry = cueTimes(inn.cues, "entry")[0];
  if (entry == null || !grid) return entry ?? null;
  const s = snapToBar(grid, entry, "nearest");
  return s >= 0 ? s : snapToBar(grid, entry, "up");
}
/** The last exit cue after the midpoint, on its bar; null without one. */
export function exitCueS(out: LaneInput, grid: BeatGrid): number | null {
  const exits = cueTimes(out.cues, "exit").filter(t => t > out.duration / 2);
  return exits.length ? snapToBar(grid, exits[exits.length - 1], "nearest") : null;
}

/** Incoming start: the saved anchor, else the entry cue, else the first downbeat at or after 0:00 (0 when `grid` is null). */
function inAnchor(inn: LaneInput, grid: BeatGrid | null, params: TransitionParams, reasons: string[]): number {
  if (params.in_anchor_s != null) return clamp(params.in_anchor_s, 0, inn.duration);
  const entry = entryCueS(inn, grid);
  if (entry == null) return grid ? snapToBar(grid, 0, "up") : 0;
  reasons.push("entry_cue");
  return entry;
}

/** Less silence than this after the last sound is no silent ending. */
const SILENT_TAIL_S = 1;
/** Where the outgoing sound ends: the file's end unless a silent ending follows it. */
const soundEnd = (out: LaneInput) => (out.soundEndS != null && out.duration - out.soundEndS >= SILENT_TAIL_S ? out.soundEndS : out.duration);
/** Where a cut hands over: the file's end or, before a silent ending, the first bar line at or after the sound's end (without a grid the sound's end). */
export function cutPoint(out: LaneInput): number {
  const end = soundEnd(out);
  return out.grid && end < out.duration ? Math.min(snapToBar(out.grid, end, "up"), out.duration) : end;
}

/** The lane's structure, when its grid carries the phrase lines measured with it. */
const structureOf = (lane: LaneInput) => (lane.structure && lane.grid?.phrases?.length ? lane.structure : null);
/** Bars after the window start at which the incoming bass is heard. */
const swapBarOf = (params: TransitionParams, bars: number) => swapBar(params.eq_curve, params.filter_curve, bars, params.volume_curve);

/** Outgoing start for `bars`: the saved anchor, else the last exit cue after the midpoint, else the structure's phrase line, else the last bar line that fits the window before the sound's end. */
function outAnchor(out: LaneInput, grid: BeatGrid, params: TransitionParams, bars: number, reasons: string[]): number {
  if (params.out_anchor_s != null) return clamp(params.out_anchor_s, 0, out.duration);
  const exit = exitCueS(out, grid);
  if (exit != null) {
    reasons.push("exit_cue");
    return exit;
  }
  const structure = structureOf(out);
  const fromStructure = structure && structureOutStart(grid, out.duration, structure, bars, swapBarOf(params, bars), out.notBeforeS);
  if (fromStructure != null) {
    reasons.push("structure_out");
    return fromStructure;
  }
  const end = soundEnd(out);
  let s = snapToBar(grid, end - barSeconds(grid, end) * (bars + 1), "down");
  // Irregular grids: step back a bar at a time (bounded) until the window ends inside the track.
  for (let i = 0; i < 32 && s > 0 && timeAfterBars(grid, s, bars) > end + EPS; i++) s = timeAfterBars(grid, s, -1);
  return s;
}

interface Fit { outStartS: number; outEndS: number; inStartS: number; inEndS: number; windowAudioS: number; bars: number; rateIn: number | null; reasons: string[]; intro?: number }

/** Try one whole intro window, reducing only a lead whose swap cannot fit the supported bar range. */
function fitIntro(out: LaneInput, inn: LaneInput, params: TransitionParams, structure: LaneStructure, todayInS: number, requestedBars: number, base: string[]): Fit | null {
  const outGrid = out.grid!, inGrid = inn.grid!;
  const bass = bassEntryS(structure, inGrid, inn.duration);
  if (!((structure.quality ?? 0) >= STRUCTURE_SURE) || bass == null) return null;
  const todayOutS = outAnchor(out, outGrid, params, requestedBars, []);
  const rateAt = (outS: number, inS: number) => params.tempo_match
    ? tempoMatchRate(60 / beatS(outGrid, outS), out.rate, 60 / beatS(inGrid, inS)) : null;
  const available = Math.floor((beatPosition(inGrid, bass) - beatPosition(inGrid, todayInS)) / 4 + EPS);
  for (let intro = Math.min(inn.introBars!, available); intro >= 4; intro--) {
    const inStartS = timeAfterBars(inGrid, bass, -intro);
    const leadAudioS = (bass - inStartS) / (rateAt(todayOutS, inStartS) ?? 1);
    const k = Math.round(leadAudioS / (barSeconds(outGrid, todayOutS) / out.rate));
    const bars = barsForIntro(k, params.eq_curve, params.filter_curve);
    if (bars == null) continue;
    // At an end swap k/(2·bars) is exactly the cut: these two curves still leave the intro's first half silent.
    const namedCut = !params.curve_points?.volume?.in && (params.volume_curve === "center_cut" || params.volume_curve === "echo_out");
    if (namedCut || curvesAt(params, k / (2 * bars), 1 / (4 * bars)).volume.in <= 0) return null;
    const reasons = [...base];
    const outStartS = outAnchor(out, outGrid, params, bars, reasons);
    const outEndS = timeAfterBars(outGrid, outStartS, bars);
    const windowAudioS = (outEndS - outStartS) / out.rate;
    const rateIn = rateAt(outStartS, inStartS);
    const inEndS = inStartS + windowAudioS * (rateIn ?? 1);
    const swapAudioS = (timeAfterBars(outGrid, outStartS, k) - outStartS) / out.rate;
    // Automation stretches across elapsed audio, so a changing grid must fit both its bar line and the audible swap.
    const curveSwapAudioS = (k / bars) * windowAudioS;
    const bassAudioS = (bass - inStartS) / (rateIn ?? 1);
    const toleranceAudioS = barSeconds(inGrid, bass) / (2 * (rateIn ?? 1));
    if (inStartS < todayInS - EPS || outStartS < Math.max(0, out.notBeforeS ?? 0) - EPS || !(windowAudioS > 0)
      || outEndS > out.duration + EPS || inEndS > inn.duration + EPS || Math.abs(swapAudioS - bassAudioS) > toleranceAudioS + EPS
      || Math.abs(curveSwapAudioS - bassAudioS) > toleranceAudioS + EPS) return null;
    if (params.tempo_match && rateIn == null) reasons.push("bpm_out_of_range");
    reasons.push("structure_in", "structure_intro");
    return { outStartS, outEndS, inStartS, inEndS, windowAudioS, bars, rateIn, reasons, intro };
  }
  return null;
}

/** The anchors and window for the requested bars, halving the bars (down to 1) until both tracks hold it; null window = no room/grid. */
function fitWindow(out: LaneInput, inn: LaneInput, params: TransitionParams): { fit: Fit | null; inStartS: number; reasons: string[] } {
  const base: string[] = [];
  const hasGrids = out.grid != null && inn.grid != null;
  const todayInS = inAnchor(inn, hasGrids ? inn.grid : null, params, base);
  if (!out.grid || !inn.grid) return { fit: null, inStartS: todayInS, reasons: [...base, "no_grid"] };
  if (out.grid.estimated || inn.grid.estimated) base.push("grid_estimated");
  const outGrid = out.grid, inGrid = inn.grid;
  // The incoming side is timed from its structure only when nothing was chosen for it (no saved anchor, no entry cue).
  const inStructure = params.in_anchor_s == null && !base.includes("entry_cue") ? structureOf(inn) : null;
  // `|| BARS_MIN`: a missing or NaN bars value would never fit and never halve, looping forever.
  let bars = clamp(Math.round(params.bars) || BARS_MIN, BARS_MIN, BARS_MAX);
  // A recipe finds its own window and length; a saved anchor on either side means the row's own values play.
  const recipe = recipeOf(params), free = params.out_anchor_s == null && params.in_anchor_s == null;
  // «Αυτόματο» chose its length by the files' tempos. The pitch the outgoing track plays at can take the next one out of a match's reach.
  if (recipe && free && params.preset === "auto" && params.tempo_match
    && tempoMatchRate(60 / beatS(outGrid, outAnchor(out, outGrid, params, bars, [])), out.rate, 60 / beatS(inGrid, todayInS)) == null) bars = Math.min(bars, UNMATCHED_BARS);
  const placed = recipe && free ? recipeWindow(out, inn, recipe, bars, params) : null;
  if (placed) {
    const { outStartS, inStartS, reasons: why } = placed, reasons = [...base, ...why];
    const outEndS = timeAfterBars(outGrid, outStartS, placed.bars), windowAudioS = (outEndS - outStartS) / out.rate;
    const rateIn = params.tempo_match ? tempoMatchRate(60 / beatS(outGrid, outStartS), out.rate, 60 / beatS(inGrid, inStartS)) : null;
    if (params.tempo_match && rateIn == null) reasons.push("bpm_out_of_range");
    return { fit: { outStartS, outEndS, inStartS, inEndS: inStartS + windowAudioS * (rateIn ?? 1), windowAudioS, bars: placed.bars, rateIn, reasons }, inStartS, reasons };
  }
  if (!recipe && inn.introBars != null && inStructure && params.preset !== "none" && params.bars > 0 && out.onEngine && inn.onEngine) {
    const fit = fitIntro(out, inn, params, inStructure, todayInS, bars, base);
    if (fit) return { fit, inStartS: fit.inStartS, reasons: fit.reasons };
    base.push("intro_skipped");
  }
  for (;;) {
    const reasons = [...base];
    const outStartS = outAnchor(out, outGrid, params, bars, reasons);
    const outEndS = timeAfterBars(outGrid, outStartS, bars);
    const windowAudioS = (outEndS - outStartS) / out.rate;
    /** The match rate with the incoming beat length read at `t`. */
    const rateAt = (t: number) => (params.tempo_match ? tempoMatchRate(60 / beatS(outGrid, outStartS), out.rate, 60 / beatS(inGrid, t)) : null);
    let inStartS = todayInS, rateIn = rateAt(inStartS);
    const bassIn = inStructure && bassEntryS(inStructure, inGrid, inn.duration);
    if (inStructure && bassIn != null) {
      // The lead puts the first bass on the swap; the rate then comes from the start itself, as for any other start.
      const leadS = (swapBarOf(params, bars) / bars) * windowAudioS * (rateAt(bassIn) ?? 1);
      const s = structureInStart(inGrid, inn.duration, inStructure, leadS, todayInS);
      if (s != null && s + windowAudioS * (rateAt(s) ?? 1) <= inn.duration + EPS) {
        inStartS = s; rateIn = rateAt(s);
        reasons.push("structure_in");
      }
    }
    const inEndS = inStartS + windowAudioS * (rateIn ?? 1);
    // A recipe can be 48 bars long: with its start behind the playhead it halves too, where it would end as a cut.
    const behind = recipe != null && bars > BARS_MIN && params.out_anchor_s == null && !reasons.includes("exit_cue") && outStartS < (out.notBeforeS ?? 0) - EPS;
    if (!behind && outStartS >= 0 && windowAudioS > 0 && outEndS <= out.duration + EPS && inEndS <= inn.duration + EPS) {
      if (params.tempo_match && rateIn == null) reasons.push("bpm_out_of_range");
      return { fit: { outStartS, outEndS, inStartS, inEndS, windowAudioS, bars, rateIn, reasons }, inStartS, reasons };
    }
    if (bars === BARS_MIN) return { fit: null, inStartS: todayInS, reasons: [...base, "no_room"] };
    bars = Math.max(BARS_MIN, Math.floor(bars / 2));
  }
}

/** Where the window sits in each track and how many bars fit (0 bars when it does not fit or a grid is missing); for a
 *  recipe also the bar at which the bass (or the cut) changes tracks. */
export function resolveAnchors(out: LaneInput, inn: LaneInput, params: TransitionParams): { outStartS: number; inStartS: number; bars: number; reasons: string[]; intro?: number; swapBar?: number } {
  const { fit, inStartS, reasons } = fitWindow(out, inn, params);
  return fit ? { outStartS: fit.outStartS, inStartS: fit.inStartS, bars: fit.bars, reasons, ...(fit.intro != null && { intro: fit.intro }), ...(recipeOf(params) && { swapBar: swapBarOf(params, fit.bars) }) } : { outStartS: cutPoint(out), inStartS, bars: 0, reasons };
}

const cutPlan = (out: LaneInput, inStartS: number, reasons: string[]): TransitionPlan => ({
  kind: "cut", outStartS: cutPoint(out), outEndS: cutPoint(out), inStartS, inEndS: inStartS, windowAudioS: 0, bars: 0,
  rateIn: null, rampBackBars: 8, loop: null, curves: null, reasons,
});

/**
 * A mix plan, or a cut at the outgoing track's end (`cutPoint`) when there is nothing to mix: preset «none», an element deck on either
 * side, a missing grid (`no_grid`) or no room for even 1 bar (`no_room`).
 */
export function planTransition(out: LaneInput, inn: LaneInput, params: TransitionParams): TransitionPlan {
  if (params.preset === "none" || !out.onEngine || !inn.onEngine) {
    const reasons: string[] = [];
    return cutPlan(out, inAnchor(inn, out.grid && inn.grid, params, reasons), reasons);
  }
  const { fit, inStartS, reasons } = fitWindow(out, inn, params);
  if (!fit || !out.grid) return cutPlan(out, inStartS, reasons);
  const span = fit.outEndS - fit.outStartS;
  const beat = beatS(out.grid, fit.outStartS);
  const loop = params.loop_beats ? { start: fit.outStartS, end: Math.min(fit.outEndS, fit.outStartS + params.loop_beats * beat) } : null;
  const curves = sampleCurves(params, Math.max(64, Math.round(fit.windowAudioS * 30)), beat / span, fit.bars);
  return {
    kind: "mix", outStartS: fit.outStartS, outEndS: fit.outEndS, inStartS: fit.inStartS, inEndS: fit.inEndS,
    windowAudioS: fit.windowAudioS, bars: fit.bars, rateIn: fit.rateIn, rampBackBars: 8, loop, curves, reasons,
    ...((params.volume_curve === "echo_out" || params.volume_curve === "echo_line") && !params.curve_points?.volume?.out
      && { echo: echoWindow(beat / span, params.volume_curve === "echo_line" ? echoLineCutU(fit.bars) : ECHO_CUT_U) }),
  };
}
