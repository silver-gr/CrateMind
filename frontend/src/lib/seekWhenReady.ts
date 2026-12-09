// A deck load that lands paused at a point: the seek waits until the deck holds the track with its source ready.
import { deckTransportOf } from "./mix/deckTransport";
import type { DeckId } from "./player";

// One pending seek per deck: the newest load wins, and it survives leaving the page (the decks are global).
const pendingSeek: Partial<Record<DeckId, number>> = {};

/** Seek `deck` to `seconds` once it holds `trackId` with its source ready; gives up after 15 s. */
export function seekWhenReady(deck: DeckId, trackId: number, seconds: number) {
  window.clearInterval(pendingSeek[deck]);
  const started = performance.now();
  pendingSeek[deck] = window.setInterval(() => {
    const transport = deckTransportOf(deck);
    if (transport?.trackId === trackId && transport.ready) { window.clearInterval(pendingSeek[deck]); transport.seekTo(seconds); }
    else if (performance.now() - started > 15_000) window.clearInterval(pendingSeek[deck]);
  }, 100);
}
