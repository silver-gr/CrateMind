// «Σχεδιασμός» (lib/design.ts, lib/onePrefs.ts): which design is in force, when a switch waits and what it then leaves alone, what
// «Μία οθόνη» remembers, and the way back to the address today's design had, on a history that steps back a moment later as a
// browser's does.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { act, useEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { BrowserRouter, useLocation, useNavigate, type NavigateFunction } from "react-router-dom";
import { toast } from "sonner";
import {
  awayFromHome, currentDesign, designBusy, designSwitchEntry, hasClassicAddress, keepClassicAddress, profileBusy, resetDesignForTests,
  setDesign, switchDesign, useClassicReturn, useDesign, useDesignSwitch, useDesignWaits, type Design, type DesignSwitch,
} from "../src/lib/design";
import { closeFirstRun, openFirstRun, resetFirstRunForTests } from "../src/lib/firstRun";
import { LayoutDashboard } from "../src/lib/icons";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import * as mixSession from "../src/lib/mix/mixSession";
import { activeRunner, type Armed } from "../src/lib/mix/transitionRunner";
import { CLOSED_AT_FIRST, normalizeOne, setOne, useOne, type OnePrefs } from "../src/lib/onePrefs";
import { noteWindowOpen } from "../src/lib/openWindows";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import * as preTrigger from "../src/lib/preTriggerStore";
import { DEFAULT_PREFS, getPref, resetPrefs, setPref } from "../src/lib/prefs";
import { closeVisuals, openVisuals } from "../src/lib/visuals";

const LATER_MS = 5;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** The part of a browser that React, its router and the rule read: a window size, the open windows on the page, timers that only
 *  run when told, and a history whose `go` answers a moment later. `idx`: the entry a reload left the app on. */
function fakeBrowser(address = "/library", idx = 0) {
  const home = new URL(address, "http://localhost");
  const entries: { state: unknown; url: URL }[] = Array.from({ length: idx + 1 }, (_, i) => ({ state: i === idx && idx > 0 ? { idx, key: "reload", usr: null } : null, url: home }));
  let at = idx;
  const timers: { run(): void; ms: number; every: boolean; off: boolean }[] = [];
  const timer = (every: boolean) => (run: () => void, ms: number) => timers.push({ run, ms, every, off: false });
  const clear = (id: number) => { const found = timers[id - 1]; if (found) found.off = true; };
  const win = Object.assign(new EventTarget(), {
    innerWidth: 2300, innerHeight: 1300, HTMLIFrameElement: class {},
    setTimeout: timer(false), clearTimeout: clear, setInterval: timer(true), clearInterval: clear,
  });
  const write = (state: unknown, url?: string) => ({ state, url: url ? new URL(url, entries[at].url) : entries[at].url });
  Object.defineProperty(win, "location", { get: () => entries[at].url });
  const history = {
    get state() { return entries[at].state; },
    pushState: (state: unknown, _: string, url?: string) => { entries.splice(at + 1, Infinity, write(state, url)); at += 1; },
    replaceState: (state: unknown, _: string, url?: string) => { entries[at] = write(state, url); },
    go: (step: number) => { setTimeout(() => { if (!entries[at + step]) return; at += step; win.dispatchEvent(new Event("popstate")); }, LATER_MS); },
  };
  const page = { surfaces: 0 };
  const doc = Object.assign(new EventTarget(), {
    nodeType: 9, activeElement: null, defaultView: win, documentElement: { dataset: {} }, querySelectorAll: () => ({ length: page.surfaces }), querySelector: () => null,
  });
  Object.assign(win, { history, document: doc });
  return {
    win, doc, page, timers, live: () => timers.filter(t => !t.off),
    /** The address in the bar, and which entry it is. */
    bar: () => ({ address: decodeURIComponent(entries[at].url.pathname + entries[at].url.search + entries[at].url.hash), at }),
    entries: () => entries.length,
  };
}

let browser: ReturnType<typeof fakeBrowser>;
let saved: (readonly [string, PropertyDescriptor | undefined])[] = [];
let roots: Root[] = [];
let spies: { mockRestore(): void }[] = [];
let told: string[] = [];

function open(address?: string, idx?: number) {
  browser = fakeBrowser(address, idx);
  for (const [name, value] of Object.entries({ window: browser.win, document: browser.doc })) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
beforeEach(() => {
  saved = ["window", "document", "IS_REACT_ACT_ENVIRONMENT"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, writable: true, value: true });
  open();
  resetPrefs(); resetFirstRunForTests(); resetDesignForTests(); resetLastPlayingDeck();
  setPref("profileChosen", true);
  told = [];
  spies = [spyOn(toast, "info").mockImplementation(((text: string) => { told.push(text); return 1; }) as never)];
});
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  for (const spy of spies) spy.mockRestore();
  activeRunner.current = null;
  closeVisuals(); noteWindowOpen("settings", false);
  resetPrefs(); resetFirstRunForTests(); resetDesignForTests(); resetLastPlayingDeck();
  for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
});

async function mount(node: React.ReactNode) {
  const container = Object.assign(new EventTarget(), { nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: browser.doc });
  const root = createRoot(container as unknown as Element);
  roots.push(root);
  await act(async () => root.render(node));
  return root;
}

const mixIs = (status: mixSession.MixStatus) => { spies.push(spyOn(mixSession, "getMixSession").mockReturnValue({ ...mixSession.getMixSession(), status })); };
const queued = (deck: "A" | "B") => {
  const empty = preTrigger.getPreTrigger(null);
  spies.push(spyOn(preTrigger, "getPreTrigger").mockImplementation(of => (of === deck ? { ...empty, items: [{}] as never } : empty)));
};
const glide = (ramping: boolean) => { activeRunner.current = { ramping } as Armed; };
const BUSY = {
  mix: "γίνεται μίξη", end: "περιμένει μια ενέργεια στο τέλος του μέρους", window: "κλείσε πρώτα το ανοιχτό παράθυρο", size: "θέλει παράθυρο από 1280 × 720",
};

describe("the design in force", () => {
  test("«Μία οθόνη» only when chosen, for the DJ, after the profile question and outside the first run; the choice itself is never rewritten", () => {
    for (const chosen of ["classic", "one"] as const) for (const profile of ["dj", "therapy"] as const) for (const answered of [true, false]) for (const firstRun of [true, false]) {
      setPref("design", chosen); setPref("libraryProfile", profile); setPref("profileChosen", answered);
      if (firstRun) openFirstRun(); else closeFirstRun();
      const expected: Design = chosen === "one" && profile === "dj" && answered && !firstRun ? "one" : "classic";
      expect([chosen, profile, answered, firstRun, currentDesign()]).toEqual([chosen, profile, answered, firstRun, expected]);
      expect(getPref("design")).toBe(chosen);
    }
  });

  test("today's design is the default, and anything stored but «one» reads as it", async () => {
    expect([DEFAULT_PREFS.design, DEFAULT_PREFS.one]).toEqual(["classic", null]);
    const storage = spyOn(preferenceStorage, "getItem");
    spies.push(storage);
    for (const [i, junk] of ([undefined, "One", "", 1, true, null, {}, ["one"]] as unknown[]).entries()) {
      storage.mockImplementation(key => (key === "cratemind:prefs:v1" ? JSON.stringify({ libraryProfile: "dj", profileChosen: true, design: junk }) : null));
      expect((await import(`../src/lib/prefs.ts?design-junk-${i}`)).getPref("design")).toBe("classic");
    }
    storage.mockImplementation(key => (key === "cratemind:prefs:v1" ? JSON.stringify({ libraryProfile: "dj", profileChosen: true, design: "one", one: { setOpen: false } }) : null));
    const kept = await import("../src/lib/prefs.ts?design-one");
    expect([kept.getPref("design"), kept.getPref("one")]).toEqual(["one", { setOpen: false }]);
  });

  test("everybody who asks changes in the same commit, for a press, a profile and the first run alike", async () => {
    const seen: string[] = [];
    function Child() { const design = useDesign(); seen.push(`child ${design}`); return null; }
    function Parent() { const design = useDesign(); seen.push(`parent ${design}`); return <Child />; }
    await mount(<Parent />);
    const step = async (change: () => void) => { seen.length = 0; await act(async () => change()); return new Set(seen); };
    expect(await step(() => { setDesign("one"); })).toEqual(new Set(["parent one", "child one"]));
    expect(await step(() => setPref("libraryProfile", "therapy"))).toEqual(new Set(["parent classic", "child classic"]));
    expect(await step(() => setPref("libraryProfile", "dj"))).toEqual(new Set(["parent one", "child one"]));
    expect(await step(() => openFirstRun())).toEqual(new Set(["parent classic", "child classic"]));
    expect(await step(() => closeFirstRun())).toEqual(new Set(["parent one", "child one"]));
  });
});

describe("when a switch waits", () => {
  const both = () => (["one", "classic"] as const).map(to => designBusy(to));

  test("a change between two tracks, its tempo's glide, and an action for the end of a part on either deck", () => {
    for (const status of ["armed", "transitioning", "stopping"] as const) { mixIs(status); expect([status, ...both()]).toEqual([status, BUSY.mix, BUSY.mix]); spies.pop()!.mockRestore(); }
    glide(true);
    expect(both()).toEqual([BUSY.mix, BUSY.mix]);
    glide(false);
    expect(both()).toEqual([null, null]);
    for (const deck of ["A", "B"] as const) { queued(deck); expect(both()).toEqual([BUSY.end, BUSY.end]); spies.pop()!.mockRestore(); }
  });

  test("an open window or «Οπτικά»; Settings alone is none, Settings with a list or a window open over it is", () => {
    browser.page.surfaces = 1;
    expect(both()).toEqual([BUSY.window, BUSY.window]);
    noteWindowOpen("settings", true);
    expect(both()).toEqual([null, null]);
    browser.page.surfaces = 2;
    expect(both()).toEqual([BUSY.window, BUSY.window]);
    noteWindowOpen("settings", false);
    browser.page.surfaces = 0;
    openVisuals();
    expect(both()).toEqual([BUSY.window, BUSY.window]);
  });

  test("a window under 1280 × 720, only on the way to «Μία οθόνη»", () => {
    for (const [width, height, why] of [[1280, 720, null], [1279, 720, BUSY.size], [1280, 719, BUSY.size], [1440, 900, null]] as const) {
      Object.assign(browser.win, { innerWidth: width, innerHeight: height });
      expect([width, height, ...both()]).toEqual([width, height, why, null]);
    }
  });

  test("the first of several counts, in the same order both ways", () => {
    Object.assign(browser.win, { innerWidth: 900 });
    expect(both()).toEqual([BUSY.size, null]);
    browser.page.surfaces = 1;
    expect(both()).toEqual([BUSY.window, BUSY.window]);
    queued("B");
    expect(both()).toEqual([BUSY.end, BUSY.end]);
    mixIs("transitioning");
    expect(both()).toEqual([BUSY.mix, BUSY.mix]);
  });

  test("decks that play, a set that loads or plays: no reason", () => {
    noteDeckPlaying("A", true);
    expect(both()).toEqual([null, null]);
    noteDeckPlaying("B", true);
    for (const status of ["idle", "loading", "playing"] as const) { mixIs(status); expect(both()).toEqual([null, null]); spies.pop()!.mockRestore(); }
  });

  test("a refusal writes nothing and says why; `force` gets through it", async () => {
    keepClassicAddress("/library?q=a");
    const stored = spyOn(preferenceStorage, "setItem"), flushed = spyOn(preferenceStorage, "flush");
    spies.push(stored, flushed);
    mixIs("armed");
    expect(setDesign("one")).toBe(BUSY.mix);
    switchDesign("one");
    expect(told).toEqual(["Τώρα δεν αλλάζει: γίνεται μίξη."]);
    expect([getPref("design"), stored.mock.calls.length, flushed.mock.calls.length]).toEqual(["classic", 0, 0]);
    expect(setDesign("one", { force: true })).toBeNull();
    expect([getPref("design"), currentDesign(), flushed.mock.calls.length]).toEqual(["one", "one", 1]);
  });

  test("a save that fails does not stop the switch, nor does it throw", async () => {
    spies.push(spyOn(preferenceStorage, "flush").mockImplementation(() => Promise.reject(new Error("δίσκος"))));
    expect(setDesign("one")).toBeNull();
    await wait(0);
    expect(currentDesign()).toBe("one");
  });

  test("the profile waits for the same things, but only when it would change the design, and never for the window's size", () => {
    mixIs("transitioning");
    for (const next of ["dj", "therapy"] as const) expect(profileBusy(next)).toBeNull(); // today's design before and after
    setPref("design", "one");
    expect([profileBusy("dj"), profileBusy("therapy")]).toEqual([null, BUSY.mix]);
    setPref("libraryProfile", "therapy");
    expect([profileBusy("dj"), profileBusy("therapy")]).toEqual([BUSY.mix, null]);
    spies.pop()!.mockRestore();
    Object.assign(browser.win, { innerWidth: 900, innerHeight: 600 });
    expect(profileBusy("dj")).toBeNull();
    browser.page.surfaces = 2;
    noteWindowOpen("settings", true); // the profile's own row stands in Settings
    expect(profileBusy("dj")).toBe(BUSY.window);
    browser.page.surfaces = 1;
    expect(profileBusy("dj")).toBeNull();
  });
});

describe("the switch in the menus", () => {
  let shown: DesignSwitch;
  function Probe() { shown = useDesignSwitch(); return null; }

  test("it shows for the DJ with the test tools on, and always while «Μία οθόνη» is on", async () => {
    await mount(<Probe />);
    expect([shown.shown, shown.design]).toEqual([false, "classic"]);
    await act(async () => setPref("testTools", true));
    expect(shown.shown).toBe(true);
    await act(async () => setPref("libraryProfile", "therapy"));
    expect(shown.shown).toBe(false);
    await act(async () => { setPref("libraryProfile", "dj"); setPref("testTools", false); setPref("design", "one"); });
    expect([shown.shown, shown.design]).toEqual([true, "one"]);
  });

  test("a press acts 300 ms later, when its own menu has gone, and asks the rule then", async () => {
    await mount(<Probe />);
    browser.page.surfaces = 1; // the menu that holds the entry
    shown.toggle();
    const [press] = browser.live();
    expect([browser.live().length, press.ms, press.every, getPref("design")]).toEqual([1, 300, false, "classic"]);
    browser.page.surfaces = 0;
    await act(async () => press.run());
    expect([getPref("design"), told]).toEqual(["one", []]);
    // Back, with something else open by then: it waits and says why.
    shown.toggle();
    browser.page.surfaces = 1;
    await act(async () => browser.live().at(-1)!.run());
    expect([getPref("design"), told]).toEqual(["one", ["Τώρα δεν αλλάζει: κλείσε πρώτα το ανοιχτό παράθυρο."]]);
  });

  test("the entry carries a tick and the reason; a menu in the page does not name itself, the Mac menu counts an open window", () => {
    const toggle = () => {};
    const entry = (design: Design, inMenu: boolean) => designSwitchEntry({ shown: true, design, toggle }, inMenu);
    expect(designSwitchEntry({ shown: false, design: "classic", toggle }, true)).toBe(false);
    expect(entry("classic", false)).toEqual({ type: "check", icon: LayoutDashboard, label: "Μία οθόνη", checked: false, disabled: false, reason: undefined, onSelect: toggle });
    browser.page.surfaces = 1;
    expect(entry("one", true)).toMatchObject({ checked: true, disabled: false });
    expect(entry("one", false)).toMatchObject({ checked: true, disabled: true, reason: BUSY.window });
    Object.assign(browser.win, { innerWidth: 900 });
    expect(entry("classic", true)).toMatchObject({ checked: false, disabled: true, reason: BUSY.size });
    expect(entry("one", true)).toMatchObject({ disabled: false });
  });

  test("the reason beside a switch is asked again twice a second while it stands, and by nobody while there is none", async () => {
    let why: string | null = "";
    function Row() { why = useDesignWaits("one"); return null; }
    await mount(<Row />);
    expect([why, browser.live().length]).toEqual([null, 0]);
    await act(async () => { for (const root of roots.splice(0)) root.unmount(); });
    glide(true);
    await mount(<Row />);
    expect([why, browser.live().map(t => [t.ms, t.every])]).toEqual([BUSY.mix, [[500, true]]]);
    await act(async () => browser.live()[0].run());
    expect([why, browser.live().length]).toEqual([BUSY.mix, 1]);
    glide(false); // tells nobody
    await act(async () => browser.live()[0].run());
    expect([why, browser.live().length]).toEqual([null, 0]);
  });
});

describe("the way back to the address today's design had", () => {
  let navigate!: NavigateFunction;
  let pages: string[];
  let returning: boolean[];
  /** What src/one/routes.ts does when «Μία οθόνη» first comes. */
  function One() {
    const { pathname, search } = useLocation();
    useEffect(() => { if (!hasClassicAddress()) { keepClassicAddress(pathname + search); void navigate("/library", { replace: true }); } });
    return null;
  }
  /** A page of today's design: it notes the address it mounts on, in the router and in the bar. */
  function Page() {
    const { pathname, search } = useLocation();
    useEffect(() => { pages.push(decodeURIComponent(pathname + search)); expect(browser.bar().address).toBe(pages.at(-1)!); }, []);
    return null;
  }
  function App({ routes = true }: { routes?: boolean }) {
    navigate = useNavigate();
    const one = useDesign() === "one";
    const back = useClassicReturn(one);
    returning.push(back);
    return one ? (routes ? <One /> : null) : back ? null : <Page />;
  }
  const start = async (address: string, idx = 0, routes = true) => { open(address, idx); await mount(<BrowserRouter><App routes={routes} /></BrowserRouter>); };
  const go = (...to: [string | number, { replace: true }?]) => act(async () => { void (navigate as (...args: unknown[]) => void)(...to); await wait(LATER_MS * 2); });
  const settle = () => act(async () => { await wait(LATER_MS * 4); });
  const turn = async (to: Design, at?: string) => { await act(async () => { expect(setDesign(to, { at })).toBeNull(); }); };
  beforeEach(() => { pages = []; returning = []; });

  test("a Greek search comes back as it was, on the same entry, and no page mounts before it", async () => {
    await start("/library?q=ψυχεδέλεια");
    expect([pages, returning.includes(true), hasClassicAddress()]).toEqual([["/library?q=ψυχεδέλεια"], false, false]);
    await turn("one");
    expect(browser.bar()).toEqual({ address: "/library", at: 0 });
    await turn("classic");
    await settle();
    expect(pages).toEqual(["/library?q=ψυχεδέλεια", "/library?q=ψυχεδέλεια"]);
    expect([browser.bar(), browser.entries(), hasClassicAddress(), returning.at(-1)]).toEqual([{ address: "/library?q=ψυχεδέλεια", at: 0 }, 1, false, false]);
  });

  test("the render that leaves «Μία οθόνη» already waits", async () => {
    await start("/artists");
    await turn("one");
    returning.length = 0;
    await turn("classic");
    expect(returning[0]).toBe(true);
    await settle();
    expect([pages, returning.at(-1)]).toEqual([["/artists", "/artists"], false]);
  });

  test("after two entries that the menus pushed: back over both first, a step at a time", async () => {
    await start("/artists");
    await go("/library?q=είδος"); // today's design has a way back of its own
    await turn("one");
    await go("/history"); await go("/sets?id=9");
    expect([browser.bar().at, awayFromHome()]).toEqual([3, 2]);
    const mounted = pages.length;
    await turn("classic");
    // The browser has not stepped back yet: nothing is written on the entry the window still stands on, and no page is there.
    expect([browser.bar(), pages.length, returning.at(-1)]).toEqual([{ address: "/sets?id=9", at: 3 }, mounted, true]);
    await settle();
    expect([browser.bar(), pages.slice(mounted), hasClassicAddress()]).toEqual([{ address: "/library?q=είδος", at: 1 }, ["/library?q=είδος"], false]);
    await go(-1);
    expect(browser.bar()).toEqual({ address: "/artists", at: 0 });
  });

  test("after the browser's own step back, one forward again", async () => {
    await start("/artists");
    await go("/library?q=a");
    await turn("one");
    await go(-1);
    expect(awayFromHome()).toBe(-1);
    await turn("classic");
    await settle();
    expect([browser.bar(), pages.at(-1)]).toEqual([{ address: "/library?q=a", at: 1 }, "/library?q=a"]);
  });

  test("a place that a push has cut off: after a second the address goes where the window stands", async () => {
    await start("/artists");
    await go("/sets"); await go("/library?q=a");
    await turn("one");
    await go(-2); await go("/history");
    expect([browser.bar(), awayFromHome()]).toEqual([{ address: "/history", at: 1 }, -1]);
    await turn("classic");
    await settle();
    expect([browser.bar().address, returning.at(-1)]).toEqual(["/history", true]);
    const late = browser.live().filter(timer => timer.ms === 1000);
    expect(late).toHaveLength(1);
    await act(async () => late[0].run());
    await settle();
    expect([browser.bar(), pages.at(-1), hasClassicAddress()]).toEqual([{ address: "/library?q=a", at: 1 }, "/library?q=a", false]);
  });

  test("`at` opens another page of today's design in its place, once; a refused one changes nothing", async () => {
    await start("/library?q=a");
    await turn("one");
    mixIs("armed");
    expect(setDesign("classic", { at: "/dashboard" })).toBe(BUSY.mix);
    spies.pop()!.mockRestore();
    await turn("classic");
    await settle();
    expect([browser.bar(), pages]).toEqual([{ address: "/library?q=a", at: 0 }, ["/library?q=a", "/library?q=a"]]);
    await turn("one");
    await turn("classic", "/history");
    await settle();
    expect([browser.bar(), pages.at(-1)]).toEqual([{ address: "/history", at: 0 }, "/history"]);
    await turn("one");
    await turn("classic");
    await settle();
    expect(pages.slice(-2)).toEqual(["/history", "/history"]);
  });

  test("a start in «Μία οθόνη», also after a reload with entries behind it", async () => {
    setPref("design", "one");
    await start("/library?q=a", 4);
    expect([pages, browser.bar()]).toEqual([[], { address: "/library", at: 4 }]);
    await turn("classic");
    await settle();
    expect([pages, browser.bar()]).toEqual([["/library?q=a"], { address: "/library?q=a", at: 4 }]);
  });

  test("with nothing kept (its code never came) the page mounts at once, where the window stands", async () => {
    setPref("design", "one");
    await start("/library?q=a", 0, false);
    await turn("classic");
    expect([pages, returning.includes(true)]).toEqual([["/library?q=a"], false]);
  });

  test("«Χτίσιμο set» comes back with the set that is active now, or with none", async () => {
    for (const [active, address] of [[5, "/sets?id=5&panel=info"], [null, "/sets?panel=info"]] as const) {
      setPref("setsLastId", 3);
      await start("/sets?id=3&panel=info");
      await turn("one");
      setPref("setsLastId", active);
      await turn("classic");
      await settle();
      expect([pages.at(-1), browser.bar().address]).toEqual([address, address]);
      for (const root of roots.splice(0)) await act(async () => root.unmount());
    }
  });

  test("«Μία οθόνη» on again before the address is back: no page mounts, the first address stays kept, and the next way back finds it", async () => {
    await start("/library?q=a");
    await turn("one");
    await go("/history"); await go("/artists");
    pages.length = 0;
    await turn("classic");
    await turn("one");
    await settle();
    expect([pages, hasClassicAddress(), browser.bar(), awayFromHome()]).toEqual([[], true, { address: "/library", at: 0 }, 0]);
    await turn("classic");
    await settle();
    expect([pages, browser.bar(), hasClassicAddress()]).toEqual([["/library?q=a"], { address: "/library?q=a", at: 0 }, false]);
  });

  test("«Μία οθόνη» on again when the address is written but not drawn yet: the next way back writes it again", async () => {
    await start("/library?q=a");
    await turn("one");
    pages.length = 0;
    // The router draws a new address in a transition, so a press can come between the two.
    await act(async () => { flushSync(() => { setDesign("classic"); }); expect(browser.bar().address).toBe("/library?q=a"); flushSync(() => { setDesign("one"); }); });
    expect([pages, hasClassicAddress()]).toEqual([[], true]);
    await go("/library", { replace: true });
    await turn("classic");
    await settle();
    expect([pages, browser.bar()]).toEqual([["/library?q=a"], { address: "/library?q=a", at: 0 }]);
  });

  test("the first address kept is the one that counts, until it has been given back", async () => {
    await start("/library?q=a");
    await turn("one");
    await go("/history");
    keepClassicAddress("/history");
    expect(awayFromHome()).toBe(1);
    await turn("classic");
    await settle();
    expect(browser.bar()).toEqual({ address: "/library?q=a", at: 0 });
    await go("/artists");
    await turn("one");
    await turn("classic");
    await settle();
    expect(browser.bar()).toEqual({ address: "/artists", at: 1 });
  });
});

describe("what «Μία οθόνη» remembers", () => {
  const FIRST: OnePrefs = {
    setOpen: true, list: { hide: ["quality", "genre", "made", "scp", "scl"], rows: "dense", letters: "normal", marks: "bands", last: "/library" },
    playhead: "third", waveBars: 8, controls: "auto", look: null,
  };

  test("nothing or junk is the first state; a wrong value falls back alone; an empty `hide` stays empty", () => {
    for (const junk of [null, undefined, 1, "x", [], { list: "x" }, { list: [] }]) expect(normalizeOne(junk)).toEqual(FIRST);
    expect(normalizeOne(null).list.hide).not.toBe(CLOSED_AT_FIRST);
    const whole: OnePrefs = { setOpen: false, list: { hide: [], rows: "wide", letters: "big", marks: "digits", last: "/library?q=ψυ" }, playhead: "quarter", waveBars: 16, controls: "always", look: { kind: "glass" } };
    expect(normalizeOne(whole)).toEqual(whole);
    expect(normalizeOne({ ...whole, playhead: "left", controls: "never", list: { ...whole.list, rows: "tall", hide: ["genre", 3, null] } }))
      .toEqual({ ...whole, playhead: "third", controls: "auto", list: { ...whole.list, rows: "dense", hide: ["genre"] } });
    expect([1, 2, 7.6, 33, Number.NaN, "8"].map(waveBars => normalizeOne({ waveBars }).waveBars)).toEqual([2, 2, 7.6, 32, 8, 8]);
    expect(["/library?src=9", "/libraryx", "/sets", "https://x/library", 4].map(last => normalizeOne({ list: { last } }).list.last)).toEqual(["/library?src=9", "/library", "/library", "/library", "/library"]);
  });

  test("a patch merges the list and the look, replaces the rest, and writes no other preference", async () => {
    let one!: OnePrefs;
    const drawn: OnePrefs[] = [];
    function Probe() { one = useOne(); drawn.push(one); return null; }
    await mount(<Probe />);
    expect(one).toEqual(FIRST);
    const { one: _, ...before } = { ...DEFAULT_PREFS, profileChosen: true };
    await act(async () => setOne({ list: { rows: "wide" }, look: { kind: "glass", dim: 2 } }));
    await act(async () => setOne({ look: { dim: 3 }, setOpen: false }));
    expect(one).toEqual({ ...FIRST, setOpen: false, list: { ...FIRST.list, rows: "wide" }, look: { kind: "glass", dim: 3 } });
    for (const [key, value] of Object.entries(before)) expect([key, getPref(key as keyof typeof before)]).toEqual([key, value]);
    // The same object until something in it changes: another preference redraws nothing.
    const draws = drawn.length;
    await act(async () => setPref("testTools", true));
    expect(drawn).toHaveLength(draws);
  });
});
