import { beatPhase, beatPosition, timeAtBeat, trustedBarLine, type BeatGrid } from "./beatGrid";
import { phaseShift, type SyncFold } from "./deckSync";
import { entryTimingFits } from "./entryTiming";
import { bassReturnCues, cueForDrop, mixPlan, onGrid, PREP_BEATS, type CuePlacement, type MixDeck, type MixExit, type MixPointWhy } from "./mixPoint";
import { quantizeGrid } from "./quantize";
import { sectionKinds, type BaseSectionKind } from "./trackStructure";

export type NextUpIncoming = MixDeck & { entryCue?: number | null };
type BassRun = { bars: number; end: number; until: BaseSectionKind | "end" };
export type NextUpEntry = { placement: CuePlacement; fold: SyncFold; run: BassRun; beatsToPress: number };
export type NextUpEntryOptions = { fold: SyncFold; exit: MixExit; preDropBars: 0 | 4 | 8 | 16 };

const EPS = 1e-6;
const CUE_SLOP = 0.02;
const beforeEnd = (t: number, duration: number) => Number.isFinite(t) && t >= 0 && t < duration;
const onBeat = (grid: BeatGrid, at: number) =>
  beatPhase(grid, at) >= 0 && Math.abs(timeAtBeat(grid, Math.round(beatPosition(grid, at))) - at) <= CUE_SLOP;

function bassRun(incoming: MixDeck, grid: BeatGrid, drop: number): BassRun | null {
  const sections = incoming.structure?.sections ?? [];
  const kinds = sectionKinds(sections);
  let i = sections.findIndex((section, index) => kinds[index] === "main" && Math.abs(onGrid(grid, section.start_s) - drop) <= EPS);
  if (i < 0) return null;
  while (kinds[i + 1] === "main") i++;
  const next = sections[i + 1];
  const end = next ? Math.min(incoming.duration, onGrid(grid, next.start_s)) : incoming.duration;
  const until = next && end < incoming.duration ? kinds[i + 1] : "end";
  if (!Number.isFinite(end) || end <= drop) return null;
  const startBeat = beatPosition(grid, drop);
  let measuredEnd = end;
  if (grid.kind === "list") {
    const last = grid.times.length - 1;
    if (end > grid.times[last]) {
      // An ordinary fractional beat after the final measured beat adds no full bars.
      // A longer unmeasured stretch cannot be described as a measured run to EOF.
      const gap = grid.times[last] - grid.times[last - 1];
      if (until !== "end" || !(end - grid.times[last] < gap)) return null;
      measuredEnd = grid.times[last];
    }
  }
  if (beatPhase(grid, measuredEnd) < 0) return null;
  const beats = beatPosition(grid, measuredEnd) - startBeat;
  if (!Number.isFinite(beats) || beats < 4 - EPS) return null;
  return { bars: Math.floor((beats + EPS) / 4), end, until };
}

/** Re-evaluate the exact displayed entry. A fallback exit or another cue cannot satisfy it. */
export function reachableNextUpEntry(out: MixDeck, incoming: NextUpIncoming, entry: NextUpEntry, first: MixExit): NextUpEntry | null {
  const { placement, fold } = entry;
  const { cue, drop, target, pressAt } = placement;
  const og = quantizeGrid(out.grid, out.bpm);
  const ig = quantizeGrid(incoming.grid, incoming.bpm);
  if (!trustedBarLine(og) || !trustedBarLine(ig) || !Number.isFinite(out.duration) || !Number.isFinite(incoming.duration)
    || !beforeEnd(out.position, out.duration) || !beforeEnd(target.time, out.duration)
    || !beforeEnd(cue, incoming.duration) || !beforeEnd(drop.time, incoming.duration)
    || cue > drop.time + EPS || out.position >= pressAt
    || (incoming.entryCue != null && Math.abs(incoming.entryCue - cue) > EPS)
    || (out.exitCue != null && !onBeat(og, out.exitCue))
    || beatPhase(og, out.position) < 0 || beatPhase(og, target.time) < 0 || beatPhase(ig, drop.time) < 0) return null;

  const shift = phaseShift({ grid: ig, position: cue }, { grid: og, position: pressAt }, 0, fold);
  if (shift === null || Math.abs(shift) > CUE_SLOP || !entryTimingFits(out, incoming, placement, fold)) return null;
  const plan = mixPlan(out, { ...incoming, position: cue }, fold, placement, first);
  if (typeof plan === "string" || plan.target.kind !== target.kind || Math.abs(plan.target.time - target.time) > EPS
    || Math.abs(plan.pressAt - pressAt) > EPS || plan.beatsToPress <= 0) return null;
  const run = bassRun(incoming, ig, drop.time);
  return run && { placement, fold, run, beatsToPress: plan.beatsToPress };
}

export function sameNextUpEntry(a: NextUpEntry, b: NextUpEntry): boolean {
  const x = a.placement, y = b.placement;
  return a.fold === b.fold && x.cue === y.cue && x.pressAt === y.pressAt && x.leadBars === y.leadBars
    && x.drop.kind === y.drop.kind && x.drop.time === y.drop.time
    && x.target.kind === y.target.kind && x.target.time === y.target.time
    // Container and decoded EOF can differ slightly. The new duration already bounds the cue and measured bars.
    && a.run.bars === b.run.bars && a.run.until === b.run.until && (a.run.until === "end" || a.run.end === b.run.end);
}

/** Preserve the recommendation order. Within a track, prefer the entry with the longest measured run. */
export function planNextUpEntry(out: MixDeck, inc: NextUpIncoming, options: NextUpEntryOptions): NextUpEntry | MixPointWhy {
  if (!trustedBarLine(out.grid)) return "grid-out";
  if (!trustedBarLine(inc.grid)) return "grid-in";
  const { fold, exit, preDropBars } = options;
  let best: NextUpEntry | null = null;
  // The mix helpers try exits in preference order. Keep going when Sync or the
  // measured incoming run disqualifies a placement, and compare the valid entries.
  const accept = (placement: CuePlacement) => {
    const provisional: NextUpEntry = { placement, fold, run: { bars: 0, end: 0, until: "end" }, beatsToPress: 0 };
    const plan = reachableNextUpEntry(out, inc, provisional, exit);
    if (!plan || plan.beatsToPress < PREP_BEATS - EPS) return false;
    if (!best || plan.run.bars > best.run.bars) best = plan;
    return true;
  };
  const cue = inc.entryCue;
  let opening: CuePlacement | MixPointWhy;
  if (cue == null) {
    opening = cueForDrop(out, inc, fold, null, exit, preDropBars, accept);
    bassReturnCues(out, inc, fold, null, exit, preDropBars, accept);
  } else {
    // An authored cue determines its own lead, independent of the preference for generated placements.
    const grid = quantizeGrid(inc.grid, inc.bpm);
    if (!grid || !onBeat(grid, cue)) return "no-target";
    const cued = { ...inc, position: cue };
    opening = cueForDrop(out, cued, fold, null, exit, 0);
    const returns = bassReturnCues(out, inc, fold, null, exit, 0);
    const candidates = [
      ...(typeof opening === "string" ? [] : [opening]),
      ...(typeof returns === "string" ? [] : returns),
    ];
    const next = candidates.filter(p => p.drop.time >= cue - CUE_SLOP)
      .sort((a, b) => a.drop.time - b.drop.time)[0];
    if (next) mixPlan(out, cued, fold, { ...next, cue }, exit, undefined, ({ drop, target, leadBeats, pressAt }) =>
      accept({ cue, drop, target, leadBars: leadBeats / 4, pressAt, placed: true }));
  }
  return best ?? (typeof opening === "string" && opening !== "no-target" ? opening : "no-target");
}
