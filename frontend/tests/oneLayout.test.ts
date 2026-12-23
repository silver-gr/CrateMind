// «Μία οθόνη»: every size of the screen comes from `geometry()`, a port of the drawing's own function; the numbers here were read
// from that one.
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { act, createElement, type FunctionComponent } from "react";
import { createRoot } from "react-dom/client";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import { resetMixer, setMidiConnected } from "../src/lib/mixer";
import { CLOSED_AT_FIRST } from "../src/lib/onePrefs";
import * as player from "../src/lib/player";
import * as seeThrough from "../src/lib/seeThrough";
import { COLUMNS, geometry, nextDecksMode, type ColumnKey, type DecksMode, type Geometry, type Situation } from "../src/one/layout";
import { OneLayoutContext, useDecksMode, useOneLayout, useSeeThroughAside, useWindowSize } from "../src/one/useLayout";

afterEach(() => { mock.restore(); resetMixer(); resetLastPlayingDeck(); });

const solid: Situation = { decks: "mouse", setOpen: true, fit: true, wide: false, gap: 0, playhead: 1 / 3, hide: CLOSED_AT_FIRST };
const at = (W: number, H: number, over: Partial<Situation> = {}) => geometry(W, H, { ...solid, ...over });
const widths = (g: Geometry) => Object.fromEntries(Object.entries(g.C).map(([key, slot]) => [key, slot.w]));
const size = (box: { w: number; h: number } | null) => box && [box.w, box.h];

test("the drawing's numbers, mouse, controller and nothing loaded", () => {
  const big = at(2300, 1300), small = at(1440, 900);
  expect([big.decksH, big.strip, big.LC + big.ph, big.MX]).toEqual([480, 240, 932, 272]);
  expect([small.decksH, small.strip, small.LC + small.ph, small.MX]).toEqual([332, 166, 605, 200]);
  expect([size(big.list), size(big.set), big.body]).toEqual([[1452, 780], [848, 780], 704]);
  expect([size(small.list), size(small.set), small.body]).toEqual([[780, 528], [660, 528], 460]);
  expect([at(2300, 1300, { decks: "hands" }), at(1440, 900, { decks: "hands" })].map(g => [g.decksH, g.body])).toEqual([[416, 768], [276, 516]]);
  expect([at(2300, 1300, { decks: "slim" }), at(1440, 900, { decks: "slim" })].map(g => [g.decksH, g.body])).toEqual([[44, 1140], [44, 748]]);
  const least = at(1280, 720);
  expect([least.list.w, least.set?.w, least.body]).toEqual([691, 589, 280]);
});

test("with a gap the panes give up their share of the window, and the boxes stand in the window's own coordinates", () => {
  const big = at(2300, 1300, { gap: 8 }), small = at(1440, 900, { gap: 4 });
  expect([size(big.list), size(big.set), big.body]).toEqual([[1444, 764], [832, 764], 688]);
  expect([size(small.list), size(small.set), small.body]).toEqual([[769, 520], [659, 520], 452]);
  expect([big.decks, big.list, big.set]).toEqual([
    { x: 8, y: 40, w: 2284, h: 480 }, { x: 8, y: 528, w: 1444, h: 764 }, { x: 1460, y: 528, w: 832, h: 764 },
  ]);
  expect(at(2300, 1300, { setOpen: false }).set).toBeNull();
  expect(at(2300, 1300, { setOpen: false, gap: 8 }).list.w).toBe(2284);
});

test("the list's columns, in the order of the screen", () => {
  expect(Object.keys(at(2300, 1300).C)).toEqual(["track", "bpm", "key", "e", "fit", "wave", "dur", "status", "d", "m", "sub"]);
  expect(widths(at(2300, 1300))).toEqual({ track: 384, bpm: 64, key: 60, e: 112, fit: 112, wave: 188, dur: 68, status: 128, d: 112, m: 88, sub: 124 });
  expect(widths(at(2300, 1300, { gap: 8 }))).toEqual({ ...widths(at(2300, 1300)), wave: 180 });
  expect(widths(at(1440, 900))).toEqual({ track: 288, bpm: 52, key: 52, e: 84, fit: 92, wave: 152, dur: 48 });
  expect("fit" in at(2300, 1300, { fit: false }).C).toBe(false);
  // Without the wave the room goes to the names.
  expect(widths(at(2300, 1300, { hide: [...CLOSED_AT_FIRST, "wave"] })).track).toBeGreaterThan(384);
});

test("at every width all numbers are whole, the columns touch and end 12 px before the edge, and the first five never leave", () => {
  const wrong: string[] = [];
  const numbers = (value: unknown): number[] =>
    typeof value === "number" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(numbers) : [];
  for (let W = 1280; W <= 2600; W++) for (const decks of ["slim", "mouse", "hands"] as DecksMode[]) for (const gap of [0, W >= 1800 ? 8 : 4] as const)
    for (const setOpen of [true, false]) {
      const g = at(W, 901, { decks, gap, setOpen });
      const slots = Object.values(g.C), say = (what: string) => wrong.push(`${W} ${decks} ${gap} ${setOpen}: ${what}`);
      if (!numbers(g).every(Number.isInteger)) say("a fraction");
      if (slots.some((slot, i) => slot.x !== (i ? slots[i - 1].x + slots[i - 1].w : 0))) say("columns apart");
      if (slots[slots.length - 1].x + slots[slots.length - 1].w !== g.list.w - 12) say("the edge");
      if ((["track", "bpm", "key", "e", "fit"] as ColumnKey[]).some(key => !g.C[key])) say("a column of the first five");
      const right = g.set ?? g.list;
      if (right.x + right.w !== W - gap || right.y + right.h !== 901 - gap) say("the window's edge");
    }
  expect(wrong).toEqual([]);
});

test("every column that is closed at first has a name and widths", () => {
  for (const key of CLOSED_AT_FIRST) expect(COLUMNS.some(column => column.key === key), key).toBe(true);
  expect(COLUMNS.find(column => column.key === "dur")).toEqual({ key: "dur", name: "Διάρκεια", short: "Λεπτά", big: 68, small: 48 });
});

test("a controller that comes or goes while something plays changes nothing until it stops", () => {
  const facts = { loaded: true, controller: false, playing: false, mixing: false };
  for (const [now, controller, then] of [["hands", false, "mouse"], ["mouse", true, "hands"]] as const) {
    expect(nextDecksMode(now, { ...facts, controller, playing: true })).toBe(now);
    expect(nextDecksMode(now, { ...facts, controller, mixing: true })).toBe(now);
    expect(nextDecksMode(now, { ...facts, controller })).toBe(then);
  }
  // The first track opens the decks at once and the last one that leaves closes them, whatever runs.
  expect(nextDecksMode("slim", { ...facts, playing: true, mixing: true })).toBe("mouse");
  expect(nextDecksMode("slim", { ...facts, controller: true, mixing: true })).toBe("hands");
  expect(nextDecksMode("hands", { ...facts, loaded: false, playing: true })).toBe("slim");
  // The screen opens in the right mode, also while something plays.
  expect(nextDecksMode(null, { ...facts, controller: true, playing: true })).toBe("hands");
  expect(nextDecksMode(null, { ...facts, loaded: false })).toBe("slim");
});

// ---- The hooks -----------------------------------------------------------------------------------------------------------

/** Mounts components that draw nothing, in a page of a window and a root element. */
async function mounted(run: (page: { window: EventTarget & { innerWidth: number; innerHeight: number }; dataset: Record<string, string>;
  show(...probes: FunctionComponent[]): Promise<void> }) => Promise<void>) {
  const dataset: Record<string, string> = {};
  const document = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null, documentElement: { dataset } });
  const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {}, innerWidth: 2300, innerHeight: 1300 });
  const frame = (run: () => void) => setTimeout(run, 0);
  const globals = { document, window, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: frame, cancelAnimationFrame: clearTimeout };
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const container = Object.assign(new EventTarget(), { nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document });
  const root = createRoot(container as unknown as Element);
  try {
    await run({ window, dataset, show: (...probes) => act(async () => root.render(probes.map((probe, key) => createElement(probe, { key })))) });
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
  }
}

test("the screen and the title bar get one decks mode; what waits is named, and one press applies it", async () => {
  let loaded = true;
  spyOn(player, "usePlayer").mockImplementation(() => ({ slots: { A: { track: loaded ? {} : null }, B: { track: null } } }) as never);
  const seen: ReturnType<typeof useDecksMode>[] = [];
  const reader = (at: number): FunctionComponent => () => { seen[at] = useDecksMode(); return null; };
  const probes = [reader(0), reader(1)];
  const both = () => { expect(seen[0].mode).toBe(seen[1].mode); expect(seen[0].waits).toBe(seen[1].waits); return [seen[0].mode, seen[0].waits]; };
  await mounted(async ({ show }) => {
    // It opens in the right mode, also while a deck plays.
    noteDeckPlaying("A", true);
    setMidiConnected(true);
    await show(...probes);
    expect(both()).toEqual(["hands", null]);
    // The cable is out: the screen stands until the word is pressed.
    await act(async () => setMidiConnected(false));
    expect(both()).toEqual(["hands", "mouse"]);
    await act(async () => seen[1].apply());
    expect(both()).toEqual(["mouse", null]);
    // It comes back and goes again: the word goes and nothing has moved.
    await act(async () => setMidiConnected(true));
    expect(both()).toEqual(["mouse", "hands"]);
    await act(async () => setMidiConnected(false));
    expect(both()).toEqual(["mouse", null]);
    // Not pressed, it happens when the music stops.
    await act(async () => setMidiConnected(true));
    await act(async () => noteDeckPlaying("A", false));
    expect(both()).toEqual(["hands", null]);
    // One goes away and comes back: nothing of the old mode is left, also while a deck plays.
    await act(async () => noteDeckPlaying("A", true));
    await show(probes[0]);
    await show();
    await act(async () => setMidiConnected(false));
    await show(...probes);
    expect(both()).toEqual(["mouse", null]);
    loaded = false;
    await show(...probes);
    expect(both()).toEqual(["slim", null]);
  });
});

test("the window counts as 1280 × 720 at least, and a change inside that changes nothing", async () => {
  await mounted(async ({ window, show }) => {
    let size = { W: 0, H: 0 };
    await show(() => { size = useWindowSize(); return null; });
    expect(size).toEqual({ W: 2300, H: 1300 });
    window.innerWidth = 900; window.innerHeight = 500;
    await act(async () => { window.dispatchEvent(new Event("resize")); window.dispatchEvent(new Event("resize")); await new Promise(done => setTimeout(done, 5)); });
    expect(size).toEqual({ W: 1280, H: 720 });
    const held = size;
    window.innerWidth = 1000;
    await act(async () => { window.dispatchEvent(new Event("resize")); await new Promise(done => setTimeout(done, 5)); });
    expect(size).toBe(held);
  });
});

test("today's see-through steps aside while the screen stands, and only what was there comes back", async () => {
  let on = true;
  spyOn(seeThrough, "useSeeThroughOn").mockImplementation(() => on);
  const Aside = () => { useSeeThroughAside(); return null; };
  await mounted(async ({ dataset, show }) => {
    dataset.seeThrough = "";
    await show(Aside);
    expect("seeThrough" in dataset).toBe(false);
    await show();
    expect(dataset.seeThrough).toBe("");
    // The material went away meanwhile: nothing of it comes back.
    await show(Aside);
    on = false;
    await show(Aside);
    await show();
    expect("seeThrough" in dataset).toBe(false);
  });
});

test("a part outside the screen that asks for the layout is told so", async () => {
  let g: Geometry | null = null;
  const Reader = () => { g = useOneLayout(); return null; };
  const layout = at(1440, 900);
  await mounted(async ({ show }) => {
    await show(() => createElement(OneLayoutContext, { value: layout }, createElement(Reader)));
    expect(g).toBe(layout);
  });
  const { renderToStaticMarkup } = await import("react-dom/server");
  expect(() => renderToStaticMarkup(createElement(Reader))).toThrow("OneScreen");
});
