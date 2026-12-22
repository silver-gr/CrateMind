import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { curveBands, editingShown, pointLabel, pointXY, type CurveEdit, type CurveGeo } from "../src/lib/transitions/curveEdit";
import type { BeatGrid } from "../src/lib/beatGrid";
import { gridStyle } from "../src/lib/gridStyle";
import { isPhraseTime } from "../src/lib/trackStructure";
import { audioToX, GRID_BAR_EVERY, gridDensity, LABEL_ROW, laneBeats, LANE_GAP, STAGE_BORDER, stageHeight, viewGeometry, xToAudio } from "../src/lib/transitions/dualWaveform";
import { phraseBars } from "../src/lib/transitions/structurePlacement";
import { FAMILY_KEY, type CurvePoint } from "../src/lib/transitions/types";

const source = readFileSync(new URL("../src/components/transitions/TransitionWaveform.tsx", import.meta.url), "utf8");

function stageFunction(name: string) {
  const start = source.indexOf(`\n  function ${name}(`);
  const end = source.indexOf("\n  }\n", start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end + "\n  }".length);
}

test("the stage paints spectral layers in each deck's colour", () => {
  const bitmap = stageFunction("laneBitmap");
  expect(bitmap).toMatch(/color\(which === "out" \? "--cm-deck-a" : "--cm-deck-b"/);
  expect(bitmap).toMatch(/\bbandLayers\(/);
  expect(source).not.toContain('"waveformPalette"');
  expect(source).not.toContain("waveformFollowEq");
});

test("a curve change or a moved window edge invalidates the lane bitmap", () => {
  const bitmap = stageFunction("laneBitmap");
  expect(bitmap).toMatch(/cache\.curves === P\.curves/);
  expect(bitmap).toMatch(/cache\.curves = P\.curves/);
  const key = bitmap.match(/const key = \[([\s\S]*?)\]\.join\("\|"\)/)?.[1];
  expect(key).toBeDefined();
  for (const edge of ["x0", "x1"]) expect(key).toContain(`Math.round(${edge} * dpr)`);
});

test("draw alone updates the floating controls' yield marker from the curve drag", () => {
  const write = 'stage.current?.toggleAttribute("data-yield", curveDrag.current !== null)';
  expect(stageFunction("draw")).toContain(write);
  expect(source.match(/(?:toggleAttribute|setAttribute|removeAttribute)\(\s*["']data-yield["']/g)).toHaveLength(1);
  expect(stageFunction("curveDown")).toMatch(/curveDrag\.current = \{[\s\S]*?stableDraw\(\)/);
  for (const end of ["curveUp", "cancelCurve"]) {
    expect(stageFunction(end)).toMatch(/curveDrag\.current = null;[\s\S]*?stableDraw\(\)/);
  }
});

test("the yield marker makes all three corner groups dim and click-through", () => {
  expect(source).toContain("[&[data-yield]_[data-lane-corner]]:pointer-events-none");
  expect(source).toContain("[&[data-yield]_[data-lane-corner]]:opacity-25");
  expect(source.match(/data-lane-corner="[^"]+"/g)).toEqual([
    'data-lane-corner="out"', 'data-lane-corner="zoom"', 'data-lane-corner="in"',
  ]);
});

test("the rail warning buttons mix their tone over the opaque rail background", () => {
  expect(source).toContain("[&_[data-rail=warnings]_button]:bg-[color:color-mix(in_oklch,currentColor_10%,var(--cm-bg-2))]");
});

test("palette help describes where the preference applies and how the editor's large lanes get their colours", () => {
  const settings = readFileSync(new URL("../src/pages/Settings.tsx", import.meta.url), "utf8");
  const help = settings.match(/<SettingRow label="Χρώματα κυματομορφής" help="([^"]+)"/)?.[1];
  expect(help).toContain("Στα decks, στις μικρές κυματομορφές και στη λωρίδα επισκόπησης της μετάβασης· οι δύο μεγάλες κυματομορφές της μετάβασης παίρνουν το χρώμα του deck τους.");
});

test.each([
  ["out", 31, "below"], ["out", 36, "above"],
  ["in", 31, "below"], ["in", 36, "above"],
] as const)("the %s point tag at %i px from the lane top sits %s the point", (side, offset, placement) => {
  // Run the stage's painter against a canvas spy, with the same geometry used for painting and hit testing.
  const laneHeight = 100;
  const laneTop = side === "out" ? LABEL_ROW : LABEL_ROW + laneHeight + LANE_GAP;
  const geo: CurveGeo = { x0: 40, x1: 360, bands: curveBands(laneHeight, 11, LABEL_ROW) };
  const { top, bottom } = geo.bands[side];
  const y = laneTop + offset;
  const point: CurvePoint = [0.5, (bottom - y) / (bottom - top)];
  const edit: CurveEdit = {
    family: "volume", editable: ["volume"], stored: null,
    lines: { out: [point], in: [point] }, halfBars: [], selected: null, playable: true,
  };
  const dpr = 2;
  const scope = {
    live: { current: { props: { laneHeight, edit } } },
    size: { current: { dpr, w: 400, h: stageHeight(laneHeight) - STAGE_BORDER } },
    curveDrag: { current: null },
    hoverPoint: { current: { side, index: 0 } },
    curveBands, LABEL_ROW, LANE_GAP, editingShown, FAMILY_KEY, pointXY, pointLabel,
    CURVE_INK: { volume: "--cm-blue" },
    color: (token: string) => token,
  };
  const code = new Bun.Transpiler({ loader: "tsx" }).transformSync(
    ["lanes", "bandsNow", "drawHandles"].map(stageFunction).join("\n"),
  );
  const roundRect = mock<CanvasRenderingContext2D["roundRect"]>(() => {});
  const noop = () => {};
  const ctx = {
    roundRect, measureText: () => ({ width: 40 }),
    arc: noop, beginPath: noop, fill: noop, fillText: noop, restore: noop, save: noop, stroke: noop,
  };
  const drawHandles: (ctx: typeof ctx, geo: CurveGeo) => void = new Function(
    "scope", `const { ${Object.keys(scope).join(", ")} } = scope;\n${code}\nreturn drawHandles;`,
  )(scope);
  drawHandles(ctx, geo);
  expect(roundRect).toHaveBeenCalledTimes(1);
  const [left, tagTop, width, height] = roundRect.mock.calls[0];
  expect((left + width / 2) / dpr).toBe(200);
  expect(tagTop / dpr).toBeCloseTo(placement === "below" ? y + 10 : y - 10 - 18, 8);
  expect(height / dpr).toBe(18);
});

test.each([["beats", 8], ["bars", 40], ["fours", 100]] as const)("at the %s density a phrase line two beats inside a bar is drawn heavy on its beat, on whole pixels", (density, bars) => {
  // 120 BPM, 2 s bars: phrase lines on bar 17 (32 s), two beats inside bar 25 (49 s) and a beat off bar 33 (64 s).
  const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false, phrases: [32, 49, 64.5] };
  const g = viewGeometry({ bars, centerAudioS: 48 }, 2, 601), dpr = 1;
  expect(gridDensity(2 * g.pxPerSec)).toBe(density);
  const beats = laneBeats({ grid, anchorS: 0, rate: 1 }, xToAudio(g, 0), xToAudio(g, g.width));
  const scope = {
    live: { current: { strongGrid: false } }, size: { current: { dpr } },
    gridStyle, gridDensity, GRID_BAR_EVERY, phraseBars, isPhraseTime, audioToX, color: (token: string) => token,
  };
  const code = new Bun.Transpiler({ loader: "tsx" }).transformSync(stageFunction("drawGrid"));
  const lines: { ink: string; width: number; x: number }[] = [];
  const noop = () => {};
  const ctx = {
    strokeStyle: "", lineWidth: 0, globalAlpha: 1, save: noop, restore: noop, setLineDash: noop, beginPath: noop, lineTo: noop, stroke: noop,
    moveTo(x: number) { lines.push({ ink: this.strokeStyle, width: this.lineWidth, x }); },
  };
  const drawGrid = new Function("scope", `const { ${Object.keys(scope).join(", ")} } = scope;\n${code}\nreturn drawGrid;`)(scope);
  drawGrid(ctx, { grid, duration: 200 }, beats, 2 * g.pxPerSec, g, 0, 100, false);
  const at = (t: number) => Math.round(audioToX(g, t) * dpr);
  const heavy = lines.filter(l => l.ink === "--cm-chartreuse");
  expect(heavy.map(l => l.x - l.width / 2 + (l.width >> 1))).toEqual([32, 49, 64].map(at).filter(x => x >= 0 && x <= 601));
  expect(heavy.some(l => l.x - l.width / 2 + (l.width >> 1) === at(49))).toBe(true);
  for (const l of lines) expect(Number.isInteger(l.x - l.width / 2) && Number.isInteger(l.width)).toBe(true);
  // Off the phrase the density still decides: no other half-bar line where only bars are drawn.
  if (density !== "beats") expect(lines.some(l => l.ink === "--cm-wave-seam" && l.x - l.width / 2 + (l.width >> 1) === at(47))).toBe(false);
});
