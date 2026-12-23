// «Μία οθόνη» reads the addresses today's menus, toasts and windows push, and leaves today's history as it was
// (src/one/routes.ts, with the way back in src/lib/design.ts).
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act, StrictMode, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { BrowserRouter, useLocation, useNavigate, useNavigationType, type NavigateFunction } from "react-router-dom";
import { toast } from "sonner";
import { artistLibraryHref } from "../src/components/ArtistLink";
import { NAV } from "../src/components/CommandPalette";
import { onReleaseHistoryRequest } from "../src/lib/appInfo";
import { canAccessRoute, type BackendCapabilities } from "../src/lib/capabilities";
import { hasClassicAddress, resetDesignForTests, useClassicReturn, useDesign } from "../src/lib/design";
import { GLOSSARY_ALL, glossaryHref, onGlossaryRequest } from "../src/lib/glossary";
import { libraryViews, viewFromLibraryHref, viewHref } from "../src/lib/libraryViews";
import { libraryHref } from "../src/lib/namesSettings";
import { menuScreens, publishMenuScreens } from "../src/lib/nativeMenu";
import { normalizeOne, setOne } from "../src/lib/onePrefs";
import { artistLibraryHref as artistFromPalette } from "../src/lib/paletteCommands";
import { getPref, resetPrefs, setPref } from "../src/lib/prefs";
import { prepHref, type PrepSource } from "../src/lib/prepQueue";
import { onPrepRequest } from "../src/lib/prepWindow";
import { onSettingsRequest } from "../src/lib/settingsWindow";
import { closeVisuals, openVisuals } from "../src/lib/visuals";
import { readListAddress } from "../src/one/address";
import { OneRoutes, oneTarget, openSet } from "../src/one/routes";
import { currentStep, resetStepsForTests } from "../src/one/steps";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const parts = (address: string) => { const { pathname, search, hash } = new URL(address, "http://localhost"); return [pathname, search, hash] as const; };
const target = (address: string) => oneTarget(...parts(address));

/** The part of `window` React Router's browser history uses. As in a browser a push or a replace acts at once, while `go` only
 *  asks: the step lands later, here when the test says so. */
class BrowserWindow extends EventTarget {
  private entries: { state: unknown; url: URL }[];
  private asked: number[] = [];
  place = 0;
  /** The most steps that were ever under way at once. */
  most = 0;
  document: unknown = null;
  HTMLIFrameElement = class {};
  setTimeout = globalThis.setTimeout;
  clearTimeout = globalThis.clearTimeout;
  history: { readonly state: unknown; pushState(state: unknown, _: string, url?: string): void; replaceState(state: unknown, _: string, url?: string): void; go(by: number): void };
  constructor(first: string) {
    super();
    this.entries = [{ state: null, url: new URL(first, "http://localhost") }];
    // oxlint-disable-next-line typescript/no-this-alias
    const win = this;
    const entry = (state: unknown, url?: string) => ({ state, url: url ? new URL(url, win.location) : win.location });
    this.history = {
      get state() { return win.entries[win.place].state; },
      pushState(state, _, url) { win.entries.splice(win.place + 1, Infinity, entry(state, url)); win.place += 1; },
      replaceState(state, _, url) { win.entries[win.place] = entry(state, url); },
      go(by) { win.asked.push(by); win.most = Math.max(win.most, win.asked.length); },
    };
  }
  get location() { return this.entries[this.place].url; }
  get waiting() { return this.asked.length; }
  /** The next step never lands. */
  lose() { this.asked.shift(); }
  /** The next step lands; one that leads past either end does nothing, as in a browser. */
  land() {
    const by = this.asked.shift();
    if (by === undefined || !this.entries[this.place + by]) return;
    this.place += by;
    this.dispatchEvent(new Event("popstate"));
  }
  /** Every entry, readable. */
  all() { return this.entries.map(({ url }) => decodeURIComponent(url.pathname + url.search + url.hash)); }
  here() { return this.all()[this.place]; }
}

let win: BrowserWindow;
let root: Root | null = null;
let restore: (() => void)[] = [];
let navigate!: NavigateFunction;
/** Every address today's page was mounted on. */
let pages: string[] = [];
let info: ReturnType<typeof spyOn<typeof toast, "info">>;
/** While true One is on but its routes are not there yet: its code still loads, or it stopped with an error. */
let gone = false;
let redraw: () => void = () => {};
let term: string | null = null;

function Page() {
  const { key, pathname, search } = useLocation(), seen = useRef("");
  useEffect(() => {
    if (seen.current === key) return;   // StrictMode
    seen.current = key;
    pages.push(decodeURIComponent(pathname + search));
  }, [key]);
  return null;
}

/** As today's «Λεξικό όρων» (components/GlossaryDialog.tsx): a new address closes it, a replaced one does not. */
function Glossary() {
  const [open, setOpen] = useState<string | null>(null);
  const { key } = useLocation(), type = useNavigationType(), seen = useRef(key);
  useEffect(() => onGlossaryRequest(id => setOpen(id ?? "")), []);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    if (type !== "REPLACE") setOpen(null);
  }, [key, type]);
  term = open;
  return null;
}

/** As App.tsx and AppShell.tsx: today's page waits for its address, the windows stand before the new screen. */
function Shell() {
  const one = useDesign() === "one", returning = useClassicReturn(one);
  const [, draw] = useState(0);
  redraw = () => draw(count => count + 1);
  navigate = useNavigate();
  return <><Glossary />{one ? !gone && <OneRoutes /> : returning ? null : <Page />}</>;
}

async function open(first: string, design: "classic" | "one" = "classic") {
  win = new BrowserWindow(first);
  const document = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null, defaultView: win, querySelector: () => null, querySelectorAll: () => [] });
  win.document = document;
  for (const [name, value] of Object.entries({ document, window: win, IS_REACT_ACT_ENVIRONMENT: true })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    restore.push(() => { if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name); });
  }
  setPref("profileChosen", true);
  setPref("design", design);
  const box = Object.assign(new EventTarget(), { nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document });
  root = createRoot(box as unknown as Element);
  await act(async () => root!.render(<StrictMode><BrowserRouter><Shell /></BrowserRouter></StrictMode>));
}

/** A menu, a toast or a link pushes an address. */
const press = (address: string) => act(async () => { void navigate(address); });
const change = (design: "classic" | "one") => act(async () => { setPref("design", design); });
const land = () => act(async () => { win.land(); });
async function settle() { for (let turn = 0; win.waiting > 0; turn++) { expect(turn, "the history never comes to rest").toBeLessThan(20); await land(); } }

const said = () => info.mock.calls.map(([text]) => text);
/** Nothing that an address asks for was done. */
function nothingDone() {
  expect(said()).toEqual([]);
  expect(currentStep()).toBe("/library");
  expect(getPref("setsLastId")).toBe(5);
  expect(term).toBeNull();
}

/** The nav bar's own words, from its source: `GROUPS` is not exported. */
const nav = [...source("components/layout/Sidebar.tsx").matchAll(/\{\s*to: "(\/[a-z]+)",\s*label: "([^"]+)"/g)].map(([, to, label]) => ({ to, label }));
const screens = menuScreens([{ items: nav }], libraryViews("dj"));

beforeEach(() => {
  resetPrefs(); resetDesignForTests(); resetStepsForTests();
  setPref("setsLastId", 5);
  publishMenuScreens(screens);
  pages = []; gone = false; term = null;
  info = spyOn(toast, "info").mockImplementation(() => 1);
});
afterEach(async () => {
  try { await act(async () => root?.unmount()); }
  finally {
    root = null;
    restore.reverse().forEach(put => put());
    restore = [];
    info.mockRestore(); closeVisuals(); publishMenuScreens([]);
    resetPrefs(); resetDesignForTests(); resetStepsForTests();
  }
});

describe("what an address means on the new screen", () => {
  test("every row of the palette and of the Mac menu «Οθόνες» has an answer, under the name it has there", () => {
    const list = ["/library", "/library?tab=crates", "/tag"], sets = ["/library?tab=sets", "/sets"], windows = ["/prep", "/settings", "/glossary"];
    const rows = [
      // From «Μία οθόνη» the palette always stands on /library, where it sends a view's old address straight to the view.
      ...NAV.filter(({ to }) => canAccessRoute({ identity: true, live_connections: true } as BackendCapabilities, to, "dj")).map(({ to, label }) => ({ to, address: viewFromLibraryHref(to, "/library", ""), label })),
      ...screens.flat().map(({ route, label }) => ({ to: `/${route}`, address: `/${route}`, label })),
    ];
    expect(rows.length).toBeGreaterThan(40);
    for (const { to, address, label } of rows) {
      const { to: kind, ...rest } = target(address);
      expect(kind, address).toBe(list.includes(to) ? "list" : sets.includes(to) ? "set" : windows.includes(to) ? "window" : "classic");
      if (kind === "classic") expect(rest as { name: string }, address).toEqual({ name: `«${label}»` });
    }
  });

  test("the links into the list, as each sender writes them", () => {
    const artist = "Νύχτα & Φως";
    const asks = (address: string) => { expect(target(address), address).toEqual({ to: "list" }); const [pathname, search] = parts(address); return readListAddress(pathname, search)!; };
    expect(asks(artistFromPalette(`artist:"${artist}"`, "/library", "")).q).toBe(`artist:"${artist}"`);
    expect(asks(artistLibraryHref(artist)).q).toBe(`artist:"${artist}"`);
    expect(asks(libraryHref("names:look")).q).toBe("names:look");
    // The rest are written in place: the source is asked, so that a change there is seen here.
    expect(source("components/CommandPalette.tsx")).toContain('params.set("track", String(track.id));\n    navigate(`/library?${params.toString()}`);');
    const menu = source("lib/menus/useTrackMenu.tsx");
    expect(menu).toContain('navigate("/library?q=" + encodeURIComponent(`artist:"${artist}"`))');
    expect(menu).toContain("navigate(`/library?track=${track.id}&show=1`)");
    expect(menu).toContain("navigate(`/library?track=${track.id}`)");
    expect(source("components/GigPrepDialog.tsx")).toContain("navigate(`/library?track=${row.track.id}`)");
    expect(asks("/library?track=41")).toMatchObject({ track: 41, show: false });
    expect(asks("/library?track=41&show=1")).toMatchObject({ track: 41, show: true });
    expect(source("components/LibraryRemovalSettingsView.tsx")).toContain('<Link to="/library?q=missing">');
    expect(asks("/library?q=missing").q).toBe("missing");
  });

  test("a set by its id; without a valid one only the set opens", () => {
    for (const file of ["lib/menus/useTrackMenu.tsx", "lib/usePlayHistoryList.ts", "components/library/SetSplitColumn.tsx"]) expect(source(file)).toMatch(/navigate\(`\/sets\?id=\$\{(set\.id|set_id|id)\}`\)/);
    expect(source("pages/Prep.tsx")).toContain('<Link to="/sets" onClick={onClose}');
    expect(target("/sets?id=12")).toEqual({ to: "set", id: 12 });
    for (const address of ["/sets", "/sets?id=", "/sets?id=0", "/sets?id=-4", "/sets?id=1.5", "/sets?id=abc", "/sets?id=null", "/sets?id=%203", "/playlists", "/library?tab=sets"]) {
      expect(target(address), address).toEqual({ to: "set", id: null });
    }
  });

  test("openSet: Number(null) is 0, and 0 would send lib/activeSet.ts to the newest set, so only a set's id is written", () => {
    setOne({ setOpen: false });
    openSet(null);
    expect(getPref("setsLastId")).toBe(5);
    expect(normalizeOne(getPref("one")).setOpen).toBe(true);
    openSet(12);
    expect(getPref("setsLastId")).toBe(12);
  });

  test("the windows open as today's own routes open them", async () => {
    await open("/library", "one");
    const asked: unknown[] = [];
    const stop = [
      onSettingsRequest(({ target: section, toggle }) => asked.push(["settings", section, toggle])),
      onGlossaryRequest(id => asked.push(["glossary", id])),
      onPrepRequest(({ source: from }) => asked.push(["prep", from])),
      onReleaseHistoryRequest(version => asked.push(["changelog", version])),
    ];
    const opens = (address: string) => { const it = target(address); act(() => { if (it.to === "window") it.open(); }); return asked.pop(); };
    expect(opens("/settings?section=scan")).toEqual(["settings", "scan", false]);
    expect(opens("/settings")).toEqual(["settings", null, false]);
    expect(opens("/glossary")).toEqual(["glossary", undefined]);
    for (const { id } of GLOSSARY_ALL) expect(opens(glossaryHref(id))).toEqual(["glossary", id]);
    expect(opens("/changelog?version=1.2.0")).toEqual(["changelog", "1.2.0"]);
    expect(opens("/changelog")).toEqual(["changelog", undefined]);
    for (const from of [{ kind: "set", setId: 3 }, { kind: "tracks", ids: [4, 9] }, { kind: "query", q: "είδος:ψυχ & needs_downbeat" }] as PrepSource[]) {
      expect(opens(prepHref(from))).toEqual(["prep", from]);
    }
    stop.forEach(end => end());
  });

  test("an address nobody has a name for says so without one", () => {
    expect(target("/library?drawer=status")).toEqual({ to: "classic", name: "Αυτή η οθόνη" });
    expect(target("/nowhere")).toEqual({ to: "classic", name: "Αυτή η οθόνη" });
    expect(target(viewHref("duplicates"))).toEqual({ to: "classic", name: "«Διπλότυπα»" });
  });
});

describe("the one entry of the browser", () => {
  test("the first address is kept for today's design and never acted on; the entry reads /library", async () => {
    await open("/library?q=είδος:ψυχ & φως");
    await press("/sets?id=3");
    await change("one");
    expect(win.all()).toEqual(["/library?q=είδος:ψυχ & φως", "/library"]);
    expect(win.most).toBe(0);
    nothingDone();
    // «Χτίσιμο set» comes back with the set that is active by then.
    await change("classic");
    expect(win.all()).toEqual(["/library?q=είδος:ψυχ & φως", "/sets?id=5"]);
    expect(pages.at(-1)).toBe("/sets?id=5");
  });

  test("a start on the new screen is the same, wherever the window opened", async () => {
    await open("/history", "one");
    expect(win.all()).toEqual(["/library"]);
    nothingDone();
    await change("classic");
    expect(pages).toEqual(["/history"]);
  });

  test("a pushed address is taken back first and acted on at home, so today's history stands where it stood", async () => {
    await open("/library?q=Νύχτα", "one");
    const asks = artistLibraryHref("Νύχτα & Φως");
    await press(asks);
    expect(win.place).toBe(1);
    expect(currentStep()).toBe("/library");   // today's windows close on the pushed address, so nothing runs before the way back
    await settle();
    expect([win.place, win.here()]).toEqual([0, "/library"]);
    expect(currentStep()).toBe(asks);
    await press("/sets?id=12");
    await settle();
    expect(getPref("setsLastId")).toBe(12);
    await press("/sets");
    await settle();
    expect(getPref("setsLastId")).toBe(12);
    // Nothing counts as a play while the address is /tag (lib/playHistory.ts).
    await press("/tag");
    await settle();
    expect([win.place, win.here(), currentStep()]).toEqual([0, "/library", "/tag"]);
    expect(win.most).toBe(1);
    expect(said()).toEqual([]);
    await change("classic");
    expect(win.here()).toBe("/library?q=Νύχτα");
    expect(pages).toEqual(["/library?q=Νύχτα"]);
  });

  test("a window asked for by its address stays open: the way back would close it", async () => {
    await open("/library", "one");
    await press(glossaryHref("lufs"));
    await settle();
    expect(term).toBe("lufs");
  });

  test("a step of the browser itself is undone and nothing else", async () => {
    await open("/history");
    await press("/sets?id=3");
    await press("/artists");
    await change("one");
    for (const by of [-1, -2]) {
      await act(async () => { win.history.go(by); });
      await settle();
      expect([win.place, win.here()]).toEqual([2, "/library"]);
    }
    nothingDone();
    expect(win.all()).toEqual(["/history", "/sets?id=3", "/library"]);
    // What a menu pushed stands ahead until the next push: a step onto it is the browser's too.
    await press("/sets");
    await settle();
    await act(async () => { win.history.go(1); });
    await settle();
    expect(win.place).toBe(2);
    nothingDone();
  });

  test("two addresses before the way back has landed: one step at a time, and the last one counts", async () => {
    await open("/library", "one");
    await press("/tag");
    await press("/sets?id=12");
    expect(win.waiting).toBe(1);
    await settle();
    expect(win.most).toBe(1);
    expect([win.place, win.here()]).toEqual([0, "/library"]);
    expect(currentStep()).toBe("/library");
    expect(getPref("setsLastId")).toBe(12);
  });

  test("a step the browser never took does not hold back the next address", async () => {
    await open("/library", "one");
    await press("/tag");
    win.lose();
    const later = performance.now() + 2000, clock = spyOn(performance, "now").mockImplementation(() => later);
    try { await press("/sets?id=12"); } finally { clock.mockRestore(); }
    await settle();
    expect([win.place, win.here()]).toEqual([0, "/library"]);
    expect(getPref("setsLastId")).toBe(12);
  });
});

describe("what has no place on the new screen yet", () => {
  test("it says so by name, and «Άνοιγμα εκεί» opens it in today's design with the history as it was", async () => {
    await open("/library?q=Νύχτα", "one");
    await press("/history");
    await settle();
    expect(info.mock.calls).toEqual([["«Ιστορικό»: ακόμα μόνο στον κλασικό.", { action: { label: "Άνοιγμα εκεί", onClick: expect.any(Function) } }]]);
    const { action } = info.mock.calls[0][1] as unknown as { action: { onClick(): void } };
    await act(async () => action.onClick());
    expect(getPref("design")).toBe("classic");
    expect([win.place, win.here()]).toEqual([0, "/history"]);
    expect(pages).toEqual(["/history"]);
    expect(hasClassicAddress()).toBe(false);
  });

  test("a switch that has to wait says why and stays", async () => {
    await open("/library", "one");
    await press("/library?view=duplicates");
    await settle();
    const { action } = info.mock.calls[0][1] as unknown as { action: { onClick(): void } };
    openVisuals();
    await act(async () => action.onClick());
    expect(said()).toEqual(["«Διπλότυπα»: ακόμα μόνο στον κλασικό.", "Τώρα δεν αλλάζει: κλείσε πρώτα το ανοιχτό παράθυρο."]);
    expect(getPref("design")).toBe("one");
  });
});

describe("the new screen comes on again while today's address is still on its way back", () => {
  const KEPT = "/library?q=Νύχτα & Φως";
  /** Home reads /library, the kept address is untouched and nothing was acted on; then today's design has its address. */
  async function isHome(place = 0) {
    await settle();
    expect([win.place, win.here()]).toEqual([place, "/library"]);
    expect(hasClassicAddress()).toBe(true);
    nothingDone();
    expect(pages).toEqual([]);
    await change("classic");
    await settle();
    expect([win.place, win.here()]).toEqual([place, KEPT]);
    expect(pages).toEqual([KEPT]);
  }

  test("the browser has today's address already, the screen not yet", async () => {
    await open(KEPT, "one");
    await act(async () => {
      flushSync(() => setPref("design", "classic"));
      expect(win.here()).toBe(KEPT);
      flushSync(() => setPref("design", "one"));
    });
    await isHome();
  });

  test("both have it by the time the new screen's code is there", async () => {
    await open(KEPT, "one");
    await act(async () => {
      flushSync(() => setPref("design", "classic"));
      gone = true;
      flushSync(() => setPref("design", "one"));
    });
    expect(win.here()).toBe(KEPT);
    gone = false;
    await act(async () => redraw());
    await isHome();
  });

  test("the way back has not landed: what the menus pushed while the new screen was broken", async () => {
    await open(KEPT, "one");
    gone = true;
    await act(async () => redraw());
    await press("/sets?id=3");
    await press("/history");
    await change("classic");
    expect([win.place, win.waiting]).toEqual([2, 1]);
    gone = false;
    await change("one");
    await isHome();
  });

  test("the new screen comes back from its error onto a pushed address", async () => {
    await open(KEPT, "one");
    gone = true;
    await act(async () => redraw());
    await press("/history");
    gone = false;
    await act(async () => redraw());
    await isHome();
  });
});
