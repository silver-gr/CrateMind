import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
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
    expect(after.linkSpan).toBeNull();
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
    expect(m.linkSpan).toBeNull();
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
    expect(m.linkSpan).toEqual({ from: 0.8, to: 0.04 });
    const automix = liveModel({ s: session({ setId: null }) });
    expect(automix.playing.bracket).toEqual(m.playing.bracket);
    expect(automix.next?.bracket).toEqual(m.next?.bracket);
  });

  test("the bracket and link use the chip edge while the band uses the planned times", () => {
    const planned = { ...window, outStartS: 48.0005, outEndS: 64.0005 };
    const m = liveModel({ s: session({ window: planned }) });
    expect(m.playing.bracket?.atS).toBe(64);
    expect(m.playing.band).toEqual({ start: planned.outStartS / 100, end: planned.outEndS / 100 });
    expect(m.linkSpan?.from).toBe(0.64);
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
    expect(m.linkSpan).toBeNull();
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

  test("up to three covers follow the current track and the last row says whether Automix is looking", () => {
    const s = session();
    const queue = [...s.queue, ...[4, 5].map(id => ({ trackId: id, track: track(id, `Track ${id}`, ""), transition: null }))];
    expect(liveModel({ s: { ...s, queue } }).covers.map(t => t.id)).toEqual([2, 3, 4]);
    for (const endless of [false, true]) {
      const m = liveModel({ s: session({ index: 2, setId: null, endless }) });
      expect(m.next).toBeNull();
      expect(m.nextMessage).toBe(endless ? "Ψάχνω το επόμενο track…" : "Δεν υπάρχει επόμενο track.");
      expect(m.covers).toEqual([]);
    }
  });
});

describe("mix view render", () => {
  test("renders the titles and buttons before the two strips, their sliders, dashed link and covers", () => {
    const html = renderToStaticMarkup(<MixViewBody model={liveModel()} onEdit={noop} onMixNow={noop} onBracket={noop} />);
    for (const text of ["Προβολή μίξης", "τώρα", "επόμενο", "Πρώτο — Άλφα", "Δεύτερο — Βήτα", "Επεξεργασία μετάβασης", "Μίξη τώρα",
      "Μέρη του track που φεύγει", "Μέρη του track που μπαίνει"]) expect(html).toContain(text);
    expect(html).toContain("@container/mixview flex min-h-0 flex-1 flex-col overflow-y-auto");
    expect(html).toContain("@min-[40rem]/mixview:flex");
    expect(html).toMatch(/data-mix-view-covers[\s\S]*class="[^"]*\bsize-7\b/);
    expect(html).toMatch(/data-mix-view-row="playing" data-deck="B"[\s\S]*data-mix-view-link[\s\S]*data-mix-view-row="next" data-deck="A"/);
    expect(html.indexOf("Μίξη τώρα")).toBeLessThan(html.indexOf("data-mix-view-row"));
    expect(html).toContain('data-strip-bracket="end"');
    expect(html).toContain('data-strip-bracket="start"');
    expect(html).toContain("border-dashed");
    expect(html).toContain('role="slider"');
    expect(html).not.toContain('data-mix-line');
  });

  test("the edit button needs a registered set edit and never appears in Automix", () => {
    expect(renderToStaticMarkup(<MixViewBody model={liveModel()} onMixNow={noop} />)).not.toContain(">Επεξεργασία μετάβασης</button>");
    expect(renderToStaticMarkup(<MixViewBody model={liveModel({ s: session({ setId: null }) })} onMixNow={noop} onEdit={noop} />))
      .not.toContain(">Επεξεργασία μετάβασης</button>");
  });

  test("shows empty, disabled tip and live progress states with the specified copy", () => {
    const empty = renderToStaticMarkup(<MixViewBody model={{ state: "empty" }} onMixNow={noop} />);
    expect(empty).toContain("Δεν παίζει μίξη. Εδώ φαίνεται ένα set που παίζει ως μίξη ή το Automix.");
    for (const s of [session({ status: "idle" }), session({ status: "stopping" }), session({ mode: "preview" })]) {
      expect(renderToStaticMarkup(<MixViewBody model={mixViewModel(input({ s }))} onMixNow={noop} onBracket={noop} />)).toBe(empty);
    }
    const disabled = renderToStaticMarkup(<MixViewBody model={liveModel({ outPlaying: false })} onMixNow={noop} />);
    expect(disabled).toContain('aria-disabled="true"');
    expect(disabled).toContain('data-tip="Μετάβαση στο επόμενο track από την επόμενη μπάρα"');
    const mixing = liveModel({ s: session({ status: "armed" }), now: 24 });
    const html = renderToStaticMarkup(<MixViewBody model={mixing} onMixNow={noop} />);
    expect(html).toContain('aria-label="Μίξη σε εξέλιξη" aria-valuenow="25"');
    expect(html).not.toContain("Μίξη τώρα");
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
