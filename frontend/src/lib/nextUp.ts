import { MAIN_MIN_HEIGHT, TOP_BAR_HEIGHT, deckViewHeight, type DeckViewMode } from "./deckView";
import type { DeckId } from "./player";
import type { DeckLoad } from "./deckHistory";
import type { EnergyDirection } from "./energyDirection";
import type { Recommendation } from "./types";

/**
 * «Προτάσεις επόμενου track στα decks» (Prefs.deckNextUp, off by default; components/NextUpStrip.tsx): while a deck
 * plays, the top three suggestions for the OTHER deck stand in a strip under the decks' facts row. All of the strip's
 * decisions are here, pure: which deck is the anchor (its track is the recommender's A) and which is the target, when a
 * request is due, and which suggestions are left out.
 */

/** Cards shown. */
export const NEXT_UP_COUNT = 3;
/** Suggestions asked for: enough that the cards stay three after the decks' tracks and the recent loads are left out. */
export const NEXT_UP_LIMIT = 24;
/** A new question waits this long for the next change before it is asked (a deck that starts and stops, a quick run of direction presses). */
export const NEXT_UP_DEBOUNCE_MS = 600;
/** Loads older than this no longer count as recently played. */
export const NEXT_UP_RECENT_MS = 4 * 60 * 60 * 1000;
/** The strip's row: 4 px under the facts row, then a 42 px box (36 px cards inside its border and 2 px above and below). */
export const NEXT_UP_HEIGHT = 46;

/**
 * Whether the strip shows under the decks' panel: only beside both lanes or the facts row alone (never in the compact
 * row), and only when the page keeps its least height with it. It never takes height from the lanes: in a window too short
 * for it the panel is exactly the panel without it (with the default 262 px dock and 130 px lanes, from a 908 px window).
 */
export function nextUpFits(windowHeight: number, dockHeight: number, mode: DeckViewMode, laneHeight: number, chrome = TOP_BAR_HEIGHT): boolean {
  if (mode !== "full" && mode !== "headers") return false;
  return windowHeight - dockHeight - chrome - MAIN_MIN_HEIGHT - deckViewHeight(mode, laneHeight) >= NEXT_UP_HEIGHT;
}

const other = (deck: DeckId): DeckId => (deck === "A" ? "B" : "A");

/** The recommender's A: `from` plays (or played last) `trackId`; the cards are for `target`, the other deck. */
export interface NextUpAnchor { from: DeckId; target: DeckId; trackId: number }

export interface DeckPlayState { playing: Record<DeckId, boolean>; lastStarted: DeckId | null }

/**
 * The anchor from the decks as they are now: the deck that plays (of two that play, the one that started last, whose
 * track is the newer one), holding a track. Null while no deck plays.
 */
export function liveAnchor(state: DeckPlayState, trackIds: Record<DeckId, number | null>): NextUpAnchor | null {
  const { playing, lastStarted } = state;
  const from: DeckId | null = playing.A && playing.B ? (lastStarted ?? "A") : playing.A ? "A" : playing.B ? "B" : null;
  if (!from) return null;
  const trackId = trackIds[from];
  return trackId == null ? null : { from, target: other(from), trackId };
}

/**
 * The anchor the strip shows: the live one; while no deck plays, the last one as long as its deck still holds its track
 * (a pause keeps the cards, and asks nothing, since the question is the same); else none.
 */
export function resolveAnchor(live: NextUpAnchor | null, previous: NextUpAnchor | null, trackIds: Record<DeckId, number | null>): NextUpAnchor | null {
  if (live) return live;
  if (previous && trackIds[previous.from] === previous.trackId) return previous;
  return null;
}

/** The question the strip asks: a new one only when the anchor's track, the target deck or the direction changes. */
export function nextUpKey(anchor: NextUpAnchor | null, direction: EnergyDirection): string | null {
  return anchor ? `${anchor.trackId}:${anchor.target}:${direction}` : null;
}

/** The request body for an anchor (the energy field only off «Ελεύθερα», as Set Builder sends it). */
export function nextUpBody(anchor: NextUpAnchor, direction: EnergyDirection): { after_track_id: number; limit: number; energy_direction?: Exclude<EnergyDirection, "free"> } {
  return { after_track_id: anchor.trackId, limit: NEXT_UP_LIMIT, ...(direction === "free" ? {} : { energy_direction: direction }) };
}

/** Left out of the cards: the tracks on either deck and the tracks loaded on a deck within the last four hours. */
export function excludedTracks(trackIds: Record<DeckId, number | null>, recentLoads: readonly DeckLoad[], now: number): Set<number> {
  const out = new Set<number>();
  for (const id of [trackIds.A, trackIds.B]) if (id != null) out.add(id);
  for (const load of recentLoads) if (now - load.at <= NEXT_UP_RECENT_MS) out.add(load.id);
  return out;
}

/** The cards: the first three suggestions, in the recommender's order, that are not left out. */
export function shownSuggestions(recs: readonly Recommendation[], excluded: ReadonlySet<number>, count = NEXT_UP_COUNT): Recommendation[] {
  return recs.filter(rec => !excluded.has(rec.track_id)).slice(0, count);
}

/** Why a card cannot be loaded onto `target` now (Greek, for the toast), or null when it can. */
export function loadRefusal(target: DeckId, state: { targetPlaying: boolean; targetOwned: boolean; mixRunning: boolean }): string | null {
  if (state.mixRunning) return "Τρέχει μίξη set — δεν φορτώθηκε";
  if (state.targetOwned) return `Το Deck ${target} είναι σε μετάβαση — δεν φορτώθηκε`;
  if (state.targetPlaying) return `Το Deck ${target} παίζει — δεν φορτώθηκε`;
  return null;
}
