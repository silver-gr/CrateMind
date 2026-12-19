import { beatPosition, timeAtBeat, trustedBarLine, type BeatGrid } from "./beatGrid";
import { sectionKinds, sectionParts, STRUCTURE_SURE, type StructureSection, type TrackStructure } from "./trackStructure";

export type TrackExcerpt = { kind: "groove" | "contrast" | "return"; start: number; end: number };

const BAR = 4;
const HALF = 4 * BAR;
const LENGTH = 2 * HALF;
const EPS = 1e-6;

// All candidate positions and scores are in beats on the effective grid.
type Span = { start: number; end: number };
type Candidate = Span & { score: number };

function usableGrid(grid: BeatGrid): boolean {
  if (!trustedBarLine(grid)) return false;
  if (grid.kind === "straight") return Number.isFinite(grid.anchor) && Number.isFinite(grid.period) && grid.period > 0;
  const { times, downIndex } = grid;
  return times.length > LENGTH && Number.isInteger(downIndex) && downIndex >= 0 && downIndex < times.length
    && times.every((t, i) => Number.isFinite(t) && (i === 0 || t > times[i - 1]));
}

function orderedSections(sections: StructureSection[], duration: number): boolean {
  return Array.isArray(sections) && sections.length > 0 && sections.every((s, i) =>
    s && Number.isFinite(s.start_s) && s.start_s < duration && (i === 0 || s.start_s > sections[i - 1].start_s)
    && Number.isInteger(s.beats) && s.beats > 0 && typeof s.bass === "boolean");
}

function centered(at: number, before: number, after: number, playable: Span): Candidate | null {
  const line = Math.round(at / BAR) * BAR;
  if (Math.abs(line - at) > 1 + EPS) return null;
  const start = line - HALF, end = line + HALF;
  const left = Math.max(before, playable.start), right = Math.min(after, playable.end);
  const score = Math.min(at - left, right - at);
  return start >= left - EPS && end <= right + EPS && score >= HALF - EPS ? { start, end, score } : null;
}

function bestOf(best: Candidate | null, candidate: Candidate | null): Candidate | null {
  if (!candidate) return best;
  if (!best || candidate.score > best.score + EPS) return candidate;
  return Math.abs(candidate.score - best.score) <= EPS && candidate.start < best.start ? candidate : best;
}

function bassReturn(sections: StructureSection[], boundaries: number[], playable: Span): Candidate | null {
  const kinds = sectionKinds(sections);
  const first = kinds.indexOf("main");
  if (first < 0) return null;
  let best: Candidate | null = null;
  let gap = first + 1, breakBeats = 0;
  for (let i = gap; i < kinds.length; i++) {
    if (kinds[i] === "break") breakBeats += boundaries[i + 1] - boundaries[i];
    if (kinds[i] !== "main") continue;
    // A real pause must be present even if a measured build-up leads from it into the return.
    if (breakBeats >= HALF - EPS) {
      let end = i + 1;
      while (kinds[end] === "main") end++;
      const clip = centered(boundaries[i], boundaries[gap], boundaries[end], playable);
      best = bestOf(best, clip);
    }
    gap = i + 1;
    breakBeats = 0;
  }
  return best;
}

function contrast(
  parts: ReturnType<typeof sectionParts>, boundaries: number[], playable: Span, returning: Span | null,
): Candidate | null {
  let measured: Candidate | null = null, breakOnset: Candidate | null = null;
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i], previous = parts[i - 1];
    const entersBreak = part.baseKind === "break" && previous.baseKind === "main";
    if (!part.change && !entersBreak) continue;
    const clip = centered(boundaries[i], boundaries[i - 1], boundaries[i + 1], playable);
    if (!clip) continue;
    // A mapped change needs clear separation. A break onset without another measured change
    // needs more room so the two clips do not simply repeat both ends of a short break.
    const gap = part.change ? BAR : HALF;
    if (returning && clip.end + gap > returning.start && returning.end + gap > clip.start) continue;
    if (part.change) measured = bestOf(measured, clip);
    else breakOnset = bestOf(breakOnset, clip);
  }
  return measured ?? breakOnset;
}

function groove(
  parts: ReturnType<typeof sectionParts>, boundaries: number[], playable: Span, occupied: Span[],
): Candidate | null {
  let best: Candidate | null = null;
  const consider = (from: number, to: number) => {
    const first = Math.ceil((from - EPS) / BAR) * BAR;
    const last = Math.floor((to + EPS) / BAR) * BAR - LENGTH;
    if (last < first) return;
    // Centre the clip on the largest stable stretch, with the earlier bar winning a tie.
    const start = first + Math.floor((last - first) / (2 * BAR)) * BAR;
    best = bestOf(best, { start, end: start + LENGTH, score: to - from });
  };
  for (const [i, part] of parts.entries()) {
    if (part.baseKind !== "main" || part.kind === "buildup" || part.kind === "breakdown") continue;
    let start = Math.max(boundaries[i], playable.start);
    const end = Math.min(boundaries[i + 1], playable.end);
    for (const clip of occupied) {
      consider(start, Math.min(clip.start, end));
      start = Math.max(start, clip.end);
    }
    consider(start, end);
  }
  return best;
}

/** Representative eight-bar passages, in audition order. The map can support fewer than three. */
export function trackExcerpts(
  grid: BeatGrid | null, structure: TrackStructure | null | undefined, duration: number | null | undefined,
): TrackExcerpt[] {
  if (!grid || !usableGrid(grid) || !structure || !Number.isFinite(structure.quality) || structure.quality < STRUCTURE_SURE
    || duration == null || !Number.isFinite(duration) || duration <= 0 || !orderedSections(structure.sections, duration)) return [];

  // The beat helpers extrapolate a list's timing. Excerpts need measured beats at both ends.
  const start = beatPosition(grid, grid.kind === "list" ? Math.max(0, grid.times[0]) : 0);
  const end = beatPosition(grid, grid.kind === "list" ? Math.min(duration, grid.times[grid.times.length - 1]) : duration);
  if (!(end - start >= LENGTH - EPS) || ![start, end].every(n => Math.abs(n) < Number.MAX_SAFE_INTEGER)) return [];
  const playable = { start, end };

  const position = (time: number) => {
    const n = beatPosition(grid, time);
    const beat = Math.round(n);
    // Section starts are stored to the nearest millisecond. Recover a beat rounded by that storage precision.
    return Math.abs(time - timeAtBeat(grid, beat)) <= 0.000501 ? beat : n;
  };
  const { sections } = structure;
  const returning = bassReturn(sections, [...sections.map(s => position(s.start_s)), end], playable);
  const parts = sectionParts(sections, duration);
  const boundaries = [...parts.map(p => position(p.start_s)), end];
  const change = contrast(parts, boundaries, playable, returning);
  const occupied = [returning, change].filter(clip => clip !== null).sort((a, b) => a.start - b.start);
  const stable = groove(parts, boundaries, playable, occupied);

  const selected: [TrackExcerpt["kind"], Span | null][] = [["groove", stable], ["contrast", change], ["return", returning]];
  return selected.flatMap(([kind, clip]) => {
    if (!clip) return [];
    const start = Math.max(0, timeAtBeat(grid, clip.start));
    const end = Math.min(duration, timeAtBeat(grid, clip.end));
    return end > start ? [{ kind, start, end }] : [];
  });
}
