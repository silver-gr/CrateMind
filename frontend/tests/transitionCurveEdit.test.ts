import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildBeatGrid, type BeatGrid } from "../src/lib/beatGrid";
import { laneLabelGeometry } from "../src/lib/deckScroll";
import {
  addOnLine, BAND_INNER_CLEAR, curveBands, curveHit, escapeStep, halfBarUs, hitLines, levelOf, moveCurve, pointLabel, pointXY, pressCurve, releaseCurve,
  removePoint, samplesLine, valueOf, type CurveEdit, type CurveGeo, type CurveGesture, type CurveHit, type HitLine,
} from "../src/lib/transitions/curveEdit";
import { lineError, POINTS_MAX } from "../src/lib/transitions/curvePoints";
import { sampleCurves, seedLine } from "../src/lib/transitions/curves";
import { LANE_GAP } from "../src/lib/transitions/dualWaveform";
import { PLAY_SIZE } from "../src/lib/transitions/editorLayout";
import type { CurveLine } from "../src/lib/transitions/types";

const straight = (bpm: number): BeatGrid => buildBeatGrid({ bpm, straight: true, anchor_s: 0, first_downbeat_index: 0, beats: null }, null, null)!;
const halves = (bars: number) => Array.from({ length: 2 * bars + 1 }, (_, k) => k / (2 * bars));
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("half-bar lines (D6)", () => {
  test("a straight grid gives equal fractions, exact at 0 and 1", () => {
    const us = halfBarUs(straight(120), 10, 4);
    expect(us).toEqual(halves(4));
    expect(Object.is(us[0], 0)).toBe(true);
  });

  test("a grid that changes tempo gives the real times of its half bars", () => {
    // The changing beat list of dualWaveform.test.ts: bar 1 is 2 s long, bar 2 is 1 s.
    const changing: BeatGrid = {
      kind: "list", downIndex: 0, estimated: false, overridden: false,
      times: [0.25, 0.75, 1.25, 1.75, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75, 4],
    };
    const us = halfBarUs(changing, 0.25, 2);
    expect(us).toEqual([0, 0.333333, 0.666667, 0.833333, 1]);
    expect(us[0]).toBe(0);
    expect(us[us.length - 1]).toBe(1);
  });

  test("no window, no lines", () => {
    expect(halfBarUs(straight(120), 10, 0)).toEqual([]);
  });
});

describe("the curve bands clear the preview button (D17)", () => {
  test.each([290, 244, 216])("at %i px lanes", laneHeight => {
    const outer = laneLabelGeometry("top", laneHeight, 1).tintTop;
    const bands = curveBands(laneHeight, outer);
    const centre = laneHeight + LANE_GAP / 2, clear = PLAY_SIZE / 2 + 6;
    expect(BAND_INNER_CLEAR).toBe(23);
    expect(bands.out.bottom).toBeLessThanOrEqual(centre - clear);
    expect(bands.in.top).toBeGreaterThanOrEqual(centre + clear);
    expect(laneHeight - bands.out.bottom).toBe(23);
    expect(bands.in.top - (laneHeight + LANE_GAP)).toBe(23);
    expect(bands.out.top).toBe(outer + 5);
    expect(bands.in.bottom).toBe(2 * laneHeight + LANE_GAP - outer - 5);
    expect(bands.out.bottom - bands.out.top).toBeGreaterThan(100);
  });
});

describe("value and level", () => {
  test("volume and EQ round-trip through the drawn level", () => {
    for (const v of [0, 0.25, 1]) expect(valueOf("volume", levelOf("volume", v))).toBe(v);
    for (const v of [-1, -0.5, 0]) expect(valueOf("eq_lo", levelOf("eq_lo", v))).toBe(v);
    expect(valueOf("volume", 1.4)).toBe(1);
    expect(valueOf("volume", -0.2)).toBe(0);
    expect(valueOf("eq_lo", 1.4)).toBe(0);
    expect(valueOf("eq_lo", -0.2)).toBe(-1);
  });

  test("the signed filter round-trips with neutral in the middle", () => {
    for (const v of [-1, -0.5, 0, 0.5, 1]) expect(valueOf("filter", levelOf("filter", v))).toBe(v);
    expect(valueOf("filter", 1.4)).toBe(1);
    expect(valueOf("filter", -0.2)).toBe(-1);
  });
});

const geo: CurveGeo = { x0: 100, x1: 900, bands: curveBands(290, 15) };
const at = (side: "out" | "in", u: number, v: number, key: "volume" | "eq_lo" = "volume") => pointXY(geo, key, side, [u, v]);

describe("curveHit: point > edge > line > body", () => {
  const ramp: CurveLine = [[0, 1], [0.5, 0.5], [1, 0]];
  const lit: HitLine = { family: "volume", side: "out", line: ramp, handles: true };

  test("a point wins over the edge it stands on", () => {
    const p = at("out", 0, 1);
    expect(curveHit(p.x + 2, p.y + 2, geo, [lit], "volume", null)).toEqual({ kind: "point", family: "volume", side: "out", index: 0 });
  });

  test("an edge wins over a line", () => {
    const flat: HitLine = { family: "volume", side: "out", line: [[0, 1], [1, 1]], handles: true };
    const p = at("out", 0, 1);
    // 9.4 px from the point, 5 px from the line, 8 px from the start edge.
    expect(curveHit(p.x + 8, p.y + 5, geo, [flat], "volume", null)).toEqual({ kind: "edge", edge: "start" });
  });

  test("a line wins over the body; off the line is the body; outside the window nothing", () => {
    const p = at("out", 0.25, 0.75);
    expect(curveHit(p.x, p.y + 4, geo, [lit], "volume", null)).toEqual({ kind: "line", family: "volume", side: "out", u: 0.25 });
    expect(curveHit(p.x, p.y + 30, geo, [lit], "volume", null)).toEqual({ kind: "body" });
    expect(curveHit(50, p.y, geo, [lit], "volume", null)).toBeNull();
  });

  test("a line without handles is reached as a line, never as a point", () => {
    const p = at("out", 0.5, 0.5);
    expect(curveHit(p.x, p.y, geo, [{ ...lit, handles: false }], null, null)).toMatchObject({ kind: "line", family: "volume" });
  });

  test("a step's two points: the earlier left of its x, the later right of it", () => {
    const step: HitLine = { family: "volume", side: "out", line: [[0, 1], [0.5, 0.5], [0.5, 0.5], [1, 0]], handles: true };
    const p = at("out", 0.5, 0.5);
    expect(curveHit(p.x - 2, p.y, geo, [step], "volume", null)).toMatchObject({ kind: "point", index: 1 });
    expect(curveHit(p.x + 2, p.y, geo, [step], "volume", null)).toMatchObject({ kind: "point", index: 2 });
    // Selected before unselected.
    expect(curveHit(p.x - 2, p.y, geo, [step], "volume", { side: "out", index: 2 })).toMatchObject({ kind: "point", index: 2 });
    // The selection of another family does not count.
    expect(curveHit(p.x - 2, p.y, geo, [step], "eq", { side: "out", index: 2 })).toMatchObject({ kind: "point", index: 1 });
  });

  test("unlocked before locked at one place", () => {
    const end: HitLine = { family: "volume", side: "out", line: [[0, 1], [1, 0], [1, 0]], handles: true };
    expect(lineError(end.line, "volume", "out")).toBeNull();
    const p = at("out", 1, 0);
    expect(curveHit(p.x + 2, p.y, geo, [end], "volume", null)).toMatchObject({ kind: "point", index: 1 });
  });

  test("otherwise the nearest point: a step at 32 bars at 1440 px", () => {
    // The window is half of a 1,374 px lane: a half bar is about 10.7 px.
    const g: CurveGeo = { x0: 343, x1: 1030, bands: curveBands(216, 15) };
    const u = (k: number) => k / 64;
    const line: CurveLine = [[0, 1], [u(32), 1], [u(33), 1], [u(33), 0], [u(34), 0], [1, 0]];
    expect(lineError(line, "volume", "out")).toBeNull();
    const l: HitLine = { family: "volume", side: "out", line, handles: true };
    const top = pointXY(g, "volume", "out", [u(33), 1]), bottom = pointXY(g, "volume", "out", [u(33), 0]);
    expect(curveHit(top.x + 3, top.y + 2, g, [l], "volume", null)).toMatchObject({ kind: "point", index: 2 });
    expect(curveHit(top.x - 7, top.y, g, [l], "volume", null)).toMatchObject({ kind: "point", index: 1 });
    expect(curveHit(bottom.x - 4, bottom.y - 1, g, [l], "volume", null)).toMatchObject({ kind: "point", index: 3 });
    expect(curveHit(bottom.x + 7, bottom.y, g, [l], "volume", null)).toMatchObject({ kind: "point", index: 4 });
    // The step's vertical stroke is a line between its two points.
    const mid = (top.y + bottom.y) / 2;
    expect(curveHit(top.x + 3, mid, g, [l], "volume", null)).toMatchObject({ kind: "line", side: "out" });
  });

  test("lines that meet: the lit family, else volume, EQ, filter", () => {
    const volume: HitLine = { family: "volume", side: "out", line: [[0, 1], [1, 1]], handles: false };
    const eq: HitLine = { family: "eq", side: "out", line: [[0, 0], [1, 0]], handles: false };
    const p = at("out", 0.5, 1);
    expect(curveHit(p.x, p.y + 2, geo, [eq, volume], "eq", null)).toMatchObject({ kind: "line", family: "eq" });
    expect(curveHit(p.x, p.y + 2, geo, [eq, volume], null, null)).toMatchObject({ kind: "line", family: "volume" });
    // A nearer line wins over the lit one.
    const lower: HitLine = { family: "eq", side: "out", line: [[0, -0.02], [1, -0.02]], handles: false };
    const y = pointXY(geo, "eq_lo", "out", [0.5, -0.02]).y;
    expect(curveHit(p.x, y, geo, [lower, volume], "volume", null)).toMatchObject({ kind: "line", family: "eq" });
  });

  test("under 80 px of window only the edges and the body remain", () => {
    const narrow: CurveGeo = { ...geo, x1: geo.x0 + 79 };
    const p = pointXY(narrow, "volume", "out", [0.5, 0.5]);
    expect(curveHit(p.x, p.y, narrow, [lit], "volume", null)).toEqual({ kind: "body" });
    const wide: CurveGeo = { ...geo, x1: geo.x0 + 80 };
    const q = pointXY(wide, "volume", "out", [0.5, 0.5]);
    expect(curveHit(q.x, q.y, wide, [lit], "volume", null)).toMatchObject({ kind: "point", index: 1 });
  });
});

describe("hitLines: what the pointer can reach", () => {
  const edit = (family: "volume" | null, lines: { out: CurveLine; in: CurveLine } | null, stored: CurveLine | null = null, playable = true): CurveEdit => ({
    family, editable: ["volume"], stored: stored ? { volume: { out: stored } } : null, lines, halfBars: halves(1), selected: null, playable,
  });
  const samples: CurveLine = [[0, 1], [0.5, 0.9], [1, 0]];
  const seed: CurveLine = [[0, 1], [0.5, 0.7071], [1, 0]];
  const sampled = (key: string, side: string) => (key === "volume" && side === "out" ? samples : [[0, 0], [1, 1]] as CurveLine);

  test("only the lit editable family carries handles, and only on a playable window", () => {
    expect(hitLines(edit(null, null), sampled).map(l => [l.side, l.handles])).toEqual([["out", false], ["in", false]]);
    expect(hitLines(edit("volume", { out: seed, in: seed }), sampled).every(l => l.handles)).toBe(true);
    expect(hitLines(edit("volume", { out: seed, in: seed }, null, false), sampled).some(l => l.handles)).toBe(false);
  });

  test("handles sit on the seed, the line is reached where it is drawn", () => {
    const [out] = hitLines(edit("volume", { out: seed, in: seed }), sampled);
    expect(out.line).toBe(seed);
    expect(out.drawn).toBe(samples);
    const y = pointXY(geo, "volume", "out", [0.5, 0.9]).y;
    expect(curveHit(at("out", 0.5, 0.9).x, y, geo, [out], "volume", null)).toMatchObject({ kind: "line", u: 0.5 });
    // A stored line is drawn from its own points.
    const [own] = hitLines(edit("volume", { out: seed, in: seed }, seed), sampled);
    expect(own.drawn).toBeNull();
    // A running drag's line is both.
    const pending: CurveLine = [[0, 1], [0.5, 0.2], [1, 0]];
    const [drag] = hitLines(edit("volume", { out: seed, in: seed }), sampled, { family: "volume", side: "out", line: pending });
    expect(drag.line).toBe(pending);
    expect(drag.drawn).toBeNull();
  });
});

describe("adding and removing points", () => {
  const line: CurveLine = [[0, 1], [0.5, 0.5], [1, 0]];
  test("a free half-bar line: the nearest between the two points around the press, on the line", () => {
    expect(addOnLine(line, 0.3, halves(4))).toEqual({ line: [[0, 1], [0.25, 0.75], [0.5, 0.5], [1, 0]], index: 1 });
    expect(addOnLine(line, 0.33, halves(4))?.line[1]).toEqual([0.375, 0.625]);
    expect(addOnLine(line, 1, halves(4))?.line[2]).toEqual([0.875, 0.125]);
  });
  test("none free between them, or a full line: nothing added", () => {
    expect(addOnLine([[0, 1], [0.125, 0.5], [1, 0]], 0.06, halves(4))).toBeNull();
    const full: CurveLine = Array.from({ length: POINTS_MAX }, (_, i) => [i / (POINTS_MAX - 1), i === POINTS_MAX - 1 ? 0 : 1]);
    expect(lineError(full, "volume", "out")).toBeNull();
    expect(addOnLine(full, 0.5, halves(32))).toBeNull();
  });
  test("a press with no free line grabs the nearer point; a full line too", () => {
    const tight: CurveLine = [[0, 1], [0.125, 0.5], [1, 0]];
    const p = at("out", 0.1, 0.6);
    expect(pressCurve({ kind: "line", family: "volume", side: "out", u: 0.1 }, { out: tight, in: tight }, halves(4), p.x, p.y))
      .toMatchObject({ index: 1, added: false, base: tight });
    expect(pressCurve({ kind: "line", family: "volume", side: "out", u: 0.02 }, { out: tight, in: tight }, halves(4), p.x, p.y))
      .toMatchObject({ index: 0, added: false });
  });
  test("removing: never an end, always a valid line", () => {
    expect(removePoint(line, 1, "volume", "out")).toEqual([[0, 1], [1, 0]]);
    expect(removePoint(line, 0, "volume", "out")).toBeNull();
    expect(removePoint(line, 2, "volume", "out")).toBeNull();
    expect(removePoint([[0, 1], [0.5, 1], [0.5, 0], [1, 0]], 2, "volume", "out")).toEqual([[0, 1], [0.5, 1], [1, 0]]);
  });
});

describe("the gesture", () => {
  const H = halves(4);
  const line: CurveLine = [[0, 1], [0.25, 0.8], [0.5, 0.6], [1, 0]];
  const lines = { out: line, in: [[0, 0], [1, 1]] as CurveLine };
  const grab = (index: number, side: "out" | "in" = "out", ls = lines) => {
    const p = pointXY(geo, "volume", side, ls[side][index]);
    return pressCurve({ kind: "point", family: "volume", side, index }, ls, H, p.x, p.y);
  };
  const move = (g: CurveGesture, dx: number, dy: number, halfBars = H) => moveCurve(g, g.startX + dx, g.startY + dy, geo, halfBars);
  const height = geo.bands.out.bottom - geo.bands.out.top, width = geo.x1 - geo.x0;

  test("a press does not move; past 4 px in any direction, also straight up or down, it does", () => {
    const g = grab(1);
    expect(move(g, 0, 3)).toBe(g);
    const down = move(g, 0, 5);
    expect(down.moved).toBe(true);
    expect(down.line[1][0]).toBe(0.25);
    expect(down.line[1][1]).toBeCloseTo(0.8 - 5 / height, 6);
  });

  test("a release without moving selects the point and commits nothing", () => {
    expect(releaseCurve(grab(2))).toEqual({ line: null, select: { side: "out", index: 2 } });
  });

  test("a press on the line then a drag is one commit with the new point where it was dragged", () => {
    const p = at("out", 0.375, 0.7);
    let g = pressCurve({ kind: "line", family: "volume", side: "out", u: 0.4 }, lines, H, p.x, p.y);
    expect(g.added).toBe(true);
    expect(g.index).toBe(2);
    expect(g.line[2]).toEqual([0.375, 0.7]);
    for (const dy of [2, 6, 12, 20]) g = move(g, 0, dy);
    const { line: committed, select } = releaseCurve(g);
    expect(select).toEqual({ side: "out", index: 2 });
    expect(committed).toHaveLength(5);
    expect(committed![2][0]).toBe(0.375);
    expect(committed![2][1]).toBeCloseTo(0.7 - 20 / height, 6);
    // Unmoved, the added point is committed and selected.
    const still = pressCurve({ kind: "line", family: "volume", side: "out", u: 0.4 }, lines, H, p.x, p.y);
    expect(releaseCurve(still)).toEqual({ line: still.base, select: { side: "out", index: 2 } });
  });

  test("the ends move in level only; a locked end not at all", () => {
    const first = move(grab(0), 300, 40);
    expect(first.line[0][0]).toBe(0);
    expect(first.line[0][1]).toBeCloseTo(1 - 40 / height, 6);
    const locked = move(grab(3), -200, -100);
    expect(locked.line).toEqual(line);
    expect(releaseCurve(locked).line).toBeNull();
    // An EQ's outgoing end is not locked: it moves up and down only.
    const eq: CurveLine = [[0, 0], [0.5, -0.5], [1, -1]];
    const p = pointXY(geo, "eq_lo", "out", eq[2]);
    const g = pressCurve({ kind: "point", family: "eq", side: "out", index: 2 }, { out: eq, in: eq }, H, p.x, p.y);
    const moved = moveCurve(g, p.x - 300, p.y - 30, geo, H);
    expect(moved.line[2][0]).toBe(1);
    expect(moved.line[2][1]).toBeCloseTo(-1 + 30 / height, 6);
  });

  test("sideways it snaps line by line and stops at a neighbour", () => {
    expect(move(grab(1), width / 8 + 10, 0).line[1][0]).toBe(0.375);
    // Onto the neighbour's line, which holds one point: a step.
    const step = move(grab(1), width, 0);
    expect(step.line[1][0]).toBe(0.5);
    expect(step.line[2][0]).toBe(0.5);
    expect(lineError(step.line, "volume", "out")).toBeNull();
  });

  test("a filter drag crosses from HP to LP and releases at zero within the dead zone", () => {
    const filter: CurveLine = [[0, 0], [0.25, 0.5], [1, 0]];
    const p = pointXY(geo, "filter", "out", filter[1]);
    let g = pressCurve(
      { kind: "point", family: "filter", side: "out", index: 1 }, { out: filter, in: filter }, H, p.x, p.y,
    );
    for (const [target, expected] of [[0.031, 0.031], [0.03, 0], [0, 0], [-0.03, 0], [-0.031, -0.031], [-0.5, -0.5]]) {
      const { y } = pointXY(geo, "filter", "out", [0.25, target]);
      g = moveCurve(g, p.x + width / 8, y, geo, H);
      const committed = releaseCurve(g).line;
      expect(committed?.[1]).toEqual([0.375, expected]);
      expect(lineError(committed, "filter", "out")).toBeNull();
    }
  });

  test("a landing makes a step only on a line holding one point, never on 0", () => {
    const stepped: CurveLine = [[0, 1], [0.25, 0.8], [0.5, 0.7], [0.5, 0.6], [1, 0]];
    const ls = { out: stepped, in: lines.in };
    expect(move(grab(1, "out", ls), width, 0).line[1][0]).toBe(0.375);
    expect(move(grab(1), -width, 0).line[1][0]).toBe(0.125);
  });

  test("a point off the half-bar lines snaps once dragged", () => {
    const seed: CurveLine = [[0, 0], [0.45, 0], [0.55, 1], [1, 1]];
    const p = pointXY(geo, "volume", "in", seed[1]);
    const g = pressCurve({ kind: "point", family: "volume", side: "in", index: 1 }, { out: line, in: seed }, H, p.x, p.y);
    expect(moveCurve(g, p.x, p.y - 10, geo, H).line[1][0]).toBe(0.5);
  });

  test("a cancel restores: the gesture never changes the line it started from", () => {
    const before = JSON.stringify(lines);
    let g = grab(1);
    for (const [dx, dy] of [[10, 10], [200, -40], [-300, 500]]) g = move(g, dx, dy);
    expect(g.origin).toBe(lines.out);
    expect(JSON.stringify(lines)).toBe(before);
  });

  test("every result is a valid line", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const bases: { side: "out" | "in"; line: CurveLine }[] = [
      { side: "out", line: [[0, 1], [0.25, 0.8], [0.5, 1], [0.5, 0.2], [0.75, 0.6], [1, 0]] },
      { side: "in", line: [[0, 0], [0.125, 0.3], [0.125, 0.9], [1, 1]] },
    ];
    for (const { side, line: base } of bases) for (let index = 0; index < base.length; index++) {
      const ls = side === "out" ? { out: base, in: lines.in } : { out: lines.out, in: base };
      const p = pointXY(geo, "volume", side, base[index]);
      let g = pressCurve({ kind: "point", family: "volume", side, index }, ls, H, p.x, p.y);
      for (let i = 0; i < 60; i++) {
        g = moveCurve(g, p.x + (rand() - 0.5) * 2 * width, p.y + (rand() - 0.5) * 3 * height, geo, H);
        expect(lineError(g.line, "volume", side)).toBeNull();
        const { line: committed } = releaseCurve(g);
        if (committed) expect(lineError(committed, "volume", side)).toBeNull();
      }
    }
  });
});

describe("labels and Escape", () => {
  test("volume reads in dB with the Greek comma and a true minus", () => {
    expect(pointLabel("volume", 0)).toBe("−∞ dB");
    expect(pointLabel("volume", 0.5)).toBe("−6,0 dB");
    expect(pointLabel("volume", 1)).toBe("0,0 dB");
    expect(pointLabel("volume", 0.4074)).toBe("−7,8 dB");
    expect(pointLabel("volume", 0.99999)).toBe("0,0 dB");
  });

  test("bass EQ reads in dB with the high-pass cutoff in the kill zone", () => {
    expect(pointLabel("eq_lo", 0)).toBe("0,0 dB");
    expect(pointLabel("eq_lo", -0.15)).toBe("−3,9 dB");
    expect(pointLabel("eq_lo", -0.85)).toBe("−22,1 dB · HP 20 Hz");
    expect(pointLabel("eq_lo", -1)).toBe("−26,0 dB · HP 200 Hz");
  });

  test("filter reads neutral or the HP/LP cutoff in Greek-formatted Hz or kHz", () => {
    expect(pointLabel("filter", 0)).toBe("Χωρίς φίλτρο");
    expect(pointLabel("filter", -0.02)).toBe("Χωρίς φίλτρο");
    expect(pointLabel("filter", 0.4545)).toBe("HP 275 Hz");
    expect(pointLabel("filter", 1)).toBe("HP 8,00 kHz");
    expect(pointLabel("filter", -0.478)).toBe("LP 1,37 kHz");
    expect(pointLabel("filter", -1)).toBe("LP 60 Hz");
  });

  test.each([
    [true, true, "drag"],
    [true, false, "drag"],
    [false, true, "point"],
    [false, false, "close"],
  ] as const)("dragging %p, selected %p → %p", (dragging, selected, step) => {
    expect(escapeStep({ dragging, selected })).toBe(step);
  });
});

describe("source pins of the stage and the dialog", () => {
  const waveform = src("components/transitions/TransitionWaveform.tsx");
  const dialog = src("components/transitions/TransitionEditorDialog.tsx");
  const body = (name: string) => {
    const from = waveform.indexOf(`  function ${name}(`);
    expect(from).toBeGreaterThan(0);
    return waveform.slice(from, waveform.indexOf("\n  }\n", from));
  };

  test("the curve branch comes before the window's hit test on a press and before the seek on a release", () => {
    const down = body("onPointerDown");
    expect(down).toContain("e.button !== 0 || !e.isPrimary || e.ctrlKey");
    expect(down.indexOf("curveDown(")).toBeGreaterThan(0);
    expect(down.indexOf("curveDown(")).toBeLessThan(down.indexOf("hitAt("));
    const up = body("endDrag");
    expect(up.indexOf("curveUp(")).toBeGreaterThan(0);
    expect(up.indexOf("curveUp(")).toBeLessThan(up.indexOf("P.onSeek"));
    const move = body("onPointerMove");
    expect(move.indexOf("curveMove(")).toBeLessThan(move.indexOf("DRAG_THRESHOLD_PX"));
  });

  test("Delete is asked before the window's keys, and declared above them", () => {
    expect(waveform.indexOf("  function onCurveDelete(")).toBeGreaterThan(0);
    expect(waveform.indexOf("  function onCurveDelete(")).toBeLessThan(waveform.indexOf("  function onKeyDown("));
    expect(waveform).toContain("onKeyDown={e => { if (!onCurveDelete(e)) onKeyDown(e); }}");
  });

  test("no effect reports a curve change; only the stage's handlers do", () => {
    const effects = (source: string) => source.match(/^  use(?:Layout)?Effect\(\(\) => (?:\{\n[\s\S]*?^  }.*|[^\n]*)/gm) ?? [];
    for (const effect of effects(waveform)) expect(effect).not.toContain("onCurveChange");
    for (const effect of effects(dialog)) expect(effect).not.toContain("onCurveChange");
    expect(waveform.match(/\.onCurveChange\?\.\(/g)?.length).toBe(3);
  });

  test("the dialog redraws the curves when points change and shapes all three families", () => {
    expect(dialog).toMatch(/sampleCurves\(p, 128,[^\n]*\n\s*}, \[[^\]]*p\.curve_points\]/);
    expect(dialog).toContain('const EDITABLE_CURVES: readonly CurveFamily[] = ["volume", "eq", "filter"];');
    expect(dialog).toContain("ensureAnchors();\n    dispatch({ type: \"curvePoints\"");
  });

  test("the stage offers bass EQ hits and leaves the dashed mid and high curves out of the hit test", () => {
    const params = { volume_curve: "overlap", eq_curve: "band_by_band", filter_curve: "none" } as const;
    const halfBars = halves(16), beatFraction = 1 / 64;
    const curves = sampleCurves(params, 129, beatFraction);
    const edit: CurveEdit = {
      family: "eq", editable: ["volume", "eq", "filter"], stored: null, halfBars, selected: null, playable: true,
      lines: { out: seedLine("eq_lo", "out", params, beatFraction, halfBars), in: seedLine("eq_lo", "in", params, beatFraction, halfBars) },
    };
    // Run the stage's own hit resolver with the sampled preset and a supplied closure.
    const pick = waveform.match(/^const SAMPLE_PICK = .+$/m)?.[0];
    expect(pick).toBeDefined();
    const code = new Bun.Transpiler({ loader: "tsx" }).transformSync(`${pick}\n${body("curveHitAt")}\n}`);
    const live = { current: { props: { edit, curves } } };
    const hitAt: (x: number, y: number) => CurveHit = new Function(
      "live", "curveGeoNow", "hitLines", "samplesLine", "curveDrag", "curveHit", `${code}\nreturn curveHitAt;`,
    )(live, () => geo, hitLines, samplesLine, { current: null }, curveHit);
    const bass = at("out", 0.5, 0, "eq_lo");
    expect(hitAt(bass.x, bass.y)).toMatchObject({ kind: "line", family: "eq", side: "out" });
    const handle = at("out", 1, -1, "eq_lo");
    expect(hitAt(handle.x, handle.y)).toMatchObject({ kind: "point", family: "eq", side: "out" });
    for (const [u, band] of [[0.0625, "eqHi"], [0.625, "eqMid"]] as const) {
      const sample = curves.out[band][u * (curves.n - 1)];
      const dashed = at("out", u, sample, "eq_lo");
      expect(hitAt(dashed.x, dashed.y)).toEqual({ kind: "body" });
    }
  });
});
