import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MixViewBody } from "../src/components/mix/MixView";
import type { BeatGrid } from "../src/lib/beatGrid";
import { LIVE_COPY } from "../src/lib/mix/liveBrackets";
import { getMixSession, nextStep, type MixSession, type PlannedWindow } from "../src/lib/mix/mixSession";
import { MIX_VIEW_READ_MS, mixViewModel, type DeckSnap } from "../src/lib/mix/mixView";
import type { TrackStructure } from "../src/lib/trackStructure";
import type { Track } from "../src/lib/types";

const track = (id: number, title: string, artist: string): Track => ({
  id, title, artist, duration: 100, file_name: `track-${id}.wav`, absolute_path: `/fixture/track-${id}.wav`, extension: "wav",
});
const tracks = [track(1, "Πρώτο", "Άλφα"), track(2, "Δεύτερο", "Βήτα"), track(3, "Τρίτο", "Γάμα")];
const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
const structure: TrackStructure = {
  track_id: 1, version: 1, quality: 0.9, anchors: [], phrases: [],
  sections: [{ start_s: 0, beats: 64, bass: false, level: 0.2 }, { start_s: 32, beats: 136, bass: true, level: 0.8 }],
};
const window: PlannedWindow = {
  kind: "mix", outStartS: 64, outEndS: 80, inStartS: 4, inEndS: 18.4, bars: 8, windowAudioS: 16,
  rateIn: 0.9, provisional: false,
};

const snap = (trackId: number, overrides: Partial<DeckSnap> = {}): DeckSnap => ({
  trackId, grid, duration: 100, ready: true, playing: true, positionS: 32, rate: 1, ...overrides,
});
const decks = { A: snap(2, { playing: false, positionS: 4 }), B: snap(1) };
const noop = () => {};

function session(overrides: Partial<MixSession> = {}) {
  const started = nextStep(getMixSession(), {
    type: "start", id: 1, mode: "set", setId: 7, setTitle: "Fixture", tracks, transitions: [],
    startIndex: 0, deck: "B", restore: null,
  });
  return { ...started, status: "playing", ready: { A: true, B: true }, transitionAt: 20, window, ...overrides } satisfies MixSession;
}

function input(overrides: Partial<Parameters<typeof mixViewModel>[0]> = {}) {
  return { s: session(), now: 0, outPlaying: true, decks, structures: { playing: structure, next: structure }, ...overrides };
}

function liveModel(overrides: Parameters<typeof input>[0] = {}) {
  const model = mixViewModel(input(overrides));
  if (model.state === "empty") throw new Error("Expected a live model");
  return model;
}

describe("mix view model", () => {
  test("starts on B and follows the three-track hand-over while the freed deck still holds the old track", () => {
    const s = session({ status: "transitioning" });
    const before = liveModel({ s });
    expect([before.playing.deck, before.playing.track.id, before.next?.deck, before.next?.track.id]).toEqual(["B", 1, "A", 2]);

    const next = nextStep(s, { type: "transitionDone", result: "completed", reason: null });
    const after = liveModel({ s: next, decks: { A: snap(2), B: snap(1, { grid: null, playing: false }) } });
    expect([after.playing.deck, after.playing.track.id, after.next?.deck, after.next?.track.id]).toEqual(["A", 2, "B", 3]);
    expect(after.next?.message).toBe("Φορτώνει το επόμενο track…");
    expect(after.next?.message).not.toBe("χρειάζεται beatgrid");
    expect(after.next?.chips).toEqual([]);
    // Turned over (the link went with the drawer): the hand-over clears the window, so the strip has no axis.
    expect(after.axis).toBeNull();
    expect(liveModel({ s: next, decks: { A: snap(2), B: snap(3, { playing: false }) } }).next?.chips.length).toBeGreaterThan(0);
  });

  test("loading messages take priority when the deck is missing or holds a different track", () => {
    const m = liveModel({ s: session({ status: "loading" }), decks: { A: snap(3, { grid: null }), B: null },
      structures: { playing: undefined, next: null } });
    expect(m.state).toBe("loading");
    expect(m.playing).toMatchObject({ chips: [], message: "Φόρτωση μίξης…", bracket: null, positionS: null });
    expect(m.next).toMatchObject({ chips: [], message: "Φορτώνει το επόμενο track…", bracket: null, positionS: null });
  });

  test("a pending structure is blank and absent structure takes priority over an absent grid", () => {
    const noGrids = { A: snap(2, { grid: null }), B: snap(1, { grid: null }) };
    const m = liveModel({ decks: noGrids, structures: { playing: undefined, next: null } });
    expect(m.playing).toMatchObject({ chips: [], message: null, band: null });
    expect(m.next).toMatchObject({ chips: [], message: "χωρίς μετρημένη δομή", band: null });
    const gridMissing = liveModel({ decks: noGrids });
    expect(gridMissing.playing).toMatchObject({ chips: [], message: "χρειάζεται beatgrid", bracket: null });
  });

  test("an uncorrected estimate gives measured sections and the user's downbeat restores block chips", () => {
    const estimate: BeatGrid = { ...grid, estimated: true };
    const m = liveModel({ decks: { A: snap(2, { grid: { ...estimate, overridden: true } }), B: snap(1, { grid: estimate }) } });
    expect(m.playing.chips.map(chip => chip.bars)).toEqual([0, 0]);
    expect(m.playing.message).toBeNull();
    expect(m.playing.bracket).toBeNull();
    expect(m.next?.chips.length).toBeGreaterThan(0);
    expect(m.next?.chips.every(chip => chip.bars > 0)).toBe(true);
    expect(m.next?.bracket?.kind).toBe("start");
    // Turned over: without the outgoing bracket the window still lays both tracks on the strip's axis.
    expect(m.axis?.out).not.toBeNull();
    expect(m.axis?.in).not.toBeNull();
  });

  test("puts movable brackets at the planned endpoints and joins their shares of each track", () => {
    const m = liveModel();
    expect(m.playing.chips.length).toBeGreaterThan(0);
    expect(m.playing.chips.every(chip => chip.bars > 0)).toBe(true);
    expect(m.playing.bracket).toEqual({ kind: "end", atS: 80, label: "Τέλος του track που φεύγει", edges: [64, 96, 100] });
    expect(m.next?.bracket).toEqual({ kind: "start", atS: 4, label: "Αρχή του track που μπαίνει", edges: [0, 32, 64] });
    expect(m.playing.band).toEqual({ start: 0.64, end: 0.8 });
    expect(m.next?.band?.start).toBe(0.04);
    expect(m.next?.band?.end).toBeCloseTo(0.184);
    // Turned over: `]` and `[` stand at their shares of the shared axis, `[` on the window's start.
    const axis = m.axis!;
    expect(axis.exit).toBe(axis.x(80));
    expect(axis.entry).toBe(axis.x(64));
    expect(axis.in!.left + (m.next!.bracket!.atS / m.next!.duration) * axis.in!.width).toBeCloseTo(axis.entry, 12);
    expect(axis.out.left + (m.playing.bracket!.atS / m.playing.duration) * axis.out.width).toBeCloseTo(axis.exit, 12);
    const automix = liveModel({ s: session({ setId: null }) });
    expect(automix.playing.bracket).toEqual(m.playing.bracket);
    expect(automix.next?.bracket).toEqual(m.next?.bracket);
  });

  test("the bracket uses the chip edge while the band and the axis use the planned times", () => {
    const planned = { ...window, outStartS: 48.0005, outEndS: 64.0005 };
    const m = liveModel({ s: session({ window: planned }) });
    expect(m.playing.bracket?.atS).toBe(64);
    expect(m.playing.band).toEqual({ start: planned.outStartS / 100, end: planned.outEndS / 100 });
    // Turned over: the bracket's share in its box is the chip edge's, the axis's `]` the planned end's.
    expect(m.axis!.exit).toBe(m.axis!.x(planned.outEndS));
    expect(m.axis!.out.left + 0.64 * m.axis!.out.width).toBe(m.axis!.x(64));
  });

  test("locks both brackets when the window is five seconds away", () => {
    const m = liveModel({ now: 15 });
    expect(m.playing.bracket).toMatchObject({ kind: "end", locked: LIVE_COPY.soon });
    expect(m.next?.bracket).toMatchObject({ kind: "start", locked: LIVE_COPY.soon });
  });

  test("saving locks both rows while keeping both sliders rendered", () => {
    const m = liveModel({ saving: true });
    expect(m.playing.bracket).toMatchObject({ kind: "end", locked: LIVE_COPY.saving });
    expect(m.next?.bracket).toMatchObject({ kind: "start", locked: LIVE_COPY.saving });
    const html = renderToStaticMarkup(<MixViewBody model={m} onMixNow={noop} onBracket={noop} />);
    expect(html.match(/role="slider"[^>]*aria-disabled="true"/g)).toHaveLength(2);
  });

  test("the scheduled deck's playhead stays hidden until t0 and progress follows the audio clock", () => {
    const s = session({ status: "armed" });
    const both = { A: snap(2, { positionS: 4 }), B: snap(1, { positionS: 64 }) };
    expect(liveModel({ s, decks: both, now: 19.99 })).toMatchObject({
      state: "armed", playing: { positionS: 64 }, next: { positionS: null }, progress: null,
    });
    expect(liveModel({ s, decks: both, now: 20 })).toMatchObject({
      state: "mixing", next: { positionS: 4 }, progress: 0, canMixNow: false,
    });
    expect(liveModel({ s, decks: both, now: 24 }).progress).toBe(0.25);
    expect(liveModel({ s: { ...s, status: "transitioning" }, decks: both, now: 40 }).progress).toBe(1);
    expect(liveModel({ s: { ...s, window: { ...window, windowAudioS: 0 } }, now: 24 }).progress).toBeNull();
  });

  test("a provisional plan keeps the outgoing markers and leaves the incoming band and bracket off", () => {
    const m = liveModel({ s: session({ window: { ...window, provisional: true } }) });
    expect(m.playing.bracket?.atS).toBe(80);
    expect(m.playing.band).toEqual({ start: 0.64, end: 0.8 });
    expect(m.next).toMatchObject({ band: null, bracket: null });
    // Turned over: no incoming box and no shared bars while provisional; the outgoing box stays.
    expect(m.axis?.out).not.toBeNull();
    expect(m.axis?.in).toBeNull();
    expect(m.axis?.overlap).toBeNull();
  });

  test("ordinary and forced cuts use the planned endpoint and have different Mix Now availability", () => {
    const cut: PlannedWindow = { ...window, kind: "cut", outStartS: 100, outEndS: 100, inEndS: 4, bars: 0, windowAudioS: 0, rateIn: null };
    const ordinary = liveModel({ s: session({ window: cut }) });
    expect(ordinary.playing.bracket?.atS).toBe(100);
    expect(ordinary.canMixNow).toBe(false);
    expect(ordinary.mixNowTip).toBe("Cut στο τέλος του track: η μίξη δεν ξεκινά νωρίτερα.");
    const forced = liveModel({ s: session({ forceCut: true, window: { ...cut, outStartS: 80, outEndS: 80 } }) });
    expect(forced.playing.bracket?.atS).toBe(80);
    expect(forced.canMixNow).toBe(true);
    expect(forced.playing.band).toBeNull();
    expect(forced.next?.band).toBeNull();
  });

  test("failing canSkip keeps Mix Now disabled with the usual tip", () => {
    const m = liveModel({ outPlaying: false });
    expect(m.canMixNow).toBe(false);
    expect(m.mixNowTip).toBe("Μετάβαση στο επόμενο track από την επόμενη μπάρα");
    expect(liveModel({ s: session({ skipped: true }) }).canMixNow).toBe(false);
    expect(liveModel({ s: session({ ready: { A: false, B: true } }) }).canMixNow).toBe(false);
  });

  test("idle, stopping and preview are empty and a legacy session can lack a window", () => {
    for (const s of [session({ status: "idle" }), session({ status: "stopping" }), session({ mode: "preview" })]) {
      expect(mixViewModel(input({ s }))).toEqual({ state: "empty" });
    }
    const { window: _window, ...legacy } = session();
    expect(liveModel({ s: legacy as MixSession }).playing.bracket).toBeNull();
  });

  test("the pair key follows the current pair and the last row says whether Automix is looking", () => {
    // Turned over (the covers went with the drawer): the rows are keyed by the session and the pair's two tracks.
    const s = session();
    const queue = [...s.queue, ...[4, 5].map(id => ({ trackId: id, track: track(id, `Track ${id}`, ""), transition: null }))];
    expect(liveModel({ s: { ...s, queue } }).pairKey).toBe(`${s.id}:1:2`);
    expect(liveModel({ s: { ...s, queue, index: 1, currentDeck: "A" }, decks: { A: snap(2), B: snap(3) } }).pairKey).toBe(`${s.id}:2:3`);
    for (const endless of [false, true]) {
      const m = liveModel({ s: session({ index: 2, setId: null, endless }) });
      expect(m.next).toBeNull();
      expect(m.nextMessage).toBe(endless ? "Ψάχνω το επόμενο track…" : "Δεν υπάρχει επόμενο track.");
      expect(m.pairKey).toBe(`${s.id}:3:`);
    }
  });
});

describe("mix view render", () => {
  const tag = (html: string, mark: string) => html.match(new RegExp(`<[^>]*${mark}[^>]*>`))?.[0] ?? "";

  test("renders the 52 px strip: caption, the two rows on one axis, then the buttons", () => {
    const html = renderToStaticMarkup(<MixViewBody model={liveModel()} onEdit={noop} onMixNow={noop} onBracket={noop} />);
    // Turned over: the drawer's titles, link and covers make way for the strip's caption, axis and button column.
    expect(tag(html, "data-mix-strip=")).toMatch(/role="region" aria-label="Προβολή μίξης" tabindex="-1" class="h-\[52px\] shrink-0 pt-1"/);
    expect(tag(html, "data-mix-strip-box")).toContain("grid h-full grid-cols-[176px_minmax(0,1fr)_20px]");
    for (const text of ["Μίξη B → A", "Μέρη του track που φεύγει", "Μέρη του track που μπαίνει", "φεύγει στο 1:20", "μπαίνει στο 0:04"]) {
      expect(html).toContain(text);
    }
    expect(html).toMatch(/data-mix-strip-caption[\s\S]*data-mix-strip-axis[\s\S]*aria-label="Μίξη τώρα"[\s\S]*aria-label="Επεξεργασία μετάβασης"/);
    expect(html).toMatch(/data-mix-strip-row="playing" data-deck="B"[\s\S]*data-mix-strip-row="next" data-deck="A"/);
    for (const label of ["Μίξη τώρα", "Επεξεργασία μετάβασης"]) {
      const button = tag(html, `aria-label="${label}"`);
      expect(button).toContain("data-local-space");
      expect(button).toMatch(/\bsize-5\b/);
    }
    expect(html).toContain('data-strip-bracket="end"');
    expect(html).toContain('data-strip-bracket="start"');
    expect(html).toContain('role="slider"');
    expect(html).not.toContain("data-mix-line");
    // Every decorative layer lets the brackets under it take the pointer.
    for (const mark of ['data-mix-strip-dim="playing"', 'data-mix-strip-dim="next"', "data-mix-strip-overlap", 'data-mix-strip-time="exit"',
      'data-mix-strip-time="entry"', "data-mix-strip-position"]) expect(tag(html, mark)).toContain("pointer-events-none");
    expect(tag(html, "data-mix-strip-overlap")).toContain("border-dashed");
  });

  test("the edit button needs a registered set edit and never appears in Automix", () => {
    expect(renderToStaticMarkup(<MixViewBody model={liveModel()} onMixNow={noop} onEdit={noop} />)).toContain('aria-label="Επεξεργασία μετάβασης"');
    expect(renderToStaticMarkup(<MixViewBody model={liveModel()} onMixNow={noop} />)).not.toContain('aria-label="Επεξεργασία μετάβασης"');
    expect(renderToStaticMarkup(<MixViewBody model={liveModel({ s: session({ setId: null }) })} onMixNow={noop} onEdit={noop} />))
      .not.toContain('aria-label="Επεξεργασία μετάβασης"');
  });

  test("renders nothing when empty, and the disabled tip and live progress states with the specified copy", () => {
    // Turned over: the strip folds instead of explaining an empty mix.
    expect(renderToStaticMarkup(<MixViewBody model={{ state: "empty" }} onMixNow={noop} />)).toBe("");
    for (const s of [session({ status: "idle" }), session({ status: "stopping" }), session({ mode: "preview" })]) {
      expect(renderToStaticMarkup(<MixViewBody model={mixViewModel(input({ s }))} onMixNow={noop} onBracket={noop} />)).toBe("");
    }
    const disabled = renderToStaticMarkup(<MixViewBody model={liveModel({ outPlaying: false })} onMixNow={noop} />);
    expect(disabled).toContain('aria-disabled="true"');
    expect(disabled).toContain('data-tip="Μετάβαση στο επόμενο track από την επόμενη μπάρα"');
    const mixing = liveModel({ s: session({ status: "armed" }), now: 24 });
    const html = renderToStaticMarkup(<MixViewBody model={mixing} onMixNow={noop} />);
    expect(html).toContain('aria-label="Μίξη σε εξέλιξη" aria-valuenow="25"');
    expect(html).toMatch(/role="progressbar"[^>]*class="[^"]*\bsize-5\b/);
    expect(html).not.toContain("Μίξη τώρα");
    expect(html).toContain("data-mix-strip-progress");
  });

  test("a row with no structure shows its message and still the position line and the caption", () => {
    const m = liveModel({ structures: { playing: null, next: structure } });
    expect(m.playing.message).toBe("χωρίς μετρημένη δομή");
    const html = renderToStaticMarkup(<MixViewBody model={m} onMixNow={noop} />);
    expect(html).toContain("χωρίς μετρημένη δομή");
    expect(html).not.toMatch(/data-mix-strip-row="playing"[^>]*>(?:(?!data-mix-strip-row)[\s\S])*data-part-strip/);
    expect(html).toContain("data-mix-strip-position");
    expect(html).toContain("Μίξη B → A");
    expect(html).toContain("σε 16 bars · 8 μαζί");
  });
});

describe("the strip while a drag or the focus crosses a hand-over", () => {
  // A small in-memory host for React's commits, as in deckDisplay.test.tsx: no layout, CSS, playback or network.
  class Host extends EventTarget {
    readonly nodeType = 1;
    readonly namespaceURI = "http://www.w3.org/1999/xhtml";
    readonly tagName: string;
    readonly attributes = new Map<string, string>();
    readonly children: object[] = [];
    readonly style = { setProperty() {} };
    parentNode: Host | null = null;
    textContent = "";
    focused = 0;
    constructor(readonly ownerDocument: EventTarget & { activeElement: unknown }, name = "div") {
      super();
      this.tagName = name.toUpperCase();
    }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    removeAttribute(name: string) { this.attributes.delete(name); }
    appendChild(node: object) { this.children.push(node); if (node instanceof Host) node.parentNode = this; }
    insertBefore(node: object, before: object) { this.children.splice(this.children.indexOf(before), 0, node); if (node instanceof Host) node.parentNode = this; }
    removeChild(node: object) { this.children.splice(this.children.indexOf(node), 1); if (node instanceof Host) node.parentNode = null; }
    getBoundingClientRect() { return { width: 100 }; }
    contains(node: unknown): boolean { return node === this || this.children.some(child => child instanceof Host && child.contains(node)); }
    focus() { this.focused++; this.ownerDocument.activeElement = this; }
    find(name: string, value?: string): Host | undefined {
      if (this.attributes.has(name) && (value === undefined || this.attributes.get(name) === value)) return this;
      for (const child of this.children) {
        const found = child instanceof Host ? child.find(name, value) : undefined;
        if (found) return found;
      }
      return undefined;
    }
  }

  async function withRoot(run: (root: ReturnType<typeof createRoot>, container: Host, document: { activeElement: unknown }) => Promise<void>) {
    const document = Object.assign(new EventTarget(), {
      nodeType: 9, activeElement: null as unknown,
      createElement(name: string) { return new Host(document, name); },
      createElementNS(_ns: string, name: string) { return new Host(document, name); },
      createTextNode(value: string) { return { nodeType: 3, nodeValue: value }; },
    });
    const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {}, setTimeout, clearTimeout });
    const globals = {
      document, window, IS_REACT_ACT_ENVIRONMENT: true,
      ResizeObserver: class { observe() {} disconnect() {} },
    };
    const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    const container = new Host(document);
    const root = createRoot(container as unknown as Element);
    try { await run(root, container, document); }
    finally {
      try { await act(async () => root.unmount()); }
      finally {
        for (const [key, value] of saved) {
          if (value) Object.defineProperty(globalThis, key, value);
          else Reflect.deleteProperty(globalThis, key);
        }
      }
    }
  }

  /** React's own handler props on a host node. */
  const props = (node: Host) => (node as unknown as Record<string, Record<string, (event: unknown) => void>>)[
    Object.keys(node).find(key => key.startsWith("__reactProps$"))!];
  const pointer = (clientX: number) => ({
    pointerId: 1, button: 0, ctrlKey: false, clientX, pointerType: "touch", stopPropagation() {},
    currentTarget: { parentElement: { getBoundingClientRect: () => ({ width: 100 }) }, setPointerCapture() {}, blur() {} },
  });
  // A movable `]` on the drawn pair: edges 64, 80 and 96 s on a 100 px box of a 100 s track.
  const movable = (model: ReturnType<typeof liveModel>) => ({
    ...model, playing: { ...model.playing, bracket: { kind: "end" as const, atS: 80, label: "Τέλος του track που φεύγει", edges: [64, 80, 96] } },
  });

  test("a drag started on ] and released after the pair changed never moves a bracket", async () => {
    const first = movable(liveModel());
    const handedOver = { ...first, pairKey: "1:2:3" };
    const onBracket = mock((_kind: string, _atS: number) => {});
    await withRoot(async (root, container) => {
      const draw = (model: typeof first) => act(async () => { root.render(<MixViewBody model={model} onMixNow={noop} onBracket={onBracket} />); });
      // The same drag on the same pair lands on the edge 16 px to the right.
      await draw(first);
      let slider = container.find("data-strip-bracket", "end")!;
      await act(async () => props(slider).onPointerDown(pointer(80)));
      await act(async () => props(container.find("data-strip-bracket", "end")!).onPointerUp(pointer(96)));
      expect(onBracket).toHaveBeenCalledTimes(1);
      expect(onBracket).toHaveBeenLastCalledWith("end", 96);
      onBracket.mockClear();

      await draw({ ...first, pairKey: "1:1:2:again" });
      slider = container.find("data-strip-bracket", "end")!;
      await act(async () => props(slider).onPointerDown(pointer(80)));
      await draw(handedOver);
      const fresh = container.find("data-strip-bracket", "end")!;
      expect(fresh).not.toBe(slider);
      await act(async () => props(fresh).onPointerUp(pointer(96)));
      expect(onBracket).not.toHaveBeenCalled();
    });
  });

  test("a hand-over with a bracket focused gives the focus to the strip, never to the page", async () => {
    const first = movable(liveModel());
    await withRoot(async (root, container, document) => {
      const draw = (model: typeof first) => act(async () => { root.render(<MixViewBody model={model} onMixNow={noop} onBracket={noop} />); });
      await draw(first);
      const region = container.find("data-mix-strip")!;
      document.activeElement = container.find("data-strip-bracket", "end");
      await draw({ ...first, pairKey: "1:2:3" });
      expect(region.focused).toBe(1);
      expect(document.activeElement).toBe(region);
      // Focus outside the strip stays where it is.
      document.activeElement = null;
      await draw({ ...first, pairKey: "1:3:4" });
      expect(region.focused).toBe(1);
    });
  });

  test("«Μίξη τώρα» turning into the progress keeps a keyboard focus in the strip, where Space never reaches a deck", async () => {
    const first = movable(liveModel());
    await withRoot(async (root, container, document) => {
      const draw = (model: typeof first) => act(async () => { root.render(<MixViewBody model={model} onMixNow={noop} onBracket={noop} />); });
      await draw(first);
      const region = container.find("data-mix-strip")!;
      const button = container.find("aria-label", "Μίξη τώρα");
      expect(button).toBeDefined();
      document.activeElement = button;
      await draw({ ...first, state: "mixing", progress: 0.1 } as typeof first);
      expect(container.find("aria-label", "Μίξη τώρα")).toBeUndefined();
      expect(container.find("role", "progressbar")).toBeDefined();
      expect(region.focused).toBe(1);
      expect(document.activeElement).toBe(region);
    });
  });
});

test("the mix view shares live sampling, never controls transport directly and gates skipToTransition behind canMixNow", () => {
  const view = readFileSync(new URL("../src/components/mix/MixView.tsx", import.meta.url), "utf8");
  const model = readFileSync(new URL("../src/lib/mix/mixView.ts", import.meta.url), "utf8");
  expect(MIX_VIEW_READ_MS).toBe(250);
  expect(view).toContain("useLiveSample(");
  expect(view).not.toContain("setInterval");
  expect(view).toContain("if (model.canMixNow) onMixNow();");
  expect(view).toContain("if (mixNowState(current, mixClock(), mixOutPlaying()).canMixNow) skipToTransition();");
  expect(view.match(/skipToTransition\(\)/g)).toHaveLength(1);
  expect(view).toMatch(/\bonBracket=/);
  expect(view).not.toMatch(/\bonPick=/);
  expect(view + model).not.toMatch(/requestAnimationFrame|\.\s*(?:seekTo|play|pause|load)\s*\(/);
});
