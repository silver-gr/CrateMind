// What a track load does to its deck under Settings › Decks › «Φόρτωση». player.load calls `afterLoad` on every load;
// a placed load (deck rescue, a set mix or preview, Phrase Finder's seek: the caller positions the deck itself) and a deck
// a transition or a set mix owns are left alone.
import { release } from "./fxRack";
import { transportOwnerOf } from "./mix/deckTransport";
import { getMixSession } from "./mix/mixSession";
import { resetDeckTone } from "./mixer";
import type { DeckId } from "./player";
import { getPref } from "./prefs";
import type { Track } from "./types";

export type LoadContext = { placed: boolean; owned: boolean; mixing: boolean };

/** Pure: whether this load resets the deck's EQ, FILTER and FX. Off by default, and never for a placed or owned load. */
export function resetsOnLoad(on: boolean, ctx: LoadContext): boolean {
  return on && !ctx.placed && !ctx.owned && !ctx.mixing;
}

/** Called by player.load after a load went through. */
export function afterLoad(deck: DeckId, _track: Track, placed: boolean): void {
  const ctx: LoadContext = { placed, owned: transportOwnerOf(deck) !== null, mixing: getMixSession().status !== "idle" };
  if (resetsOnLoad(getPref("resetOnLoad"), ctx)) {
    resetDeckTone(deck);
    release(deck, true); // the FX host also turns a deck's effect off on every track change; this does it at the load itself
  }
}
