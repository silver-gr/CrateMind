import { useSyncExternalStore } from "react";

/*
 * Whether the Library's set split shows the running set mix's controls (the owner, 2026-12-12: "the mix bar becomes
 * part of the set split, not using the whole window above the decks"). While it does, the shell leaves out its strip
 * above the decks and the height that strip takes.
 */
let hosts = 0;
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };

/** The split says it hosts the mix; the returned function takes that back. */
export function hostMixInSplit(): () => void {
  hosts += 1;
  emit();
  let done = false;
  return () => { if (done) return; done = true; hosts -= 1; emit(); };
}

export const mixInSplit = (): boolean => hosts > 0;
export const useMixInSplit = (): boolean =>
  useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, mixInSplit, mixInSplit);
