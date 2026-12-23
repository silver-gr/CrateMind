/** One `requestAnimationFrame` for both decks: what is drawn again every frame while its deck plays, and nothing at rest. */
import { getDeckPlayState, subscribeDeckPlayState } from "../../lib/lastPlayingDeck";
import type { DeckId } from "../../lib/player";

const draws: Record<DeckId, Set<() => void>> = { A: new Set(), B: new Set() };
let frame = 0;
let off: (() => void) | null = null;

function wake(): void {
  const { playing } = getDeckPlayState();
  if (!frame && ((playing.A && draws.A.size) || (playing.B && draws.B.size))) frame = requestAnimationFrame(run);
}
function run(): void {
  frame = 0;
  // Before the drawing: one that breaks once must not stop the waves of a deck that plays.
  wake();
  const { playing } = getDeckPlayState();
  if (playing.A) draws.A.forEach(draw => draw());
  if (playing.B) draws.B.forEach(draw => draw());
}

/** `draw` runs on every frame while `deck` plays; a paused deck is painted by React when its values change. */
export function onDeckFrame(deck: DeckId, draw: () => void): () => void {
  draws[deck].add(draw);
  off ??= subscribeDeckPlayState(wake);
  wake();
  return () => {
    draws[deck].delete(draw);
    if (draws.A.size || draws.B.size) return;
    cancelAnimationFrame(frame);
    frame = 0;
    off?.();
    off = null;
  };
}
