/**
 * Whether the app sidebar is folded: one store, so the sidebar's own header button, its resize handle's click, the top bar's
 * button and Cmd+B all do the same thing. Folded, the sidebar is what Ρυθμίσεις > «Σύμπτυξη πλαϊνής μπάρας» says: the floating
 * bar (no column at all) or the 56 px icon rail. Nothing here mounts or unmounts the shell: the sidebar reads the flag.
 */
import { useSyncExternalStore } from "react";
import { preferenceStorage } from "./preferenceStorage";

export const SIDEBAR_COLLAPSED_KEY = "cm:sidebar-collapsed";

// Read on first use, never at import: the desktop preferences are loaded just before the app mounts.
let collapsed: boolean | null = null;
const listeners = new Set<() => void>();

export function sidebarCollapsed(): boolean {
  if (collapsed === null) {
    try { collapsed = preferenceStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1"; } catch { return false; }
  }
  return collapsed;
}

export function setSidebarCollapsed(next: boolean): void {
  if (sidebarCollapsed() === next && collapsed !== null) return;
  collapsed = next;
  try { preferenceStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0"); } catch { /* the choice still holds for this run */ }
  listeners.forEach(listener => listener());
}

export const toggleSidebar = () => setSidebarCollapsed(!sidebarCollapsed());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useSidebarCollapsed = () => useSyncExternalStore(subscribe, sidebarCollapsed, () => false);

type KeyLike = { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean };

/** Cmd+B on a Mac, Ctrl+B elsewhere (`code` keeps it on the B key under a Greek layout, where the key types «β»). */
export function isSidebarShortcut(event: KeyLike, mac: boolean): boolean {
  if (event.repeat || event.altKey || event.shiftKey) return false;
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return false;
  return event.code === "KeyB" || (event.code === undefined && event.key.toLowerCase() === "b");
}

/** The shortcut as the tooltips and the shortcuts sheet show it. */
export const sidebarShortcutText = (mac: boolean) => (mac ? "⌘B" : "Ctrl+B");

/** The name of the sidebar's toggle, for its header button, the icon rail, the floating bar and the top bar. */
export const sidebarToggleLabel = (isCollapsed: boolean) => (isCollapsed ? "Ανάπτυξη πλαϊνής μπάρας" : "Σύμπτυξη πλαϊνής μπάρας");
