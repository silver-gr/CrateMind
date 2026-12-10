// A click on a phrase block (components/PhraseBlockRow.tsx): the deck goes to the block's start through its transport
// (lib/mix/deckTransport.ts), with the same call a part jump pad makes (lib/jumpPadActions.ts), so MiniPlayer needs no code.
import { partLanding } from "./jumpPads";
import { deckTransportOf, transportOwnerOf } from "./mix/deckTransport";
import type { DeckId } from "./player";
import { getPref } from "./prefs";
import { quantizeGrid } from "./quantize";

/**
 * Moves the deck to a block's start; false (and nothing moves) with no track, a track not ready yet or a transition that
 * owns the deck. A paused deck lands on the start and stays paused. A playing deck with Quantize («Q») on and a grid it
 * trusts keeps its beat phase (`cueJump`, as a part jump); with «Q» off it jumps to the start at once. A loop is left as a
 * cue jump leaves it.
 */
export function seekToBlock(deck: DeckId, start_s: number): boolean {
  const t = deckTransportOf(deck);
  if (!t || t.trackId === null || !t.ready || transportOwnerOf(deck) !== null || !Number.isFinite(start_s)) return false;
  // A seek on a playing engine takes effect a moment ahead: the jump is measured from the playhead at that moment.
  const engine = t.playing && t.onEngine ? t.engine : null;
  const from = engine ? engine.positionAt(engine.landsAt()) : t.position();
  const quant = getPref("quantize") ? quantizeGrid(t.grid, t.bpm) : null;
  t.seekTo(partLanding(quant, t.playing, from, start_s, t.duration));
  return true;
}
