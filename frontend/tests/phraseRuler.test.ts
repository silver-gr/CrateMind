// The phrase panel's rulers: where the bar ticks and the block bands fall round the playhead share, and what a ruler shows
// without blocks or without a grid.
import { describe, expect, test } from "bun:test";
import type { BeatGrid } from "../src/lib/beatGrid";
import { phraseBlocks } from "../src/lib/phraseBlocks";
import { RULER_BARS, rulerPaint } from "../src/lib/phraseRuler";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";
import { DURATION_193, GRID_193, STRUCTURE_193 } from "./phraseFixture193";

// 150 BPM, a bar is 1.6 s. Silence for 4 bars, then intro 16, main 32, break 16, main 32, closing 16.
const BAR = 1.6;
const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.4, estimated: false, overridden: false, source: "cratemind" };
const sec = (startBar: number, bars: number, bass: boolean): StructureSection => ({ start_s: startBar * BAR, beats: bars * 4, bass, level: bass ? 0.8 : 0.3 });
const STRUCTURE: TrackStructure = { track_id: 1, version: 4, quality: 0.9, anchors: [20 * BAR, 68 * BAR], phrases: [],
  sections: [sec(4, 16, false), sec(20, 32, true), sec(52, 16, false), sec(68, 32, true), sec(100, 16, false)] };
const DUR = 116 * BAR;
const pb = phraseBlocks(STRUCTURE, grid, DUR)!;
const W = 640;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe("ticks round the playhead", () => {
  test("a playhead on a bar line has a tick right at the share; the next bar is a 32nd of the width further", () => {
    for (const share of [0.5, 1 / 3, 0.25]) {
      const { ticks } = rulerPaint(pb, grid, 30 * BAR, DUR, W, share);
      expect(ticks.some(t => near(t.x, share * W))).toBe(true);
      expect(ticks.some(t => near(t.x, share * W + W / RULER_BARS))).toBe(true);
      expect(ticks.filter(t => t.x >= 0 && t.x <= W).length).toBe(ticks.length);
    }
  });
  test("two decks at different places and tempos line up on one share", () => {
    const share = 1 / 3;
    const a = rulerPaint(pb, grid, 41 * BAR, DUR, W, share);
    const b193 = phraseBlocks(STRUCTURE_193, GRID_193, DURATION_193);
    const b = rulerPaint(b193, GRID_193, 100 * 4 * 60 / 193, DURATION_193, W, share);
    expect(a.ticks.some(t => near(t.x, share * W))).toBe(true);
    expect(b.ticks.some(t => near(t.x, share * W))).toBe(true);
  });
  test("a playhead between bar lines moves the ticks by the part of a bar it went", () => {
    const at = rulerPaint(pb, grid, 30 * BAR, DUR, W, 0.5).ticks.map(t => t.x);
    const later = rulerPaint(pb, grid, 30.25 * BAR, DUR, W, 0.5).ticks.map(t => t.x);
    expect(later.some(x => near(x, 0.5 * W - W / RULER_BARS / 4 + W / RULER_BARS))).toBe(true);
    expect(at).not.toEqual(later);
  });
  test("no tick before 0:00 or after the end", () => {
    const start = rulerPaint(pb, grid, 0, DUR, W, 0.5);
    expect(Math.min(...start.ticks.map(t => t.x))).toBeCloseTo(0.5 * W, 9);
    const end = rulerPaint(pb, grid, DUR, DUR, W, 0.5);
    expect(Math.max(...end.ticks.map(t => t.x))).toBeCloseTo(0.5 * W, 9);
  });
  test("bar lines outside the blocks are plain (kind null); block starts are strong and in their part's kind", () => {
    const { ticks } = rulerPaint(pb, grid, 2 * BAR, DUR, W, 0.5);
    const lead = ticks.filter(t => t.x < 0.5 * W + 2 * W / RULER_BARS - 1e-6);
    expect(lead.every(t => t.kind === null && !t.strong)).toBe(true);
    const first = ticks.find(t => near(t.x, 0.5 * W + 2 * W / RULER_BARS));
    expect(first).toEqual({ x: 0.5 * W + 2 * W / RULER_BARS, kind: "intro", strong: true });
    const bass = rulerPaint(pb, grid, 20 * BAR, DUR, W, 0.5).ticks.find(t => near(t.x, 0.5 * W));
    expect(bass).toMatchObject({ kind: "main", strong: true });
    expect(rulerPaint(pb, grid, 20 * BAR, DUR, W, 0.5).ticks.find(t => near(t.x, 0.5 * W + W / RULER_BARS))).toMatchObject({ kind: "main", strong: false });
  });
});

describe("bands", () => {
  test("one band per visible block, clipped to the ruler; the playing block is active", () => {
    const { bands } = rulerPaint(pb, grid, 30 * BAR, DUR, W, 0.5);
    expect(bands.length).toBeGreaterThan(0);
    for (const b of bands) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(W + 1e-9);
      expect(b.w).toBeGreaterThan(0);
    }
    const active = bands.filter(b => b.active);
    expect(active).toHaveLength(1);
    expect(active[0].x).toBeLessThanOrEqual(0.5 * W);
    expect(active[0].x + active[0].w).toBeGreaterThan(0.5 * W);
    expect(active[0].kind).toBe("main");
  });
  test("a part's first block is marked first", () => {
    const { bands } = rulerPaint(pb, grid, 20 * BAR, DUR, W, 0.5);
    const startsHere = bands.find(b => near(b.x, 0.5 * W));
    expect(startsHere).toMatchObject({ kind: "main", first: true, active: true });
    const before = bands.find(b => b.x + b.w <= 0.5 * W + 1e-9 && b.kind === "intro");
    expect(before?.active).toBe(false);
  });
  test("a band across the ruler's edge is cut at the edge", () => {
    const { bands } = rulerPaint(pb, grid, 36 * BAR, DUR, W, 0.5);
    expect(bands[0].x).toBe(0);
    expect(bands[bands.length - 1].x + bands[bands.length - 1].w).toBeCloseTo(W, 9);
  });
});

describe("without blocks", () => {
  test("no blocks (or unsure ones) but a grid: plain bar ticks, no bands", () => {
    for (const blocks of [null, phraseBlocks({ ...STRUCTURE, quality: 0.5 }, grid, DUR)]) {
      const paint = rulerPaint(blocks, grid, 30 * BAR, DUR, W, 0.5);
      expect(paint.bands).toEqual([]);
      expect(paint.ticks.length).toBe(RULER_BARS + 1);
      expect(paint.ticks.every(t => t.kind === null && !t.strong)).toBe(true);
    }
  });
  test("no grid: nothing; nor with no width, no duration or no position", () => {
    expect(rulerPaint(null, null, 30, DUR, W, 0.5)).toEqual({ bands: [], ticks: [] });
    expect(rulerPaint(pb, grid, 30, DUR, 0, 0.5)).toEqual({ bands: [], ticks: [] });
    expect(rulerPaint(pb, grid, 30, 0, W, 0.5)).toEqual({ bands: [], ticks: [] });
    expect(rulerPaint(pb, grid, Number.NaN, DUR, W, 0.5)).toEqual({ bands: [], ticks: [] });
  });
  test("a beat list draws no tick outside its beats", () => {
    const times = Array.from({ length: 41 }, (_, i) => 8 + i * 0.4);
    const list: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false, source: "cratemind" };
    const { ticks } = rulerPaint(null, list, 12, 60, W, 0.5);
    expect(ticks.length).toBe(11);
    expect(Math.min(...ticks.map(t => t.x))).toBeCloseTo(0.5 * W - 2.5 * W / RULER_BARS, 9);
  });
});
