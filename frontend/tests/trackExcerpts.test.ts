import { describe, expect, test } from "bun:test";
import { buildBeatGrid, type BeatGrid } from "../src/lib/beatGrid";
import { trackExcerpts } from "../src/lib/trackExcerpts";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";

const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.375, estimated: false, overridden: false };
const section = (start_s: number, bars: number, bass = true, extra: Partial<StructureSection> = {}): StructureSection =>
  ({ start_s, beats: 4 * bars, bass, level: bass ? 1 : 0.3, ...extra });
const structure = (...sections: StructureSection[]): TrackStructure =>
  ({ track_id: 1, version: 6, quality: 0.8, sections, anchors: [], phrases: [] });
const normal = structure(
  section(0, 8, false),
  section(12, 40, true, { changes: [{ start_s: 48, offset_beats: 96, kind: "pattern" }] }),
  section(72, 16, false),
  section(96, 32),
  section(144, 16, false),
);

describe("track excerpts", () => {
  test("selects eight bars of steady bass, a sustained change and a measured return at 160 BPM", () => {
    const excerpts = trackExcerpts(grid, normal, 168);
    expect(excerpts.map(c => c.kind)).toEqual(["groove", "contrast", "return"]);
    expect(excerpts[1]).toEqual({ kind: "contrast", start: 42, end: 54 });
    expect(excerpts[2]).toEqual({ kind: "return", start: 90, end: 102 });
    expect(excerpts.every(c => c.end - c.start === 12)).toBe(true);
    expect(excerpts[0].start).toBeGreaterThanOrEqual(12);
    for (const [i, excerpt] of excerpts.entries()) {
      expect(excerpt.start).toBeGreaterThanOrEqual(0);
      expect(excerpt.end).toBeLessThanOrEqual(168);
      expect(excerpts.slice(i + 1).every(c => c.start >= excerpt.end || c.end <= excerpt.start)).toBe(true);
    }
  });

  test("takes measured bar positions through a tempo change and respects the resolved downbeat", () => {
    const times = Array.from({ length: 225 }, (_, i) => i <= 97 ? i * 0.375 : 97 * 0.375 + (i - 97) * 0.5);
    const list = buildBeatGrid({
      source: "cratemind", bpm: 160, straight: false, anchor_s: null, beats: times, first_downbeat_index: 0,
      downbeat_confidence: 0.4,
    }, 160, null, times[1]);
    const map = structure(section(times[1], 16), section(times[65], 8, false), section(times[97], 31));
    expect(trackExcerpts(list, map, times[224]).find(c => c.kind === "return"))
      .toEqual({ kind: "return", start: times[81], end: times[113] });
  });

  test("uses a manual phase correction on a steady grid with rounded section times", () => {
    const corrected: BeatGrid = { ...grid, anchor: 0.375, overridden: true };
    const map = structure(section(0.375, 16), section(24.375, 16, false), section(48.3748, 8));
    expect(trackExcerpts(corrected, map, 60.375).find(c => c.kind === "return"))
      .toEqual({ kind: "return", start: 42.375, end: 54.375 });
  });

  test("rejects unknown analysis, malformed numbers and untrusted or corrupt beat grids", () => {
    for (const bad of [null, undefined, { ...normal, quality: 0.79 }, { ...normal, quality: NaN }, structure()]) {
      expect(trackExcerpts(grid, bad, 168)).toEqual([]);
    }
    for (const duration of [null, undefined, NaN, Infinity, -1, 0]) {
      expect(trackExcerpts(grid, normal, duration)).toEqual([]);
    }
    for (const bad of [
      null, { ...grid, period: 0 }, { ...grid, period: NaN }, { ...grid, anchor: Infinity },
      { ...grid, estimated: true }, { ...grid, source: "cratemind" }, { ...grid, source: "cratemind", barConfidence: 0.3 },
      { ...grid, source: "cratemind", barConfidence: NaN },
      { kind: "list", times: [0, NaN], downIndex: 0, estimated: false, overridden: false },
      { kind: "list", times: [0, 1, 1], downIndex: 0, estimated: false, overridden: false },
    ] satisfies (BeatGrid | null)[]) {
      expect(trackExcerpts(bad, normal, 168)).toEqual([]);
    }
    expect(trackExcerpts(grid, structure(section(0, 80), section(NaN, 16)), 144)).toEqual([]);
    expect(trackExcerpts(grid, structure(section(0, 80), section(24, 16), section(12, 8)), 144)).toEqual([]);
  });

  test("returns one clip for a uniform track and no clip when eight bars cannot fit", () => {
    expect(trackExcerpts(grid, structure(section(0, 7)), 10.5)).toEqual([]);
    expect(trackExcerpts(grid, structure(section(0, 8)), 12)).toEqual([{ kind: "groove", start: 0, end: 12 }]);
    expect(trackExcerpts(grid, structure(section(0, 32)), 48).map(c => c.kind)).toEqual(["groove"]);
    expect(trackExcerpts(grid, structure(section(0, 32, false)), 48)).toEqual([]);
  });

  test("does not pad a return at either file edge or outside an explicit beat list", () => {
    const leadIn = structure(section(0, 3, false), section(4.5, 24));
    const clippedTail = structure(section(0, 16), section(24, 16, false), section(48, 3));
    const map = structure(section(0, 16), section(24, 16, false), section(48, 16));
    const times = Array.from({ length: 141 }, (_, i) => i * 0.375);
    const list: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false };
    expect(trackExcerpts(grid, leadIn, 40.5).some(c => c.kind === "return")).toBe(false);
    expect(trackExcerpts(grid, clippedTail, 52.5).some(c => c.kind === "return")).toBe(false);
    expect(trackExcerpts(list, map, 72).some(c => c.kind === "return")).toBe(false);
  });

  test("passes over contrast clips that overlap or repeat the material around a return", () => {
    const map = structure(section(0, 32), section(48, 8, false), section(60, 16, true, {
      changes: [{ start_s: 66, offset_beats: 16, kind: "mid_up" }],
    }));
    expect(trackExcerpts(grid, map, 84).map(c => c.kind)).toEqual(["groove", "return"]);
  });

  test("uses the onset of a sustained break on an older map without internal changes", () => {
    const map = structure(section(0, 32), section(48, 16, false), section(72, 32));
    const excerpts = trackExcerpts(grid, map, 120);
    expect(excerpts[1]).toEqual({ kind: "contrast", start: 42, end: 54 });
    expect(excerpts[2]).toEqual({ kind: "return", start: 66, end: 78 });
  });

  test("does not use both ends of a short break, even if the clips would fit without overlap", () => {
    const map = structure(section(0, 32), section(48, 9, false), section(61.5, 16));
    expect(trackExcerpts(grid, map, 85.5).map(c => c.kind)).toEqual(["groove", "return"]);
  });

  test("skips a change too close to the next boundary and keeps a distinct sustained change", () => {
    const map = structure(section(0, 48, true, { changes: [
      { start_s: 30, offset_beats: 80, kind: "pattern" },
      { start_s: 69, offset_beats: 184, kind: "high_up" },
    ] }), section(72, 8, false), section(84, 16));
    expect(trackExcerpts(grid, map, 108).find(c => c.kind === "contrast"))
      .toEqual({ kind: "contrast", start: 24, end: 36 });
  });

  test("keeps a build-up out of the groove and excludes short fills from returns", () => {
    const map = structure(
      section(0, 32, true, { kind: "buildup" }),
      section(48, 16), section(72, 2, false), section(75, 4),
    );
    const excerpts = trackExcerpts(grid, map, 81);
    expect(excerpts.map(c => c.kind)).toEqual(["groove"]);
    expect(excerpts[0].start).toBeGreaterThanOrEqual(48);
  });

  test("joins contiguous measured bass sections for the four bars following a return", () => {
    const map = structure(section(0, 16), section(24, 8, false), section(36, 2), section(39, 14));
    expect(trackExcerpts(grid, map, 60).find(c => c.kind === "return"))
      .toEqual({ kind: "return", start: 30, end: 42 });
  });

  test("breaks equal scores by earlier position", () => {
    const map = structure(section(0, 16), section(24, 8, false), section(36, 16), section(60, 8, false), section(72, 16));
    const excerpts = trackExcerpts(grid, map, 96);
    expect(excerpts.find(c => c.kind === "return")).toEqual({ kind: "return", start: 30, end: 42 });
    expect(trackExcerpts(grid, map, 96)).toEqual(excerpts);
  });
});
