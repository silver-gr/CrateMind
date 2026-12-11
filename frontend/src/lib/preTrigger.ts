// «Ενέργειες στο τέλος του μέρους»: a queue of jumps, a pause, a section loop or a start that fire at the end of the part a
// deck plays. Pure: where the next boundary is, where a late jump lands, the queue's rules and every text. The store that
// fires them is lib/preTriggerStore.ts.
import type { EngineLoop } from "./audio/stretchDeck";
import { beatPosition, timeAtBeat, type BeatGrid } from "./beatGrid";
import { isPhraseDownbeat } from "./deckScroll";
import { PART_NEAR_S } from "./jumpPads";
import { onGrid } from "./mixPoint";
import type { DeckId } from "./player";
import { cueJump, quantizeGrid } from "./quantize";
import { sectionNames, type StructureSection } from "./trackStructure";

/** At most this many items wait on one deck. */
export const QUEUE_MAX = 4;
/** A part that starts within this (s) after the playhead is the one it is in (as the part jump pads). */
export const NEAR_S = PART_NEAR_S;
/** A jump fires when its boundary is this close (s, real time); its timer aims AIM_S before it. */
export const FIRE_S = 0.03;
export const AIM_S = 0.015;
/** A section loop is set this long (s) before its part starts. */
export const LOOP_FIRE_S = 0.3;
/** A start fires when the other deck's boundary is this far (s) beyond its landing time; its timer aims START_AIM_S. */
export const START_FIRE_S = 0.1;
export const START_AIM_S = 0.05;
/** A jump never lands closer than this (s) to the track's end. */
export const END_MARGIN_S = 0.05;
/** A pause fires this close (s) to its boundary, aimed PAUSE_AIM_S before it: the engine's stop fades out over 10 ms
 * and holds 15 ms ahead, so a pause issued 30 ms before the line is silent before it. */
export const PAUSE_FIRE_S = 0.045;
export const PAUSE_AIM_S = 0.03;

export type ItemKind = "jump" | "pause" | "loop" | "start";
export type Item = {
  id: number;
  kind: ItemKind;
  label: string;
  /** jump: where to land (already placed). loop: the raw start_s of the section, set when it becomes head. start: where this deck starts. */
  target: number | null;
  /** The raw time clicked (a tick's time_s, a part jump's start_s): the pending mark compares it with ===. */
  source: number | null;
  /** The cue pad 0..7 that queued it. */
  pad: number | null;
  /** The boundary in track seconds, fixed when the item becomes head. */
  at: number | null;
  /** The engine loop `at` was read from (identity). */
  loopRef: EngineLoop | null;
  /** jump / pause: the last wake was the final approach; false on a new item and whenever `at` is read again. */
  near: boolean;
  /** start only: the other deck's track. */
  otherTrackId: number | null;
};

export type Boundary = { time: number; to: string; raw: number | null };

/** A phrase line this far ahead is not worth waiting for (as `nextPart`). */
const PHRASE_SEARCH_BARS = 128;

/**
 * The end of the part playing at `time`: the start of the next measured section (never section 0; one within NEAR_S is the
 * part the playhead is in), placed on the grid as a section loop places it; without sections the next phrase line. Null on
 * a grid Sync would not trust, in the last part, or with no phrase line ahead. Twin of `nextPart` in lib/deckFacts.ts.
 */
export function nextBoundary(grid: BeatGrid | null, bpm: number | null, sections: readonly StructureSection[] | null | undefined, time: number, duration: number): Boundary | null {
  const g = quantizeGrid(grid, bpm);
  if (!g || !Number.isFinite(time)) return null;
  if (sections?.length) {
    const i = sections.findIndex((s, k) => k > 0 && s.start_s > time + NEAR_S);
    if (i < 0) return null;
    return { time: onGrid(g, sections[i].start_s), to: sectionNames(sections)[i], raw: sections[i].start_s };
  }
  const from = Math.floor(beatPosition(g, time) / 4 + 1e-6) + 1;
  for (let bar = from; bar < from + PHRASE_SEARCH_BARS; bar++) {
    const at = timeAtBeat(g, 4 * bar);
    if (Number.isFinite(duration) && duration > 0 && at >= duration) break;
    if (at > time + NEAR_S && isPhraseDownbeat(g.phrases, at, bar >= 0 ? bar + 1 : null)) return { time: at, to: "Φράση", raw: null };
  }
  return null;
}

/**
 * Where a jump to `X` lands when it fires with the playhead at `pos` and the boundary at `B`: as far after X as pos is after
 * B, in beats (unwrapped: `cueJump` wraps to ±half a beat, so a fire 0.55 beat late would land a beat behind). `viaCue`
 * (a jump inside a loop with Quantize on) lands as a cue does. Kept inside the track.
 */
export function landing(X: number, B: number, pos: number, grid: BeatGrid | null, duration: number, viaCue: boolean): number {
  const to = !grid ? X + (pos - B)
    : viaCue ? cueJump(grid, pos, X, duration)
    : timeAtBeat(grid, beatPosition(grid, X) + beatPosition(grid, pos) - beatPosition(grid, B));
  return Math.min(Math.max(to, 0), Math.max(0, duration - END_MARGIN_S));
}

export type EnqueueRefusal = "after-pause" | "full" | "paused";

/** The queue with `item` added, or why not. A start is always alone, a pause always last; an item like one queued toggles it off. */
export function enqueue(items: readonly Item[], item: Item): { items: Item[] } | { refused: EnqueueRefusal } {
  if (item.kind === "start") {
    const same = items.some(i => i.kind === "start" && i.target !== null && item.target !== null && Math.abs(i.target - item.target) < 1e-3);
    return { items: same ? [] : [item] };
  }
  if (items.some(i => i.kind === "start")) return { refused: "paused" };
  const twin = items.find(i => i.kind === item.kind && (item.kind !== "jump"
    || (i.target !== null && item.target !== null && Math.abs(i.target - item.target) < 1e-3)));
  if (twin) return { items: items.filter(i => i !== twin) };
  if (items.length > 0 && items[items.length - 1].kind === "pause") return { refused: "after-pause" };
  if (items.length >= QUEUE_MAX) return { refused: "full" };
  return { items: [...items, item] };
}

/** What a click on a section tick does: the Mac's Control-click is the deck menu's; with the switch on, Shift queues and
 * ⌘ (Ctrl elsewhere) aligns a paused deck; else a seek. */
export function tickClick(e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, mac: boolean, on: boolean): "menu" | "queue" | "align" | "seek" {
  if (mac && e.ctrlKey) return "menu";
  if (on && e.shiftKey) return "queue";
  if (on && (mac ? e.metaKey : e.ctrlKey)) return "align";
  return "seek";
}

export type Refusal =
  | "no-deck" | "paused" | "fallback" | "loading" | "transition" | "mix" | "grid" | "last-part" | "full" | "after-pause" | "empty-pad"
  | "no-sections" | "looping" | "late" | "start-playing" | "start-none" | "start-own-loop" | "start-other-fallback" | "start-other-loop"
  | "start-other-grid" | "start-other-last" | "start-cancelled" | "start-late";

const END = "Στο τέλος του μέρους";
const LOOP = "Loop στο επόμενο μέρος";
const START = "Ξεκίνα μαζί";
const REFUSALS: Record<Refusal, string> = {
  "no-deck": `${END}: το deck είναι άδειο.`,
  paused: `${END}: το deck δεν παίζει.`,
  fallback: `${END}: φόρτωσε ξανά το κομμάτι.`,
  loading: `${END}: το κομμάτι φορτώνει ακόμα.`,
  transition: `${END}: δεν γίνεται όσο τρέχει μετάβαση.`,
  mix: `${END}: δεν γίνεται όσο τρέχει μίξη set.`,
  grid: `${END}: το κομμάτι δεν έχει beatgrid που εμπιστεύεται το Sync.`,
  "last-part": `${END}: το κομμάτι είναι στο τελευταίο του μέρος.`,
  full: `${END}: περιμένουν ήδη ${QUEUE_MAX} ενέργειες.`,
  "after-pause": `${END}: μετά την παύση δεν μπαίνει άλλη ενέργεια.`,
  "empty-pad": `${END}: το pad είναι άδειο.`,
  "no-sections": `${LOOP}: το κομμάτι δεν έχει μετρημένα μέρη.`,
  looping: `${LOOP}: το deck παίζει ήδη loop.`,
  late: "Η ενέργεια δεν πρόλαβε το τέλος του μέρους και ακυρώθηκε.",
  "start-playing": `${START}: το deck παίζει ήδη.`,
  "start-none": `${START}: κανένα deck δεν παίζει.`,
  "start-own-loop": `${START}: το deck έχει ενεργό loop.`,
  "start-other-fallback": `${START}: το Deck {o} παίζει χωρίς τη μηχανή tempo.`,
  "start-other-loop": `${START}: το Deck {o} παίζει loop.`,
  "start-other-grid": `${START}: το Deck {o} δεν έχει beatgrid που εμπιστεύεται το Sync.`,
  "start-other-last": `${START}: το Deck {o} είναι στο τελευταίο του μέρος.`,
  "start-cancelled": `${START}: ακυρώθηκε, γιατί το Deck {o} άλλαξε θέση ή σταμάτησε.`,
  "start-late": `${START}: το Deck {o} πέρασε το μέρος πριν προλάβει η εκκίνηση.`,
};
export const REFUSAL_KEYS = Object.keys(REFUSALS) as Refusal[];

/** The Greek line a refusal shows; «το Deck {o}» names the other deck, or reads «το άλλο deck» without one. */
export const refusalText = (why: Refusal, other?: DeckId): string =>
  REFUSALS[why].replace("Deck {o}", other ? `Deck ${other}` : "άλλο deck");

/** An item as the numbered list names it: «Drop 2:31», «παύση», «loop: Break». */
function itemName(item: Item, other: DeckId): string {
  if (item.kind === "jump") return item.label;
  if (item.kind === "pause") return "παύση";
  if (item.kind === "loop") return item.label ? `loop: ${item.label}` : "loop";
  return itemText(item, other);
}

/** «→ Drop 2:31», «→ παύση», «→ loop: Break», or a start's own line. */
export function itemText(item: Item, other: DeckId): string {
  if (item.kind === "start") return `Ξεκινά με το επόμενο μέρος του Deck ${other}${item.label ? ` · ${item.label}` : ""}`;
  return `→ ${itemName(item, other)}`;
}

/** The chip's text: a start's line, else «Στο τέλος → Drop 2:31 +1». */
export function chipText(items: readonly Item[], other: DeckId): string {
  const head = items[0];
  if (!head) return "";
  if (head.kind === "start") return itemText(head, other);
  return `Στο τέλος ${itemText(head, other)}${items.length > 1 ? ` +${items.length - 1}` : ""}`;
}

const START_NOTE = "Με Sync τα beats κλειδώνουν· χωρίς Sync ξεκινά στο δικό του tempo. Ο ήχος του μπαίνει όσο είναι ανοιχτό το fader του.";

/** The chip's tooltip: the items numbered, a start's note, then how to cancel. */
export function chipTitle(items: readonly Item[], other: DeckId): string {
  const list = items.map((item, i) => `${i + 1}. ${itemName(item, other)}`).join(" · ");
  const start = items.some(i => i.kind === "start") ? ` ${START_NOTE}` : "";
  return `${list}.${start} Κλικ για ακύρωση`;
}

/** Why a row of the deck menu's «Στο τέλος του μέρους» cannot act. */
export const SECTION_END_REASONS = {
  paused: "το deck είναι σε παύση",
  none: "δεν υπάρχει πιο κάτω",
  lastPart: "τελευταίο μέρος",
  looping: "το deck παίζει loop",
  noSections: "χωρίς μετρημένα μέρη",
  afterPause: "μετά την παύση",
  full: `περιμένουν ήδη ${QUEUE_MAX}`,
} as const;
