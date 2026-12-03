import { useSyncExternalStore } from "react";

/** The app windows that the nav bar's items open without a route of their own (the command palette, «Ρυθμίσεις»):
 *  while one is open, its item is lit as the page you are on is. Each window reports its own state. */
export type AppWindow = "palette" | "settings";

const open = new Set<AppWindow>();
const listeners = new Set<() => void>();

export function noteWindowOpen(window: AppWindow, isOpen: boolean): void {
  if (open.has(window) === isOpen) return;
  if (isOpen) open.add(window); else open.delete(window);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const isWindowOpen = (window: AppWindow): boolean => open.has(window);

/** True while any of them is open: what waits for the user (the deck-restore question) stays away meanwhile. */
export const anyWindowOpen = (): boolean => open.size > 0;

export function useAnyWindowOpen(): boolean {
  return useSyncExternalStore(subscribe, anyWindowOpen, () => false);
}

export function useWindowOpen(window: AppWindow): boolean {
  return useSyncExternalStore(subscribe, () => open.has(window), () => false);
}
