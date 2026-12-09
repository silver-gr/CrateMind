// Which decks are playing on «Καθαρή αναπαραγωγή στο 0%»'s direct path right now: the worklet posts ["pure", on] on each
// change (purePlay.ts), the deck's StretchDeck forwards it here, and the facts row lights its «0.0%». Nothing posts while
// the switch is off, so every deck reads false.
import { useSyncExternalStore } from "react";

const playing = new Map<string, boolean>();
const listeners = new Set<() => void>();

export function setPurePlaying(deck: string, on: boolean) {
  if ((playing.get(deck) ?? false) === on) return;
  playing.set(deck, on);
  listeners.forEach(listener => listener());
}
export const isPurePlaying = (deck: string) => playing.get(deck) ?? false;
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const usePurePlaying = (deck: string) => useSyncExternalStore(subscribe, () => isPurePlaying(deck), () => isPurePlaying(deck));
