import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { barLineUncertain, beatPosition, buildBeatGrid, type BeatGrid } from "../src/lib/beatGrid";
import {
  acceptedDownbeat, advance, barState, bassBeatInBar, bassDownbeat, followList, goTo, keepSuggested, nextOpen, parsePrepSource,
  prepHref, prepKeyAction, prepNeeds, PREP_DEFAULT_QUERY, PREP_KEYS, progress, referenceTime, reopenSkipped, shiftedDownbeat,
  startSession, undoKeep, type KeepIo,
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
    slots: () => slots,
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
    expect(slots[6]).toBeNull();
    expect(slots[7]).toBeNull();
    expect(cues.map(c => c.id)).toEqual([77]);
  });
});

describe("the walk", () => {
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
    expect(progress(s)).toEqual({ done: 3, skipped: 1, total: 4, left: 0 });
  });
  test("the skipped tracks can be opened again; the done ones stay done", () => {
    let s = startSession([1, 2, 3]);
    s = advance(advance(advance(s, "skipped"), "done"), "skipped");
    expect(s.at).toBe(-1);
    s = reopenSkipped(s);
    expect(s.at).toBe(0);
    expect(progress(s)).toEqual({ done: 1, skipped: 0, total: 3, left: 2 });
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
  test("no direct cue or downbeat request: the stores announce the change to the decks", () => {
    for (const call of ["api.createTrackCue", "api.deleteTrackCue", "api.updateTrackCue", "api.setTrackDownbeat", "api.deleteTrackDownbeat"]) {
      expect(page).not.toContain(call);
    }
    expect(page).toContain("useTrackCues(id)");
    expect(page).toContain("useDownbeat(id)");
    expect(page).toContain("useCuePadLayout(id");
  });
  test("a deck is loaded paused, never played", () => {
    expect(page).toContain("play: false");
    expect(page).not.toMatch(/play: true|playRouted|\.play\(/);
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
