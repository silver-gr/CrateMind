import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TransitionOverview, followWindow, playingAt } from "../src/components/transitions/TransitionOverview";
import type { BeatGrid } from "../src/lib/beatGrid";
import type { PartChip } from "../src/lib/partStrip";
import { PAIR_COPY, bracketEdges } from "../src/lib/transitions/brackets";
import type { LaneSpec } from "../src/lib/transitions/dualWaveform";

const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
const out: LaneSpec = { trackId: 1, revision: 1, grid, duration: 160, rate: 1, anchorS: 80 };
const inn: LaneSpec = { trackId: 2, revision: 1, grid, duration: 80, rate: 0.8, anchorS: 40 };
const win = { outStartS: 80, inStartS: 40, bars: 8 };
const chip = (start_s: number, end_s: number): PartChip => ({
  start_s, end_s, kind: "groove", name: "Groove", part: "Groove", short: "Groove", bars: (end_s - start_s) / 2, unsure: false,
});
const outChips = [chip(0, 64), chip(64, 96), chip(96, 128), chip(128, 160)];
const inChips = [chip(0, 16), chip(16, 40), chip(40, 64), chip(64, 80)];
const brackets = {
  out: { kind: "end" as const, atS: 96, edges: bracketEdges("end", outChips, win, out, inn), label: PAIR_COPY.outEnd },
  in: { kind: "start" as const, atS: 40, edges: bracketEdges("start", inChips, win, out, inn), label: PAIR_COPY.inStart },
};
const render = (props: Partial<ComponentProps<typeof TransitionOverview>> = {}) => renderToStaticMarkup(
  <TransitionOverview out={out} in={inn} window={win} view={{ centerAudioS: 8, bars: 16 }} onViewChange={() => {}} {...props} />,
);

describe("the overview's playheads (2026-12-18)", () => {
  const deck = (trackId: number, playing: boolean, positionS: number) => ({ trackId, playing, positionS, grid: null, duration: 200, ready: true, rate: 1 });
  test("a track's position comes from whichever deck plays it, and from none that is loaded and still", () => {
    expect(playingAt({ A: deck(1, true, 42), B: deck(2, false, 9) }, 1)).toBe(42);
    expect(playingAt({ A: deck(1, true, 42), B: deck(2, false, 9) }, 2)).toBeNull();
    expect(playingAt({ A: deck(3, true, 1), B: deck(1, true, 7) }, 1)).toBe(7);
    expect(playingAt({ A: null, B: null }, 1)).toBeNull();
  });
  test("nothing playing draws no line; the lines are drawn after the cards, over them", () => {
    expect(render({ outChips, inChips, brackets })).not.toContain("data-overview-playhead");
    const source = readFileSync(new URL("../src/components/transitions/TransitionOverview.tsx", import.meta.url), "utf8");
    expect(source.indexOf("<OverviewPlayheads ")).toBeGreaterThan(source.indexOf("data-overview-card={side}"));
    expect(source).toMatch(/data-overview-playhead=\{side\}\s+className=\{cn\("pointer-events-none absolute z-30 /);
  });
});

describe("the overview's part rows", () => {
  test("two strips use the track spans and carry two bracket sliders and the viewport", () => {
    const html = render({ outChips, inChips, brackets });
    expect(html.match(/data-part-strip=/g)).toHaveLength(2);
    expect(html).toContain(`aria-label="${PAIR_COPY.outParts}"`);
    expect(html).toContain(`aria-label="${PAIR_COPY.inParts}"`);
    expect(html).not.toContain('role="status"');
    expect(html.match(/role="slider"/g)).toHaveLength(3);
    expect(html).toContain("data-overview-viewport=");
    expect(html).toContain(`data-strip-bracket="end" aria-label="${PAIR_COPY.outEnd}"`);
    expect(html).toContain(`data-strip-bracket="start" aria-label="${PAIR_COPY.inStart}"`);
    // Both ends of a row are rounded, so its blocks stand on whole pixels.
    expect(html).toContain('left:round(18.750%, 1px);width:calc(round(81.250%, 1px) - round(18.750%, 1px))');
    expect(html.match(/data-overview-tray=/g)).toHaveLength(2);
    expect(html).toContain("data-overview-link");
    // The window fills only the gap between two bracketed rows.
    expect(html).toMatch(/data-overview-window="true" class="[^"]*inset-y-9/);
    expect(html).toContain('stroke-dasharray="3 3"');
  });

  test.each(["out", "in"] as const)("keeps the waveform on the opposite side from the %s chips", side => {
    const props = side === "out" ? { outChips, inChips: [] } : { inChips };
    const html = render({ ...props, brackets: { [side]: brackets[side] } });
    expect(html.match(/data-part-strip=/g)).toHaveLength(1);
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html.match(/role="slider"/g)).toHaveLength(2);
    expect(html).toContain(`aria-label="${side === "out" ? PAIR_COPY.outParts : PAIR_COPY.inParts}"`);
    expect(html).not.toContain("data-overview-link");
    expect(html).toMatch(/data-overview-window="true" class="[^"]*inset-y-1 /);
  });

  test("keeps both waveforms and the viewport when neither track has parts", () => {
    const html = render();
    expect(html.match(/role="status"/g)).toHaveLength(2);
    expect(html.match(/role="slider"/g)).toHaveLength(1);
    expect(html).toContain("data-overview-viewport=");
    expect(html).not.toContain("data-part-strip");
    expect(html).not.toContain("data-overview-link");
  });

  test("draws chips without handles or link when no brackets are provided", () => {
    const html = render({ outChips, inChips: inChips.map(c => ({ ...c, bars: 0 })) });
    expect(html.match(/data-part-strip=/g)).toHaveLength(2);
    expect(html.match(/role="slider"/g)).toHaveLength(1);
    expect(html).not.toContain("data-strip-bracket");
    expect(html).not.toContain("data-overview-link");
  });
});

describe("followWindow", () => {
  test("preserves the shifted view while both window edges are visible", () => {
    expect(followWindow(6, 12, 16)).toBe(6);
    expect(followWindow(12, 12, 16)).toBe(12);
    expect(followWindow(4, 12, 16)).toBe(4);
  });

  test("centres the window after it moves past either edge of the view", () => {
    expect(followWindow(-20, 12, 16)).toBe(8);
    expect(followWindow(30, 12, 16)).toBe(8);
    expect(followWindow(30, 8, 16)).toBe(8);
  });

  test("shows the start when the whole window cannot fit", () => {
    expect(followWindow(30, 10, 30)).toBe(9);
  });
});

test("the dialog gives only counted chips brackets and sends their edits through commitWindow", () => {
  const dialog = readFileSync(new URL("../src/components/transitions/TransitionEditorDialog.tsx", import.meta.url), "utf8");
  const laneData = dialog.slice(dialog.indexOf("function useLaneData("), dialog.indexOf("function TrackCard("));
  expect(laneData).toContain("usePartChips(structure, grid, duration)");
  const setup = dialog.slice(dialog.indexOf("const brackets = useMemo"), dialog.indexOf("const curves = useMemo"));
  expect(setup).toContain("if (!lanes || cut) return;");
  expect(setup).toContain("chips.every(chip => chip.bars > 0)");
  expect(setup).toContain('bracketEdges("end", out.chips, w, lanes.out, lanes.in)');
  expect(setup).toContain('bracketEdges("start", inn.chips, w, lanes.out, lanes.in)');
  const handler = dialog.slice(dialog.indexOf("const onBracket ="), dialog.indexOf("const stepHistory ="));
  expect(handler).toMatch(/if \(confirmClose\) return;[\s\S]*commitWindow\(bracketWindow\(/);
  expect(handler).toContain('kind === "end" ? "bar" : "beat", true');
  expect(handler).not.toContain("dispatch(");
});
