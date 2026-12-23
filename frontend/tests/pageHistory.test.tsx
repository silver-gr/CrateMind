import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useNavigate, type NavigateFunction } from "react-router-dom";
import { HISTORY_KEYS, historyStep, placeAfter, usePagePlace, type PagePlace } from "../src/lib/pageHistory";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const key = (code: string, over: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) =>
  ({ code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over });

test("Cmd+[ and Cmd+] on a Mac, Alt with the arrows elsewhere, and no other modifier", () => {
  expect(historyStep(key("BracketLeft", { metaKey: true }), true)).toBe(-1);
  expect(historyStep(key("BracketRight", { metaKey: true }), true)).toBe(1);
  expect(historyStep(key("ArrowLeft", { altKey: true }), false)).toBe(-1);
  expect(historyStep(key("ArrowRight", { altKey: true }), false)).toBe(1);
  // Option with an arrow moves by a word in a Mac's text field; a bare bracket belongs to «Γρήγορη προετοιμασία».
  for (const event of [key("ArrowLeft", { altKey: true }), key("ArrowLeft", { metaKey: true }), key("BracketLeft"),
    key("BracketLeft", { metaKey: true, shiftKey: true }), key("BracketLeft", { metaKey: true, altKey: true })]) expect(historyStep(event, true)).toBe(0);
  for (const event of [key("BracketLeft", { ctrlKey: true }), key("ArrowLeft"), key("ArrowLeft", { altKey: true, ctrlKey: true }),
    key("ArrowLeft", { altKey: true, shiftKey: true }), key("ArrowUp", { altKey: true })]) expect(historyStep(event, false)).toBe(0);
  expect(HISTORY_KEYS(true)).toEqual({ back: "⌘[", forward: "⌘]" });
  expect(HISTORY_KEYS(false)).toEqual({ back: "Alt+←", forward: "Alt+→" });
});

test("a new page drops what was ahead; a step or a cleaned-up address keeps it", () => {
  expect(placeAfter({ at: 1, last: 4 }, "PUSH", 2)).toEqual({ at: 2, last: 2 });
  expect(placeAfter({ at: 4, last: 4 }, "POP", 1)).toEqual({ at: 1, last: 4 });
  expect(placeAfter({ at: 1, last: 4 }, "REPLACE", 1)).toEqual({ at: 1, last: 4 });
});

/** The part of `window` React Router's browser history uses, so the index it keeps in `history.state` is the real one. */
function browserWindow() {
  const entries: { state: unknown; url: URL }[] = [{ state: null, url: new URL("http://localhost/library") }];
  let at = 0;
  const win = new EventTarget() as EventTarget & Record<string, unknown>;
  const write = (state: unknown, url?: string) => ({ state, url: url ? new URL(url, entries[at].url) : entries[at].url });
  Object.defineProperty(win, "location", { get: () => entries[at].url });
  win.history = {
    get state() { return entries[at].state; },
    pushState: (state: unknown, _: string, url?: string) => { entries.splice(at + 1, Infinity, write(state, url)); at += 1; },
    replaceState: (state: unknown, _: string, url?: string) => { entries[at] = write(state, url); },
    go: (step: number) => { at += step; win.dispatchEvent(new Event("popstate")); },
  };
  win.HTMLIFrameElement = class {};
  return win;
}

test("the place follows the app's own navigations, and a reload keeps the way back", async () => {
  const window = browserWindow();
  const document = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null, defaultView: window });
  window.document = document;
  const globals = { document, window, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.keys(globals).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  let navigate!: NavigateFunction;
  let place!: PagePlace;
  let from = "";
  function Probe() { navigate = useNavigate(); place = usePagePlace(from); return null; }
  const mount = async () => {
    const container = Object.assign(new EventTarget(), { nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document });
    const root = createRoot(container as unknown as Element);
    await act(async () => root.render(<BrowserRouter><Probe /></BrowserRouter>));
    return root;
  };
  const go = (...to: [string | number, { replace: true }?]) => act(async () => { void (navigate as (...args: unknown[]) => void)(...to); });
  let root = await mount();
  try {
    expect(place).toEqual({ at: 0, last: 0 });
    await go("/artists");
    await go("/library?track=5");
    await go("/library", { replace: true });   // the page takes its one-time link out of the address
    expect(place).toEqual({ at: 2, last: 2 });
    await go(-1);
    expect(place).toEqual({ at: 1, last: 2 });
    await go(1);
    await go(-2);
    expect(place).toEqual({ at: 0, last: 2 });
    await go("/sets");
    expect(place).toEqual({ at: 1, last: 1 });
    // After a visit to «Μία οθόνη» the way forward is what a menu asked for there: it counts from here again.
    await go("/history");
    await go(-1);
    expect(place).toEqual({ at: 1, last: 2 });
    from = "after the visit";
    await act(async () => root.render(<BrowserRouter><Probe /></BrowserRouter>));
    expect(place).toEqual({ at: 1, last: 1 });
    await act(async () => root.unmount());
    root = await mount();
    expect(place).toEqual({ at: 1, last: 1 });
  } finally {
    await act(async () => root.unmount());
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("the buttons stand first in the bar, stay in place on every page and swallow a press at the end", () => {
  const bar = read("components/layout/TopBar.tsx");
  const row = bar.slice(bar.indexOf("<div data-top-bar-content"));
  expect(row.indexOf("<HistoryButtons />")).toBeGreaterThan(-1);
  // Before the page's own panel button, which comes and goes with the page: a second press on Back must land on Back.
  expect(row.indexOf("<HistoryButtons />")).toBeLessThan(row.indexOf('<PagePanelBarToggle side="left" />'));
  const buttons = read("components/layout/HistoryButtons.tsx");
  // Near the smallest window a recording's «Σίγουρα;» needs their room; the keys still work.
  expect(buttons).toContain("@max-[740px]/topbar:hidden");
  // Never let through to the title strip, where a double click zooms the window.
  expect(buttons).not.toContain("disabled:pointer-events-none");
  expect(buttons).toContain("hasOpenSurface() || visualsOpen()");
  // WebView2 steps on Alt+← by itself, over an open editor too: in the desktop app the key never gets through to it.
  expect(buttons).toContain("if (!blocked || isDesktopRuntime()) event.preventDefault();");
});

test("deleting the open set leaves no step back to it", () => {
  const sets = read("pages/SetBuilder.tsx");
  expect(sets.match(/setParams\(newest \? \{ id: String\(newest\.id\) \} : \{\}, \{ replace: true \}\);/g)).toHaveLength(2);
});
