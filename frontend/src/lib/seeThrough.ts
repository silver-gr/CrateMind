import { useEffect, useSyncExternalStore } from "react";
import { isDesktopRuntime, nativeAction } from "./desktopRuntime";
import { isMacPlatform } from "./settingsWindow";

/** Only the Mac app has a window material to show; everywhere else the page keeps its look. */
export const seeThroughSupported = (): boolean => isDesktopRuntime() && isMacPlatform();

let on = false;
const listeners = new Set<() => void>();
function setOn(next: boolean): void {
  if (on === next) return;
  on = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Whether the window is see-through now (the nav bar's strips drop their own fill then). */
export function useSeeThroughOn(): boolean {
  return useSyncExternalStore(subscribe, () => on, () => false);
}

/**
 * In the Mac app everything around the page (the title bar, a nav strip, the side panels, the dock) is one surface that
 * lets the desktop show through, blurred, while the app's background still shows on it, wherever the nav bar stands
 * (the owner, 2026-12-03). The shell puts a system material behind the whole page (`set_window_material`,
 * native/src-tauri/src/lib.rs) and the page thins its own background around the page: `data-see-through` on <html>
 * makes the body paint nothing, masks the app's background layer and thins the fills (index.css). It is set only after
 * the shell said yes, so a refusal (Windows, the web runner, an error) leaves the page exactly as it was. Mounted once,
 * in AppShell.
 */
export function useSeeThroughChrome(): void {
  useEffect(() => {
    if (!seeThroughSupported()) return;
    let live = true;
    const root = document.documentElement;
    nativeAction("set_window_material", { sidebar: true }).then(() => {
      if (!live) return;
      root.dataset.seeThrough = "";
      setOn(true);
    }).catch(() => {});
    return () => {
      live = false;
      delete root.dataset.seeThrough;
      setOn(false);
      nativeAction("set_window_material", { sidebar: false }).catch(() => {});
    };
  }, []);
}

const DECK_SHAPE = ["--cm-deck-w", "--cm-deck-top", "--cm-deck-mid", "--cm-deck-bottom", "--cm-deck-r", "--cm-deck-screen-r", "--cm-deck-edge-l", "--cm-deck-edge-r"] as const;

/**
 * The top deck panel's shape, for the see-through mask (index.css): the background stays whole under the panel, but
 * not in the square bits outside its rounded corners (the screen's top left, top right and bottom left, the facts
 * row's two left ones), where a plain rectangle of background showed dark against the see-through beside it (the
 * owner, 2026-12-04). It writes the panel's width, top and bottom and the screen's bottom edge (the panel's top when
 * the screen is folded away), and follows their sizes; the panel's left edge is the page column's (`--cm-solid-left`).
 * It also says on which sides the panel reaches the window's edge (`--cm-deck-edge-l` / `-r`, 1 or 0): there the
 * screen's top bit has only the title bar beside it and takes its strength.
 * Returns what stops it and removes them.
 */
export function watchDeckPanelShape(panel: HTMLElement | null): (() => void) | undefined {
  if (!panel || typeof ResizeObserver === "undefined") return undefined;
  const root = document.documentElement.style;
  const screen = panel.querySelector<HTMLElement>("[data-deck-screen]");
  const px = (value: number) => `${Math.round(value)}px`;
  const note = () => {
    const box = panel.getBoundingClientRect();
    root.setProperty("--cm-deck-w", px(box.width));
    root.setProperty("--cm-deck-top", px(box.top));
    root.setProperty("--cm-deck-mid", px(screen ? screen.getBoundingClientRect().bottom : box.top));
    root.setProperty("--cm-deck-bottom", px(box.bottom));
    root.setProperty("--cm-deck-r", "var(--radius-2xl)");
    root.setProperty("--cm-deck-screen-r", screen ? "var(--radius-2xl)" : "0px");
    root.setProperty("--cm-deck-edge-l", box.left <= 1 ? "1" : "0");
    root.setProperty("--cm-deck-edge-r", box.right >= window.innerWidth - 1 ? "1" : "0");
  };
  note();
  const observer = new ResizeObserver(note);
  observer.observe(panel);
  if (screen) observer.observe(screen);
  return () => { observer.disconnect(); for (const name of DECK_SHAPE) root.removeProperty(name); };
}
