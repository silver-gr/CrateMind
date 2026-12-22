/**
 * The Settings window: one opener for the whole app. The window (components/SettingsDialog.tsx) is mounted once in
 * AppShell, so opening or closing it never navigates, reloads or remounts the page behind it, the decks or the dock.
 * The macOS menu's «Ρυθμίσεις…» (Cmd+,) dispatches the same event (native/src-tauri/src/lib.rs, SETTINGS_JS).
 */
import { createContext, useContext } from "react";

/** The old page's route: a direct visit or bookmark opens the window over the Library (SettingsRoute). */
export const SETTINGS_PATH = "/settings";
/** Where a direct visit to SETTINGS_PATH lands, under the window. */
export const SETTINGS_FALLBACK_PATH = "/library";

const SETTINGS_EVENT = "cm:settings";
/** The native menu's screens ask the page to route there (no full page load); see onNavigateRequest. */
const NAVIGATE_EVENT = "cm:navigate";

/** `target` is a section id («appearance») or a group id, which is also an older section id («scan», «names»). */
export type SettingsRequest = { target: string | null; toggle: boolean };

/** Open the window over the current page, on `target` (lib/settingsSections.ts resolves it); without one, on the section it showed last. */
export function openSettings(target?: string | null): void {
  window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: { target: target ?? null, toggle: false } }));
}

/** The shortcut and the menu item: open the window, or close it when it is open. */
export function toggleSettings(): void {
  window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: { target: null, toggle: true } }));
}

export function parseSettingsRequest(detail: unknown): SettingsRequest {
  const value = (detail ?? {}) as { target?: unknown; toggle?: unknown };
  return { target: typeof value.target === "string" && value.target ? value.target : null, toggle: value.toggle === true };
}

export function onSettingsRequest(listener: (request: SettingsRequest) => void): () => void {
  const handle = (event: Event) => listener(parseSettingsRequest((event as CustomEvent).detail));
  window.addEventListener(SETTINGS_EVENT, handle);
  return () => window.removeEventListener(SETTINGS_EVENT, handle);
}

/**
 * What a link into Settings asks for: undefined when `href` is not a Settings link, null for the window without a
 * section, else its `?section=` value (old ids included).
 */
export function settingsTargetOf(href: string): string | null | undefined {
  let url: URL;
  try { url = new URL(href, "http://app.invalid"); } catch { return undefined; }
  if (url.origin !== "http://app.invalid" || url.pathname.replace(/\/+$/, "") !== SETTINGS_PATH) return undefined;
  return url.searchParams.get("section") || null;
}

/** Opens the window when `href` is a Settings link and says whether it did; any other href is left to the caller. */
export function openSettingsHref(href: string): boolean {
  const target = settingsTargetOf(href);
  if (target === undefined) return false;
  openSettings(target);
  return true;
}

type ClickLike = { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean; preventDefault(): void };

/**
 * A plain click on a link to Settings opens the window instead of following it. A modified or middle click is left to
 * the browser (a new tab of the web runner lands on the route, which opens the window there).
 */
export function openSettingsFromClick(event: ClickLike, href: string): boolean {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const target = settingsTargetOf(href);
  if (target === undefined) return false;
  event.preventDefault();
  openSettings(target);
  return true;
}

type KeyLike = { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean };

/** Cmd+, on a Mac, Ctrl+, elsewhere (`code` keeps it on the comma key whatever the layout types there). */
export function isSettingsShortcut(event: KeyLike, mac: boolean): boolean {
  if (event.repeat || event.altKey || event.shiftKey) return false;
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return false;
  return event.key === "," || event.code === "Comma";
}

/**
 * The desktop shell's native menu (macOS and Linux; Windows has none) owns Cmd+, as its accelerator: the page leaves
 * the key to it, so one press never toggles the window twice. `nativeTitlebar` is set before the page runs on macOS,
 * `nativeHost` ("macos aarch64") when the page has loaded.
 */
export function nativeMenuOwnsShortcut(host: { desktop: boolean; nativeTitlebar?: string; nativeHost?: string }): boolean {
  if (!host.desktop) return false;
  if (host.nativeTitlebar === "overlay" || host.nativeTitlebar === "fullscreen") return true;
  const os = (host.nativeHost ?? "").split(" ")[0];
  return os === "macos" || os === "linux";
}

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
}

/** An in-app path the native menu may route to: "/library", "/crates"; never another origin or a scheme. */
export function menuNavigationPath(detail: unknown): string | null {
  if (typeof detail !== "string" || !/^\/[a-z0-9-]*$/.test(detail)) return null;
  return detail;
}

/** Asks for one of those paths, as the Mac menu bar's «Οθόνες» does (lib/nativeMenu.ts). */
export function requestNavigation(path: string): void {
  window.dispatchEvent(new CustomEvent(NAVIGATE_EVENT, { detail: path }));
}

export function onNavigateRequest(listener: (path: string) => void): () => void {
  const handle = (event: Event) => {
    const path = menuNavigationPath((event as CustomEvent).detail);
    if (path) listener(path);
  };
  window.addEventListener(NAVIGATE_EVENT, handle);
  return () => window.removeEventListener(NAVIGATE_EVENT, handle);
}

/** The section (or group) the open window shows and its setter; the window keeps it while it is closed. */
export const SettingsTargetContext = createContext<readonly [string | null, (target: string) => void]>([null, () => {}]);

export function useSettingsTarget(): readonly [string | null, (target: string) => void] {
  return useContext(SettingsTargetContext);
}
