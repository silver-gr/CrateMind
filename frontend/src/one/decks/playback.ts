/**
 * What «Μία οθόνη» reads from a deck and does to it. The hidden player (components/MiniPlayer.tsx) owns the sound: buttons send
 * the commands the controller sends, and while a transition owns a deck the mouse does not move it.
 */
import { useMemo, useSyncExternalStore } from "react";
import type { DeckPlayback } from "../../components/DeckScrollWaveform";
import { gridBpm, type BeatGrid } from "../../lib/beatGrid";
import { getDeckFace, useDeckFace, type DeckFace } from "../../lib/deckFace";
import { COMPENSATE_OUTPUT_LATENCY, displayPosition } from "../../lib/deckScroll";
import { getDeckPlayState, subscribeDeckPlayState } from "../../lib/lastPlayingDeck";
import { DECK_REASONS } from "../../lib/menus/deckMenu";
import type { DeckCommand } from "../../lib/midi";
import { deckTransportOf, subscribeTransportOwnership, transportOwnerOf } from "../../lib/mix/deckTransport";
import { setDeckPitch } from "../../lib/mixer";
import { playbackContext } from "../../lib/playbackAudio";
import { phraseBlocks } from "../../lib/phraseBlocks";
import { useTwoDeck, type DeckId } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { effectiveBpm } from "../../lib/tempo";
import { useDeckStructure } from "../../lib/trackStructureStore";
import type { Track } from "../../lib/types";
import type { Ghost } from "./useGhost";

/** Where the deck stands at this moment, for the waves; null while its track is not ready. */
export function onePlayback(deck: DeckId, trackId: number): DeckPlayback | null {
  const t = deckTransportOf(deck);
  if (!t || t.trackId !== trackId || !t.ready) return null;
  // A scrub's target is in the face alone until it lands.
  const scrub = t.scrubbing ? getDeckFace(deck)?.time : undefined, rate = t.rate || 1;
  const latency = COMPENSATE_OUTPUT_LATENCY ? playbackContext()?.outputLatency ?? 0 : 0;
  return {
    position: scrub ?? displayPosition(t.position(), latency, rate), rate, playing: t.playing,
    cueing: !t.playing || t.scrubbing === true, loop: t.onEngine ? t.engine?.loop ?? null : null,
  };
}

/** The commands of the controller (lib/midi.ts); the player refuses what cannot be. */
export function sendDeck(deck: DeckId, cmd: DeckCommand["cmd"], value = 0): void {
  window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail: { deck, cmd, value } }));
}

export const held = (deck: DeckId): boolean => transportOwnerOf(deck) !== null;
/** These two pass by the player's own refusal, so they ask here. */
export const seekDeck = (deck: DeckId, seconds: number): void => { if (!held(deck)) deckTransportOf(deck)?.seekTo(seconds); };
export const pitchDeck = (deck: DeckId, value: number): void => { if (!held(deck)) setDeckPitch(deck, value); };

export const useDeckPlaying = (deck: DeckId): boolean => {
  const read = () => getDeckPlayState().playing[deck];
  return useSyncExternalStore(subscribeDeckPlayState, read, read);
};

/** Deck A played alone when he switched, and goes on as it began until it stops (lib/design.ts): no mixer, no pitch, no effects. */
export const useLone = (deck: DeckId): boolean => !useTwoDeck() && deck === "A";
export const LONE_WHY = "Το Deck A παίζει όπως ξεκίνησε στον κλασικό. Ένταση, εφέ και mixer ανοίγουν μόλις σταματήσει ή μόλις μπει track στο B. Pitch, Sync και loop όταν το φορτώσεις ξανά.";
/** The player's own words for a file its engine cannot stretch. */
export const NO_PITCH = "Pitch/key lock μη διαθέσιμα για αυτό το κομμάτι — παίζει στο αρχικό tempo.";

const fileOff = (face: DeckFace | null): string | null => !face || face.onEngine || face.loading ? null : face.error ?? NO_PITCH;
/** Why pitch, bend, SYNC and loop are off, in the words of their tip; null: they work. */
export function usePitchOff(deck: DeckId): string | null {
  const lone = useLone(deck);
  const owned = useSyncExternalStore(subscribeTransportOwnership, () => held(deck), () => held(deck));
  const file = useDeckFace(deck, fileOff);
  return lone ? LONE_WHY : owned ? DECK_REASONS.transition : file;
}
/** The same for a menu, which asks as it opens; a lone deck has none. */
export const pitchOff = (deck: DeckId): string | null => held(deck) ? DECK_REASONS.transition : fileOff(getDeckFace(deck));

/** The beats, the length and the parts of what a strip shows: a loaded track's as its player has them, a preview's as the library
 *  has them. `structure` is undefined until its answer is there. */
export function useShown(deck: DeckId, track: Track, ghost?: Ghost | null) {
  const own = useDeckFace(deck, face => face?.grid ?? null), length = useDeckFace(deck, face => face?.duration || 0);
  const grid = ghost ? ghost.grid : own, duration = ghost ? track.duration ?? 0 : length;
  const asked = !ghost || ghost.settled;
  const read = useDeckStructure(asked ? track.id : null), structure = asked ? read : undefined;
  const [dropGapBars] = usePref("dropGapBars");
  const blocks = useMemo(() => phraseBlocks(structure, grid, duration), [structure, grid, duration, dropGapBars]);
  return { grid, duration, structure, blocks };
}

/** A track at its own speed: a stored steady grid's measured BPM when it agrees with the track's, else the track's. */
export function ownTempo(track: Track, grid: BeatGrid | null): number | null {
  const bpm = effectiveBpm(track);
  return gridBpm(grid, bpm) ?? bpm;
}
