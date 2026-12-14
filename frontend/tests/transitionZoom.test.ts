import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { overviewLayout } from "../src/components/transitions/TransitionOverview";
import { knobWheelPx, WHEEL_GAP_MS, WHEEL_PX } from "../src/components/ui/Knob";
import { barSeconds, type BeatGrid } from "../src/lib/beatGrid";
import {
  applyWheel, audioToX, editorLabelEvery, fitView, GRID_BAR_EVERY, gridDensity, hitTestWindow, sliderToViewZoom, viewGeometry,
  viewMaxBars, viewZoomToSlider, wheelGate, zoomView, type TransitionView, type WheelAction,
} from "../src/lib/transitions/dualWaveform";

const limits = { max: 487, pairCentre: -90, windowCentre: 8 };
const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };

test("the maximum covers both tracks on the overview's audio axis, with a 32-bar floor", () => {
  expect(viewMaxBars(60, 2)).toBe(32);
  expect(viewMaxBars(64, 2)).toBe(32);
  expect(viewMaxBars(64.01, 2)).toBe(33);
  expect(viewMaxBars(60, 0)).toBe(32);
  const out = { trackId: 1, revision: 1, grid, duration: 420, rate: 1, anchorS: 390 };
  const incoming = { ...out, trackId: 2, rate: 0.95, anchorS: 7 };
  const { t0, t1 } = overviewLayout(out, incoming);
  const max = viewMaxBars(t1 - t0, 2);
  expect(max).toBe(413);
  const view = fitView({ bars: max, centerAudioS: 4 }, max, (t0 + t1) / 2);
  const g = viewGeometry(view, 2, 1374);
  expect(audioToX(g, t0)).toBeGreaterThanOrEqual(0);
  expect(audioToX(g, t1)).toBeLessThanOrEqual(1374);
});

test("fitView centres at or above the maximum and accepts a moving maximum", () => {
  const below = { bars: 212, centerAudioS: 900 };
  expect(fitView(below, limits.max, limits.pairCentre)).toBe(below);
  expect(fitView({ bars: 0, centerAudioS: -12 }, limits.max, limits.pairCentre)).toEqual({ bars: 2, centerAudioS: -12 });
  const fitted = { bars: limits.max, centerAudioS: limits.pairCentre };
  expect(fitView({ bars: limits.max, centerAudioS: 5 }, limits.max, limits.pairCentre)).toEqual(fitted);
  expect(fitView({ bars: 600, centerAudioS: 5 }, limits.max, limits.pairCentre)).toEqual(fitted);
  expect(fitView(fitted, 400, -17)).toEqual({ bars: 400, centerAudioS: -17 });
  expect(fitView(fitted, 500, -17)).toBe(fitted);
});

test("a burst of decoded wheel actions accumulates both bars and centre", () => {
  const actions: WheelAction[] = [
    { kind: "step", dir: 1 }, { kind: "step", dir: 1 }, { kind: "step", dir: 1 }, { kind: "step", dir: -1 },
    { kind: "factor", by: 1.5 }, { kind: "pan", audioS: 5.5 }, { kind: "pan", audioS: -2 },
  ];
  const opening = { bars: 8, centerAudioS: 6 };
  const next = actions.reduce((now, action) => applyWheel(now, action, limits), opening);
  expect(next.bars).toBeCloseTo(24, 5);
  expect(next.centerAudioS).toBe(9.5);
  expect(opening).toEqual({ bars: 8, centerAudioS: 6 });
});

test("panning stops at the maximum and the first zoom in returns to the window", () => {
  const fit = applyWheel({ bars: 460, centerAudioS: 14 }, { kind: "step", dir: 1 }, limits);
  expect(fit).toEqual({ bars: limits.max, centerAudioS: limits.pairCentre });
  expect(applyWheel(fit, { kind: "pan", audioS: 3 }, limits)).toBe(fit);
  expect(applyWheel(fit, { kind: "factor", by: 2 }, limits)).toBe(fit);
  const step = applyWheel(fit, { kind: "step", dir: -1 }, limits);
  expect(step.bars).toBeCloseTo(344.361, 3);
  expect(step.centerAudioS).toBe(limits.windowCentre);
  expect(applyWheel(fit, { kind: "factor", by: 0.5 }, limits)).toEqual({ bars: 243.5, centerAudioS: 8 });
  expect(zoomView(fit, 212, limits)).toEqual({ bars: 212, centerAudioS: 8 });
  expect(zoomView(step, 2, limits).centerAudioS).toBe(step.centerAudioS);
  expect(applyWheel(step, { kind: "pan", audioS: 10000 }, limits).centerAudioS).toBe(10008);
});

test("the wheel listener and layout sync settle after a burst without replaying older views", () => {
  // Run the real listener and sync callback with a simulated parent, without a DOM renderer.
  const source = readFileSync(new URL("../src/components/transitions/TransitionWaveform.tsx", import.meta.url), "utf8");
  const block = (start: string, end: string) => {
    const from = source.indexOf(start), to = source.indexOf(end, from);
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    return source.slice(from, to);
  };
  const code = new Bun.Transpiler({ loader: "tsx" }).transformSync([
    block("  useLayoutEffect(() => {", "  function color("),
    block("  function geom(", "  /** The bands change"),
    block("  // Over the whole stage", "\n  return (\n    <div\n      ref={stage}"),
  ].join("\n"));

  const opening = { bars: 8, centerAudioS: 8 };
  const viewNow = { current: opening };
  const wheelReports = { current: [] as TransitionView[] };
  const reports: TransitionView[] = [];
  const props = {
    view: opening, out: { grid, rate: 1, anchorS: 0 }, maxBars: limits.max,
    pairCentre: limits.pairCentre, windowCentre: limits.windowCentre,
    onViewChange: (next: TransitionView) => reports.push(next),
  };
  let onWheel!: (e: Partial<WheelEvent>) => void;
  let syncView!: () => void;
  const stage = { current: { addEventListener: (_name: string, listener: typeof onWheel) => { onWheel = listener; } } };
  const scope = {
    view: opening, viewNow, wheelReports, live: { current: { props } }, stage, size: { current: { w: 1000 } },
    useEffect: (install: () => void) => install(), useLayoutEffect: (sync: () => void) => { syncView = sync; },
    applyWheel, barSeconds, viewGeometry, knobWheelPx, wheelGate, WHEEL_GAP_MS, WHEEL_PX,
  };
  new Function("scope", `const { ${Object.keys(scope).join(", ")} } = scope;\n${code}`)(scope);
  const render = (stored: TransitionView) => {
    props.view = fitView(stored, props.maxBars, props.pairCentre);
    syncView();
  };
  const wheel = (event: Partial<WheelEvent>) => onWheel({ deltaX: 0, preventDefault() {}, ...event });
  wheel({ shiftKey: true, deltaY: 100, timeStamp: 0 });
  wheel({ deltaY: 50 });
  wheel({ ctrlKey: true, deltaY: -10 });
  expect(reports).toHaveLength(3);
  const latest = reports[2];
  expect(latest.bars).toBeCloseTo(8 * Math.SQRT2 * Math.exp(-0.02), 6);
  expect(latest.centerAudioS).toBeCloseTo(8 + 50 * (2 * 8 * Math.SQRT2) / 1000, 6);
  render(reports[0]);
  expect(viewNow.current).toBe(latest);
  render(latest);
  expect(viewNow.current).toBe(latest);
  expect(reports).toHaveLength(3);

  // An overview drag can land on the same coordinates as an earlier report and still overrides the wheel ref.
  const overview = { ...reports[0] };
  render(overview);
  expect(viewNow.current).toBe(overview);
  expect(wheelReports.current).toHaveLength(0);

  for (let i = 0; i < 60; i++) wheel({ shiftKey: true, deltaY: i % 2 ? -100 : 100, timeStamp: 200 + i * 200 });
  for (let i = 0; i < 60; i++) wheel({ ctrlKey: true, deltaY: i % 2 ? -10 : 10 });
  expect(reports).toHaveLength(123);
  expect(wheelReports.current).toHaveLength(16);
  const finalReport = reports[122];
  render(reports[107]); // oldest echo still in the list
  expect(viewNow.current).toBe(finalReport);
  render(finalReport);
  expect(viewNow.current).toBe(finalReport);
  expect(reports).toHaveLength(123);

  props.maxBars = 32;
  props.pairCentre = -2;
  render({ bars: 60, centerAudioS: 14 }); // a window commit changed the pair's extent
  expect(viewNow.current).toEqual({ bars: 32, centerAudioS: -2 });
  render(opening);
  expect(viewNow.current).toBe(opening);
  expect(wheelReports.current).toHaveLength(0);
  expect(reports).toHaveLength(123);
});

test("the editor's log slider round trips from the whole pair to 2 bars", () => {
  for (const max of [32, limits.max]) {
    expect(sliderToViewZoom(0, max)).toBe(max);
    expect(sliderToViewZoom(1, max)).toBe(2);
    expect(viewZoomToSlider(max, max)).toBe(0);
    expect(viewZoomToSlider(2, max)).toBe(1);
    for (const bars of [2, 5.7, 8, max * 0.75, max]) {
      expect(sliderToViewZoom(viewZoomToSlider(bars, max), max)).toBeCloseTo(bars, 9);
    }
  }
});

test("far zoom thins beats, bars and labels in CSS pixels", () => {
  expect(gridDensity(24)).toBe("beats");
  expect(gridDensity(23.99)).toBe("bars");
  expect(gridDensity(10)).toBe("bars");
  expect(gridDensity(9.99)).toBe("fours");
  expect(gridDensity(5)).toBe("fours");
  expect(gridDensity(4.99)).toBe("sixteens");
  // Lines never closer than 10 px, down to the widest view the editor allows (1.25 px a bar and wider).
  for (const barPx of [24, 10, 9.99, 5, 4.99, 1.25]) expect(barPx * GRID_BAR_EVERY[gridDensity(barPx)]).toBeGreaterThanOrEqual(10);
  for (let bars = 2; bars <= 32; bars++) expect(editorLabelEvery(1374 / bars)).toBe(1);
  expect(editorLabelEvery(34)).toBe(1);
  expect(editorLabelEvery(33.99)).toBe(4);
  expect(editorLabelEvery(8.5)).toBe(4);
  expect(editorLabelEvery(8.49)).toBe(8);
  expect(editorLabelEvery(1374 / limits.max)).toBe(16);
  expect(editorLabelEvery(1.5)).toBe(32);
});

test("1-, 4- and 8-bar windows at far zoom have only a body target", () => {
  for (const bars of [1, 4, 8]) {
    const width = 1374 * bars / limits.max;
    const left = 300 - width / 2, right = 300 + width / 2;
    expect(hitTestWindow(left, left, right)).toBe("body");
    expect(hitTestWindow(right, left, right)).toBe("body");
    expect(hitTestWindow(320, left, right)).toBe("body");
    expect(hitTestWindow(320.01, left, right)).toBeNull();
  }
  expect(hitTestWindow(280, 280, 320)).toBe("start");
  expect(hitTestWindow(320, 280, 320)).toBe("end");
});
