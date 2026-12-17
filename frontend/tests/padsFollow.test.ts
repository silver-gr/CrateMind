import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { StretchDeck } from "../src/lib/audio/stretchDeck";
import { beatPosition, shiftByBeats, snapToBar, timeAfterBars, type BeatGrid } from "../src/lib/beatGrid";
import { saveCuePadSlots } from "../src/lib/cuePads";
import { registerDeckTransport, setTransportOwner } from "../src/lib/mix/deckTransport";
import { dispatchMix, getMixSession } from "../src/lib/mix/mixSession";
import { cuePadsFollowOf, ghostsFor } from "../src/lib/partCues";
import { DEFAULT_PREFS, getPref, resetPrefs, setPref } from "../src/lib/prefs";
import { createPreTriggerStore } from "../src/lib/preTriggerStore";
import {
  CUE_POINT_IDS, DEFAULT_CUE_RULES, DROP_LABEL, cueSuggestions, deckCueCandidates, ghostPads, nextDeckCues, sectionKinds, structureDuration,
  type CueRules, type CueSuggestion, type StructureSection, type TrackStructure,
} from "../src/lib/trackStructure";
import type { TrackCue } from "../src/lib/types";

// The static algorithm at 9ac1ed13, kept here as a regression oracle for prep and Phrase Finder.
const STRUCTURE_SURE = 0.8;
const LONG_BREAK_BEATS = 32; // a break here is 8 bars or more: shorter gaps (old rows keep 2-bar pauses as sections) neither count nor block
const LEAD_IN_BEATS = 32;
const CLOSING_BEATS = 16;
const MOST_BREAKS = 3;
const PRE_DROP_BARS = 8;
const BEAT_EPS = 1e-6;

const FROZEN_DEFAULTS: CueRules = { off: new Set(), preDropBars: PRE_DROP_BARS };

function frozenCueSuggestions(structure: Pick<TrackStructure, "quality" | "sections" | "anchors">, grid: BeatGrid | null, duration: number, rules: CueRules = FROZEN_DEFAULTS): CueSuggestion[] {
  const { sections, anchors } = structure;
  if (!grid || grid.estimated || structure.quality < STRUCTURE_SURE) return [];
  const kinds = sectionKinds(sections);
  const first = kinds.indexOf("main");
  const outro = kinds.indexOf("outro");
  if (first < 1 || outro < 0) return [];
  const half = (duration > 0 ? duration : structureDuration(sections)) / 2;
  const beats = (from: number, to: number) => sections.slice(from, to).reduce((n, s) => n + s.beats, 0);
  const apart = (a: number, b: number) => Math.abs(beatPosition(grid, a) - beatPosition(grid, b));
  const cleanStep = (t: number) => anchors.some(a => apart(a, t) <= 1 + BEAT_EPS);
  const firstS = sections[first].start_s;
  const lastS = sections[outro].start_s;
  if (beats(0, first) < LEAD_IN_BEATS || firstS > half || !cleanStep(firstS)) return [];
  if (beats(outro, sections.length) < CLOSING_BEATS || lastS < half) return [];
  const breaks = sections.map((_, i) => i).filter(i => kinds[i] === "break" && sections[i].beats >= LONG_BREAK_BEATS);
  if (breaks.length > MOST_BREAKS) return [];
  const longest = breaks.reduce<number | null>((best, i) => (best == null || sections[i].beats > sections[best].beats ? i : best), null);
  const returnIdx = longest == null ? -1 : kinds.indexOf("main", longest);
  if (longest != null && returnIdx < 0) return [];   // a break with no main part after it
  const returnS = returnIdx < 0 ? null : sections[returnIdx].start_s;
  if (returnS != null && !cleanStep(returnS)) return [];

  const sources = [firstS, lastS, ...(longest == null || returnS == null ? [] : [sections[longest].start_s, returnS])];
  const bar = (t: number) => snapToBar(grid, t, "nearest");
  if (sources.some(t => apart(t, bar(t)) > 1 + BEAT_EPS)) return [];
  const at = (slot: number, label: string, time_s: number, source_s: number): CueSuggestion =>
    ({ slot, label, time_s, source_s, beat_s: shiftByBeats(grid, time_s, 1) });
  const out = [at(4, "Πρώτο μπάσο", bar(firstS), firstS)];
  if (longest != null && returnS != null) {
    const breakS = bar(sections[longest].start_s);
    const n = rules.preDropBars;
    out.push(at(5, "Break", breakS, sections[longest].start_s));
    if (n > 0) {
      const preDropS = timeAfterBars(grid, bar(returnS), -n);
      if (preDropS > breakS + BEAT_EPS) out.push(at(6, "Πριν το drop", preDropS, preDropS));
    } else {
      const dropS = bar(returnS);
      if (dropS > breakS + BEAT_EPS) out.push(at(6, DROP_LABEL, dropS, returnS));
    }
  }
  out.push(at(7, "Τέλος μπάσου", bar(lastS), lastS));
  return out.filter(s => !rules.off.has(CUE_POINT_IDS[s.slot - 4]));
}

const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
const duration = 256;
const sec = (start_s: number, beats: number, bass: boolean, level = 0.5): StructureSection => ({ start_s, beats, bass, level });
const build = (start_s: number, beats: number): StructureSection => ({ ...sec(start_s, beats, true, 0.6), kind: "buildup" });
const sections = [
  sec(0, 16, false), build(8, 48), sec(32, 64, true), sec(64, 64, false), sec(96, 64, true),
  sec(128, 16, false), sec(136, 48, true), sec(160, 96, false), sec(208, 64, true), sec(240, 32, false),
];
const structure: TrackStructure = { track_id: 1, version: 5, quality: 0.9, sections, anchors: [32, 96, 136, 208], phrases: [] };
const noEnds = { ...structure, sections: sections.slice(2, -1) };
const shortLeadIn = { ...structure, sections: [...sections.slice(0, 2), sec(32, 96, true), sec(80, 32, false), ...sections.slice(4)] };
const empty = Array<null>(8).fill(null);
const rulesAt = (preDropBars: CueRules["preDropBars"], off: CueRules["off"] = new Set()): CueRules => ({ preDropBars, off });
const moving = (from: number, s = structure, rules = DEFAULT_CUE_RULES, g: BeatGrid | null = grid) =>
  cueSuggestions(s, g, duration, rules, from).filter(point => point.slot === 5 || point.slot === 6);
const destinations = (points: CueSuggestion[]) => points.map(p => [p.slot, p.time_s]);

describe("mix points following the deck", () => {
  test.each([
    [0, [[5, 64], [6, 16]]],
    [16, [[5, 64], [6, 80]]],
    [66, [[5, 160], [6, 80]]],
    [85, [[5, 160], [6, 192]]],
    [210, []],
  ] as const)("position %d selects only the next break and entry ahead", (from, expected) => {
    expect(destinations(moving(from))).toEqual(expected);
    expect(cueSuggestions(structure, grid, duration, DEFAULT_CUE_RULES, from).filter(p => p.slot === 4 || p.slot === 7))
      .toEqual(frozenCueSuggestions(structure, grid, duration).filter(p => p.slot === 4 || p.slot === 7));
  });

  test("a point exactly one beat ahead has already advanced", () => {
    expect(destinations(moving(15.499))).toEqual([[5, 64], [6, 16]]);
    expect(destinations(moving(15.5))).toEqual([[5, 64], [6, 80]]);
    expect(destinations(moving(63.499))).toEqual([[5, 64], [6, 80]]);
    expect(destinations(moving(63.5))).toEqual([[5, 160], [6, 80]]);
  });

  test("the memo keys stay the same between point crossings", () => {
    const candidates = deckCueCandidates(structure, grid, duration, DEFAULT_CUE_RULES)!;
    const [exit, entry] = nextDeckCues(candidates, grid, 0);
    const [sameExit, sameEntry] = nextDeckCues(candidates, grid, 15);
    expect(sameExit).toBe(exit);
    expect(sameEntry).toBe(entry);
    const [stillSameExit, nextEntry] = nextDeckCues(candidates, grid, 16);
    expect(stillSameExit).toBe(exit);
    expect(nextEntry?.time_s).toBe(80);
  });

  test("a lead-in of exactly N bars skips that drop, including after a prior main part", () => {
    expect(destinations(moving(34, shortLeadIn))).toEqual([[5, 80], [6, 192]]);
    expect(destinations(moving(34, shortLeadIn, rulesAt(4)))).toEqual([[5, 80], [6, 88]]);
    expect(destinations(moving(34, structure, rulesAt(16)))).toEqual([[5, 64], [6, 176]]);
  });

  test("the lead-in counts from the first non-main part through a build-up", () => {
    const mixed = { ...structure, sections: [...sections.slice(0, 3), sec(64, 40, false), build(84, 24), ...sections.slice(4)] };
    expect(destinations(moving(34, mixed))).toEqual([[5, 64], [6, 80]]);
  });

  test("N = 0 sits on the drop bar and skips a short stop's return", () => {
    const late = { ...structure, sections: sections.map(s => s.start_s === 208 ? { ...s, start_s: 208.5 } : s) };
    expect(moving(120, late, rulesAt(0))).toEqual([
      { slot: 5, label: "Break", time_s: 160, source_s: 160, beat_s: 0.5 },
      { slot: 6, label: DROP_LABEL, time_s: 208, source_s: 208.5, beat_s: 0.5 },
    ]);
  });

  test("a break must be near its bar and a drop needs its own bar and clean step", () => {
    const offBar = { ...structure, anchors: [32, 97, 136, 208], sections: sections.map(s =>
      s.start_s === 64 || s.start_s === 96 ? { ...s, start_s: s.start_s + 1 } : s) };
    expect(destinations(moving(34, offBar))).toEqual([[5, 160], [6, 192]]);
    const fade = { ...structure, anchors: [32, 136, 208] };
    expect(destinations(moving(34, fade))).toEqual([[5, 64], [6, 192]]);
    const lateBreak = { ...structure, sections: sections.map(s => s.start_s === 64 ? { ...s, start_s: 64.5 } : s) };
    expect(moving(34, lateBreak)[0]).toEqual({ slot: 5, label: "Break", time_s: 64, source_s: 64.5, beat_s: 0.5 });
  });

  test("the moving points can pass when the whole-track gates fail and still need a real grid and sure structure", () => {
    expect(cueSuggestions(noEnds, grid, duration)).toEqual([]);
    expect(destinations(cueSuggestions(noEnds, grid, duration, DEFAULT_CUE_RULES, 34))).toEqual([[5, 64], [6, 80]]);
    expect(moving(34, { ...noEnds, quality: 0.79 })).toEqual([]);
    expect(moving(34, noEnds, DEFAULT_CUE_RULES, null)).toEqual([]);
    expect(moving(34, noEnds, DEFAULT_CUE_RULES, { ...grid, estimated: true })).toEqual([]);
  });

  test("switching off a point removes only its slot", () => {
    const points = cueSuggestions(structure, grid, duration, DEFAULT_CUE_RULES, 34);
    CUE_POINT_IDS.forEach((id, i) => {
      expect(cueSuggestions(structure, grid, duration, rulesAt(8, new Set([id])), 34)).toEqual(points.filter(p => p.slot !== i + 4));
    });
  });
});

const cue = (id: number, seconds: number): TrackCue => ({
  id, track_id: structure.track_id, position_ms: seconds * 1000, kind: "cue", label: null, created_at: "", updated_at: "",
});

describe("moving suggestions on prepped pads", () => {
  const points = cueSuggestions(structure, grid, duration, DEFAULT_CUE_RULES, 34);
  const [first, nextBreak, nextEntry, last] = points;
  const high = [5, 6, 7, 8];
  const saved = Array.from({ length: 8 }, (_, i) => cue(i + 1, i + 1));

  test("pads 5–8 saved: move only 6 and 7, with the break taking the first free slot", () => {
    const slots = [null, null, null, null, ...high];
    const expected = [{ ...nextBreak, slot: 0 }, { ...nextEntry, slot: 1 }, null, null, null, null, null, null];
    expect(ghostPads([...points].reverse(), slots, saved.slice(4), true)).toEqual(expected);
    expect(ghostsFor("mix", structure, grid, duration, DEFAULT_CUE_RULES, slots, saved.slice(4), 8, 34)).toEqual(expected);
    expect(ghostPads(points, slots, saved.slice(4))).toEqual(empty);
  });

  test("a stale id is free and a saved cue or another suggestion takes its slot first", () => {
    const slots = [1, 99, null, 4, ...high];
    expect(ghostPads(points, slots, saved, true)).toEqual([null, { ...nextBreak, slot: 1 }, { ...nextEntry, slot: 2 }, null, null, null, null, null]);
    const existing = { ...first, slot: 1 };
    expect(ghostPads([...points, existing], slots, saved, true)).toEqual([null, existing, { ...nextBreak, slot: 2 }, null, null, null, null, null]);
    expect(ghostPads(points, [1, 2, 3, 4, ...high], saved, true)).toEqual(empty);
  });

  test("a saved cue within a beat hides the point instead of moving it", () => {
    const slots = [null, null, 1, null, null, 6, 7, null];
    const existing = [cue(1, nextBreak.time_s + 0.5), cue(6, 6), cue(7, 7)];
    expect(ghostPads(points, slots, existing, true)).toEqual([{ ...nextEntry, slot: 0 }, null, null, null, first, null, null, last]);
    expect(ghostPads(points, empty, [cue(1, nextBreak.time_s + 0.5)], true)[5]).toBeNull();
  });

  test("parts mode ignores the position", () => {
    const parts = (from?: number) => ghostsFor("parts", structure, grid, duration, DEFAULT_CUE_RULES, [1, null, null, null, ...high], saved, 4, from);
    expect(parts(0)).toEqual(parts());
    expect(parts(210)).toEqual(parts());
  });
});

describe("queuePad's press-time destination", () => {
  // These read the mix session and the decks' owners, which another file can leave behind: the files run in the file
  // system's order, which differs between machines (2026-12-17: CI failed here, this Mac passed). Start from neither.
  beforeEach(() => {
    if (getMixSession().status !== "idle") { dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" }); }
    setTransportOwner("A", null);
    setTransportOwner("B", null);
  });
  afterEach(resetPrefs);

  test("the queued ghost uses the engine's position at landing time and keeps that target", () => {
    setPref("preTrigger", true);
    setPref("quantize", false);
    const cues = [cue(6, 6)];
    const slots = [null, null, null, null, null, 6, null, null];
    const storage = new Map<string, string>();
    const padStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } };
    saveCuePadSlots(padStorage, structure.track_id, slots);
    let position = 55;
    const engine = Object.assign(new EventTarget(), {
      loop: null,
      landsAt: () => 10,
      positionAt: (at: number) => { expect(at).toBe(10); return position; },
    }) as unknown as StretchDeck;
    const off = registerDeckTransport("A", () => ({
      trackId: structure.track_id, engine, media: engine, onEngine: true, ready: true, playing: true, rate: 1,
      position: () => 0, duration, grid, cues, bpm: 120, trackBpm: 120, play: () => {}, pause: () => {}, seekTo: () => {},
    }));
    const store = createPreTriggerStore({ timers: { set: () => 0, clear: () => {} }, toast: () => {}, structureOf: () => structure, padStorage });
    const items = () => store.getPreTrigger("A").items;
    const screen = () => ghostsFor("mix", structure, grid, duration, DEFAULT_CUE_RULES, slots, cues, 8, position);
    try {
      expect(store.queuePad("A", 0)).toBe(true);
      expect(items()[0]).toMatchObject({ pad: 0, target: screen()[0]?.time_s, label: "Break 1:04" });
      position = 70;
      expect(store.queuePad("A", 0)).toBe(true);
      expect(items().map(i => i.target)).toEqual([64, screen()[0]?.time_s]);
      expect(items()[1]).toMatchObject({ pad: 0, target: 160, label: "Break 2:40" });
      store.cancelAll("A");
      position = 200;
      expect(store.queuePad("A", 6)).toBe(false);
      setPref("cuePadsFollow", "longest");
      expect(store.queuePad("A", 0)).toBe(false);
      expect(store.queuePad("A", 6)).toBe(true);
      const old = frozenCueSuggestions(structure, grid, duration).find(p => p.slot === 6);
      expect(items()[0]).toMatchObject({ pad: 6, target: old?.time_s, label: "Πριν το drop 3:12" });
    } finally {
      store.cancelAll("A");
      off();
    }
  });

  test("the preference defaults to deck and accepts only longest as an override", () => {
    expect(DEFAULT_PREFS.cuePadsFollow).toBe("deck");
    setPref("cuePadsFollow", "longest");
    expect(getPref("cuePadsFollow")).toBe("longest");
    expect(["longest", "deck", "old", null, undefined].map(cuePadsFollowOf)).toEqual(["longest", "deck", "deck", "deck", "deck"]);
  });
});

describe("static cue compatibility", () => {
  // The straight grid and cue vectors in trackStructure.test.ts, including all of its whole-track refusals.
  const oldGrid: BeatGrid = { kind: "straight", anchor: 0.2, period: 0.4, estimated: false, overridden: false, source: "cratemind" };
  const track = [sec(0.2, 128, false, 0.3), sec(51.4, 256, true, 1), sec(153.8, 64, false, 0.4), sec(179.4, 256, true, 0.95), sec(281.8, 64, false, 0.2)];
  const old = (sections = track, anchors = [51.4, 179.4], quality = 0.9) => ({ quality, sections, anchors });
  const built = old([sec(0.2, 64, false), build(25.8, 64), track[1], track[2], build(179.4, 32), sec(192.2, 224, true), track[4]], [51.4, 192.2]);
  const compare = (s: Parameters<typeof cueSuggestions>[0], g: BeatGrid | null, seconds: number) => {
    expect(JSON.stringify(cueSuggestions(s, g, seconds))).toBe(JSON.stringify(frozenCueSuggestions(s, g, seconds)));
    for (const n of [0, 4, 8, 16] as const) {
      for (const off of [[], ...CUE_POINT_IDS.map(id => [id]), CUE_POINT_IDS]) {
        const rules = rulesAt(n, new Set(off));
        expect(JSON.stringify(cueSuggestions(s, g, seconds, rules))).toBe(JSON.stringify(frozenCueSuggestions(s, g, seconds, rules)));
      }
    }
  };

  test("matches the frozen static function on the existing trackStructure vectors", () => {
    const paused = old([track[0], sec(51.4, 120, true), sec(99.4, 8, false), sec(102.6, 128, true), ...track.slice(2)], [51.4, 102.6, 179.4]);
    const flat = old([track[0], sec(51.4, 280, true), sec(163.4, 16, false), sec(169.8, 280, true), track[4]], [51.4, 169.8]);
    const two = old([track[0], sec(51.4, 128, true), sec(102.6, 32, false), sec(115.4, 96, true), ...track.slice(2)], [51.4, 115.4, 179.4]);
    const eight = old([...track.slice(0, 2), sec(153.8, 32, false), sec(166.6, 288, true), track[4]], [51.4, 166.6]);
    const shifted = (seconds: number) => old(track.map((s, i) => i === 2 ? { ...s, start_s: seconds } : s));
    const shortIntro = old([sec(0.2, 16, false), sec(6.6, 368, true), ...track.slice(2)], [6.6, 179.4]);
    const many = [track[0], ...[0, 1, 2, 3].flatMap(i => [sec(51.4 + i * 51.2, 96, true), sec(89.8 + i * 51.2, 32, false)]), sec(256.2, 64, true), track[4]];
    const tail = old([...track.slice(0, 3), build(179.4, 32), sec(192.2, 64, false)], [51.4]);
    for (const s of [old(), built, paused, flat, two, eight, shifted(154.2), shifted(154.6), old(track, undefined, 0.79),
      old(track, [179.4]), old(track, [51.4]), shortIntro, old(track.slice(1)), old(track.slice(0, 4)),
      old([...track.slice(0, 4), sec(281.8, 8, false)]), old(many, [51.4, 102.6, 153.8, 205, 256.2])]) compare(s, oldGrid, 307.4);
    for (const seconds of [0, 90, 900]) compare(old(), oldGrid, seconds);
    compare(tail, oldGrid, 230);
    compare(old(), null, 307.4);
    compare(old(), { ...oldGrid, estimated: true }, 307.4);
  });

  test("matches the frozen function on the new hand-built tracks", () => {
    for (const s of [structure, shortLeadIn, noEnds]) compare(s, grid, duration);
  });
});
