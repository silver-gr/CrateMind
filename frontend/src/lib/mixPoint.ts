// «Βοηθός σημείου μίξης» (Settings › Decks, off by default): while one deck plays and the other holds a paused track, when to
// press play on the paused deck so that its next bass entry lands on a mix exit or phrase line of the playing deck.
// Pure: the facts row reads the decks and calls these (components/MixPointChip.tsx).
// Bars on the playing deck are counted on its own grid;
// the lead-in from the incoming deck's cue to its drop on the incoming deck's grid, then turned into the playing deck's
// beats with Sync's octave fold (refBeats = ownBeats × fold, lib/deckSync.ts), so it holds at the tempo Sync gives it.
import { beatPosition, snapToBar, timeAtBeat, type BeatGrid } from "./beatGrid";
import type { SyncFold } from "./deckSync";
import { quantizeGrid } from "./quantize";
import { DEFAULT_CUE_RULES, DROP_LABEL, SECTION_LABELS, STRUCTURE_SURE, realDrops, sectionKinds, type TrackStructure } from "./trackStructure";

/** What the helper needs from one deck. `position`: the playhead (the paused deck's: where it would start). */
export type MixDeck = {
  grid: BeatGrid | null;
  bpm: number | null;
  position: number;
  duration: number;
  /** Explicit saved exit, when the caller chooses to use it as the only target. */
  exitCue?: number | null;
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
    case "past-drop": return `Δεν υπάρχει επόμενο σημείο εισόδου για το Deck ${inc}.`;
    case "no-target": return `Το Deck ${inc} δεν προλαβαίνει τον στόχο μίξης στο Deck ${out}.`;
  }
}

/** «Cue για drop» does not place for a fallback phrase line of the playing deck closer than this.
 * The countdown has no such limit: a limit measured from the playhead would drop a target it is counting down to. */
export const MIN_AHEAD_BARS = 16;
/** The press moment counts as on time up to this many beats after it («Ξεκίνα τώρα»); later, the next target is taken. */
export const LATE_BEATS = 1;
/** «Cue για drop» leaves at least this many beats before the press, so there is time to reach the button. */
export const PREP_BEATS = 4;
/** The opening lead-ins «Cue για drop» tries, longest first, in bars of the playing deck: whole phrases, so the press falls on a phrase
 * line when the target is one. 0 starts the track on its drop, pressed on the target line itself. */
export const LEAD_BARS = [32, 16, 8, 0] as const;
/** A target must lie this far (seconds) before the playing track's end. */
const END_MARGIN_S = 0.05;
/** A measured point further than this (beats) from a bar line of the grid keeps its own beat: the grid's bar line is then a
 * guess (Sync trusts its beats, not which one is the 1), and the structure's points are measured on beats. */
const OFF_BAR_BEATS = 0.5;
const EPS = 1e-6;

export type DropKind = "drop" | "bass" | "return" | "phrase";
export type DropPoint = { time: number; kind: DropKind };
export const DROP_TEXT: Record<DropKind, string> = {
  drop: DROP_LABEL, bass: "Πρώτο μπάσο", return: "Επιστροφή μπάσου", phrase: "Πρώτη φράση",
};
/** The article each name takes in a sentence («το Drop», «η Πρώτη φράση»). */
const DROP_ARTICLE: Record<DropKind, string> = { drop: "το", bass: "το", return: "η", phrase: "η" };

const sure = (s: MixDeck["structure"]) => s != null && s.quality >= STRUCTURE_SURE;

/** A measured point on the grid: its nearest bar line when that is within OFF_BAR_BEATS, else its nearest beat. */
export function onGrid(grid: BeatGrid, t: number): number {
  const bar = snapToBar(grid, t, "nearest");
  if (Math.abs(beatPosition(grid, t) - beatPosition(grid, bar)) <= OFF_BAR_BEATS) return bar;
  return timeAtBeat(grid, Math.round(beatPosition(grid, t)));
}

type Structure = NonNullable<MixDeck["structure"]>;

function entryTime(grid: BeatGrid, start: number): number {
  if (!Number.isFinite(start)) return NaN;
  // A drop just after 0:00 could snap before it, where no cue can stand: take the beat at or after it.
  const time = onGrid(grid, start);
  return time < 0 ? timeAtBeat(grid, Math.ceil(beatPosition(grid, start) - EPS)) : time;
}

function bassEntries(structure: Structure, grid: BeatGrid): DropPoint[] {
  const { sections } = structure;
  const first = sectionKinds(sections).indexOf("main");
  const drops = realDrops(sections);
  return sections.flatMap((section, i) => {
    if (i !== first && !drops[i]) return [];
    const time = entryTime(grid, section.start_s);
    return Number.isFinite(time) ? [{ time, kind: drops[i] ? "drop" : "bass" }] : [];
  });
}

function entryAhead(structure: Structure, grid: BeatGrid, position: number, entries = bassEntries(structure, grid)): DropPoint | null {
  const from = beatPosition(grid, position) - EPS;
  const entry = entries.find(point => beatPosition(grid, point.time) >= from - LATE_BEATS);
  if (entry) return entry;
  const anchor = structure.anchors.map(t => entryTime(grid, t)).find(t => beatPosition(grid, t) >= from);
  if (anchor !== undefined) return { time: anchor, kind: "bass" };
  const phrase = structure.phrases.map(t => entryTime(grid, t)).find(t => beatPosition(grid, t) >= from);
  return phrase === undefined ? null : { time: phrase, kind: "phrase" };
}

/** The first bass or real drop ahead of the paused deck, with anchors and phrase lines as fallbacks. */
export function incomingDrop(structure: Structure, grid: BeatGrid, position = 0): DropPoint | null {
  return entryAhead(structure, grid, position);
}

export type MixExit = "break" | "drop16" | "drop32" | "outro";
/** «Έξοδος του deck που παίζει»: a stored exit, else "break" (the default). */
export const mixExitOf = (value: unknown): MixExit => (value === "drop16" || value === "drop32" || value === "outro" ? value : "break");
export type TargetKind = MixExit | "phrase" | "cue";
export type MixTarget = { time: number; kind: TargetKind };
export const TARGET_TEXT: Record<TargetKind, string> = {
  break: SECTION_LABELS.break, drop16: "16 bars μέσα στο Drop", drop32: "32 bars μέσα στο Drop",
  outro: SECTION_LABELS.outro, phrase: "γραμμή φράσης", cue: "αποθηκευμένο cue εξόδου",
};
const DROP_EXITS = [[64, "drop16"], [128, "drop32"]] as const;
const sameTarget = (a: MixTarget, b: MixTarget) => a.kind === b.kind && Math.abs(a.time - b.time) <= EPS;

/**
 * The playing track's lines: the preferred exits first, then other exits by time, then phrase lines. A line up to
 * LATE_BEATS behind the playhead is kept, so a drop cued on itself (no lead-in) still reads «τώρα» on its line;
 * whether a press can still reach a line is mixPlan's and cueForDrop's to say.
 */
export function outgoingTargets(structure: Structure, grid: BeatGrid, position: number, duration: number, first: MixExit = "outro"): MixTarget[] {
  const from = beatPosition(grid, position) - LATE_BEATS - EPS;
  const inside = (t: number) => Number.isFinite(t) && beatPosition(grid, t) >= from && (!(duration > 0) || t < duration - END_MARGIN_S);
  const { sections } = structure;
  const kinds = sectionKinds(sections), drops = realDrops(sections);
  const outro = kinds.indexOf("outro");
  const exits: MixTarget[] = [];
  const add = (kind: TargetKind, time: number) => {
    const snapped = onGrid(grid, time);
    if (inside(snapped)) exits.push({ kind, time: snapped });
  };
  sections.forEach((section, i) => {
    if (i === outro) add("outro", section.start_s);
    if (kinds[i] === "break" && section.beats >= 32) add("break", section.start_s);
    if (!drops[i]) return;
    const start = beatPosition(grid, onGrid(grid, section.start_s));
    const end = sections[i + 1]?.start_s ?? Infinity;
    for (const [offset, kind] of DROP_EXITS) {
      const time = timeAtBeat(grid, start + offset);
      if (offset < section.beats && time < end - EPS) add(kind, time);
    }
  });
  exits.sort((a, b) => Number(b.kind === first) - Number(a.kind === first) || a.time - b.time);
  for (const phrase of structure.phrases) add("phrase", phrase);
  return exits;
}

/** What the helper works with once both decks are usable. */
type Ready = { og: BeatGrid; ig: BeatGrid; incoming: Structure; targets: MixTarget[]; now: number };
function prepare(out: MixDeck, inc: MixDeck, first: MixExit): Ready | MixPointWhy {
  const og = quantizeGrid(out.grid, out.bpm);
  if (!og) return "grid-out";
  const ig = quantizeGrid(inc.grid, inc.bpm);
  if (!ig) return "grid-in";
  if (out.structure === undefined || inc.structure === undefined) return "loading";
  if (!sure(out.structure)) return "structure-out";
  if (!sure(inc.structure)) return "structure-in";
  if (!Number.isFinite(out.position) || !Number.isFinite(inc.position)) return "loading";
  const targets = out.exitCue == null ? outgoingTargets(out.structure!, og, out.position, out.duration, first)
    : out.exitCue >= 0 && out.exitCue < out.duration - END_MARGIN_S ? [{ kind: "cue" as const, time: out.exitCue }] : [];
  return { og, ig, incoming: inc.structure!, targets, now: beatPosition(og, out.position) };
}

function missingEntry(structure: Structure, grid: BeatGrid): MixPointWhy {
  return incomingDrop(structure, grid) ? "past-drop" : "no-drop";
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

/** Entry and exit selected for the paused position, either by cue placement or by stepping the target. */
export type MixAim = { cue: number; drop: DropPoint; target: MixTarget; placed?: true };
/** The paused deck counts as still on its cue within this (seconds). */
const AIM_HOLD_S = 0.01;
export const heldMixAim = (aim: MixAim | null | undefined, position: number): MixAim | null =>
  aim && Math.abs(position - aim.cue) <= AIM_HOLD_S ? aim : null;

/**
 * When to press play on the paused deck. A held aim keeps both points. When stepping, try later exits in time order,
 * with phrase lines last, so the preference cannot send a manual step back to an earlier target.
 */
export function mixPlan(
  out: MixDeck, inc: MixDeck, fold: SyncFold, aim?: MixAim | null, first: MixExit = "outro", stepFrom?: MixTarget,
  accept?: (plan: MixPlan) => boolean,
): MixPlan | MixPointWhy {
  const ready = prepare(out, inc, first);
  if (typeof ready === "string") return ready;
  const { og, ig, incoming, now } = ready;
  const held = heldMixAim(aim, inc.position);
  const drop = held?.drop ?? incomingDrop(incoming, ig, inc.position);
  if (!drop) return missingEntry(incoming, ig);
  let { targets } = ready;
  const lead = beatPosition(ig, drop.time) - beatPosition(ig, inc.position);
  const leadBeats = Math.max(0, lead) * fold;
  if (stepFrom) {
    targets = targets.filter(t => t.time > stepFrom.time + EPS)
      .sort((a, b) => Number(a.kind === "phrase") - Number(b.kind === "phrase") || a.time - b.time);
  } else if (held) {
    // The aimed exit first while its press can still be made; then the others, as without an aim.
    const aimed = targets.filter(t => sameTarget(t, held.target));
    targets = [...aimed, ...targets.filter(t => !aimed.includes(t))];
  }
  for (const target of targets) {
    const press = beatPosition(og, target.time) - leadBeats;
    if (!(press - now >= -LATE_BEATS - EPS)) continue;
    const plan = { target, drop, pressAt: timeAtBeat(og, press), beatsToPress: press - now, leadBeats };
    if (!accept || accept(plan)) return plan;
  }
  return "no-target";
}

export type CuePlacement = MixAim & { placed: true; leadBars: number; pressAt: number };
/**
 * «Cue για drop»: the first target that leaves time to press play from the cue. The opening placement tries whole phrases;
 * later drops use the chosen lead-in measured on the incoming grid. Pressing again from a placed cue advances the entry.
 */
export function cueForDrop(
  out: MixDeck, inc: MixDeck, fold: SyncFold, aim?: MixAim | null, first: MixExit = "outro", preDropBars = DEFAULT_CUE_RULES.preDropBars,
  accept?: (placement: CuePlacement) => boolean,
): CuePlacement | MixPointWhy {
  const ready = prepare(out, inc, first);
  if (typeof ready === "string") return ready;
  const { og, ig, incoming, targets, now } = ready;
  const entries = bassEntries(incoming, ig);
  const held = heldMixAim(aim, inc.position);
  const drop = held?.placed ? entries.find(point => point.time > held.drop.time + EPS)
    : held?.drop ?? entryAhead(incoming, ig, inc.position, entries);
  if (!drop) return held?.placed ? "past-drop" : missingEntry(incoming, ig);
  const dropBeat = beatPosition(ig, drop.time);
  const midDrop = drop.kind === "drop" && entries[0] !== undefined && drop.time > entries[0].time + EPS;
  const leads = midDrop ? [preDropBars] : LEAD_BARS;
  const chosen = held && targets.find(target => sameTarget(target, held.target));
  const ordered = chosen ? [chosen, ...targets.filter(target => target !== chosen)] : targets;
  for (const target of ordered) {
    if (target.kind === "phrase" && beatPosition(og, target.time) - now < 4 * MIN_AHEAD_BARS - EPS) continue;
    for (const bars of leads) {
      const ownBars = midDrop ? bars : bars / fold;
      const press = beatPosition(og, target.time) - 4 * ownBars * fold;
      if (press - now < PREP_BEATS - EPS) continue;
      const cue = timeAtBeat(ig, dropBeat - 4 * ownBars);
      if (!(cue >= -EPS)) continue;
      const placement: CuePlacement = { cue: Math.max(0, cue), drop, target, placed: true, leadBars: ownBars * fold, pressAt: timeAtBeat(og, press) };
      if (!accept || accept(placement)) return placement;
    }
  }
  return "no-target";
}

/** Later measured bass returns, with the selected lead-in on the incoming grid and a reachable structural exit. */
export function bassReturnCues(
  out: MixDeck, inc: MixDeck, fold: SyncFold, aim?: MixAim | null, first: MixExit = "outro", preDropBars = DEFAULT_CUE_RULES.preDropBars,
  accept?: (placement: CuePlacement) => boolean,
): CuePlacement[] | MixPointWhy {
  const ready = prepare(out, inc, first);
  if (typeof ready === "string") return ready;
  const { og, ig, incoming: { sections }, targets, now } = ready;
  const kinds = sectionKinds(sections);
  const firstBass = kinds.indexOf("main");
  const drops = realDrops(sections);
  const ownLead = 4 * preDropBars;
  const inside = (time: number) => Number.isFinite(time) && time >= 0 && time < inc.duration;
  const entries = sections.flatMap(({ start_s }, i) => {
    // Fills and inner changes stay within a section. A contiguous main section is also still the same bass run.
    if (i <= firstBass || kinds[i] !== "main" || kinds[i - 1] === "main" || !inside(start_s)) return [];
    const time = entryTime(ig, start_s);
    if (!inside(time)) return [];
    const before = timeAtBeat(ig, beatPosition(ig, time) - ownLead);
    const cue = Math.max(0, before);
    if (!(before >= -EPS) || !inside(cue)) return [];
    const drop: DropPoint = { time, kind: drops[i] ? "drop" : "return" };
    return [{ cue, drop }];
  });
  if (!entries.length) return [];

  const held = heldMixAim(aim, inc.position);
  const refLead = ownLead * fold;
  const exits = targets.flatMap(target => {
    if (target.kind === "phrase" || !(target.time >= 0 && target.time < out.duration)) return [];
    const press = beatPosition(og, target.time) - refLead;
    if (!(press - now >= PREP_BEATS - EPS)) return [];
    const pressAt = timeAtBeat(og, press);
    return Number.isFinite(pressAt) && pressAt >= 0 ? [{ target, pressAt }] : [];
  });
  if (!exits.length) return "no-target";
  const aimed = held && exits.find(({ target }) => sameTarget(target, held.target));
  const ordered = aimed ? [aimed, ...exits.filter(exit => exit !== aimed)] : exits;
  return entries.sort((a, b) => a.drop.time - b.drop.time)
    .flatMap(entry => {
      for (const exit of ordered) {
        const placement: CuePlacement = { ...entry, ...exit, placed: true, leadBars: preDropBars * fold };
        if (!accept || accept(placement)) return [placement];
      }
      return [];
    });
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
  const { kind } = plan.target;
  const where = kind === "break" ? `στην αρχή του ${TARGET_TEXT.break}`
    : kind === "outro" ? `στο ${TARGET_TEXT.outro}`
    : kind === "phrase" ? `σε ${TARGET_TEXT.phrase}` : `${TARGET_TEXT[kind]}`;
  return `Πάτα play στο Deck ${inc} μόλις η μέτρηση γράψει «τώρα» (βγαίνει ένα beat νωρίτερα, για τον χρόνο του χεριού· το Sync το φέρνει στο beat): ${DROP_ARTICLE[plan.drop.kind]} ${DROP_TEXT[plan.drop.kind]} του πέφτει ${where} του Deck ${out}. Με Sync στο Deck ${inc}.`;
}
