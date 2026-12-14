import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { curveBands, editingShown, pointLabel, pointXY, type CurveEdit, type CurveGeo } from "../src/lib/transitions/curveEdit";
import { LABEL_ROW, LANE_GAP, STAGE_BORDER, stageHeight } from "../src/lib/transitions/dualWaveform";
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
