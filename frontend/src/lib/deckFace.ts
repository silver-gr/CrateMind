/**
 * What a deck's player alone knows: its place, whether its track is ready, its pads and its loop. «Μία οθόνη» draws the decks
 * outside `MiniPlayer` from these values, and sends the commands the controller sends (`cratemind:deck`). Today's design writes
 * them and reads none. Position and rate per frame are `deckTransportOf(deck)` (lib/mix/deckTransport.ts).
 */
import { useSyncExternalStore } from "react";
import type { BeatGrid } from "./beatGrid";
import type { CuePadSlots } from "./cuePads";
import type { SyncFold } from "./deckSync";
import type { DeckId } from "./player";
import type { CueSuggestion } from "./trackStructure";

export interface DeckFace {
  /** Whose values these are: another id than the slot's track means that deck still loads. */
  trackId: number;
  /** Seconds, four times a second while the deck plays and on every step of a scrub; `duration` is 0 until the source says it. */
  time: number; duration: number;
  loading: boolean;
  /** Today's Greek sentence. */
  error: string | null;
  canSeek: boolean; canCapture: boolean;
  /** False: the deck plays its <audio> element, which has no pitch, Sync, loop or key lock. */
  onEngine: boolean;
  /** 1 while this deck is not the locked one. */
  syncFold: SyncFold;
  /** The next loop's length, and whether one runs. */
  loopBeats: number; looping: boolean;
  grid: BeatGrid | null;
  slots: CuePadSlots;
  /** Suggested cues, one per pad or none at all. */
  ghosts: readonly (CueSuggestion | null)[];
}

const faces: Record<DeckId, DeckFace | null> = { A: null, B: null };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** `MiniPlayer` calls it after every render: equal values keep the old object and tell nobody. */
export function publishDeckFace(deck: DeckId, face: DeckFace | null): void {
  const now = faces[deck];
  if (now === face || (now && face && (Object.keys(face) as (keyof DeckFace)[]).every(key => Object.is(now[key], face[key])))) return;
  faces[deck] = face;
  listeners.forEach(listener => listener());
}
export const getDeckFace = (deck: DeckId): DeckFace | null => faces[deck];

/** `pick` returns a primitive or one of the face's own objects, so a reader of `slots` never renders for `time`. */
export function useDeckFace<T>(deck: DeckId, pick: (face: DeckFace | null) => T): T {
  const read = () => pick(faces[deck]);
  return useSyncExternalStore(subscribe, read, read);
}
