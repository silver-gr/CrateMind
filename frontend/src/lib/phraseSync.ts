// «Sync φράσης»: where a deck must stand so that its next part change falls on the other deck's. Pure: the decks are read by
// lib/phraseSyncActions.ts, the facts row's strip by components/PhraseMeterStrip.tsx.
//
// A deck's parts are its measured sections when its structure is sure (a build-up counts with the part before it: the
// boundary is the drop), else phrases of PHRASE_FALLBACK_BARS bars from its phrase lines (the backend's, 8 bars apart), else
// from the grid's first beat. Every boundary is a whole beat of the grid Sync trusts (`onGrid`, as the mix-point helper).
// Beats of the reference deck = own beats × fold (lib/deckSync.ts), so the move holds at the tempo Sync gives it.
import { beatPosition, timeAtBeat, type BeatGrid } from "./beatGrid";
import type { SyncFold } from "./deckSync";
import { onGrid, type MixDeck } from "./mixPoint";
import type { DeckId } from "./player";
import { quantizeGrid } from "./quantize";
import { STRUCTURE_SURE, sectionKinds, sectionNames } from "./trackStructure";

/** Phrases of this many bars where the structure is not sure: the backend's phrase lines (track_structure.PHRASE_BEATS). */
export const PHRASE_FALLBACK_BARS = 8;
export const PHRASE_BEATS = 4 * PHRASE_FALLBACK_BARS;
/** Two decks change part together when their changes lie at most this far apart (reference beats). */
export const ALIGNED_BEATS = 0.5;
/** A playhead this close before a boundary (beats) is already in the part that starts there. */
export const ON_BOUNDARY_BEATS = 0.05;
/** Boundaries closer than this (beats) are one. */
export const MIN_GAP_BEATS = 4;
/** A target must lie this far (seconds) before the track's end. */
export const END_MARGIN_S = 0.05;
export const END_NAME = "Τέλος";
export const PHRASE_NAME = "Φράση";

/** A walk along the grid stops after this many steps whatever the grid says (a grid whose times do not rise must not hang it). */
const MAX_STEPS = 4096;
/** Without a known duration, a walk takes this many steps. */
const NO_DURATION_STEPS = 64;
const EPS = 1e-6;

export type PhraseMap = { grid: BeatGrid; level: "sections" | "phrases"; bounds: number[]; names: string[]; parts: { beat: number; name: string }[] };

/** Keep pairs in order, dropping one less than MIN_GAP_BEATS after the last kept. */
function spaced(pairs: readonly [number, string][]): [number, string][] {
  const kept: [number, string][] = [];
  for (const pair of pairs) if (!kept.length || pair[0] - kept[kept.length - 1][0] >= MIN_GAP_BEATS) kept.push(pair);
  return kept;
}

/** The deck's parts in own-grid beats; "grid" without a grid Sync trusts (or too few bounds), "loading" while the structure loads. */
export function phraseMap(deck: MixDeck): PhraseMap | "grid" | "loading" {
  const g = quantizeGrid(deck.grid, deck.bpm);
  if (!g) return "grid";
  const structure = deck.structure;
  if (structure === undefined) return "loading";
  const beatOf = (t: number) => Math.round(beatPosition(g, onGrid(g, t)));
  if (structure != null && structure.quality >= STRUCTURE_SURE && structure.sections.length > 0) {
    const sections = structure.sections;
    const names = sectionNames(sections);
    const kinds = sectionKinds(sections);
    const parts = sections.map((s, i) => ({ beat: beatOf(s.start_s), name: names[i] }));
    const pairs: [number, string][] = [];
    sections.forEach((_, i) => { if (i === 0 || kinds[i] !== "buildup") pairs.push([parts[i].beat, names[i]]); });
    const last = sections[sections.length - 1];
    pairs.push([beatOf(last.start_s) + Math.max(4, Math.round(last.beats / 4) * 4), END_NAME]);
    const kept = spaced(pairs);
    if (kept.length >= 2) return { grid: g, level: "sections", bounds: kept.map(p => p[0]), names: kept.map(p => p[1]), parts };
  }
  const inTrack = (beat: number, steps: number) => deck.duration > 0 ? timeAtBeat(g, beat) < deck.duration : steps < NO_DURATION_STEPS;
  const lines = g.phrases?.length ? g.phrases : structure?.phrases ?? [];
  const beats: number[] = [];
  if (lines.length) {
    const own = lines.map(beatOf).sort((a, b) => a - b);
    beats.push(...own);
    for (let b = own[0] - PHRASE_BEATS, n = 0; n < MAX_STEPS && timeAtBeat(g, b) >= 0; b -= PHRASE_BEATS, n++) beats.push(b);
    for (let b = own[own.length - 1] + PHRASE_BEATS, n = 0; n < MAX_STEPS && inTrack(b, n); b += PHRASE_BEATS, n++) beats.push(b);
  } else {
    // The first multiple of PHRASE_BEATS at or after 0:00, then on while inside the track.
    let k = 0;
    for (let n = 0; n < MAX_STEPS && timeAtBeat(g, (k - 1) * PHRASE_BEATS) >= 0; n++) k--;
    for (let n = 0; n < MAX_STEPS && timeAtBeat(g, k * PHRASE_BEATS) < 0; n++) k++;
    for (let n = 0; n < MAX_STEPS && inTrack(k * PHRASE_BEATS, n); n++, k++) beats.push(k * PHRASE_BEATS);
  }
  const kept = spaced(beats.sort((a, b) => a - b).map((b): [number, string] => [b, PHRASE_NAME]));
  if (kept.length < 2) return "grid";
  return { grid: g, level: "phrases", bounds: kept.map(p => p[0]), names: kept.map(p => p[1]), parts: [] };
}

export type PhraseSpot = {
  level: PhraseMap["level"]; beat: number; prev: number; next: number; before: number | null;
  bars: number; bar: number; progress: number; name: string; nextName: string; prevName: string;
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Where `position` stands among the map's parts; "end" past its last boundary. */
export function phraseSpot(map: PhraseMap, position: number): PhraseSpot | "end" {
  const beat = beatPosition(map.grid, position);
  const { bounds, names } = map;
  let i = 0;
  bounds.forEach((b, j) => { if (b <= beat + ON_BOUNDARY_BEATS) i = j; });
  if (i === bounds.length - 1) return "end";
  const prev = bounds[i], next = bounds[i + 1];
  const bars = Math.max(1, Math.round((next - prev) / 4));
  let name = names[i];
  if (map.level === "phrases") name = PHRASE_NAME;
  else for (const part of map.parts) if (prev <= part.beat && part.beat <= beat + ON_BOUNDARY_BEATS) name = part.name;
  return {
    level: map.level, beat, prev, next, before: i > 0 ? bounds[i - 1] : null, bars,
    bar: clamp(Math.floor((beat - prev) / 4 + EPS) + 1, 1, bars),
    progress: clamp((beat - prev) / (next - prev), 0, 1),
    name, nextName: names[i + 1], prevName: names[i],
  };
}

export type PhraseMove = { target: number; moveBeats: number; via: "next" | "prev"; ownPart: string; refPart: string; refBars: number; ownBars: number };
export type PhraseAlignWhy = "grid-own" | "grid-ref" | "loading" | "end-own" | "end-ref" | "no-room";
export type PhraseAlign = { ok: true; move: PhraseMove } | { ok: false; why: PhraseAlignWhy; refBars?: number; ownBars?: number };

type Pair = { o: PhraseSpot; r: PhraseSpot; og: BeatGrid } | Exclude<PhraseAlignWhy, "no-room">;
function spots(own: MixDeck, ref: MixDeck): Pair {
  const mo = phraseMap(own);
  if (typeof mo === "string") return mo === "grid" ? "grid-own" : "loading";
  const mr = phraseMap(ref);
  if (typeof mr === "string") return mr === "grid" ? "grid-ref" : "loading";
  const o = phraseSpot(mo, own.position);
  if (o === "end") return "end-own";
  const r = phraseSpot(mr, ref.position);
  if (r === "end") return "end-ref";
  return { o, r, og: mo.grid };
}

/**
 * The move that puts `own`'s part change on `ref`'s next one: its current part ends with theirs ("next"), or the part it just
 * entered starts with theirs ("prev"), whichever is nearer (a tie: "next"). Each must stay inside the track.
 */
export function phraseAlign(own: MixDeck, ref: MixDeck, fold: SyncFold): PhraseAlign {
  const pair = spots(own, ref);
  if (typeof pair === "string") return { ok: false, why: pair };
  const { o, r, og } = pair;
  const x = (r.next - r.beat) / fold;
  const refBars = Math.ceil((r.next - r.beat) / 4 - EPS);
  const inside = (t: number) => timeAtBeat(og, t) >= 0 && (!(own.duration > 0) || timeAtBeat(og, t) < own.duration - END_MARGIN_S);
  const tNext = o.next - x, tPrev = o.prev - x;
  const next = tNext >= o.prev - EPS && inside(tNext);
  const prev = o.before != null && tPrev >= o.before - EPS && inside(tPrev);
  if (!next && !prev) return { ok: false, why: "no-room", refBars, ownBars: o.bars };
  const via: "next" | "prev" = next && (!prev || Math.abs(tNext - o.beat) <= Math.abs(tPrev - o.beat)) ? "next" : "prev";
  const t = via === "next" ? tNext : tPrev;
  return {
    ok: true,
    move: { target: timeAtBeat(og, t), moveBeats: t - o.beat, via, ownPart: via === "next" ? o.nextName : o.prevName, refPart: r.nextName, refBars, ownBars: o.bars },
  };
}

/** Whether the two decks change part together now (within ALIGNED_BEATS); null when either has no map or is at its end. */
export function phraseAligned(own: MixDeck, ref: MixDeck, fold: SyncFold): boolean | null {
  const pair = spots(own, ref);
  if (typeof pair === "string") return null;
  const { o, r } = pair;
  const ds = [
    (o.next - o.beat) * fold - (r.next - r.beat),
    (o.prev - o.beat) * fold - (r.next - r.beat),
    (o.next - o.beat) * fold - (r.prev - r.beat),
  ];
  return Math.min(...ds.map(Math.abs)) <= ALIGNED_BEATS;
}

/** The move in real bars (bars of the reference's tempo). */
export const moveBars = (move: PhraseMove, fold: SyncFold) => Math.round(move.moveBeats * fold / 4) || 0;

export const PHRASE_WHYS = ["empty-own", "empty-ref", "loading", "transition", "mix", "fallback-own", "fallback-ref", "own-paused", "ref-paused", "loop-own", "loop-ref", "sync", "grid-own", "grid-ref", "end-own", "end-ref", "no-room", "aligned"] as const;
export type PhrasePressWhy = (typeof PHRASE_WHYS)[number];

/** Why a «Sync φράσης» press did nothing, as a sentence. `own` is the pressed deck, `ref` the other. */
export function phraseWhyText(why: PhrasePressWhy, own: DeckId, ref: DeckId, n?: { refBars?: number; ownBars?: number }): string {
  switch (why) {
    case "empty-own": return `Sync φράσης: το Deck ${own} είναι άδειο.`;
    case "empty-ref": return `Sync φράσης: το Deck ${ref} είναι άδειο.`;
    case "loading": return "Φορτώνει το κομμάτι ή η δομή του.";
    case "transition": return "Τρέχει αυτόματη μετάβαση.";
    case "mix": return "Δεν γίνεται όσο τρέχει αυτόματο mix.";
    case "fallback-own": return "Φόρτωσε ξανά το κομμάτι για Sync.";
    case "fallback-ref": return `Το Deck ${ref} παίζει χωρίς τη μηχανή tempo: το Sync δεν το φέρνει πάνω στο beat.`;
    case "own-paused": return `Το Deck ${own} είναι σε παύση ενώ το Deck ${ref} παίζει: ξεκίνα το (με το fader του κάτω) και πάτα ξανά ΦΡΑΣΗ.`;
    case "ref-paused": return `Το Deck ${ref} είναι σε παύση: πάτα ΦΡΑΣΗ στο deck που θέλεις να πάει προς αυτό που παίζει.`;
    case "loop-own": return `Το Deck ${own} παίζει loop.`;
    case "loop-ref": return `Το Deck ${ref} παίζει loop: δεν φτάνει ποτέ στην αλλαγή μέρους.`;
    case "sync": return `Το Sync δεν μπορεί να φέρει το Deck ${own} στο tempo του Deck ${ref}.`;
    case "grid-own": return `Το Deck ${own} δεν έχει beatgrid που να εμπιστεύεται το Sync.`;
    case "grid-ref": return `Το Deck ${ref} δεν έχει beatgrid που να εμπιστεύεται το Sync.`;
    case "end-own": return `Το Deck ${own} είναι στο τέλος του κομματιού.`;
    case "end-ref": return `Το Deck ${ref} είναι στο τέλος του κομματιού.`;
    case "no-room":
      return n?.refBars != null && n?.ownBars != null
        ? `Δεν χωράει: το Deck ${ref} αλλάζει μέρος σε ${n.refBars} bars και το μέρος του Deck ${own} κρατάει ${n.ownBars}. Δοκίμασε τα βέλη ή περίμενε.`
        : "Δεν χωράει τώρα. Δοκίμασε τα βέλη ή περίμενε.";
    case "aligned": return "Τα δύο decks αλλάζουν ήδη μέρος μαζί.";
  }
}

/** The same reasons, short, for the deck menu. */
export const PHRASE_MENU_REASONS: Record<PhrasePressWhy, string> = {
  "empty-own": "άδειο deck", "empty-ref": "άδειο το άλλο deck", loading: "φορτώνει", transition: "σε μετάβαση", mix: "τρέχει μίξη set",
  "fallback-own": "φόρτωσε ξανά το track", "fallback-ref": "το άλλο deck χωρίς μηχανή tempo", "own-paused": "το deck είναι σε παύση",
  "ref-paused": "το άλλο deck είναι σε παύση", "loop-own": "παίζει loop", "loop-ref": "το άλλο deck παίζει loop",
  sync: "χωρίς BPM ή εκτός εύρους pitch", "grid-own": "χωρίς beatgrid", "grid-ref": "το άλλο deck χωρίς beatgrid",
  "end-own": "τέλος track", "end-ref": "το άλλο deck στο τέλος", "no-room": "δεν χωράει", aligned: "ήδη μαζί",
};

/** What a press would do, as a sentence: «Sync φράσης: το Deck B πάει 3 bars μπροστά, ώστε …». */
export function phraseMoveText(move: PhraseMove, fold: SyncFold, own: DeckId, ref: DeckId): string {
  const b = moveBars(move, fold);
  const how = b === 0 ? "λιγότερο από 1 bar" : `${Math.abs(b)} bars`;
  const dir = move.moveBeats >= 0 ? "μπροστά" : "πίσω";
  return `Sync φράσης: το Deck ${own} πάει ${how} ${dir}, ώστε η αλλαγή του σε «${move.ownPart}» να πέσει μαζί με την αλλαγή του Deck ${ref} σε «${move.refPart}», σε ${move.refBars} bars.`;
}
