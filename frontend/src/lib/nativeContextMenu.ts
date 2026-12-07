import { isDesktopRuntime } from "./desktopRuntime";

type MenuTarget = { tagName?: string; type?: string; isContentEditable?: boolean } | null;
type TextSelection = { isCollapsed: boolean; toString(): string; containsNode(node: never, partly: boolean): boolean } | null;

const NON_TEXT_INPUTS = new Set(["checkbox", "radio", "range", "button", "submit", "reset", "color", "file", "image"]);

// The webview's own menu stays for text: an editable field (Copy/Paste) and a right-click on text the user had selected
// (Copy/Look Up). Everywhere else CrateMind's menu, or none.
const isTextField = (el: MenuTarget) =>
  !!el?.tagName && (el.tagName === "TEXTAREA" || !!el.isContentEditable || (el.tagName === "INPUT" && !NON_TEXT_INPUTS.has((el.type ?? "text").toLowerCase())));
const selectionCovers = (el: MenuTarget, selection: TextSelection) =>
  !!el && !!selection && !selection.isCollapsed && selection.toString().trim() !== "" && selection.containsNode(el as never, true);

/** A right-click's contextmenu comes at most this long after its press (at once on the Mac, on the release on Windows). */
export const PRESS_WINDOW_MS = 1500;
/** What a right-click or Control-click found when it began: was the user's own selection under the pointer? */
export type MenuPress = { at: number; selected: boolean };
let press: MenuPress | null = null;

/**
 * Whether a contextmenu event is the webview's to answer. WebKit on the Mac selects the word under a right-click
 * before it fires contextmenu, so «selected text under the pointer» was true for every right-click on text and the
 * macOS menu (Look Up, Translate) opened over the decks in place of the deck menu (seen 2026-12-07). So a pointer's
 * menu counts only the selection that stood when the press began; without a press (the Menu key) the present one.
 */
export function nativeMenuWanted(target: EventTarget | null, selection: TextSelection, at: number, pressed: MenuPress | null = press): boolean {
  const el = target as MenuTarget;
  if (isTextField(el)) return true;
  if (pressed && at - pressed.at >= 0 && at - pressed.at < PRESS_WINDOW_MS) return pressed.selected;
  return selectionCovers(el, selection);
}

/** The word a refused right-click selected goes again, so no stray highlight stays under the app's own menu. */
function dropPressSelection(target: EventTarget | null, at: number): void {
  if (!press || press.selected || at - press.at >= PRESS_WINDOW_MS || isTextField(target as MenuTarget)) return;
  window.getSelection()?.removeAllRanges();
}

/** For a contextmenu handler: true leaves the event to the webview; false also drops the word the click selected. */
export function leaveToNativeMenu(event: { target: EventTarget | null; timeStamp: number }): boolean {
  if (nativeMenuWanted(event.target, window.getSelection(), event.timeStamp)) return true;
  dropPressSelection(event.target, event.timeStamp);
  return false;
}

// Every runtime: the app's own menus ask `leaveToNativeMenu` in the browser too. Capture phase, so the selection read
// is the one from before the click's own word selection.
if (typeof window !== "undefined") {
  window.addEventListener("mousedown", event => {
    if (event.button !== 2 && !(event.button === 0 && event.ctrlKey)) return;
    press = { at: event.timeStamp, selected: selectionCovers(event.target as MenuTarget, window.getSelection()) };
  }, true);
}

/**
 * Desktop app only: no webview menu («Reload», «Inspect») outside our menus and text. Bubble phase, so a menu that
 * already opened (and prevented the default) is left alone; a capture-phase preventDefault would stop Radix opening.
 */
export function installNativeMenuGuard(): () => void {
  if (import.meta.env.DEV || !isDesktopRuntime()) return () => {};
  const onContextMenu = (event: MouseEvent) => {
    if (!event.defaultPrevented && !leaveToNativeMenu(event)) event.preventDefault();
  };
  window.addEventListener("contextmenu", onContextMenu);
  return () => window.removeEventListener("contextmenu", onContextMenu);
}
