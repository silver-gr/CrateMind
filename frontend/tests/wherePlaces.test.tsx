// «Πού το έχω» (/where, plan 2026-12-21 slice 3d): the address keeps its state, Back brings the page back where it was
// with fresh marks, a failed or overtaken read shows no counts, and a mark opens only what it may.
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { act, use, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { BrowserRouter, MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from "react-router-dom";
import { Row } from "../src/pages/WherePlaces";
import { api } from "../src/lib/api";
import {
  FILTER_LABELS, changeWhere, plainLine, readWhere, verifiedPlaces, whereParams, useWherePlaces, type Places, type PlacesItem,
} from "../src/lib/wherePlaces";

afterEach(() => { mock.restore(); });
const fmt = (n: number) => n.toLocaleString("el-GR");
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test("the address holds the search, the filter, «Μόνο Likes» and the page, defaults left out", () => {
  expect(readWhere(new URLSearchParams(""))).toEqual({ q: "", filter: "all", likes: false, offset: 0 });
  expect(readWhere(new URLSearchParams("q=808&filter=both&likes=1&offset=200"))).toEqual({ q: "808", filter: "both", likes: true, offset: 200 });
  expect(readWhere(new URLSearchParams("filter=nope&offset=-5")).filter).toBe("all");
  expect(readWhere(new URLSearchParams("offset=abc")).offset).toBe(0);
  // «Μόνο αρχείο» is off while «Μόνο Likes» is on: asked together, it is «Όλα».
  expect(readWhere(new URLSearchParams("filter=file&likes=1"))).toEqual({ q: "", filter: "all", likes: true, offset: 0 });
  expect(whereParams({ q: "", filter: "all", likes: false, offset: 0 }).toString()).toBe("");
  const state = { q: "a", filter: "service" as const, likes: false, offset: 300 };
  expect(changeWhere(state, { q: "ab" })).toEqual({ q: "ab", filter: "service", likes: false, offset: 0 });
  expect(changeWhere(state, { offset: 400 })).toEqual({ ...state, offset: 400 });
  expect(changeWhere({ ...state, filter: "file" }, { likes: true })).toEqual({ q: "a", filter: "all", likes: true, offset: 0 });
});

test("the plain line leaves out a zero part and is absent at zero", () => {
  expect(plainLine(0, 0, fmt)).toBe("");
  expect(plainLine(87, 0, fmt)).toBe("87 αναφορές χωρίς στοιχεία");
  expect(plainLine(0, 1234, fmt)).toBe("1.234 κομμάτια εκτός λιστών υπηρεσίας");
  expect(plainLine(87, 1234, fmt)).toBe("87 αναφορές χωρίς στοιχεία · 1.234 κομμάτια εκτός λιστών υπηρεσίας");
  expect(Object.values(FILTER_LABELS)).toEqual(["Όλα", "Μόνο σε υπηρεσία", "Μόνο αρχείο", "Αρχείο & υπηρεσία"]);
});

const item = (places: PlacesItem["places"]): PlacesItem => ({ recording_id: "r:1", entity_id: "local:1", title: "Song", artist: "Artist", places });
const row = (places: PlacesItem["places"], columns = ["local", "spotify", "soundcloud"]) =>
  renderToStaticMarkup(<MemoryRouter><ul><Row item={item(places)} places={columns} /></ul></MemoryRouter>);

test("a check opens its service only through a trusted link; a question mark opens the stored proposal", () => {
  for (const link of [null, "http://open.spotify.com/track/x", "https://evil.example/track/x", "javascript:alert(1)"]) {
    const html = row({ local: null, spotify: { mark: "check", liked: false, link } });
    expect(html).toContain('data-mark="check"');
    expect(html).not.toMatch(/<a [^>]*target="_blank"/);
  }
  const linked = row({ spotify: { mark: "check", liked: true, link: "https://open.spotify.com/track/x" } });
  expect(linked).toMatch(/<a href="https:\/\/open\.spotify\.com\/track\/x" target="_blank" rel="noreferrer" aria-label="Άνοιγμα στο Spotify"/);
  expect(linked).toContain('data-mark="liked"');
  expect(row({ spotify: { mark: "check", liked: false, link: null } })).not.toContain('data-mark="liked"');
  const maybe = row({ local: { mark: "maybe", id: "spotify:track:x", candidate: "local:9" } });
  expect(maybe).toContain('href="/unified?id=spotify%3Atrack%3Ax&amp;candidate=local%3A9"');
  // The row opens its record's detail; the stored missing flag keeps the check.
  expect(maybe).toContain('href="/unified?id=local%3A1"');
  expect(row({ local: { mark: "check", missing: true } })).toContain('data-mark="missing"');
});

test("app-owned copy has no raw key: only the track's own names are text, every label is Greek or a service's name", () => {
  const html = row({ local: { mark: "check", missing: true }, spotify: { mark: "maybe", id: "spotify:track:x", candidate: "local:9" },
    soundcloud: { mark: "check", liked: true, link: "https://soundcloud.com/a/b" } });
  expect(html.replace(/<[^>]+>/g, "")).toBe("ArtistSong");
  const labels = [...html.matchAll(/aria-label="([^"]+)"/g)].map(m => m[1]);
  expect(labels).toEqual(["Αρχείο: ναι, σημειωμένο ως απόν", "Spotify: δες την πρόταση", "Άνοιγμα στο SoundCloud", "Like"]);
  for (const label of labels) expect(label).not.toMatch(/local|maybe|check|missing|soundcloud:|spotify:/);
});

function answer(over: Partial<Places> = {}): Places {
  return { places: ["local", "spotify", "soundcloud"], filter: "service", likes: false, q: "", offset: 100, limit: 100, total: 150,
    counts: { all: 300, service: 150, file: 100, both: 50 }, maybe: 1, placeholders: 2, outside: 3,
    items: [item({ local: { mark: "maybe", id: "spotify:track:x", candidate: "local:9" }, spotify: { mark: "check", liked: false, link: null } })],
    ...over };
}

test("a read with a count missing is a failure, never a zero", () => {
  expect(() => verifiedPlaces({ ...answer(), counts: { all: 1, service: 1, file: 1 } } as unknown as Places)).toThrow();
  expect(() => verifiedPlaces({ ...answer(), items: undefined } as unknown as Places)).toThrow();
  expect(verifiedPlaces(answer()).total).toBe(150);
});

/** While set, a render of the page with a search in its address waits for it: the router's transition stays pending. */
let held: Promise<void> | null = null;

/** The part of `window` React Router's browser history uses (as tests/pageHistory.test.tsx). */
function browserWindow(start: string) {
  const entries: { state: unknown; url: URL }[] = [{ state: null, url: new URL(start, "http://localhost") }];
  let at = 0;
  const win = new EventTarget() as EventTarget & Record<string, unknown>;
  const write = (state: unknown, url?: string) => ({ state, url: url ? new URL(url, entries[at].url) : entries[at].url });
  Object.defineProperty(win, "location", { get: () => entries[at].url });
  win.history = {
    get state() { return entries[at].state; },
    get length() { return entries.length; },
    pushState: (state: unknown, _: string, url?: string) => { entries.splice(at + 1, Infinity, write(state, url)); at += 1; },
    replaceState: (state: unknown, _: string, url?: string) => { entries[at] = write(state, url); },
    go: (step: number) => { at += step; win.dispatchEvent(new Event("popstate")); },
  };
  win.HTMLIFrameElement = class {};
  return win;
}

async function onPage(start: string, run: (page: {
  hook: () => ReturnType<typeof useWherePlaces> | null; scroller: () => { scrollTop: number };
  go: (to: string | number) => Promise<void>; settle: () => Promise<void>; win: ReturnType<typeof browserWindow>;
}) => Promise<void>) {
  const win = browserWindow(start);
  const document = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null, defaultView: win });
  win.document = document;
  const globals = { document, window: win, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.keys(globals).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  let navigate!: NavigateFunction;
  let current: ReturnType<typeof useWherePlaces> | null = null;
  let scroller = { scrollTop: 0 };
  function Page() {
    const value = useWherePlaces();
    // The page's scroll box: a new one each time the page mounts, as the app's PageTransition remounts it.
    if (!value.scroller.current) value.scroller.current = scroller = { scrollTop: 0 };
    navigate = useNavigate();
    // What the page shows: a committed render only, never one the router's transition holds back.
    useLayoutEffect(() => { current = value; });
    if (held && value.state.q) use(held);
    return null;
  }
  function Detail() { current = null; navigate = useNavigate(); return null; }
  const container = Object.assign(new EventTarget(), { nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document });
  const root = createRoot(container as unknown as Element);
  try {
    await act(async () => root.render(<BrowserRouter><Routes><Route path="/where" element={<Page />} /><Route path="/unified" element={<Detail />} /></Routes></BrowserRouter>));
    await run({
      hook: () => current, scroller: () => scroller, win,
      go: to => act(async () => { void (navigate as (to: string | number) => void)(to); }),
      settle: () => act(async () => { await sleep(260); }),
    });
  } finally {
    await act(async () => root.unmount());
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
    }
  }
}

test("to a detail and back: the filter, the page and the scroll stay, and the marks are read again", async () => {
  const fresh = answer({ maybe: 0, items: [item({ local: { mark: "check", missing: false }, spotify: { mark: "check", liked: false, link: null } })] });
  const places = spyOn(api, "places").mockResolvedValueOnce(answer()).mockResolvedValueOnce(fresh);
  await onPage("/where?filter=service&offset=100", async ({ hook, scroller, go, settle, win }) => {
    await settle();
    expect(places.mock.calls[0][0]).toBe("filter=service&offset=100");
    expect(hook()?.data?.items[0].places.local).toEqual({ mark: "maybe", id: "spotify:track:x", candidate: "local:9" });
    hook()!.onScroll(480);
    await go("/unified?id=spotify%3Atrack%3Ax&candidate=local%3A9");
    expect(hook()).toBeNull();
    await go(-1);
    expect(hook()?.state).toEqual({ q: "", filter: "service", likes: false, offset: 100 });
    expect(hook()?.data).toBeNull();          // no answer until the new read: nothing shown as zero
    await settle();
    expect(places).toHaveBeenCalledTimes(2);
    expect(places.mock.calls[1][0]).toBe("filter=service&offset=100");
    expect(hook()?.data?.items[0].places.local).toEqual({ mark: "check", missing: false });   // the link made on the detail
    expect(scroller().scrollTop).toBe(480);
    // A filter is a replace, back to the first page and the top: the Back history does not grow.
    const length = (win.history as { length: number }).length;
    await act(async () => hook()!.change({ filter: "both" }));
    expect((win.location as URL).search).toBe("?filter=both");
    expect((win.history as { length: number }).length).toBe(length);
    expect(scroller().scrollTop).toBe(0);
  });
});

test("a failed read and an overtaken one show no counts", async () => {
  let finishFirst!: (value: Places) => void;
  const places = spyOn(api, "places")
    .mockImplementationOnce(() => new Promise<Places>(resolve => { finishFirst = resolve; }))
    .mockResolvedValueOnce(answer({ filter: "both", total: 50 }))
    .mockRejectedValueOnce(new Error("offline"));
  await onPage("/where", async ({ hook, settle }) => {
    await settle();
    await act(async () => hook()!.change({ filter: "both" }));
    await act(async () => finishFirst(answer({ filter: "all" })));   // the first answer arrives after the change: dropped
    expect(hook()?.data).toBeNull();
    await settle();
    expect(hook()?.data?.filter).toBe("both");
    await act(async () => hook()!.change({ q: "x" }));
    await settle();
    expect(places).toHaveBeenCalledTimes(3);
    expect(hook()?.readState).toBe("failed");
    expect(hook()?.data).toBeNull();
  });
});

test("the search field shows each key at once, before the address follows; a link and Back put the address's words back", async () => {
  spyOn(api, "places").mockResolvedValue(answer());
  await onPage("/where", async ({ hook, go, settle, win }) => {
    await settle();
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let release!: () => void;
    held = new Promise<void>(resolve => { release = resolve; });
    env.IS_REACT_ACT_ENVIRONMENT = false;   // React's own scheduler, so the router's transition can stay pending
    try {
      hook()!.change({ q: "Χα" });
      await sleep(30);
      // The router wrote the address, but its transition has not finished: the page still reads the old address,
      // and the field already shows what he typed.
      expect((win.location as URL).search).toBe("?q=%CE%A7%CE%B1");
      expect(hook()!.state.q).toBe("");
      expect(hook()!.q).toBe("Χα");
      // A filter picked before the address catches up keeps his words.
      hook()!.change({ filter: "both" });
      await sleep(30);
      expect((win.location as URL).search).toBe("?q=%CE%A7%CE%B1&filter=both");
      expect(hook()!.q).toBe("Χα");
      held = null;
      release();
      await sleep(260);
      expect(hook()!.state).toEqual({ q: "Χα", filter: "both", likes: false, offset: 0 });
      expect(hook()!.q).toBe("Χα");
    } finally {
      held = null;
      release();
      env.IS_REACT_ACT_ENVIRONMENT = true;
    }
    await go("/where");                     // the bar's «Πού»: a new entry with no search
    expect(hook()!.q).toBe("");
    await go(-1);                           // Back: the words of that entry
    expect(hook()!.q).toBe("Χα");
    expect(hook()!.state.filter).toBe("both");
  });
});
