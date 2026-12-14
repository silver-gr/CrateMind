/**
 * Whether the navigation bar is hidden: one store, set only by Set Builder's «Εστίαση στο set», which shows the bar again
 * when the page closes. The top bar's button and Cmd+B showed and hid the bar until 2026-12-14, when the owner removed the
 * button and gave the key to the left panel (lib/pagePanels.ts); the bar itself and its settings stay. Nothing is stored
 * since then: with no button left, a bar saved as hidden (the old `cm:nav-bar-hidden` preference, no longer read) could
 * not be brought back. The bar (components/layout/NavBar.tsx) is the app's only navigation since 2026-12-03. Nothing here
 * mounts or unmounts the shell: the bar reads the flag.
 */
import { useSyncExternalStore } from "react";

let hidden = false;
const listeners = new Set<() => void>();

export const navBarHidden = () => hidden;

export function setNavBarHidden(next: boolean): void {
  if (hidden === next) return;
  hidden = next;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useNavBarHidden = () => useSyncExternalStore(subscribe, navBarHidden, () => false);
