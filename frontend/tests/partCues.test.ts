// «Τι προτείνουν τα pads» › «Μέρη του track» (djay Pro 6's Magic Cue Points): which parts win the empty pads, in what order,
// what a saved cue blocks, «Σημεία μίξης» left exactly as before, and a queued pad press in each mode.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { BeatGrid } from "../src/lib/beatGrid";
import { saveCuePadSlots } from "../src/lib/cuePads";
import { registerDeckTransport, setTransportOwner } from "../src/lib/mix/deckTransport";
import { dispatchMix, getMixSession } from "../src/lib/mix/mixSession";
import { cuePartCountOf, cueSuggestModeOf, ghostsFor, partCueSuggestions } from "../src/lib/partCues";
import { phraseBlocks } from "../src/lib/phraseBlocks";
import { resetPrefs, setPref } from "../src/lib/prefs";
import { createPreTriggerStore } from "../src/lib/preTriggerStore";
import { DEFAULT_CUE_RULES, cueSuggestions, ghostPads, type StructureSection, type TrackStructure } from "../src/lib/trackStructure";
import type { TrackCue } from "../src/lib/types";
import { DURATION_193, GRID_193, STRUCTURE_193 } from "./phraseFixture193";
import { Ctx, Node, decoded, installLocation, settle, setup, teardown } from "./stretchDeckFakes";

const EMPTY = [null, null, null, null, null, null, null, null];
const cue = (id: number, ms: number): TrackCue => ({ id, track_id: 1, position_ms: ms, kind: "cue", label: null, created_at: "", updated_at: "" });
const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const shown = (ghosts: ReturnType<typeof partCueSuggestions>) => ghosts.map(g => g && `${g.label} ${clock(g.time_s)}`);

describe("the 193 BPM track", () => {
  const pb = phraseBlocks(STRUCTURE_193, GRID_193, DURATION_193);
  test("with no cues, pads 1–8 suggest its parts by tier, in time order", () => {
    expect(shown(partCueSuggestions(pb, EMPTY, []))).toEqual([
      // The returns after 4-bar stops (0:59.7, 5:18.3) are «Groove» (no drop), so two breaks take their pads.
      "Εισαγωγή 0:00.0", "Κύριο μέρος 0:19.9", "Break 0:54.7", "Break 2:46.6", "Drop 3:19.0", "Break 4:38.5", "Drop 4:48.5", "Κλείσιμο 6:57.8",
    ]);
  });
  test("each suggestion names its pad, its part's kind and its start, a beat long", () => {
    const ghosts = partCueSuggestions(pb, EMPTY, []);
    ghosts.forEach((g, pad) => {
      expect(g?.slot).toBe(pad);
      expect(g?.source_s).toBe(g!.time_s);
      expect(g?.beat_s).toBeCloseTo(60 / 193, 9);
    });
    expect(ghosts.map(g => g?.kind)).toEqual(["intro", "main", "break", "break", "drop", "break", "drop", "outro"]);
  });
});

// Twelve parts on a 150 BPM grid (a bar is 1.6 s): intro, main, break, drop, break, build-up, drop, the longest break, drop,
// a short break, a groove (a 4-bar stop is no drop), closing.
const BAR = 1.6;
const grid150: BeatGrid = { kind: "straight", anchor: 0, period: 0.4, estimated: false, overridden: false, source: "cratemind" };
const LAYOUT: [number, boolean, string?][] = [[16, false], [32, true], [8, false], [32, true], [16, false], [8, true, "buildup"], [32, true], [24, false], [16, true], [4, false], [16, true], [16, false]];
const SECTIONS: StructureSection[] = [];
LAYOUT.reduce((bar, [bars, bass, kind]) => { SECTIONS.push({ start_s: bar * BAR, beats: bars * 4, bass, level: bass ? 0.8 : 0.3, ...(kind ? { kind } : {}) }); return bar + bars; }, 0);
const STRUCTURE12: TrackStructure = { track_id: 12, version: 4, quality: 0.9, sections: SECTIONS, anchors: [], phrases: [] };
const DUR12 = 220 * BAR;
const pb12 = phraseBlocks(STRUCTURE12, grid150, DUR12)!;
const partAt = (time_s: number) => pb12.parts.findIndex(p => Math.abs(p.start_s - time_s) < 1e-6);
const indexes = (ghosts: ReturnType<typeof partCueSuggestions>) => ghosts.filter(g => g).map(g => partAt(g!.time_s));

describe("tiers", () => {
  test("the track has twelve parts, three of them «Drop», the return after a 4-bar stop «Groove»", () => {
    expect(pb12.parts.map(p => p.name)).toEqual(["Εισαγωγή", "Κύριο μέρος", "Break", "Drop", "Break", "Build-up", "Drop", "Break", "Drop", "Break", "Groove", "Κλείσιμο"]);
  });
  test("part counts select the edges, then first bass and longest break, respecting saved cues", () => {
    expect(indexes(partCueSuggestions(pb12, EMPTY, [], 2))).toEqual([0, 11]);
    expect(indexes(partCueSuggestions(pb12, EMPTY, [], 4))).toEqual([0, 1, 7, 11]);
    expect(indexes(partCueSuggestions(pb12, [1, ...EMPTY.slice(1)], [cue(1, 0)], 2))).toEqual([11]);
    expect(indexes(ghostsFor("parts", STRUCTURE12, grid150, DUR12, DEFAULT_CUE_RULES, EMPTY, [], 4))).toEqual([0, 1, 7, 11]);
    expect(["2", "4", "8", "1", null, undefined].map(cuePartCountOf)).toEqual([2, 4, 8, 8, 8, 8]);
  });
  test("eight pads: the start, the first bass, the closing, every drop, then the breaks, longer first", () => {
    expect(indexes(partCueSuggestions(pb12, EMPTY, []))).toEqual([0, 1, 3, 4, 6, 7, 8, 11]);
  });
  test("three free pads: the start, the first bass and the closing; ties go to the earlier part", () => {
    const cues = [cue(1, 300_000), cue(2, 301_000), cue(3, 302_000), cue(4, 303_000), cue(5, 304_000)];
    const ghosts = partCueSuggestions(pb12, [1, 2, null, 3, null, 4, 5, null], cues);
    expect(ghosts.map(g => g && partAt(g.time_s))).toEqual([null, null, 0, null, 1, null, null, 11]);
    expect(indexes(partCueSuggestions(pb12, [1, 2, 3, null, null, null, null, 4], cues.slice(0, 4)))).toEqual([0, 1, 3, 11]);
  });
  test("with every drop placed, the breaks follow, longer first, then the build-up, then the groove", () => {
    const ten = [...EMPTY, null, null];
    expect(indexes(partCueSuggestions(pb12, ten, []))).toEqual([0, 1, 2, 3, 4, 6, 7, 8, 9, 11]);
    const eleven = [...ten, null];
    expect(indexes(partCueSuggestions(pb12, eleven, []))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11]);
    expect(indexes(partCueSuggestions(pb12, [...eleven, null], []))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});

describe("the pads and the saved cues", () => {
  const pb = phraseBlocks(STRUCTURE_193, GRID_193, DURATION_193);
  test("a pad with a cue is skipped; the rest keep time order on the free pads", () => {
    const ghosts = partCueSuggestions(pb, [7, null, null, null, null, null, null, null], [cue(7, 400_000)]);
    expect(ghosts[0]).toBeNull();
    expect(ghosts.filter(g => g)).toHaveLength(7);
    expect(ghosts.map(g => g?.slot ?? null)).toEqual([null, 1, 2, 3, 4, 5, 6, 7]);
    const times = ghosts.filter(g => g).map(g => g!.time_s);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });
  test("a stale slot id counts as free", () => {
    expect(partCueSuggestions(pb, [99, null, null, null, null, null, null, null], [])[0]?.label).toBe("Εισαγωγή");
  });
  test("a part with a saved cue within a beat of its start is left out, on a pad or not", () => {
    const main = 64 * 60 / 193;
    const ghosts = partCueSuggestions(pb, EMPTY, [cue(50, Math.round((main + 0.2) * 1000))]);
    expect(ghosts.some(g => g?.label === "Κύριο μέρος")).toBe(false);
    expect(ghosts.filter(g => g)).toHaveLength(8);
    const far = partCueSuggestions(pb, EMPTY, [cue(50, Math.round((main + 0.4) * 1000))]);
    expect(far.some(g => g?.label === "Κύριο μέρος")).toBe(true);
  });
  test("never more than the free pads", () => {
    expect(partCueSuggestions(pb, [1, 2, 3, 4, 5, 6, null, null], [1, 2, 3, 4, 5, 6].map(id => cue(id, 420_000 + id))).filter(g => g)).toHaveLength(2);
    expect(partCueSuggestions(pb, [1, 2, 3, 4, 5, 6, 7, 8], [1, 2, 3, 4, 5, 6, 7, 8].map(id => cue(id, 420_000 + id))).filter(g => g)).toHaveLength(0);
  });
  test("none without blocks or with an unsure structure", () => {
    expect(partCueSuggestions(null, EMPTY, []).every(g => g === null)).toBe(true);
    const unsure = phraseBlocks({ ...STRUCTURE_193, quality: 0.5 }, GRID_193, DURATION_193);
    expect(unsure?.unsure).toBe(true);
    expect(partCueSuggestions(unsure, EMPTY, []).every(g => g === null)).toBe(true);
    expect(partCueSuggestions(phraseBlocks(STRUCTURE_193, { ...GRID_193, estimated: true }, DURATION_193), EMPTY, []).every(g => g === null)).toBe(true);
  });
});

describe("the two modes", () => {
  test("«Σημεία μίξης» is the mix suggestions exactly as before", () => {
    for (const [structure, grid, dur] of [[STRUCTURE_193, GRID_193, DURATION_193], [STRUCTURE12, grid150, DUR12]] as const) {
      for (const [slots, cues] of [[EMPTY, []], [[1, null, null, null, 2, null, null, null], [cue(1, 1000), cue(2, 60_000)]]] as const) {
        const rules = { ...DEFAULT_CUE_RULES, preDropBars: 4 };
        expect(ghostsFor("mix", structure, grid, dur, rules, slots, cues)).toEqual(ghostPads(cueSuggestions(structure, grid, dur, rules), slots, cues));
      }
    }
  });
  test("«Μέρη του track» is the parts' starts; anything stored but «parts» reads as the mix points", () => {
    expect(ghostsFor("parts", STRUCTURE_193, GRID_193, DURATION_193, DEFAULT_CUE_RULES, EMPTY, [])).toEqual(partCueSuggestions(phraseBlocks(STRUCTURE_193, GRID_193, DURATION_193), EMPTY, []));
    expect(cueSuggestModeOf("parts")).toBe("parts");
    for (const v of ["mix", undefined, null, "PARTS", 1]) expect(cueSuggestModeOf(v)).toBe("mix");
  });
  test("the pads and a queued pad press read the mode through ghostsFor", () => {
    const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
    expect(src("lib/padGhosts.ts")).toContain("ghostsFor(mode, structure, grid, duration, rules, slots, cues, cuePartCountOf(count))");
    expect(src("lib/padGhosts.ts")).toContain('usePref("cueSuggestMode")');
    expect(src("lib/preTriggerStore.ts")).toContain("const mode = cueSuggestModeOf(prefs.cueSuggestMode);");
    expect(src("lib/preTriggerStore.ts")).toContain("ghostsFor(mode, structure, t.grid, t.duration, cueRulesFrom(prefs), slots, t.cues, cuePartCountOf(prefs.cuePartCount), from)");
    expect(src("pages/Prep.tsx")).not.toContain("ghostsFor");
    expect(src("lib/cueBatch.ts")).not.toContain("ghostsFor");
  });
});

describe("a queued pad press (Shift + pad) in each mode", () => {
  // These read the mix session and the decks' owners, which another file can leave behind: the files run in the file
  // system's order, which differs between machines (2026-12-17: CI failed here, this Mac passed). Start from neither.
  beforeEach(() => {
    if (getMixSession().status !== "idle") { dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" }); }
    setTransportOwner("A", null);
    setTransportOwner("B", null);
  });
  afterEach(async () => { resetPrefs(); await teardown(); });
  // Intro, main from bar 16, break from 48, main from 64, closing from 96 (the pre-trigger tests' track).
  const plain = (startBar: number, bars: number, bass: boolean): StructureSection => ({ start_s: startBar * BAR, beats: bars * 4, bass, level: bass ? 0.8 : 0.3 });
  const FIVE: TrackStructure = { track_id: 5, version: 4, quality: 0.9, anchors: [16 * BAR, 64 * BAR], phrases: [],
    sections: [plain(0, 16, false), plain(16, 32, true), plain(48, 16, false), plain(64, 32, true), plain(96, 16, false)] };
  test("the empty pad's suggestion is the part's start in «Μέρη του track», the mix point in «Σημεία μίξης»", async () => {
    installLocation();
    setPref("preTrigger", true);
    setPref("cueSuggestions", true);
    const ctx = new Ctx();
    ctx.buffer = () => decoded(180);
    const a = setup({ ctx, node: new Node() });
    await a.load("/api/tracks/12/audio");
    const deck = a.deck;
    const off = registerDeckTransport("A", () => ({
      trackId: 12, engine: deck, media: deck, onEngine: true, ready: true, playing: !deck.paused, rate: deck.playbackRate,
      position: () => deck.currentTime, duration: deck.duration, grid: grid150, cues: [], bpm: 150, trackBpm: 150,
      play: () => { void deck.play().catch(() => {}); }, pause: () => deck.pause(), seekTo: s => { deck.currentTime = s; },
    }));
    try {
      const pads = new Map<string, string>();
      const padStorage = { getItem: (k: string) => pads.get(k) ?? null, setItem: (k: string, v: string) => { pads.set(k, v); } };
      saveCuePadSlots(padStorage, 12, EMPTY);
      const store = createPreTriggerStore({ timers: { set: () => 0, clear: () => {} }, toast: () => {}, send: () => {}, structureOf: () => FIVE, padStorage });
      deck.currentTime = 2;
      await deck.play();
      ctx.currentTime += 0.2;
      await settle();
      setPref("cueSuggestMode", "parts");
      expect(store.queuePad("A", 2)).toBe(true);
      expect(store.getPreTrigger("A").items[0]).toMatchObject({ kind: "jump", pad: 2, label: "Break 1:17" });
      expect(store.getPreTrigger("A").items[0].target).toBeCloseTo(48 * BAR, 9);
      store.cancelAll("A");
      setPref("cuePartCount", "2");
      expect(store.queuePad("A", 2)).toBe(false);
      expect(store.queuePad("A", 1)).toBe(true);
      expect(store.getPreTrigger("A").items[0].target).toBeCloseTo(96 * BAR, 9);
      store.cancelAll("A");
      setPref("cueSuggestMode", "mix");
      expect(store.queuePad("A", 2)).toBe(false);
      expect(store.queuePad("A", 4)).toBe(true);
      expect(store.getPreTrigger("A").items[0]).toMatchObject({ pad: 4, label: "Πρώτο μπάσο 0:26" });
    } finally {
      off();
    }
  });
});
