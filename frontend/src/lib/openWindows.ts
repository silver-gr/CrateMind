import { useSyncExternalStore } from "react";

/** The app windows without a route of their own (the command palette, «Ρυθμίσεις», «Πρώτα βήματα», «Πακέτο για YouTube»,
 *  «Τι νέο στην 1.0», «Επεξεργασία μετάβασης», «Λεξικό όρων», «Ιστορικό εκδόσεων», «Συντομεύσεις πληκτρολογίου»,
 *  «Γρήγορη προετοιμασία», «Ανάλυση»): while one of the first two is open, its nav bar item is lit as the page you are on is, and while
 *  any is open the toasts stand in the window's corner and the deck-restore question waits. Each window reports its own
 *  state. */
export type AppWindow = "palette" | "settings" | "guide" | "video" | "whatsnew" | "transition" | "glossary" | "release-history" | "shortcuts" | "prep" | "analysis";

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
