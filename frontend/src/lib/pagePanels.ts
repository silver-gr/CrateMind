/**
 * The side panels of the page that is open, for the top bar's show/hide buttons (components/layout/TopBar.tsx). A page says
 * which panels it has and whether each shows (`usePagePanel`); the bar reads that and asks for a toggle. The page keeps the
 * state (a preference, as before): nothing here mounts, moves or remounts a panel. A page without a panel registers nothing,
 * so the bar shows no button for it.
 */
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { AppIcon as LucideIcon } from "./icons";
import { isMacPlatform } from "./settingsWindow";

/** `"split"`: the Library's active set beside the table (pages/Library.tsx), shown and hidden like a panel. */
export type PanelSide = "left" | "right" | "split";
/**
 * `title` names the panel («Επιλεγμένο set»); `name` is what follows «Απόκρυψη» / «Εμφάνιση» («επιλεγμένου set»). `icon` is the
 * glyph of its top-bar button, when the panel has one of its own (the Library's left panel shows its open tab's): without it
 * the button is the side's panel glyph, which beside the sidebar's own would read as the same button twice.
 */
export type PagePanel = { title: string; name: string; shown: boolean; icon?: LucideIcon };
export type PagePanels = { left: PagePanel | null; right: PagePanel | null; split: PagePanel | null };

let panels: PagePanels = { left: null, right: null, split: null };
const toggles: Record<PanelSide, (() => void) | null> = { left: null, right: null, split: null };
const listeners = new Set<() => void>();

function publish(side: PanelSide, panel: PagePanel | null) {
  const now = panels[side];
  if (now === panel || (now && panel && now.title === panel.title && now.name === panel.name && now.shown === panel.shown && now.icon === panel.icon)) return;
  panels = { ...panels, [side]: panel };
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const EMPTY: PagePanels = { left: null, right: null, split: null };
export const usePagePanels = () => useSyncExternalStore(subscribe, () => panels, () => EMPTY);

/** Show or hide the open page's panel on that side; nothing happens on a page without one. */
export const togglePagePanel = (side: PanelSide) => toggles[side]?.();

/** «Απόκρυψη φίλτρων» / «Εμφάνιση φίλτρων»: the tooltip of every button that shows or hides a panel. */
export const panelToggleLabel = (name: string, shown: boolean) => `${shown ? "Απόκρυψη" : "Εμφάνιση"} ${name}`;

/** A page takes a side while it is mounted; the returned function gives it back (unless the next page already took it). */
export function claimPagePanel(side: PanelSide, toggle: () => void): () => void {
  toggles[side] = toggle;
  return () => {
    if (toggles[side] !== toggle) return;
    toggles[side] = null;
    publish(side, null);
  };
}

/** What the page's panel on that side is called and whether it shows now. */
export const reportPagePanel = (side: PanelSide, panel: PagePanel) => publish(side, panel);

/** A page's side panel, told to the top bar while the page is mounted. `toggle` flips the page's own state. */
export function usePagePanel(side: PanelSide, title: string, name: string, shown: boolean, toggle: () => void, icon?: LucideIcon): void {
  const latest = useRef(toggle);
  latest.current = toggle;
  useLayoutEffect(() => claimPagePanel(side, () => latest.current()), [side]);
  useLayoutEffect(() => { reportPagePanel(side, { title, name, shown, icon }); }, [side, title, name, shown, icon]);
}

type KeyLike = { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean };

/**
 * Cmd+B on a Mac, Ctrl+B elsewhere: shows or hides the open page's left panel (`code` keeps it on the B key under a Greek
 * layout, where the key types «β»). Until 2026-12-14 the key showed and hid the nav bar; the owner gave it to the left
 * panel, and the nav bar's top-bar button went with it.
 */
export function isLeftPanelShortcut(event: KeyLike, mac: boolean): boolean {
  if (event.repeat || event.altKey || event.shiftKey) return false;
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return false;
  return event.code === "KeyB" || (event.code === undefined && event.key.toLowerCase() === "b");
}

/** The left panel's shortcut as the tooltips and the shortcuts sheet show it. */
export const leftPanelShortcutText = (mac: boolean) => (mac ? "⌘B" : "Ctrl+B");
export const LEFT_PANEL_KEY = leftPanelShortcutText(isMacPlatform());

/** Cmd+. on a Mac, Ctrl+. elsewhere: shows or hides the open page's right panel (`code` keeps it on the full-stop key). */
export function isRightPanelShortcut(event: KeyLike, mac: boolean): boolean {
  if (event.repeat || event.altKey || event.shiftKey) return false;
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return false;
  return event.code === "Period" || (event.code === undefined && event.key === ".");
}

/** The shortcut as the tooltips and the shortcuts sheet show it. */
export const rightPanelShortcutText = (mac: boolean) => (mac ? "⌘." : "Ctrl+.");
/** The same, for this machine: the right panels' header buttons and handles show it. */
export const RIGHT_PANEL_KEY = rightPanelShortcutText(isMacPlatform());

/** Cmd+\\ on a Mac, Ctrl+\\ elsewhere: shows or hides the active set beside the Library's table. */
export function isSplitShortcut(event: KeyLike, mac: boolean): boolean {
  if (event.repeat || event.altKey || event.shiftKey) return false;
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return false;
  return event.code === "Backslash" || (event.code === undefined && event.key === "\\");
}

/** The split's shortcut as the tooltips and the shortcuts sheet show it. */
export const splitShortcutText = (mac: boolean) => (mac ? "⌘\\" : "Ctrl+\\");
export const SPLIT_KEY = splitShortcutText(isMacPlatform());

/** For tests: what the store holds. */
export const pagePanelsSnapshot = () => panels;
