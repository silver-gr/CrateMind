import { MAIN_MIN_HEIGHT, TOP_BAR_HEIGHT, deckViewHeight, type DeckViewLayout, type DeckViewMode } from "./deckView";
import type { DeckId } from "./player";
import type { DeckLoad } from "./deckHistory";
import { directionField, type EnergyDirection } from "./energyDirection";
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
export function nextUpFits(windowHeight: number, dockHeight: number, mode: DeckViewMode, laneHeight: number, chrome = TOP_BAR_HEIGHT, blocks = false, layout: DeckViewLayout = "lanes"): boolean {
  if (mode !== "full" && mode !== "headers") return false;
  return windowHeight - dockHeight - chrome - MAIN_MIN_HEIGHT - deckViewHeight(mode, laneHeight, blocks, layout) >= NEXT_UP_HEIGHT;
}

const other = (deck: DeckId): DeckId => (deck === "A" ? "B" : "A");

/** The recommender's A: `from` plays (or played last) `trackId`; the cards are for `target`, the other deck. */
export interface NextUpAnchor { from: DeckId; target: DeckId; trackId: number }

export interface DeckPlayState { playing: Record<DeckId, boolean>; lastStarted: DeckId | null }

/**
 * The anchor from the decks as they are now: the deck that plays and holds a track (of two, the one that started last,
 * whose track is the newer one; a deck just ejected while still marked playing is passed over). Null while none does.
 */
export function liveAnchor(state: DeckPlayState, trackIds: Record<DeckId, number | null>): NextUpAnchor | null {
  const { playing, lastStarted } = state;
  const a = playing.A && trackIds.A != null;
  const b = playing.B && trackIds.B != null;
  const from: DeckId | null = a && b ? (lastStarted ?? "A") : a ? "A" : b ? "B" : null;
  return from ? { from, target: other(from), trackId: trackIds[from] as number } : null;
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

/**
 * The question the strip asks: a new one only when the anchor's track, the target deck, the direction or the library
 * profile changes (api.recommend sends the profile, and therapy scores without the DJ ratings).
 */
export function nextUpKey(anchor: NextUpAnchor | null, direction: EnergyDirection, profile: string): string | null {
  return anchor ? `${anchor.trackId}:${anchor.target}:${direction}:${profile}` : null;
}

/** The request body for an anchor (the energy field only off «Ελεύθερα», through `directionField`, as Set Builder sends it). */
export function nextUpBody(anchor: NextUpAnchor, direction: EnergyDirection): { after_track_id: number; limit: number; energy_direction?: Exclude<EnergyDirection, "free"> } {
  return { after_track_id: anchor.trackId, limit: NEXT_UP_LIMIT, ...directionField(direction) };
}

/**
 * Left out of the cards: the tracks on either deck and the tracks loaded on a deck within the last four hours. `recentLoads`
 * is the kept list (`recentDeckLoads`, at most 20) and this run's own loads (`sessionDeckLoads`, uncapped), so a long set
 * keeps out everything it loaded inside the four hours, and a restart still keeps out the last 20.
 */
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

/** What a cards half shows: the failure line, «Καμία πρόταση», «Ψάχνω προτάσεις…», or the cards (dimmed while a new answer comes). */
export type NextUpView = "failed" | "none" | "searching" | "cards";

/**
 * `answered`: the last answer for this target deck, if any; `stale`: it answers an earlier question; `failed` and `shown`:
 * whether it failed and how many cards it leaves. While a new question is out, an old failure or an empty answer gives
 * way to «Ψάχνω προτάσεις…»; old cards stay, dimmed.
 */
export function nextUpView(answered: boolean, stale: boolean, failed: boolean, shown: number): NextUpView {
  if (!answered) return "searching";
  if (stale) return failed || shown === 0 ? "searching" : "cards";
  if (failed) return "failed";
  return shown === 0 ? "none" : "cards";
}

/**
 * Asks the strip's question: nothing without one; the kept answer at once when it answers this very question (a remount);
 * else one request after NEXT_UP_DEBOUNCE_MS. The returned function cancels the wait, and an answer after it is dropped.
 * NextUpStrip runs it from one effect keyed on the question (and on a retry after a failure), never per frame.
 */
export function askNextUp(
  key: string | null,
  anchor: NextUpAnchor | null,
  direction: EnergyDirection,
  recommend: (body: ReturnType<typeof nextUpBody>) => Promise<Recommendation[]>,
  onAnswer: (answer: NextUpAnswer) => void,
  timers: { set: (run: () => void, ms: number) => number; clear: (id: number) => void } = { set: (run, ms) => window.setTimeout(run, ms), clear: id => window.clearTimeout(id) },
): () => void {
  if (!key || !anchor) return () => {};
  const kept = keptAnswer();
  if (kept?.key === key) { onAnswer(kept); return () => {}; }
  let live = true;
  const answer = (recs: Recommendation[], failed: boolean) => {
    if (live) onAnswer({ key, anchorTrackId: anchor.trackId, target: anchor.target, recs, failed });
  };
  const timer = timers.set(() => {
    recommend(nextUpBody(anchor, direction)).then(recs => answer(recs, false)).catch(() => answer([], true));
  }, NEXT_UP_DEBOUNCE_MS);
  return () => { live = false; timers.clear(timer); };
}

/** One answer of the recommender: for `key`, cards for `target`. */
export interface NextUpAnswer { key: string; anchorTrackId: number; target: DeckId; recs: Recommendation[]; failed: boolean }

/**
 * Kept for the app's run, so a remount (the panel folds and comes back, the window crosses the strip's room, the panel
 * moves between top and bottom) neither asks the same question again nor loses the anchor of a paused deck.
 */
const memory: { answer: NextUpAnswer | null; anchor: NextUpAnchor | null; direction: EnergyDirection; loads: Map<number, DeckLoad> } = {
  answer: null, anchor: null, direction: "free", loads: new Map(),
};

export function keptAnswer(): NextUpAnswer | null { return memory.answer; }
export function keepAnswer(answer: NextUpAnswer): void { if (!answer.failed) memory.answer = answer; }
export function keptAnchor(): NextUpAnchor | null { return memory.anchor; }
export function keepAnchor(anchor: NextUpAnchor | null): void { memory.anchor = anchor; }
/** The strip's «Ενέργεια» survives a remount (a resize across the strip's room, the panel moving); the app starts on «Ελεύθερα». */
export function keptDirection(): EnergyDirection { return memory.direction; }
export function keepDirection(direction: EnergyDirection): void { memory.direction = direction; }

/** Every deck load of this app run, one per track (its latest), in memory only: `rememberDeckLoad` notes each one. */
export function noteSessionLoad(id: number, deck: DeckId, at: number): void { memory.loads.set(id, { id, deck, at }); }
export function sessionDeckLoads(): DeckLoad[] { return [...memory.loads.values()]; }

/** An answer without the removed tracks; null when its anchor was removed (the id may be given out again). */
export function withoutRemoved(answer: NextUpAnswer | null, removed: ReadonlySet<number>): NextUpAnswer | null {
  if (!answer || removed.has(answer.anchorTrackId)) return null;
  return answer.recs.some(rec => removed.has(rec.track_id)) ? { ...answer, recs: answer.recs.filter(rec => !removed.has(rec.track_id)) } : answer;
}

/** `tracks.id` is given out again: a removal drops the removed tracks from the kept answer, anchor and session loads (lib/removedTracks.ts). */
export function forgetNextUp(trackIds: readonly number[]): void {
  const removed = new Set(trackIds);
  memory.answer = withoutRemoved(memory.answer, removed);
  if (memory.anchor && removed.has(memory.anchor.trackId)) memory.anchor = null;
  for (const id of removed) memory.loads.delete(id);
}

/** For tests. */
export function resetNextUp(): void { memory.answer = null; memory.anchor = null; memory.direction = "free"; memory.loads.clear(); }
