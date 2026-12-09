import type { DeckId } from "./player";

// Which deck played last, kept apart from player.tsx so that the MIDI bridge can read it without importing the player.
const playing: Record<DeckId, boolean> = { A: false, B: false };
/** The deck that most recently went from stopped to playing (null until one has). */
let lastStarted: DeckId | null = null;

/** Who hears a change of a deck's play state (the next-up strip); an unchanged report tells nobody. */
const listeners = new Set<() => void>();
let snapshot: { playing: Record<DeckId, boolean>; lastStarted: DeckId | null } = { playing: { A: false, B: false }, lastStarted: null };

/** The player reports each deck's play state here whenever one of its media changes. */
export function noteDeckPlaying(deck: DeckId, isPlaying: boolean) {
  if (isPlaying && !playing[deck]) lastStarted = deck;
  playing[deck] = isPlaying;
  if (snapshot.playing[deck] === isPlaying && snapshot.lastStarted === lastStarted) return;
  snapshot = { playing: { ...playing }, lastStarted };
  listeners.forEach(listener => listener());
}

/** Both decks' play state and the deck that started last, as one object that changes only when one of them does. */
export const getDeckPlayState = () => snapshot;
export function subscribeDeckPlayState(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * The last playing deck: the one that started most recently if it still plays, else the other one if that plays, else the
 * one that started most recently (now stopped); null when no deck has played yet. Shift + BEATS on the controller acts on it.
 */
export function lastPlayingDeck(): DeckId | null {
  if (!lastStarted || playing[lastStarted]) return lastStarted;
  const other: DeckId = lastStarted === "A" ? "B" : "A";
  return playing[other] ? other : lastStarted;
}

/** Test hook. */
export function resetLastPlayingDeck() {
  playing.A = playing.B = false;
  lastStarted = null;
  snapshot = { playing: { A: false, B: false }, lastStarted: null };
}
