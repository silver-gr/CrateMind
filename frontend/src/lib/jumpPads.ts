// Jump pads (the controller's FADER CUTS pad mode): the eight pads move the deck by whole bars, and with Shift to the
// track's measured parts. Pure: where a pad would land, or null when that jump cannot be made.
import { snapToBar, timeAfterBars, type BeatGrid } from "./beatGrid";
import { cueJump, quantizeGrid } from "./quantize";
import { realDrops, sectionKinds, type StructureSection } from "./trackStructure";

/** Pads 1–8: the top row goes back, the bottom row forward, each from the centre outwards in size. */
export const JUMP_BARS = [-32, -16, -8, -4, 4, 8, 16, 32] as const;
export const JUMP_BAR_LABELS: readonly string[] = JUMP_BARS.map(bars => (bars < 0 ? `−${-bars}` : `+${bars}`));
export const jumpBarTitle = (bars: number) => `${Math.abs(bars)} bars ${bars < 0 ? "πίσω" : "μπροστά"}`;

/** Shift + pads 1–8. */
export const PART_JUMP_LABELS = ["Αρχή", "Πρώτο μπάσο", "Προηγ. μέρος", "Επόμ. μέρος", "Επόμ. drop", "Επόμ. break", "Τελευτ. drop", "Τελευτ. μέρος"] as const;
export const PART_JUMP_TITLES = [
  "Η πρώτη γραμμή bar του track", "Εκεί που μπαίνει το μπάσο για πρώτη φορά", "Η αρχή του προηγούμενου μέρους", "Η αρχή του επόμενου μέρους",
  "Το επόμενο σημείο όπου μπαίνει το μπάσο (drop ή επιστροφή μπάσου)", "Η αρχή του επόμενου break",
  "Το τελευταίο σημείο όπου μπαίνει το μπάσο", "Η αρχή του τελευταίου μέρους",
] as const;

/** A jump must land this far (seconds) before the end of the track. */
const END_MARGIN_S = 0.05;
/** A part that starts within this (seconds) after the playhead is the part the playhead is in: a quantized jump lands up
 * to half a beat before the part it aimed at, and «next» must then move on, not land there again. */
export const PART_NEAR_S = 0.5;

const inside = (t: number, duration: number) => Number.isFinite(t) && t >= 0 && t < duration - END_MARGIN_S;

/**
 * Where `bars` whole bars from `from` lands: along the grid Sync would trust (so a tempo change inside the jump is
 * followed and the place inside the bar and the beat is kept), else by the deck's BPM alone. null: the deck has neither,
 * or the jump would pass the start or the end of the track.
 */
export function barJump(grid: BeatGrid | null, bpm: number | null, from: number, bars: number, duration: number): number | null {
  if (!Number.isFinite(from) || !(duration > 0)) return null;
  const trusted = quantizeGrid(grid, bpm);
  const target = trusted ? timeAfterBars(trusted, from, bars)
    : bpm != null && Number.isFinite(bpm) && bpm > 0 ? from + bars * 240 / bpm : NaN;
  return inside(target, duration) ? target : null;
}

/** Each bar pad's landing point from `from` (null: that jump cannot be made now). */
export const barJumps = (grid: BeatGrid | null, bpm: number | null, from: number, duration: number): (number | null)[] =>
  JUMP_BARS.map(bars => barJump(grid, bpm, from, bars, duration));

/**
 * Shift + pads: the first bar line, «Πρώτο μπάσο», the start of the previous and of the next part, the next bass
 * entrance (a drop, or the bass coming back), the next break, the last bass entrance and the start of the last part.
 * One entry per pad, null where the track has no such point; all null without measured sections.
 */
export function partJumps(sections: readonly StructureSection[] | null | undefined, grid: BeatGrid | null, bpm: number | null, position: number, duration: number): (number | null)[] {
  if (!sections?.length || !Number.isFinite(position) || !(duration > 0)) return Array<number | null>(8).fill(null);
  const kinds = sectionKinds(sections);
  const start = (i: number) => (i >= 0 && i < sections.length ? sections[i].start_s : null);
  const ahead = (i: number) => sections[i].start_s > position + PART_NEAR_S;
  const all = sections.map((_, i) => i);
  // Where the bass comes in: a main part after anything that is not one.
  const entrances = all.filter(i => kinds[i] === "main" && kinds[i - 1] !== "main");
  const current = all.reduce((at, i) => (ahead(i) ? at : i), -1);
  const trusted = quantizeGrid(grid, bpm);
  const firstBar = trusted ? snapToBar(trusted, trusted.kind === "list" ? trusted.times[0] : 0, "up") : sections[0].start_s;
  const targets = [
    firstBar,
    start(kinds.indexOf("main")),
    start(current - 1),
    start(all.find(ahead) ?? -1),
    start(entrances.find(ahead) ?? -1),
    start(all.find(i => kinds[i] === "break" && ahead(i)) ?? -1),
    start(entrances[entrances.length - 1] ?? -1),
    start(sections.length - 1),
  ];
  return targets.map(t => (t != null && inside(t, duration) ? t : null));
}

/**
 * The deck menu's «Επόμενο drop»: the start of the next real drop (`realDrops`) ahead of `position`, null when there is
 * none. The Shift pads' «Επόμ. drop» keeps every bass entrance (`partJumps`).
 */
export function nextRealDrop(sections: readonly StructureSection[] | null | undefined, position: number, duration: number): number | null {
  if (!sections?.length || !Number.isFinite(position) || !(duration > 0)) return null;
  const drops = realDrops(sections);
  const at = sections.findIndex((s, i) => drops[i] && s.start_s > position + PART_NEAR_S);
  return at >= 0 && inside(sections[at].start_s, duration) ? sections[at].start_s : null;
}

/**
 * Where a part jump really lands. A playing deck with Quantize on lands as a cue does (`cueJump`: the target moved by
 * less than half a beat, so the beats stay in time); otherwise on the point itself.
 */
export const partLanding = (quantGrid: BeatGrid | null, playing: boolean, from: number, target: number, duration: number): number =>
  playing && quantGrid ? cueJump(quantGrid, from, target, duration) : target;
