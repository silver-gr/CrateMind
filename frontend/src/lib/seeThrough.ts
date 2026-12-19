import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { isDesktopRuntime, nativeAction } from "./desktopRuntime";
import { usePref } from "./prefs";
import { seeThroughVars } from "./seeThroughLevels";
import { LAYOUT_MOVED } from "./seeThroughShapes";
import { isMacPlatform } from "./settingsWindow";
import { useThemeChoice } from "./theme";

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
 * Settings › «Εμφάνιση» › «Διαφάνεια» (the owner, 2026-12-13): writes each surface's share on <html> (`seeThroughVars`),
 * so a slider changes the window as it moves. The see-through's own variables act only under `data-see-through`; the
 * clear lanes' share (`--cm-wave-clear`) acts in every host. A change of <html>'s style redraws the shapes
 * (lib/seeThroughShapes.ts). Mounted once, in AppShell.
 */
export function useSeeThroughLevels(): void {
  const [levels] = usePref("seeThrough");
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    for (const [name, value] of Object.entries(seeThroughVars(levels))) style.setProperty(name, value);
  }, [levels]);
}

/**
 * The Mac window takes the app's theme (2026-12-19): its material follows the window's appearance, so without this a light
 * app on a dark Mac stood on dark glass, and a dark app on a light Mac on light glass. It sends the stored choice, never
 * the theme in force: «Σύστημα» lets the window go, else the page's own `prefers-color-scheme` would keep the forced
 * answer. A change to «Σύστημα» may read that answer once; the window's release then fires the media query and
 * `followSystemTheme` applies the system's. Mounted once, in AppShell.
 */
export function useNativeWindowTheme(): void {
  const [choice] = useThemeChoice();
  useEffect(() => {
    if (!seeThroughSupported()) return;
    nativeAction("set_window_theme", { theme: choice }).catch(() => {});
  }, [choice]);
}

/**
 * While a «Διαφάνεια» slider is held, the Settings window's dark overlay steps aside (`data-see-through-tuning` on
 * <html>, index.css), so the window behind shows the change as it is made; it comes back when the pointer lets go.
 */
export function holdSeeThroughTuning(): void {
  const root = document.documentElement;
  root.dataset.seeThroughTuning = "";
  const done = () => {
    delete root.dataset.seeThroughTuning;
    window.removeEventListener("pointerup", done);
    window.removeEventListener("pointercancel", done);
  };
  window.addEventListener("pointerup", done);
  window.addEventListener("pointercancel", done);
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

const LIBRARY_VIEWS_SHAPE = ["--cm-views-x", "--cm-views-y", "--cm-views-w", "--cm-views-h", "--cm-views-page-x", "--cm-views-page-y", "--cm-views-crop-top"] as const;

/** The Library's view strip, clipped to the page when the stacked layout scrolls. Its adjacent frame's top-left
 *  corner shares the cutout. The app background uses window coordinates and the page tint uses local coordinates. */
export function watchLibraryViewsShape(strip: HTMLElement | null): (() => void) | undefined {
  const page = strip?.closest("main");
  if (!strip || !page || typeof ResizeObserver === "undefined") return undefined;
  const root = document.documentElement.style;
  const clear = () => {
    delete page.dataset.libraryViewsShape;
    for (const name of LIBRARY_VIEWS_SHAPE) root.removeProperty(name);
  };
  const note = () => {
    const box = strip.getBoundingClientRect();
    const bounds = page.getBoundingClientRect();
    const left = Math.max(box.left, bounds.left);
    const top = Math.max(box.top, bounds.top);
    const width = Math.min(box.right, bounds.right) - left;
    const height = Math.min(box.bottom, bounds.bottom) - top;
    if (width <= 0 || height <= 0) { clear(); return; }
    root.setProperty("--cm-views-x", `${left}px`);
    root.setProperty("--cm-views-y", `${top}px`);
    root.setProperty("--cm-views-w", `${width}px`);
    root.setProperty("--cm-views-h", `${height}px`);
    root.setProperty("--cm-views-page-x", `${left - bounds.left}px`);
    root.setProperty("--cm-views-page-y", `${top - bounds.top}px`);
    root.setProperty("--cm-views-crop-top", `${top - box.top}px`);
    page.dataset.libraryViewsShape = "";
  };
  const onScroll = (event: Event) => {
    if (event.target instanceof Element && event.target.contains(strip)) note();
  };
  note();
  const sizes = new ResizeObserver(note);
  const part = strip.closest("[data-library-part]");
  // The column can move when the inline panel changes width, or when notices shift the stacked table down.
  for (const box of [strip, strip.parentElement, part, page]) if (box) sizes.observe(box);
  // Moving the deck panel from above the page to below it can move the strip without resizing any of these boxes.
  const layout = typeof MutationObserver === "undefined" ? null : new MutationObserver(note);
  if (page.parentElement) layout?.observe(page.parentElement, { childList: true });
  window.addEventListener("resize", note);
  window.addEventListener(LAYOUT_MOVED, note);
  page.addEventListener("scroll", onScroll, true);
  return () => {
    sizes.disconnect();
    layout?.disconnect();
    window.removeEventListener("resize", note);
    window.removeEventListener(LAYOUT_MOVED, note);
    page.removeEventListener("scroll", onScroll, true);
    clear();
  };
}

const MIXER_SHAPE = ["--cm-mixer-left", "--cm-mixer-top", "--cm-mixer-w", "--cm-mixer-h", "--cm-mixer-round"] as const;

/**
 * Where the mixer between the two decks stands, for the see-through mask (index.css): it keeps the whole background, as
 * the page does, and so do the bits outside the decks' rounded inner top corners beside it (the owner, 2026-12-04).
 * A folded dock gives it no size. The window's own resize is heard too: it moves the dock without resizing it. With the
 * decks on top a change in the deck stack moves the mixer and resizes only the page under it (the dock is not inside
 * <main>), so <main> is watched as well, and so is a flip of «Decks στην κορυφή» (`LAYOUT_MOVED`).
 * Returns what stops it and removes the measurements.
 */
export function watchMixerShape(mixer: HTMLElement | null): (() => void) | undefined {
  if (!mixer || typeof ResizeObserver === "undefined") return undefined;
  const root = document.documentElement.style;
  const px = (value: number) => `${Math.round(value)}px`;
  const note = () => {
    const box = mixer.getBoundingClientRect();
    // No size (a folded dock): no measurements, which every reader's fallback already treats as none. The Library's
    // bulk bar centres on the mixer and falls back to the page column then.
    if (box.width <= 0) { for (const name of MIXER_SHAPE) root.removeProperty(name); return; }
    root.setProperty("--cm-mixer-left", px(box.left));
    root.setProperty("--cm-mixer-top", px(box.top));
    root.setProperty("--cm-mixer-w", px(box.width));
    root.setProperty("--cm-mixer-h", px(box.height));
    root.setProperty("--cm-mixer-round", box.width > 0 ? "var(--radius-2xl)" : "0px");
  };
  note();
  const observer = new ResizeObserver(note);
  observer.observe(mixer);
  if (mixer.parentElement) observer.observe(mixer.parentElement);
  const main = document.querySelector("main");
  if (main) observer.observe(main);
  window.addEventListener("resize", note);
  window.addEventListener(LAYOUT_MOVED, note);
  return () => {
    observer.disconnect();
    window.removeEventListener("resize", note);
    window.removeEventListener(LAYOUT_MOVED, note);
    for (const name of MIXER_SHAPE) root.removeProperty(name);
  };
}

const DOCK_CORNERS = ["--cm-dock-left", "--cm-dock-right", "--cm-dock-top", "--cm-dock-wedge-l", "--cm-dock-wedge-r"] as const;

/**
 * Where the dock's two rounded top corners stand, for the see-through mask and `.cm-dock-wedge` (index.css): the dock is
 * a rounded sheet over the page (the owner, 2026-12-04), so the bit outside a corner continues the page's ground when
 * the page stands right over that corner. `rounded` is false with one deck or a folded dock (no rounded corners); a
 * corner under a side column, or with a mix strip or a bottom deck panel between page and dock, gets no bit either; nor
 * does a dock above the page («Decks στην κορυφή»). A flip of that switch (`LAYOUT_MOVED`) is heard: it moves the dock.
 * Returns what stops it and removes the measurements.
 */
export function watchDockCorners(dock: HTMLElement | null, page: HTMLElement | null, rounded: boolean): (() => void) | undefined {
  if (!dock || !page || typeof ResizeObserver === "undefined") return undefined;
  const root = document.documentElement.style;
  const px = (value: number) => `${Math.round(value)}px`;
  const note = () => {
    const d = dock.getBoundingClientRect();
    const p = page.getBoundingClientRect();
    const over = rounded && Math.abs(p.bottom - d.top) <= 1;
    root.setProperty("--cm-dock-left", px(d.left));
    root.setProperty("--cm-dock-right", px(d.right));
    root.setProperty("--cm-dock-top", px(d.top));
    root.setProperty("--cm-dock-wedge-l", over && d.left >= p.left - 1 && d.left < p.right ? "var(--radius-2xl)" : "0px");
    root.setProperty("--cm-dock-wedge-r", over && d.right <= p.right + 1 && d.right > p.left ? "var(--radius-2xl)" : "0px");
  };
  note();
  const observer = new ResizeObserver(note);
  observer.observe(dock);
  observer.observe(page);
  window.addEventListener(LAYOUT_MOVED, note);
  return () => { observer.disconnect(); window.removeEventListener(LAYOUT_MOVED, note); for (const name of DOCK_CORNERS) root.removeProperty(name); };
}

const DECK_SHAPE = ["--cm-deck-left", "--cm-deck-w", "--cm-deck-top", "--cm-deck-mid", "--cm-deck-bottom", "--cm-deck-r", "--cm-deck-screen-r", "--cm-deck-edge-l", "--cm-deck-edge-r"] as const;

/**
 * The top deck panel's shape, for the see-through mask (index.css): the background stays whole under the panel, but
 * not in the square bits outside its rounded corners (the screen's top left, top right and bottom left, the facts
 * row's two left ones), where a plain rectangle of background showed dark against the see-through beside it (the
 * owner, 2026-12-04). It writes the panel's left edge, width, top and bottom and the screen's bottom edge (the panel's
 * top when the screen is folded away), and follows their sizes; the left edge is the page column's, except with the decks
 * on top, where the panel spans the window (`--cm-deck-left`, read before `--cm-solid-left`).
 * It also says on which sides the panel reaches the window's edge (`--cm-deck-edge-l` / `-r`, 1 or 0): there the
 * screen's top bit has only the title bar beside it and takes its strength.
 * In «Ολόκληρα tracks» the lanes box (`[data-deck-lanes-row]`) is a shape of its own (lib/seeThroughShapes.ts). The panel's
 * shape ends at the facts row's bottom when it precedes the box. In display mode it ends at the screen with no facts corners.
 * Returns what stops it and removes them.
 */
export function watchDeckPanelShape(panel: HTMLElement | null): (() => void) | undefined {
  if (!panel || typeof ResizeObserver === "undefined") return undefined;
  const root = document.documentElement.style;
  const screen = panel.querySelector<HTMLElement>("[data-deck-screen]");
  const lanes = panel.querySelector<HTMLElement>("[data-deck-lanes-row]");
  const factsRow = lanes ? panel.querySelector<HTMLElement>("[data-deck-facts-row]") : null;
  const display = lanes !== null && factsRow === null;
  const end = factsRow ?? (display ? screen : null);
  const px = (value: number) => `${Math.round(value)}px`;
  const note = () => {
    const box = panel.getBoundingClientRect();
    root.setProperty("--cm-deck-left", px(box.left));
    root.setProperty("--cm-deck-w", px(box.width));
    root.setProperty("--cm-deck-top", px(box.top));
    root.setProperty("--cm-deck-mid", px(screen ? screen.getBoundingClientRect().bottom : box.top));
    root.setProperty("--cm-deck-bottom", px(end ? end.getBoundingClientRect().bottom : box.bottom));
    root.setProperty("--cm-deck-r", display ? "0px" : "var(--radius-2xl)");
    root.setProperty("--cm-deck-screen-r", screen ? "var(--radius-2xl)" : "0px");
    root.setProperty("--cm-deck-edge-l", box.left <= 1 ? "1" : "0");
    root.setProperty("--cm-deck-edge-r", box.right >= window.innerWidth - 1 ? "1" : "0");
  };
  note();
  const observer = new ResizeObserver(note);
  observer.observe(panel);
  if (screen) observer.observe(screen);
  if (lanes) observer.observe(lanes);
  return () => { observer.disconnect(); for (const name of DECK_SHAPE) root.removeProperty(name); };
}
