/**
 * Whether the navigation bar is hidden: one store, so the top bar's button, Cmd+B and Set Builder's «Εστίαση στο set» all do
 * the same thing. The bar (components/layout/NavBar.tsx) is the app's only navigation since 2026-12-03: the full sidebar it
 * once folded into is gone, and so is that sidebar's own key, `cm:sidebar-collapsed`, whose "1" meant the bar was showing.
 * A new key, so nobody's bar starts hidden. Nothing here mounts or unmounts the shell: the bar reads the flag.
 */
import { useSyncExternalStore } from "react";
import { preferenceStorage } from "./preferenceStorage";

export const NAV_BAR_HIDDEN_KEY = "cm:nav-bar-hidden";

// Read on first use, never at import: the desktop preferences are loaded just before the app mounts.
let hidden: boolean | null = null;
const listeners = new Set<() => void>();

export function navBarHidden(): boolean {
  if (hidden === null) {
    try { hidden = preferenceStorage.getItem(NAV_BAR_HIDDEN_KEY) === "1"; } catch { return false; }
  }
  return hidden;
}

export function setNavBarHidden(next: boolean): void {
  if (navBarHidden() === next && hidden !== null) return;
  hidden = next;
  try { preferenceStorage.setItem(NAV_BAR_HIDDEN_KEY, next ? "1" : "0"); } catch { /* the choice still holds for this run */ }
  listeners.forEach(listener => listener());
}

export const toggleNavBar = () => setNavBarHidden(!navBarHidden());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useNavBarHidden = () => useSyncExternalStore(subscribe, navBarHidden, () => false);

type KeyLike = { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean };

/** Cmd+B on a Mac, Ctrl+B elsewhere (`code` keeps it on the B key under a Greek layout, where the key types «β»). */
export function isNavBarShortcut(event: KeyLike, mac: boolean): boolean {
  if (event.repeat || event.altKey || event.shiftKey) return false;
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return false;
  return event.code === "KeyB" || (event.code === undefined && event.key.toLowerCase() === "b");
}

/** The shortcut as the tooltips and the shortcuts sheet show it. */
export const navBarShortcutText = (mac: boolean) => (mac ? "⌘B" : "Ctrl+B");

/** The name of the bar's toggle in the top bar. */
export const navBarToggleLabel = (isHidden: boolean) => (isHidden ? "Εμφάνιση μπάρας πλοήγησης" : "Απόκρυψη μπάρας πλοήγησης");
