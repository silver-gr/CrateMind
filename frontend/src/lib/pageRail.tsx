import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The shell's right rail (layout/AppShell.tsx): one element for the app's lifetime, beside the page column. */
/** The default width of every page's RIGHT panel (the Library's inspector, Set Builder's «Επιλεγμένο set», «Χαρακτηρισμός tracks»):
 *  they hold editors and need the room. A width the user dragged is kept. */
export const SIDE_PANEL_WIDTH = 384;
/** The Library inspector's own default: the narrowest at which the three «Φωνή» chips stay on one row (the owner
 *  measured about 325 px, where they still broke, so 330; 2026-12-04). Its tabs are icons with the open tab's caption (PanelTabs `compact`). */
export const INSPECTOR_WIDTH = 330;
/** The default width of every page's LEFT panel (the Library's «Φίλτρα / Καλλιτέχνες / Ιστορικό», Set Builder's candidates), and
 *  the narrowest the Library's panel goes (its `min` in LibrarySidePanel): the owner's choice of 2026-12-04, 320 before.
 *  The Library panel's tabs are icons with the open tab's caption there (PanelTabs `compact`). A width the user dragged is kept. */
export const LEFT_PANEL_WIDTH = 270;

export const PageRailContext = createContext<HTMLElement | null>(null);

/**
 * A page's right panel. Inside the shell it is portalled into the rail, so it runs from under the top bar beside the page (and,
 * when the dock leaves it room, beside the dock to the window's bottom); elsewhere (tests, a page outside the shell) it stays in
 * place. The rail is the same element from the page's first render, so the panel never remounts. `inline` keeps it in place (the
 * Library's narrow layout, which stacks its inspector under the table); switching it remounts the panel.
 */
export function PageRail({ children, inline = false }: { children: ReactNode; inline?: boolean }) {
  const rail = useContext(PageRailContext);
  return rail && !inline ? createPortal(children, rail) : children;
}

/**
 * The shell's left column for a page's left panel: `host` is one element for the app's lifetime, in the sidebar's grid column;
 * `shown` is true only while no app sidebar column is shown (the floating bar), the one state in which a page's left panel takes
 * that column. `occupy` tells the shell whether a panel stands in the column now: the shell hides the empty column
 * (`display: none`), because WebKit keeps the last panel's width on the empty host after the panel's box is taken out (a 24 px
 * strip down the window's left edge, 2026-11-29; Chromium lays it out again). Null outside the shell.
 */
export type PageLeftRailValue = { host: HTMLElement; shown: boolean; occupy?: (occupied: boolean) => void };
export const PageLeftRailContext = createContext<PageLeftRailValue | null>(null);

/** Whether a page's left panel may take the shell's left column now (no app sidebar column is shown). */
export function useLeftRailShown(): boolean {
  return useContext(PageLeftRailContext)?.shown ?? false;
}

/**
 * A page's left panel (the Library's «Φίλτρα / Καλλιτέχνες / Ιστορικό», Set Builder's candidates). It renders, through a portal,
 * into a box made once, and that box is moved between its place in the page and the shell's left column, so switching the sidebar
 * between full, icon rail and floating bar never remounts the panel (its lists, fetches and state stay); only scroll positions
 * inside it start over, as with any moved element. The box and its place in the page are `display: contents`, so the panel lays
 * out as a child of the page's own row. It goes to the left column while the shell shows no sidebar column and `inline` is false;
 * outside the shell it renders in place. `empty` says the panel shows nothing now (hidden), so the column is not held for it.
 */
export function PageLeftRail({ children, inline = false, empty = false }: { children: ReactNode; inline?: boolean; empty?: boolean }) {
  const rail = useContext(PageLeftRailContext);
  const [box] = useState(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.className = "contents";
    el.dataset.pageLeftPanel = "";
    return el;
  });
  const slot = useRef<HTMLDivElement>(null);
  const toRail = Boolean(rail?.shown) && !inline;
  const host = rail?.host ?? null;
  useLayoutEffect(() => {
    if (!box) return;
    const target = toRail ? host : slot.current;
    if (target && box.parentElement !== target) target.appendChild(box);
  }, [box, host, toRail]);
  useLayoutEffect(() => () => box?.remove(), [box]);
  const occupy = rail?.occupy;
  const occupied = toRail && !empty;
  useLayoutEffect(() => {
    if (!occupy || !occupied) return;
    occupy(true);
    return () => occupy(false);
  }, [occupy, occupied]);
  // Standing inside the page, the panel tells the see-through mask (index.css) how much of the page's left it takes.
  const inPage = Boolean(rail) && !toRail && !empty;
  useLayoutEffect(() => {
    const panel = box?.firstElementChild;
    if (!inPage || !(panel instanceof HTMLElement) || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement.style;
    const note = () => root.setProperty("--cm-page-left-inline", `${Math.round(panel.getBoundingClientRect().width)}px`);
    note();
    root.setProperty("--cm-page-left-inline-on", "1"); // unitless, for the dock's left corner bit (index.css)
    const observer = new ResizeObserver(note);
    observer.observe(panel);
    return () => { observer.disconnect(); root.removeProperty("--cm-page-left-inline"); root.removeProperty("--cm-page-left-inline-on"); };
  }, [box, inPage]);
  if (!rail || !box) return children;
  return <><div ref={slot} className="contents" />{createPortal(children, box)}</>;
}
