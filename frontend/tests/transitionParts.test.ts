import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { BeatGrid } from "../src/lib/beatGrid";
import { STRUCTURE_SURE, type TrackStructure } from "../src/lib/trackStructure";
import { audioToSource, audioToX, LABEL_ROW, laneBeats, sourceToAudio, viewGeometry, xToAudio } from "../src/lib/transitions/dualWaveform";
import { editorLaneGeometry, editorLaneStyle, lanePartRects, laneParts, laneUnsure } from "../src/lib/transitions/laneParts";

const grid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false, phrases: [0, 16, 32, 48, 64, 80] } satisfies BeatGrid;
const duration = 96;
const structure: TrackStructure = {
  track_id: 1, version: 6, quality: STRUCTURE_SURE, anchors: [32], phrases: grid.phrases,
  sections: [{ start_s: 0, beats: 61, bass: false, level: 0 }, { start_s: 30.5, beats: 131, bass: true, level: 1, entrance_drop: true }],
};

function layout(parts: ReturnType<typeof laneParts>, overrides: Partial<Parameters<typeof lanePartRects>[1]> = {}) {
  const { grid: laneGrid = grid, g = { centerAudioS: 20.05, width: 802, pxPerSec: 20 }, map = { anchorS: 0, rate: 1 }, dpr = 1 } = overrides;
  return lanePartRects(parts, {
    grid: laneGrid, duration, beats: laneGrid ? laneBeats({ grid: laneGrid, ...map }, xToAudio(g, 0), xToAudio(g, g.width)) : [],
    barPx: 2 * g.pxPerSec / map.rate, map, g, height: 150 * dpr, dpr, edge: "top", mode: "phrase",
    exclusions: { statusRight: null, cornerLeft: null }, measureText: text => 7 * dpr * text.length,
    ...overrides,
  });
}

describe("transition lane parts", () => {
  test("an estimate without a downbeat uses measured spans; one with a downbeat snaps the parts to the grid", () => {
    const estimate = { ...grid, estimated: true, phrases: undefined };
    const measured = laneParts(structure, estimate, duration);
    expect(measured?.blocks).toBeNull();
    expect(measured?.spans.map(span => [span.start_s, span.end_s])).toEqual([[0, 30.5], [30.5, 96]]);
    expect(layout(measured, { grid: estimate }).labels.every(({ label }) => label.tag === null)).toBe(true);
    const corrected = laneParts(structure, { ...estimate, overridden: true }, duration);
    expect(corrected?.blocks?.blocks.length).toBeGreaterThan(0);
    expect(corrected?.spans.map(span => [span.start_s, span.end_s])).toEqual([[0, 32], [32, 96]]);
    expect(laneParts(structure, null, duration)).toEqual(measured);
    const noGrid = layout(measured, { grid: null });
    expect(noGrid.tints).toHaveLength(2);
    expect(noGrid.lines).toHaveLength(2);
    expect(noGrid.labels).toEqual([]);
  });

  test("a lane without structure has no tints, lines or tags and keeps continuous numbers", () => {
    const parts = laneParts(null, grid, duration);
    expect(parts).toBeNull();
    const { tints, lines, labels } = layout(parts);
    expect(tints).toEqual([]);
    expect(lines).toEqual([]);
    expect(labels[0].label).toEqual({ text: "2", tag: null });
    expect(labels.every(({ label }) => label.tag === null)).toBe(true);
  });

  test.each(["top", "bottom"] as const)("part rectangles meet at the rounded bar column on the %s lane, inside the lane, never in its row", edge => {
    const g = { centerAudioS: 24, width: 800, pxPerSec: 18.75 }, map = { anchorS: 3.25, rate: 0.8 }, dpr = 2;
    // A 128 px lane and its 22 px row: 300 device px, the row above the outgoing lane and below the incoming one.
    const height = 300, row = LABEL_ROW * dpr, lane = height - row;
    const bar = laneBeats({ grid, ...map }, xToAudio(g, 0), xToAudio(g, g.width)).find(beat => beat.time === 32)!;
    expect(bar.downbeat).toBe(true);
    expect(audioToSource(map, bar.audio)).toBe(32);
    const x = Math.round(audioToX(g, bar.audio) * dpr);
    const tintY = edge === "top" ? row : 0;
    // The part line on the lane's outer edge: its top for the outgoing lane (just under the row), its bottom for the incoming.
    const softY = edge === "top" ? row : lane - 2, bassY = edge === "top" ? row : lane - 4;
    const parts = laneParts(structure, grid, duration);
    const sure = layout(parts, { g, map, dpr, edge, height });
    expect(sure.tints).toEqual([
      { x: 0, width: x, y: tintY, height: lane, kind: "intro", alpha: 0.07 },
      { x, width: 1600 - x, y: tintY, height: lane, kind: "drop", alpha: 0.07 },
    ]);
    expect(sure.lines).toEqual([
      { x: 0, width: x, y: softY, height: 2, kind: "intro", alpha: 0.9 },
      { x, width: 1600 - x, y: bassY, height: 4, kind: "drop", alpha: 0.9 },
    ]);
    // The labels are centred in the row.
    expect(sure.labelCenter).toBe(edge === "top" ? row / 2 : lane + row / 2);
    expect(sure.labelCenter).toBe(editorLaneGeometry(edge, height, dpr).labelCenter);
    expect(editorLaneGeometry(edge, height, dpr)).toMatchObject({ laneTop: tintY, laneHeight: lane });
    expect(sure.tagAlpha).toBe(0.16);

    const faint = layout(laneParts({ ...structure, quality: STRUCTURE_SURE - 0.01 }, grid, duration), { g, map, dpr, edge, height });
    expect(faint.tints).toEqual(sure.tints.map(rect => ({ ...rect, alpha: 0.035 })));
    expect(faint.lines).toEqual(sure.lines.map(rect => ({ ...rect, alpha: 0.45 })));
    expect(faint.tagAlpha).toBe(0.08);
  });

  test("the rows' type: mono 11 px numbers in the faint ink, 16 px tags at 11 px, radius 4", () => {
    const style = editorLaneStyle(2);
    expect(style.numberFont).toBe('400 22px "JetBrains Mono Variable", ui-monospace, monospace');
    expect(style.tagFont).toContain("500 22px ");
    expect(style).toMatchObject({ numberInk: "--cm-faint", tagHeight: 32, tagRadius: 8, tagTextInset: 10 });
  });

  test("the part's first number counts from its block or the track start, with no «?» on an unsure bar line (the rail says it)", () => {
    const uncertainGrid = { ...grid, source: "cratemind", barConfidence: 0.3 };
    const parts = laneParts(structure, uncertainGrid, duration);
    const drop = (mode: "phrase" | "continuous") => layout(parts, { grid: uncertainGrid, mode }).labels.find(({ part }) => part)?.label;
    expect(drop("phrase")).toEqual({ text: "1", tag: { kind: "drop", text: "Drop" } });
    expect(drop("continuous")).toEqual({ text: "17", tag: { kind: "drop", text: "Drop" } });
  });

  test("laneUnsure: an unsure bar line or an uncorrected estimate", () => {
    const stored = { ...grid, source: "cratemind", barConfidence: 0.3 } satisfies BeatGrid;
    expect(laneUnsure(stored)).toBe(true);
    expect(laneUnsure({ ...stored, overridden: true })).toBe(false);
    expect(laneUnsure({ ...grid, estimated: true })).toBe(true);
    expect(laneUnsure({ ...grid, estimated: true, overridden: true })).toBe(false);
    expect(laneUnsure({ ...grid, source: "djay" })).toBe(false);
    expect(laneUnsure({ ...stored, barConfidence: 0.9 })).toBe(false);
  });

  test("labels and complete tag boxes clear both canvas edges and the corner clusters", () => {
    const parts = laneParts(structure, grid, duration);
    const { labels } = layout(parts);
    expect(labels.some(({ label }) => label.tag?.text === "Drop")).toBe(true);
    expect(labels.some(({ numberX }) => numberX === 3 || numberX === 803)).toBe(false);
    expect(labels.every(({ left, right }) => left >= 4 && right <= 798)).toBe(true);
    const kept = layout(parts, { exclusions: { statusRight: 88, cornerLeft: 670 } }).labels;
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(labels.length);
    expect(kept.every(({ left, right }) => left >= 92 && right <= 670)).toBe(true);
    expect(kept.some(({ part }) => part)).toBe(false);
  });

  test("at 487 bars, counted per phrase block, the row keeps the part tags alone; counted continuously it keeps sparse numbers", () => {
    const duration = 487 * 2;
    const phrases = Array.from({ length: 61 }, (_, i) => i * 16);
    const farGrid = { ...grid, phrases };
    const sections = [
      { start_s: 0, beats: 64, bass: false, level: 0 },
      { start_s: 32, beats: 1792, bass: true, level: 1, entrance_drop: true },
      { start_s: 928, beats: 92, bass: false, level: 0 },
    ];
    const parts = laneParts({ ...structure, phrases, sections }, farGrid, duration);
    const g = viewGeometry({ bars: 487, centerAudioS: duration / 2 }, 2, 1920);
    const { labels } = layout(parts, { g, grid: farGrid, duration });
    // Every number left at this zoom would be a block's «1»: none is drawn, with or without a tag.
    expect(labels.map(({ label }) => [label.text, label.tag?.text])).toEqual([["", "Drop"], ["", "Κλείσιμο"]]);
    const continuous = layout(parts, { g, grid: farGrid, duration, mode: "continuous" }).labels;
    const numbers = continuous.filter(({ label }) => label.text).map(({ label }) => Number(label.text));
    expect(numbers.length).toBeGreaterThan(5);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(continuous.filter(({ part }) => part).map(({ label }) => label.tag?.text)).toContain("Drop");
    const starts = new Set(parts?.blocks?.blocks.map(b => Math.round(audioToX(g, sourceToAudio({ anchorS: 0, rate: 1 }, b.start_s))) + 3));
    expect(continuous.filter(({ part }) => part).every(({ numberX }) => starts.has(numberX))).toBe(true);
  });

  test("with a whole track on screen a short break does not hide the drop after it", () => {
    const duration = 487 * 2;
    const phrases = Array.from({ length: 61 }, (_, i) => i * 16);
    const farGrid = { ...grid, phrases };
    // Intro, a long groove, an 8-bar break (narrower than its own tag at this zoom), then the drop.
    const sections = [
      { start_s: 0, beats: 64, bass: false, level: 0 },
      { start_s: 32, beats: 512, bass: true, level: 1, role: "groove" as const },
      { start_s: 288, beats: 32, bass: false, level: 0, role: "breakdown" as const },
      { start_s: 304, beats: 1248, bass: true, level: 1, role: "drop" as const, entrance_drop: true },
      { start_s: 928, beats: 92, bass: false, level: 0 },
    ];
    const parts = laneParts({ ...structure, anchors: [32, 304], phrases, sections }, farGrid, duration);
    const g = viewGeometry({ bars: 487, centerAudioS: duration / 2 }, 2, 1920);
    const tags = layout(parts, { g, grid: farGrid, duration }).labels.map(({ label }) => label.tag?.text);
    expect(tags).toContain("Drop");
    expect(tags).not.toContain("Breakdown");
    // At a zoom where both fit, both show.
    const near = viewGeometry({ bars: 64, centerAudioS: 300 }, 2, 1920);
    const nearTags = layout(parts, { g: near, grid: farGrid, duration }).labels.map(({ label }) => label.tag?.text);
    expect(nearTags).toContain("Drop");
    expect(nearTags).toContain("Breakdown");
  });

  test("the editor never resolves colours through the decks' document-level palette cache", () => {
    const painter = readFileSync(new URL("../src/components/transitions/TransitionWaveform.tsx", import.meta.url), "utf8");
    expect(painter).not.toMatch(/\bpartColour\s*\(/);
  });
});
