import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { barLineUncertain, beatPosition, buildBeatGrid, type BeatGrid } from "../src/lib/beatGrid";
import {
  acceptedDownbeat, advance, barState, bassBeatInBar, bassDownbeat, dropHandedTracks, followList, forgetPrepTracks, goTo,
  handedTracks, handOffTracks, keepSuggested, nextOpen, parsePrepSource, prepEndCounts, prepHref, prepKeyAction, prepNeeds, prepSessions,
  PREP_DEFAULT_QUERY, PREP_KEYS, PREP_MAX, progress, referenceTime, reopenSkipped, shiftedDownbeat, startSession, storeKeepIo,
  undoKeep, type KeepIo,
} from "../src/lib/prepQueue";
import { cueSuggestions, type CueSuggestion, type TrackStructure } from "../src/lib/trackStructure";
import type { BeatGridDto, Track, TrackCue, TrackCueCreate } from "../src/lib/types";
import { THERAPY_HIDDEN_ROUTES } from "../src/lib/capabilities";
import type { MenuEntry } from "../src/lib/menus/entries";
import { setMenuEntries } from "../src/lib/menus/setMenu";
import { selectionMenuEntries, type TrackMenuContext } from "../src/lib/menus/trackMenu";

// 150 BPM, beat 0 at 0:00: a common psytrance shape (64-beat intro, a 16-bar break between two bass parts, an outro).
const PERIOD = 0.4;
const guessed: BeatGrid = { kind: "straight", anchor: 0, period: PERIOD, estimated: false, overridden: false, source: "cratemind", barConfidence: 0.3 };
const at = (beat: number) => beat * PERIOD;
const structure: TrackStructure = {
  track_id: 7, version: 4, quality: 0.9,
  sections: [
    { start_s: at(0), beats: 64, bass: false, level: 0.3 },
    { start_s: at(64), beats: 128, bass: true, level: 0.9 },
    { start_s: at(192), beats: 64, bass: false, level: 0.4 },
    { start_s: at(256), beats: 128, bass: true, level: 0.9 },
    { start_s: at(384), beats: 64, bass: false, level: 0.3 },
  ],
  anchors: [at(64), at(256)],
  phrases: [],
};
const DURATION = at(448);
const suggestions = cueSuggestions(structure, guessed, DURATION);
const cue = (id: number, ms: number, kind: TrackCue["kind"] = "cue"): TrackCue =>
  ({ id, track_id: 7, position_ms: ms, kind, label: null, created_at: "", updated_at: "" });
const empty = () => Array(8).fill(null) as (number | null)[];

describe("the source of a walk", () => {
  test("an address names a set, a search or tracks; anything else is the needs_downbeat queue", () => {
    expect(parsePrepSource("")).toEqual({ kind: "query", q: PREP_DEFAULT_QUERY });
    expect(parsePrepSource("?set=12")).toEqual({ kind: "set", setId: 12 });
    expect(parsePrepSource("?set=-1")).toEqual({ kind: "query", q: PREP_DEFAULT_QUERY });
    expect(parsePrepSource("?ids=3,3,x,5,0")).toEqual({ kind: "tracks", ids: [3, 5] });
    expect(parsePrepSource("?q=bpm%3A140-150")).toEqual({ kind: "query", q: "bpm:140-150" });
    for (const source of [{ kind: "set", setId: 4 }, { kind: "tracks", ids: [9, 2] }, { kind: "query", q: "energy:7-8" }, { kind: "query", q: PREP_DEFAULT_QUERY }] as const) {
      expect(parsePrepSource(prepHref(source).replace("/prep", ""))).toEqual(source);
    }
    expect(prepHref({ kind: "query", q: PREP_DEFAULT_QUERY })).toBe("/prep");
  });
  test("a selection over the cap keeps its first tracks and says it was cut", () => {
    const ids = Array.from({ length: PREP_MAX + 20 }, (_, i) => i + 1);
    const href = prepHref({ kind: "tracks", ids });
    expect(href.endsWith("&cut=1")).toBe(true);
    const source = parsePrepSource(href.replace("/prep", ""));
    expect(source).toEqual({ kind: "tracks", ids: ids.slice(0, PREP_MAX), cut: true });
    expect(parsePrepSource(`?ids=${ids.join(",")}`)).toEqual(source);
  });
  test("the handed rows survive a read that is dropped, and go once the page drops them", () => {
    handOffTracks([{ id: 3 }, { id: 5 }]);
    expect(handedTracks([3, 5])).toEqual([{ id: 3 }, { id: 5 }]);
    expect(handedTracks([3, 5])).toEqual([{ id: 3 }, { id: 5 }]);   // React's development double effect reads twice
    expect(handedTracks([3])).toBeNull();
    dropHandedTracks();
    expect(handedTracks([3, 5])).toBeNull();
  });
});

describe("what a track needs", () => {
  test("the fixture is a track the decks suggest four cues for", () => {
    expect(suggestions.map(s => [s.slot, s.label])).toEqual([[4, "Πρώτο μπάσο"], [5, "Break"], [6, "Πριν το drop"], [7, "Τέλος μπάσου"]]);
  });
  test("bar states follow the deck's «?»", () => {
    expect(barState(undefined, true)).toBe("loading");
    expect(barState(guessed, false)).toBe("loading");
    expect(barState(null, true)).toBe("none");
    expect(barState({ ...guessed, estimated: true }, true)).toBe("none");
    expect(barState(guessed, true)).toBe("guess");
    expect(barState({ ...guessed, barConfidence: undefined }, true)).toBe("unscored");
    expect(barState({ ...guessed, barConfidence: 0.8 }, true)).toBe("sure");
    expect(barState({ ...guessed, source: "djay", barConfidence: undefined }, true)).toBe("sure");
    expect(barState({ ...guessed, overridden: true }, true)).toBe("yours");
  });
  test("a guessed bar line and four empty pads: both missing; nothing missing once fixed", () => {
    const base = { downbeatReady: true, structure, suggestions, cuesLoaded: true };
    const open = prepNeeds({ ...base, grid: guessed, cues: [], slots: empty() });
    expect(open.todo).toEqual(["downbeat", "cues"]);
    expect(open.keep).toHaveLength(4);
    expect(open.ready).toBe(false);
    const cues = suggestions.map((s, i) => cue(100 + i, Math.round(s.time_s * 1000)));
    const slots = empty(); suggestions.forEach((s, i) => { slots[s.slot] = 100 + i; });
    const done = prepNeeds({ ...base, grid: { ...guessed, overridden: true }, cues, slots });
    expect(done.todo).toEqual([]);
    expect(done.ready).toBe(true);
  });
  test("«Κράτα τα cues» waits for the bar line: kept on a guessed one, the cues would stay a beat off after M", () => {
    const base = { downbeatReady: true, structure, cuesLoaded: true, cues: [], slots: empty() };
    const needs = (grid: BeatGrid) => prepNeeds({ ...base, grid, suggestions: cueSuggestions(structure, grid, DURATION) });
    expect(needs(guessed).cuesWait).toBe(true);
    expect(needs({ ...guessed, barConfidence: undefined }).cuesWait).toBe(true);           // unscored
    expect(needs({ ...guessed, barConfidence: 0.9 }).cuesWait).toBe(false);               // sure, bass on the 1
    const offBass: BeatGrid = { ...guessed, anchor: at(1), barConfidence: 0.9 };            // sure, but the bass falls on beat 4
    expect(bassBeatInBar(offBass, structure)).toBe(4);
    expect(needs(offBass).cuesWait).toBe(true);
    expect(needs({ ...offBass, overridden: true }).cuesWait).toBe(false);                 // the user's own bar line («Σωστό»)
    expect(needs({ ...guessed, overridden: true }).cuesWait).toBe(false);
    // Nothing to keep: nothing waits.
    const slots = empty(); suggestions.forEach((s, i) => { slots[s.slot] = 100 + i; });
    const full = prepNeeds({ ...base, grid: guessed, suggestions, slots, cues: suggestions.map((s, i) => cue(100 + i, Math.round(s.time_s * 1000))) });
    expect([full.keep.length, full.cuesWait]).toEqual([0, false]);
  });
  test("never offers a pad that holds a cue, or a point with a saved cue within a beat", () => {
    const slots = empty(); slots[4] = 1;                                     // pad 5 holds a cue elsewhere
    const near = cue(2, Math.round((suggestions[1].time_s + 0.2) * 1000));    // half a beat from «Break»
    const needs = prepNeeds({ grid: guessed, downbeatReady: true, structure, suggestions, cues: [cue(1, 3000), near], cuesLoaded: true, slots });
    expect(needs.keep.map(s => s.slot)).toEqual([6, 7]);
  });
  test("still loading while the cues are not read: nothing is offered and nothing counts as ready", () => {
    const needs = prepNeeds({ grid: guessed, downbeatReady: true, structure, suggestions, cues: [], cuesLoaded: false, slots: empty() });
    expect(needs.loading).toBe(true);
    expect(needs.keep).toEqual([]);
    expect(needs.ready).toBe(false);
  });
  test("no suggestion is shown before the cues are read, so no pad reads «υπάρχει ήδη cue» meanwhile", () => {
    const needs = prepNeeds({ grid: guessed, downbeatReady: true, structure, suggestions, cues: [], cuesLoaded: false, slots: empty() });
    expect(needs.suggested).toEqual([]);
  });
  test("a failed read or a track without a beatgrid is unknown, never ready and never loading for ever", () => {
    const base = { structure, suggestions: [], cues: [], slots: empty() };
    const downbeatLost = prepNeeds({ ...base, grid: undefined, downbeatReady: false, downbeatFailed: true, cuesLoaded: true });
    expect(downbeatLost.bar).toBe("failed");
    expect([downbeatLost.loading, downbeatLost.unknown, downbeatLost.ready]).toEqual([false, true, false]);
    const cuesLost = prepNeeds({ ...base, grid: { ...guessed, overridden: true }, downbeatReady: true, cuesLoaded: false, cuesFailed: true });
    expect([cuesLost.loading, cuesLost.unknown, cuesLost.ready]).toEqual([false, true, false]);
    const noGrid = prepNeeds({ ...base, grid: null, downbeatReady: true, cuesLoaded: true });
    expect([noGrid.bar, noGrid.unknown, noGrid.ready]).toEqual(["none", true, false]);
  });
  test("an unsure structure says so and suggests nothing", () => {
    const needs = prepNeeds({ grid: { ...guessed, barConfidence: 0.9 }, downbeatReady: true, structure: { ...structure, quality: 0.5 }, suggestions: [], cues: [], cuesLoaded: true, slots: empty() });
    expect(needs.structure).toBe("unsure");
    expect(needs.ready).toBe(true);
  });
});

describe("the bar line", () => {
  const dto: BeatGridDto = { bpm: 150, straight: true, anchor_s: 0, source: "cratemind", downbeat_confidence: 0.3 } as BeatGridDto;
  test("«Σωστό» stores the grid's own bar line: the grid is unchanged, only no longer a guess", () => {
    const grid = buildBeatGrid(dto, 150, null, null)!;
    expect(barLineUncertain(grid)).toBe(true);
    const v = acceptedDownbeat(grid, referenceTime(grid, structure), DURATION);
    expect(v).toBeCloseTo(at(64));
    const after = buildBeatGrid(dto, 150, null, v)!;
    expect(after.kind === "straight" && after.anchor).toBeCloseTo(0);
    expect(barLineUncertain(after)).toBe(false);
    expect(barState(after, true)).toBe("yours");
  });
  test("−1 / +1 beat move the bar line by one beat, as the deck's DOWNBEAT ◀ ▶", () => {
    const grid = buildBeatGrid(dto, 150, null, null)!;
    const ref = referenceTime(grid, structure);
    const later = buildBeatGrid(dto, 150, null, shiftedDownbeat(grid, ref, 1, DURATION))!;
    const earlier = buildBeatGrid(dto, 150, null, shiftedDownbeat(grid, ref, -1, DURATION))!;
    expect(((beatPosition(later, at(65)) % 4) + 4) % 4).toBeCloseTo(0, 5);
    expect(((beatPosition(earlier, at(63)) % 4) + 4) % 4).toBeCloseTo(0, 5);
  });
  test("«Σωστό» never stores a point before the start, even with the first bar past the end", () => {
    const late: BeatGrid = { ...guessed, anchor: 30 };
    expect(acceptedDownbeat(late, 31, 10)).toBeGreaterThanOrEqual(0);
  });
  test("where the first bass falls in the bar, and the downbeat that puts it on the 1", () => {
    expect(bassBeatInBar(guessed, structure)).toBe(1);
    const off = { ...structure, sections: structure.sections.map((s, i) => (i === 1 ? { ...s, start_s: at(66) } : s)) };
    expect(bassBeatInBar(guessed, off)).toBe(3);
    expect(bassDownbeat(guessed, off)).toBeCloseTo(at(66));
    expect(bassBeatInBar(guessed, { ...structure, quality: 0.5 })).toBeNull();
    expect(bassBeatInBar({ ...guessed, estimated: true }, structure)).toBeNull();
  });
});

/** An I/O over plain arrays, with a hook that runs between the writes (another writer). */
function fakeIo(cues: TrackCue[], slots: (number | null)[], between?: (n: number) => void) {
  let nextId = 500, writes = 0;
  const log: string[] = [];
  const io: KeepIo = {
    trackId: () => 7,
    cues: () => cues,
    // As loadCuePadSlots reads them: a saved pad naming a cue the cues no longer hold reads empty.
    slots: () => slots.map(id => (id != null && cues.some(c => c.id === id) ? id : null)),
    createCue: async (input: TrackCueCreate) => {
      between?.(writes++);
      if (input.label === "boom") throw new Error("nope");
      const made = cue(nextId++, input.position_ms);
      made.label = input.label ?? null;
      cues.push(made);
      log.push(`create ${input.kind} ${input.position_ms}`);
      return made;
    },
    deleteCue: async (id: number) => { const i = cues.findIndex(c => c.id === id); if (i >= 0) cues.splice(i, 1); log.push(`delete ${id}`); },
    assign: (slot, id) => { slots[slot] = id; log.push(`assign ${slot} ${id}`); },
  };
  return { io, log, cues, slots };
}

describe("«Κράτα τα cues»", () => {
  test("the store's io reads the cues again on every call: a cue another writer saved meanwhile keeps its pad", async () => {
    const store: TrackCue[] = [];          // the track's cue store, which a deck or the controller also writes to
    const pads = empty();                   // the saved pad layout; a pad naming a cue the cues do not hold reads empty
    let nextId = 500, writes = 0;
    const io = storeKeepIo(7, {
      read: () => store,
      known: [],
      slots: cues => pads.map(id => (id != null && cues.some(c => c.id === id) ? id : null)),
      createCue: async input => {
        if (writes++ === 0) { store.push(cue(9, 1)); pads[5] = 9; }   // another writer takes pad 6 during the first write
        const made = { ...cue(nextId++, input.position_ms), label: input.label ?? null };
        store.push(made);
        return made;
      },
      deleteCue: async id => { store.splice(store.findIndex(c => c.id === id), 1); },
      assign: (slot, id) => { pads[slot] = id; },
    });
    const { kept } = await keepSuggested(io, suggestions);
    expect(kept.map(k => k.slot)).toEqual([4, 6, 7]);
    expect(pads[5]).toBe(9);
    expect(store.filter(c => c.id >= 500)).toHaveLength(3);
  });
  test("without the store the io falls back on the cues at the press and its own writes", async () => {
    const io = storeKeepIo(7, { read: () => null, known: [cue(1, 1000)], slots: () => empty(), createCue: async () => cue(2, 2000), deleteCue: async () => {}, assign: () => {} });
    await io.createCue({ position_ms: 2000, kind: "cue" });
    expect(io.cues().map(c => c.id)).toEqual([1, 2]);
    await io.deleteCue(1);
    expect(io.cues().map(c => c.id)).toEqual([2]);
  });
  test("stores each suggestion as an ordinary cue on its pad, in pad order", async () => {
    const { io, log, slots } = fakeIo([], empty());
    const result = await keepSuggested(io, [...suggestions].reverse());
    expect(result.kept.map(k => k.slot)).toEqual([4, 5, 6, 7]);
    expect(log.filter(l => l.startsWith("create")).every(l => l.startsWith("create cue "))).toBe(true);
    expect(slots.slice(4)).toEqual(result.kept.map(k => k.cue.id));
    expect(result.failed).toBe(0);
  });
  test("never writes over a cue: a pad filled or a cue saved meanwhile is left alone", async () => {
    const cues: TrackCue[] = [];
    const slots = empty();
    const { io, log } = fakeIo(cues, slots, n => {
      if (n === 0) { cues.push(cue(9, 1)); slots[5] = 9; }                                         // another writer takes pad 6
      if (n === 1) cues.push(cue(10, Math.round(suggestions[3].time_s * 1000) + 100));              // and saves a cue at «Τέλος μπάσου»
    });
    const result = await keepSuggested(io, suggestions);
    expect(result.kept.map(k => k.slot)).toEqual([4, 6]);
    expect(slots[5]).toBe(9);
    expect(log.filter(l => l.startsWith("assign")).map(l => l.split(" ")[1])).toEqual(["4", "6"]);
  });
  test("a failed write is counted and the others go on", async () => {
    const { io } = fakeIo([], empty());
    const broken: CueSuggestion[] = suggestions.map((s, i) => (i === 1 ? { ...s, label: "boom" } : s));
    const result = await keepSuggested(io, broken);
    expect(result.failed).toBe(1);
    expect(result.kept).toHaveLength(3);
  });
  test("«Αναίρεση» removes the kept cues and empties only the pads that still hold them", async () => {
    const { io, cues, slots, log } = fakeIo([], empty());
    const { kept } = await keepSuggested(io, suggestions);
    cues.splice(cues.findIndex(c => c.id === kept[0].cue.id), 1);   // one deleted by hand meanwhile
    slots[4] = null;
    slots[5] = 77;                                                  // and pad 6 given another cue (still saved)
    cues.push(cue(77, 1234));
    log.length = 0;
    const undone = await undoKeep(io, kept);
    expect(undone).toEqual({ removed: 3, failed: 0 });
    expect(log.filter(l => l.startsWith("delete"))).toHaveLength(3);
    expect(slots[5]).toBe(77);
    expect(slots[4]).toBeNull();
    expect(slots[6]).toBeNull();                                    // the saved layout itself, not only the filtered read
    expect(slots[7]).toBeNull();
    expect(cues.map(c => c.id)).toEqual([77]);
  });
});

describe("the walk", () => {
  test("an empty list starts over (at -1), as a followed empty list does", () => {
    expect(startSession([]).at).toBe(-1);
    expect(followList(undefined, []).at).toBe(-1);
  });
  test("a removed track leaves every walk with its mark, since its id is given out again", () => {
    let s = startSession([1, 2, 3]);
    s = advance(s, "done");
    prepSessions.set("test:removed", s);
    forgetPrepTracks([1, 9]);
    const after = prepSessions.get("test:removed")!;
    expect(after.ids).toEqual([2, 3]);
    expect(after.marks[1]).toBeUndefined();
    expect(after.ids[after.at]).toBe(2);
    prepSessions.delete("test:removed");
  });
  test("«Επόμενο» and «Παράλειψη» mark the track and go to the next open one, wrapping once", () => {
    let s = startSession([1, 2, 3, 4]);
    s = advance(s, "done");
    expect(s.at).toBe(1);
    s = advance(s, "skipped");
    expect(s.at).toBe(2);
    s = goTo(s, 0);                       // back to a done track: it counts as open again
    expect(s.marks[1]).toBeUndefined();
    s = advance(s, "done");
    expect(s.at).toBe(2);                 // track 2 was skipped, so the next open one is 3
    expect(nextOpen(s, 3)).toBe(2);
    s = advance(advance(s, "done"), "done");
    expect(s.at).toBe(-1);
    expect(progress(s)).toEqual({ done: 3, checked: 0, skipped: 1, total: 4, left: 0 });
  });
  test("the skipped tracks can be opened again; the done ones stay done", () => {
    let s = startSession([1, 2, 3]);
    s = advance(advance(advance(s, "skipped"), "done"), "skipped");
    expect(s.at).toBe(-1);
    s = reopenSkipped(s);
    expect(s.at).toBe(0);
    expect(progress(s)).toEqual({ done: 1, checked: 0, skipped: 0, total: 3, left: 2 });
  });
  test("a track moved on from while something was missing is «checked», never counted as ready, and opens again", () => {
    let s = startSession([1, 2, 3]);
    s = advance(advance(advance(s, "checked"), "done"), "skipped");
    expect(progress(s)).toEqual({ done: 1, checked: 1, skipped: 1, total: 3, left: 0 });
    expect(prepEndCounts(progress(s))).toBe("Έτοιμα 1, ελέγχθηκαν χωρίς να είναι έτοιμα 1, παραλείφθηκαν 1.");
    expect(prepEndCounts({ done: 2, checked: 0, skipped: 0 })).toBe("Έτοιμα 2, παραλείφθηκαν 0.");
    s = reopenSkipped(s);
    expect(s.at).toBe(0);
    expect(s.marks).toEqual({ 2: "done" });
  });
  test("«Επόμενο» marks done only when nothing is missing (the page passes needs.ready)", () => {
    const page = readFileSync(new URL("../src/pages/Prep.tsx", import.meta.url), "utf8");
    expect(page).toContain('advance(session, ready ? "done" : "checked")');
    expect(page).toContain("next: () => onNext(needs.ready)");
    expect(page).not.toContain('advance(session, "done")');
  });
  test("a new list for the same source keeps the marks and the current track that are still in it", () => {
    let s = startSession([1, 2, 3, 4]);
    s = advance(advance(s, "done"), "skipped");
    expect(s.at).toBe(2);
    const next = followList(s, [4, 3, 2]);
    expect(next.ids[next.at]).toBe(3);
    expect(next.marks).toEqual({ 2: "skipped" });
    expect(followList(undefined, [5]).at).toBe(0);
    expect(followList(s, []).at).toBe(-1);
  });
});

describe("the keys", () => {
  const key = (code: string, extra: Record<string, unknown> = {}) => prepKeyAction({ code, ...extra });
  test("one key per action, by physical key", () => {
    expect(key("KeyD")).toBe("accept");
    expect(key("BracketLeft")).toBe("earlier");
    expect(key("BracketRight")).toBe("later");
    expect(key("KeyM")).toBe("bass");
    expect(key("KeyK")).toBe("keep");
    expect(key("Enter")).toBe("next");
    expect(key("KeyP")).toBe("skip");
    expect(key("KeyA")).toBe("deckA");
    expect(key("KeyB")).toBe("deckB");
    expect(Object.keys(PREP_KEYS).sort()).toEqual(["accept", "bass", "deckA", "deckB", "earlier", "keep", "later", "next", "skip"]);
  });
  test("never a modifier, a repeat, or Enter on a focused button or link", () => {
    for (const mod of ["shiftKey", "ctrlKey", "metaKey", "altKey", "repeat"]) expect(key("KeyD", { [mod]: true })).toBeNull();
    expect(key("Enter", { targetTag: "BUTTON" })).toBeNull();
    expect(key("Enter", { targetTag: "A" })).toBeNull();
    expect(key("KeyK", { targetTag: "BUTTON" })).toBe("keep");
  });
  test("leaves the deck keys alone (Space, the arrows, the pads 1–8, I, O, C)", () => {
    for (const code of ["Space", "ArrowLeft", "ArrowRight", "Digit1", "Digit8", "Numpad5", "KeyI", "KeyO", "KeyC"]) expect(key(code)).toBeNull();
  });
});

describe("the page writes only through the decks' stores", () => {
  const page = readFileSync(new URL("../src/pages/Prep.tsx", import.meta.url), "utf8");
  const dialog = readFileSync(new URL("../src/components/PrepDialog.tsx", import.meta.url), "utf8");
  test("no direct cue or downbeat request: the stores announce the change to the decks", () => {
    for (const call of ["api.createTrackCue", "api.deleteTrackCue", "api.updateTrackCue", "api.setTrackDownbeat", "api.deleteTrackDownbeat"]) {
      expect(page).not.toContain(call);
      expect(dialog).not.toContain(call);
    }
    expect(page).toContain("useTrackCues(id)");
    expect(page).toContain("useDownbeat(id)");
    expect(page).toContain("useCuePadLayout(id");
  });
  test("a deck is loaded paused and audition uses the chosen deck's transport command", () => {
    expect(page).toContain("play: false");
    expect(page).not.toMatch(/play: true|playRouted|\.play\(/);
    expect(page).toContain('transport?.trackId !== id');
    expect(page).toContain('new CustomEvent<DeckCommand>("cratemind:deck", { detail: { deck, cmd: "toggle", value: 0 } })');
    expect(page).toContain("onToggleDeck={toggleDeck}");
  });
});

describe("the ways in", () => {
  const track = (id: number) => ({ id, file_name: `t${id}.mp3`, absolute_path: `/fixture/t${id}.mp3`, extension: ".mp3", artist: "A", title: `T${id}`, play_count: 0, missing: false }) as Track;
  const context = (over: Partial<TrackMenuContext> = {}): TrackMenuContext => ({
    profile: "dj", deckPlaying: { A: false, B: false }, mixRunning: false, sets: [], ownSetId: null,
    addToSet: () => {}, newSet: () => {}, copy: () => {}, ...over,
  });
  const labelsOf = (entries: MenuEntry[]) => entries.map(e => ("label" in e ? e.label : "—"));
  test("the selection menu offers it only where the place passes it, for the whole selection", () => {
    const picked = [track(3), track(1)];
    expect(labelsOf(selectionMenuEntries(picked, context()))).not.toContain("Γρήγορη προετοιμασία…");
    const got: number[][] = [];
    const entry = selectionMenuEntries(picked, context({ prep: list => got.push(list.map(t => t.id)) })).find(e => "label" in e && e.label === "Γρήγορη προετοιμασία…");
    (entry as Extract<MenuEntry, { type: "item" }>).onSelect();
    expect(got).toEqual([[3, 1]]);
  });
  test("the set menu offers it only where the place passes it", () => {
    const base = { exportAs: () => {}, duplicate: () => {}, rename: () => {}, remove: () => {} };
    expect(labelsOf(setMenuEntries(base))).not.toContain("Γρήγορη προετοιμασία…");
    expect(labelsOf(setMenuEntries({ ...base, prep: () => {} }))).toContain("Γρήγορη προετοιμασία…");
  });
  test("Set Builder and the Library pass it in the DJ profile only; the route is hidden in therapy", () => {
    const sets = readFileSync(new URL("../src/pages/SetBuilder.tsx", import.meta.url), "utf8");
    const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
    expect(sets).toContain('prep: libraryProfile === "dj" && setId !== null');
    expect(library).toContain("prep: isDj ?");
    expect(THERAPY_HIDDEN_ROUTES).toContain("/prep");
  });
});
