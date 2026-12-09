// «Βοηθός σημείου μίξης» (Settings › Decks, off by default): while one deck plays and the other holds a paused track, when to
// press play on the paused deck so that its first drop lands on a phrase line of the playing one. Pure: the facts row reads
// the decks and calls these (components/MixPointChip.tsx).
//
// The playing deck's line («στόχος»): the start of its closing part (the first section after its last bass: «Κλείσιμο» in
// `sectionKinds`, where its bass ends), else the next of its measured phrase lines whose press is still ahead («Cue για
// drop» takes only lines at least MIN_AHEAD_BARS bars ahead).
// The incoming deck's point: the first «Drop» / «Πρώτο μπάσο» (the first main section of its structure), else where its
// bass first comes in (the first anchor), else its first phrase line. Bars on the playing deck are counted on its own grid;
// the lead-in from the incoming deck's cue to its drop on the incoming deck's grid, then turned into the playing deck's
// beats with Sync's octave fold (refBeats = ownBeats × fold, lib/deckSync.ts), so it holds at the tempo Sync gives it.
import { beatPosition, snapToBar, timeAtBeat, type BeatGrid } from "./beatGrid";
import type { SyncFold } from "./deckSync";
import { quantizeGrid } from "./quantize";
import { DROP_LABEL, SECTION_LABELS, STRUCTURE_SURE, sectionKinds, type TrackStructure } from "./trackStructure";

/** What the helper needs from one deck. `position`: the playhead (the paused deck's: where it would start). */
export type MixDeck = {
  grid: BeatGrid | null;
  bpm: number | null;
  position: number;
  duration: number;
  /** undefined while it loads, null when the track has none. */
  structure: Pick<TrackStructure, "quality" | "sections" | "anchors" | "phrases"> | null | undefined;
};

/** Why nothing is shown; each has its tooltip in MIX_POINT_WHY. */
export type MixPointWhy = "grid-out" | "grid-in" | "structure-out" | "structure-in" | "loading" | "sync" | "out-fallback" | "loop" | "transition" | "no-drop" | "past-drop" | "no-target";

/** The tooltip for each reason. `out` / `inc` are the deck letters (the playing deck, the paused one). */
export function mixPointWhyText(why: MixPointWhy, out: string, inc: string): string {
  switch (why) {
    case "grid-out": return `Το Deck ${out} δεν έχει beatgrid που να εμπιστεύεται το Sync: δεν μετριούνται bars.`;
    case "grid-in": return `Το Deck ${inc} δεν έχει beatgrid που να εμπιστεύεται το Sync: δεν μετριούνται bars.`;
    case "structure-out": return `Η δομή του track στο Deck ${out} δεν έχει μετρηθεί ή δεν είναι σίγουρη: δεν υπάρχουν αξιόπιστες γραμμές φράσης.`;
    case "structure-in": return `Η δομή του track στο Deck ${inc} δεν έχει μετρηθεί ή δεν είναι σίγουρη: δεν ξέρουμε πού είναι το drop του.`;
    case "loading": return "Φορτώνει η δομή των tracks.";
    case "sync": return `Το Sync δεν μπορεί να φέρει το Deck ${inc} στο tempo του Deck ${out}.`;
    case "out-fallback": return `Το Deck ${out} παίζει χωρίς τη μηχανή tempo: το Sync του Deck ${inc} ακολουθεί μόνο το tempo του και δεν το φέρνει πάνω στο beat.`;
    case "loop": return `Το Deck ${out} παίζει loop: η μέτρηση δεν φτάνει ποτέ στη γραμμή-στόχο.`;
    case "transition": return "Τρέχει αυτόματη μετάβαση: ο βοηθός περιμένει να τελειώσει.";
    case "no-drop": return `Το track στο Deck ${inc} δεν έχει σημείο όπου μπαίνει το μπάσο.`;
    case "past-drop": return `Το Deck ${inc} στέκεται μετά το drop του. Το «Cue για drop» το πάει σε σημείο πριν από αυτό.`;
    case "no-target": return `Το drop του Deck ${inc} δεν προλαβαίνει γραμμή φράσης πριν τελειώσει το Deck ${out}.`;
  }
}

/** «Cue για drop» does not place for a phrase line of the playing deck closer than this (the closing part it always tries).
 * The countdown has no such limit: a limit measured from the playhead would drop a target it is counting down to. */
export const MIN_AHEAD_BARS = 16;
/** The press moment counts as on time up to this many beats after it («Ξεκίνα τώρα»); later, the next target is taken. */
export const LATE_BEATS = 1;
/** «Cue για drop» leaves at least this many beats before the press, so there is time to reach the button. */
export const PREP_BEATS = 4;
/** The lead-ins «Cue για drop» tries, longest first, in bars of the playing deck: whole phrases, so the press falls on a phrase
 * line when the target is one. 0 starts the track on its drop, pressed on the target line itself. */
export const LEAD_BARS = [32, 16, 8, 0] as const;
/** A target must lie this far (seconds) before the playing track's end. */
const END_MARGIN_S = 0.05;
/** A measured point further than this (beats) from a bar line of the grid keeps its own beat: the grid's bar line is then a
 * guess (Sync trusts its beats, not which one is the 1), and the structure's points are measured on beats. */
const OFF_BAR_BEATS = 0.5;
const EPS = 1e-6;

export type DropKind = "drop" | "bass" | "phrase";
export type DropPoint = { time: number; kind: DropKind };
export const DROP_TEXT: Record<DropKind, string> = { drop: DROP_LABEL, bass: "Πρώτο μπάσο", phrase: "Πρώτη φράση" };
/** The article each name takes in a sentence («το Drop», «η Πρώτη φράση»). */
const DROP_ARTICLE: Record<DropKind, string> = { drop: "το", bass: "το", phrase: "η" };

const sure = (s: MixDeck["structure"]) => s != null && s.quality >= STRUCTURE_SURE;

/** A measured point on the grid: its nearest bar line when that is within OFF_BAR_BEATS, else its nearest beat. */
export function onGrid(grid: BeatGrid, t: number): number {
  const bar = snapToBar(grid, t, "nearest");
  if (Math.abs(beatPosition(grid, t) - beatPosition(grid, bar)) <= OFF_BAR_BEATS) return bar;
  return timeAtBeat(grid, Math.round(beatPosition(grid, t)));
}

/** The incoming track's point, on its grid (`onGrid`); null when its structure gives none. */
export function incomingDrop(structure: NonNullable<MixDeck["structure"]>, grid: BeatGrid): DropPoint | null {
  const kinds = sectionKinds(structure.sections);
  const main = kinds.indexOf("main");
  const point: DropPoint | null = main >= 0 ? { time: structure.sections[main].start_s, kind: kinds[main - 1] === "buildup" ? "drop" : "bass" }
    : structure.anchors.length ? { time: structure.anchors[0], kind: "bass" }
    : structure.phrases.length ? { time: structure.phrases[0], kind: "phrase" } : null;
  if (!point || !Number.isFinite(point.time)) return null;
  // A drop just after 0:00 could snap before it, where no cue can stand: take the beat at or after it.
  const time = onGrid(grid, point.time);
  return { ...point, time: time < 0 ? timeAtBeat(grid, Math.ceil(beatPosition(grid, point.time) - EPS)) : time };
}

export type TargetKind = "outro" | "phrase";
export type MixTarget = { time: number; kind: TargetKind };
export const TARGET_TEXT: Record<TargetKind, string> = { outro: SECTION_LABELS.outro, phrase: "γραμμή φράσης" };

/**
 * The playing track's lines, in the order they are tried: its closing part first, then its phrase lines. A line up to
 * LATE_BEATS behind the playhead is kept, so a drop cued on itself (no lead-in) still reads «τώρα» on its line;
 * whether a press can still reach a line is mixPlan's and cueForDrop's to say.
 */
export function outgoingTargets(structure: NonNullable<MixDeck["structure"]>, grid: BeatGrid, position: number, duration: number): MixTarget[] {
  const from = beatPosition(grid, position) - LATE_BEATS - EPS;
  const inside = (t: number) => Number.isFinite(t) && beatPosition(grid, t) >= from && (!(duration > 0) || t < duration - END_MARGIN_S);
  const out: MixTarget[] = [];
  const outro = sectionKinds(structure.sections).indexOf("outro");
  if (outro >= 0) {
    const t = onGrid(grid, structure.sections[outro].start_s);
    if (inside(t)) out.push({ time: t, kind: "outro" });
  }
  for (const p of structure.phrases) {
    const t = onGrid(grid, p);
    if (inside(t)) out.push({ time: t, kind: "phrase" });
  }
  return out;
}

/** What the helper works with once both decks are usable. */
type Ready = { og: BeatGrid; ig: BeatGrid; drop: DropPoint; targets: MixTarget[]; now: number };
function prepare(out: MixDeck, inc: MixDeck): Ready | MixPointWhy {
  const og = quantizeGrid(out.grid, out.bpm);
  if (!og) return "grid-out";
  const ig = quantizeGrid(inc.grid, inc.bpm);
  if (!ig) return "grid-in";
  if (out.structure === undefined || inc.structure === undefined) return "loading";
  if (!sure(out.structure)) return "structure-out";
  if (!sure(inc.structure)) return "structure-in";
  if (!Number.isFinite(out.position) || !Number.isFinite(inc.position)) return "loading";
  const drop = incomingDrop(inc.structure!, ig);
  if (!drop) return "no-drop";
  return { og, ig, drop, targets: outgoingTargets(out.structure!, og, out.position, out.duration), now: beatPosition(og, out.position) };
}

export type MixPlan = {
  target: MixTarget;
  drop: DropPoint;
  /** Seconds on the playing deck's track where play should be pressed. */
  pressAt: number;
  /** Beats of the playing deck from now to that moment (negative: up to LATE_BEATS late). */
  beatsToPress: number;
  /** The lead-in from the paused deck's position to its drop, in the playing deck's beats. */
  leadBeats: number;
};

/** What «Cue για drop» placed the paused deck for: while the deck still stands on `cue`, the countdown keeps to `target`. */
export type MixAim = { cue: number; target: number };
/** The paused deck counts as still on its cue within this (seconds). */
const AIM_HOLD_S = 0.01;

/**
 * When to press play on the paused deck, from where it stands now; a reason when that cannot be said. With `aim` (the deck
 * still on the cue «Cue για drop» placed), the target it was placed for while its press can still be made, since an earlier
 * line can otherwise come first and ask for a press there is no time for.
 */
export function mixPlan(out: MixDeck, inc: MixDeck, fold: SyncFold, aim?: MixAim | null): MixPlan | MixPointWhy {
  const ready = prepare(out, inc);
  if (typeof ready === "string") return ready;
  const { og, ig, drop, now } = ready;
  let { targets } = ready;
  const lead = beatPosition(ig, drop.time) - beatPosition(ig, inc.position);
  if (lead < -0.01) return "past-drop";
  const leadBeats = Math.max(0, lead) * fold;
  if (aim && Math.abs(inc.position - aim.cue) <= AIM_HOLD_S) {
    const aimed = targets.filter(t => Math.abs(t.time - aim.target) < 1e-3);
    if (aimed.length) targets = [...aimed, ...targets.filter(t => !aimed.includes(t))];
  }
  for (const target of targets) {
    const press = beatPosition(og, target.time) - leadBeats;
    if (press - now >= -LATE_BEATS - EPS) return { target, drop, pressAt: timeAtBeat(og, press), beatsToPress: press - now, leadBeats };
  }
  return "no-target";
}

export type CuePlacement = { cue: number; target: MixTarget; leadBars: number; pressAt: number };
/**
 * «Cue για drop»: where to put the paused deck so that play pressed exactly on a line of the playing deck (LEAD_BARS before
 * the target, so a phrase line when the target is one) lands its drop on the target. The first target that takes a lead-in,
 * the longest lead-in that keeps the cue at or after 0:00 and the press at least PREP_BEATS ahead.
 */
export function cueForDrop(out: MixDeck, inc: MixDeck, fold: SyncFold): CuePlacement | MixPointWhy {
  const ready = prepare(out, inc);
  if (typeof ready === "string") return ready;
  const { og, ig, drop, targets, now } = ready;
  const dropBeat = beatPosition(ig, drop.time);
  for (const target of targets) {
    if (target.kind === "phrase" && beatPosition(og, target.time) - now < 4 * MIN_AHEAD_BARS - EPS) continue;
    for (const bars of LEAD_BARS) {
      const press = beatPosition(og, target.time) - 4 * bars;
      if (press - now < PREP_BEATS - EPS) continue;
      const cue = timeAtBeat(ig, dropBeat - (4 * bars) / fold);
      if (!(cue >= -EPS)) continue;
      return { cue: Math.max(0, cue), target, leadBars: bars, pressAt: timeAtBeat(og, press) };
    }
  }
  return "no-target";
}

export type Countdown = { lead: string; count: string; unit: string; tone: "plain" | "soon" | "now" };
/** «τώρα» shows this many beats before the press moment: the word reaches the screen up to a playhead report late (250 ms on
 * the engine) and a press takes a reaction more, so a press on «τώρα» lands near the moment, and Sync's start snap (to the
 * nearest beat) puts it on the beat. Shown only from the moment, a press on it came half a beat late or more and snapped a
 * beat after the line. */
export const NOW_BEATS = 1;
/**
 * The chip's words: «Ξεκίνα σε 16 bars», amber from 4 bars down, then in the bar of the press cyan «Ξεκίνα σε 3 beats» and,
 * from NOW_BEATS before the press moment until LATE_BEATS after it, «Ξεκίνα τώρα».
 */
export function countdown(beatsToPress: number): Countdown {
  if (beatsToPress <= NOW_BEATS + EPS) return { lead: "Ξεκίνα", count: "τώρα", unit: "", tone: "now" };
  if (beatsToPress <= 4 + EPS) {
    const beats = Math.ceil(beatsToPress - EPS);
    return { lead: "Ξεκίνα σε", count: String(beats), unit: "beats", tone: "now" };
  }
  const bars = Math.ceil((beatsToPress - EPS) / 4);
  return { lead: "Ξεκίνα σε", count: String(bars), unit: "bars", tone: bars <= 4 ? "soon" : "plain" };
}

/** The chip's tooltip: «Πάτα play στο Deck B στη γραμμή που δείχνει η μέτρηση: το Drop του πέφτει στο Κλείσιμο του Deck A (με Sync).» */
export function planTitle(plan: MixPlan, out: string, inc: string): string {
  const where = plan.target.kind === "outro" ? `στο ${TARGET_TEXT.outro} του Deck ${out}` : `σε γραμμή φράσης του Deck ${out}`;
  return `Πάτα play στο Deck ${inc} μόλις η μέτρηση γράψει «τώρα» (βγαίνει ένα beat νωρίτερα, για τον χρόνο του χεριού· το Sync το φέρνει στο beat): ${DROP_ARTICLE[plan.drop.kind]} ${DROP_TEXT[plan.drop.kind]} του πέφτει ${where}. Με Sync στο Deck ${inc}.`;
}
