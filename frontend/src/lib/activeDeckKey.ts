import { useSyncExternalStore } from "react";
import { shownKey } from "./camelot";
import { soundingKey, useDeckKeys, type DeckKey } from "./deckFacts";
import { getDeckPlayState, lastPlayingDeck, subscribeDeckPlayState } from "./lastPlayingDeck";
import { sessionDeckLoads } from "./nextUp";
import { usePlayer, type DeckId } from "./player";
import type { Track } from "./types";

type Loaded = Record<DeckId, Track | null>;

/**
 * The deck the lists match keys against: the last playing deck while it holds a track, else the deck loaded last in this
 * app run, else the one deck that holds a track. Null with no track on a deck.
 */
export function activeDeck(loaded: Loaded, lastPlaying: DeckId | null, loads: { id: number; deck: DeckId; at: number }[]): DeckId | null {
  if (lastPlaying && loaded[lastPlaying]) return lastPlaying;
  const held = (["A", "B"] as const).filter(deck => loaded[deck]);
  if (held.length < 2) return held[0] ?? null;
  const at = (deck: DeckId) => loads.find(load => load.deck === deck && load.id === loaded[deck]!.id)?.at ?? 0;
  return at("B") > at("A") ? "B" : "A";
}

/** That deck's sounding key (its key shift included when the deck view publishes one), as the key text the wheel reads. */
export function activeDeckKey(loaded: Loaded, deck: DeckId | null, published: Record<DeckId, DeckKey>): string | null {
  if (!deck) return null;
  const own = published[deck];
  return own.key ? soundingKey(own.key, own.shift) : shownKey(loaded[deck]);
}

/** The key a list marks its matching keys against (see activeDeck), and the deck it comes from. */
export function useActiveDeckKey(): { deck: DeckId | null; key: string | null } {
  const { slots } = usePlayer();
  useSyncExternalStore(subscribeDeckPlayState, getDeckPlayState, getDeckPlayState);
  const published = useDeckKeys();
  const loaded = { A: slots.A.track, B: slots.B.track };
  const deck = activeDeck(loaded, lastPlayingDeck(), sessionDeckLoads());
  return { deck, key: activeDeckKey(loaded, deck, published) };
}
