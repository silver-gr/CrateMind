/**
 * Every load and «Αφαίρεση» of «Μία οθόνη» goes through here, and the rule is asked at the moment it acts: so whoever waits
 * before (a search that is out) needs no rule of its own. The controller, the palette and the deck's own menu load as they do in
 * today's design.
 */
import { useLayoutEffect } from "react";
import { toast } from "sonner";
import { getDeckPlayState } from "../lib/lastPlayingDeck";
import type { TrackMenuOptions } from "../lib/menus/useTrackMenu";
import { transportOwnerOf } from "../lib/mix/deckTransport";
import { getMixSession } from "../lib/mix/mixSession";
import { loadRefusal } from "../lib/nextUp";
import { deckIsPlaying, getLastActiveDeck, routePlay, usePlayer, type DeckId } from "../lib/player";
import type { Track } from "../lib/types";

let player: Pick<ReturnType<typeof usePlayer>, "load" | "eject" | "getSlots"> | null = null;

/** `OneScreen` calls it once: it hands over the player, which only a component can reach. */
export function useDeckLoader(): void {
  const { load, eject, getSlots } = usePlayer();
  useLayoutEffect(() => {
    player = { load, eject, getSlots };
    return () => { player = null; };
  });
}

/** Today's words. A preview of a transition holds both decks as a mix does: another track would end it. */
function busy(deck: DeckId): string | null {
  const { status, mode } = getMixSession();
  if (status !== "idle" && mode === "preview") return "Παίζει προεπισκόπηση μετάβασης — δεν φορτώθηκε";
  return loadRefusal(deck, {
    mixRunning: status !== "idle", targetOwned: transportOwnerOf(deck) !== null, targetPlaying: deckIsPlaying(deck) || getDeckPlayState().playing[deck],
  });
}

function put(deck: DeckId, track: Track, play: boolean): string | null {
  const why = track.missing ? "Λείπει το αρχείο — δεν φορτώθηκε" : busy(deck);
  if (why) return why;
  return !player || player.load(deck, track, { play, ifIdle: true }) ? null : `Το Deck ${deck} παίζει — δεν φορτώθηκε`;
}

/** Null: the track is on the deck, stopped. Else today's sentence of why not, which the caller shows. */
export const loadOnDeck = (deck: DeckId, track: Track): string | null => put(deck, track, false);

/** An empty deck first, else the one that is free. `play` counts only while the other deck is silent. */
export function loadOnFree(track: Track, play = false): string | null {
  if (!player) return null;
  const route = routePlay(player.getSlots(), deckIsPlaying, getLastActiveDeck(), true);
  if (!route) return "Και τα δύο decks παίζουν";
  const why = put(route.deck, track, play && route.play);
  if (!why && play && !route.play) toast.info(`Φορτώθηκε στο Deck ${route.deck}`);
  return why;
}

export function ejectDeck(deck: DeckId): string | null {
  const why = busy(deck);
  if (why) return why.replace("δεν φορτώθηκε", "δεν έγινε εξαγωγή");
  player?.eject(deck);
  return null;
}

const told = (why: string | null): void => { if (why) toast.info(why); };
/** For the track menus of the list and the set: the same functions, a refusal as today's toast. */
export const menuLoads: Pick<TrackMenuOptions, "load" | "play"> = {
  load: (deck, track) => told(loadOnDeck(deck, track)),
  play: track => told(loadOnFree(track, true)),
};
