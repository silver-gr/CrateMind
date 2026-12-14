import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ZoomControls } from "../src/components/transitions/TransitionLength";
import { TAG_SHARE, overviewTagDims } from "../src/components/transitions/TransitionOverview";
import { StageStrip, TransitionWaveform } from "../src/components/transitions/TransitionWaveform";
import { Button } from "../src/components/ui/button";
import type { BeatGrid } from "../src/lib/beatGrid";
import { ZOOM_MIN_BARS } from "../src/lib/deckScroll";
import { CONTROL_COPY, EDITOR_COPY, MIX_COPY, STRUCTURE_COPY, type StretchChip } from "../src/lib/transitions/copy";
import {
  LANE_GAP, STRIP_HEIGHT, VIEW_MIN_BARS, WAVEFORM_COPY, markLabelPlacement, stageHeight, wheelGate, zoomStep, type LaneSpec, type WheelGesture,
} from "../src/lib/transitions/dualWaveform";
import {
  BAND_GAP, BAND_HEIGHT, BODY_PAD_Y, DIALOG_BORDER, EDITOR_MAX_WIDTH, EDITOR_TOP, HEADER_HEIGHT, LANE_MAX, OPTIONS_WIDTH,
  OVERVIEW_HEIGHT, OVERVIEW_GAP, PLAY_SIZE, TOAST_BAND, editorFit, editorHeight,
} from "../src/lib/transitions/editorLayout";

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const dialog = src("components/transitions/TransitionEditorDialog.tsx");
const waveform = src("components/transitions/TransitionWaveform.tsx");
const noop = () => {};
const greek = /[Ͱ-Ͽἀ-῿]/;

describe("the editor fits its lanes to the app window", () => {
  test("the stage, the editor and where it stands", () => {
    expect(stageHeight(LANE_MAX)).toBe(2 * LANE_MAX + LANE_GAP + STRIP_HEIGHT);
    expect(editorHeight(0)).toBe(396);
    expect(editorHeight(244)).toBe(884);
    expect(editorHeight(244)).toBe(HEADER_HEIGHT + 2 * BODY_PAD_Y + OVERVIEW_HEIGHT + OVERVIEW_GAP + stageHeight(244) + BAND_GAP + BAND_HEIGHT + DIALOG_BORDER);
    expect(OVERVIEW_GAP).toBe(8);
    expect(BAND_GAP).toBe(12);
    expect(BAND_HEIGHT).toBe(212);
    expect(EDITOR_TOP).toBe("calc(var(--cm-titlebar-height) + 1rem)");
  });

  test.each([
    [1300, 976, 290, false],
    [1294, 976, 290, false],
    [1293, 884, 244, false],
    [1080, 884, 244, false],
    [900, 828, 216, false],
    [768, 696, 150, false],
    [767, 695, 150, true],
    [700, 628, 150, true],
  ])("at %i px the editor is %i px with %i px lanes and scroll=%s", (windowHeight, height, laneHeight, scroll) => {
    expect(editorFit(windowHeight, 40)).toEqual({ height, lane: laneHeight, scroll });
  });

  test("the dialog centres the full-width stage above the picker and 304 px of options", () => {
    expect(dialog).toContain("top: EDITOR_TOP");
    expect(dialog).toContain("height: fit.height, maxWidth: EDITOR_MAX_WIDTH");
    expect(EDITOR_MAX_WIDTH).toBe(1920);
    expect(dialog).toContain("cm-dense right-4 left-4 mx-auto");
    expect(dialog).toContain('fit.scroll && "overflow-y-auto"');
    expect(dialog).not.toContain("min-h-40");
    expect(dialog).not.toMatch(/<TransitionWaveform[^>]*flex-1/);
    expect(dialog).not.toContain("bottom-4");
    expect(waveform).not.toContain("BADGE_H");
    expect(waveform).not.toContain("size.current.h -");
    expect(OPTIONS_WIDTH).toBe(304);
    expect(dialog).toContain('<div data-editor-band className="grid shrink-0 gap-4"');
    expect(dialog).toContain('height: BAND_HEIGHT, gridTemplateColumns: `minmax(0,1fr) ${OPTIONS_WIDTH}px`');
    expect(dialog).toContain('<div data-editor-options className="flex min-w-0 flex-col">');
    expect(dialog.indexOf("<TransitionWaveform")).toBeLessThan(dialog.indexOf("data-editor-band"));
    expect(dialog.indexOf("data-editor-band")).toBeLessThan(dialog.indexOf("<TransitionPresets"));
    expect(dialog.indexOf("<TransitionPresets")).toBeLessThan(dialog.indexOf("data-editor-options"));
    expect(dialog.indexOf("data-editor-options")).toBeLessThan(dialog.indexOf("<TransitionParams"));
  });

  test("the warnings live only in the strip, which never wraps; the placeholder keeps «Διάρκεια»", () => {
    expect(dialog).toContain("stripStart: <TransitionWarnings");
    expect(dialog.match(/<TransitionWarnings/g)?.length).toBe(1);
    expect(src("components/transitions/TransitionLength.tsx")).not.toContain("flex-wrap");
    expect(src("components/transitions/TransitionStructureTiming.tsx")).not.toContain("<p");
    expect(dialog).toContain("stripCenter: duration");
    expect(dialog).toContain("center={cut ? null : duration}");
  });
});

describe("the stage", () => {
  const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
  const lane = (trackId: number, anchorS: number): LaneSpec => ({ trackId, revision: 1, grid, duration: 300, rate: 1, anchorS });
  const chip = (label: string): StretchChip => ({ tone: "amber", label, title: label });
  const render = (stripStart?: React.ReactNode, laneHeight = LANE_MAX) => renderToStaticMarkup(
    <TransitionWaveform out={lane(1, 120)} in={lane(2, 16)} window={{ outStartS: 120, bars: 8 }} view={{ centerAudioS: 8, bars: 16 }}
      laneHeight={laneHeight} maxBars={202} pairCentre={82} windowCentre={8}
      curves={null} loopBeats={null} playhead={() => null} drawRef={createRef() as React.MutableRefObject<(() => void) | null>}
      onWindowChange={noop} onViewChange={noop}
      slots={{ play: <Button size="icon-lg" data-play-button />, outCorner: <i data-slot="out" />, inStart: <i data-slot="in-start" />, inCorner: <i data-slot="in" />, stripStart, stripCenter: <i data-slot="center" />, stripEnd: <i data-slot="end" /> }} />,
  );

  test.each([[244, 530], [290, 622], [216, 474]])("with %i px lanes the dark stage is %i px and its controls are siblings of the lanes", (laneHeight, height) => {
    const html = render(undefined, laneHeight);
    expect(html).toMatch(new RegExp(`^<div data-theme="dark" data-transition-stage="true"[^>]*style="height:${height}px"`));
    const wrapAt = html.indexOf("data-transition-waveform");
    expect(html.slice(wrapAt, html.indexOf(">", wrapAt))).toContain(`height:${height - STRIP_HEIGHT}px`);
    const wrapEnd = html.indexOf("</div>", html.indexOf("</canvas>", wrapAt));
    expect(html.slice(wrapEnd)).toMatch(/^<\/div><div data-stage-play/);
    for (const marker of ["data-stage-play", 'data-lane-corner="out"', 'data-lane-corner="in-start"', 'data-lane-corner="in"', "data-stage-strip"]) {
      expect(html.indexOf(marker)).toBeGreaterThan(wrapEnd);
    }
    const play = html.slice(html.indexOf("<div data-stage-play"), html.indexOf('<div data-lane-corner="out"'));
    expect(play).toContain(`top:${laneHeight + LANE_GAP / 2}px`);
    expect(play).toContain("left-1/2 -translate-x-1/2 -translate-y-1/2");
    expect(play).toMatch(new RegExp(`\\bsize-${PLAY_SIZE / 4}\\b`));
    const strip = html.slice(html.indexOf("<div data-stage-strip"));
    expect(strip.slice(0, strip.indexOf(">"))).toContain("height:36px");
  });

  test("mark labels prefer the right, fall back left and disappear when both boxes meet play", () => {
    const play = { left: 74, right: 126, top: 0, bottom: 52 };
    const label = { width: 40, top: 4, bottom: 18 };
    expect(markLabelPlacement(20, 2, 200, label, play)).toBe(22);
    expect(markLabelPlacement(45, 2, 200, label, play)).toBe(3);
    expect(markLabelPlacement(100, 2, 200, label, play)).toBeNull();
    expect(markLabelPlacement(124, 2, 200, label, play)).toBe(126);
    expect(markLabelPlacement(180, 2, 200, label, play)).toBe(138);
    expect(markLabelPlacement(100, 2, 200, { ...label, top: 52, bottom: 66 }, play)).toBe(102);
    expect(markLabelPlacement(100, 2, 200, label)).toBe(102);
  });

  test("play hides only window grips within its horizontal clearance", () => {
    const bracket = waveform.slice(waveform.indexOf("// Window bracket:"), waveform.indexOf("const play = P.playhead()"));
    expect(waveform).toContain("const PLAY_HALF_WITH_PADDING = PLAY_SIZE / 2 + 6;");
    expect(bracket).toMatch(/ctx\.fillRect\(px - lw \/ 2, 0, lw, bottom\);\s+ctx\.fillRect\([^\n]*tick, lw\);\s+ctx\.fillRect\([^\n]*bottom - lw, tick, lw\);\s+if \(P\.slots\?\.play && Math\.abs\(x - g\.width \/ 2\) <= PLAY_HALF_WITH_PADDING \+ HANDLE_W \/ 2\) continue;\s+[^]*?ctx\.roundRect\(/);
    expect(waveform).toContain('hit === "start" || hit === "end" ? "ew-resize"');
  });

  test("the strip stays one 36 px line with three warnings in it", () => {
    const html = render(<>{[chip("Ένα"), chip("Δύο"), chip("Τρία")].map(c => <span key={c.label}>{c.label}</span>)}</>);
    const strip = html.slice(html.indexOf("<div data-stage-strip"));
    expect(html.match(/data-stage-strip/g)?.length).toBe(1);
    expect(strip.slice(0, strip.indexOf(">"))).toContain("height:36px");
    const first = strip.slice(strip.indexOf(">") + 1);
    const cell = first.slice(0, first.indexOf(">"));
    expect(cell).toContain("overflow-hidden");
    expect(cell).not.toContain("flex-wrap");
    for (const label of ["Ένα", "Δύο", "Τρία"]) expect(strip).toContain(label);
  });

  test("StageStrip: three cells keep the duration centred, and hide only an empty end cell", () => {
    const html = renderToStaticMarkup(<StageStrip start={<b>α</b>} center={<b>β</b>} />);
    expect(html).toContain("height:36px");
    expect(html).toContain("grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]");
    expect(html).toMatch(/<div aria-hidden="true" class="flex min-w-0 items-center gap-1\.5 overflow-hidden"><\/div><\/div>$/);
    const filled = renderToStaticMarkup(<StageStrip start={<b>α</b>} center={<b>β</b>} end={<b>γ</b>} />);
    expect(filled).not.toContain("aria-hidden");
    expect(filled).toMatch(/<div class="flex min-w-0 items-center gap-1\.5 overflow-hidden"><b>γ<\/b><\/div><\/div>$/);
    expect(render()).toContain('data-slot="end"');
  });
});

describe("zoom", () => {
  test("steps of √2, clamped to 2..max bars", () => {
    const max = 487;
    expect(zoomStep(8, -1, max)).toBeCloseTo(5.657, 3);
    expect(zoomStep(2, -1, max)).toBe(2);
    expect(zoomStep(32, 1, 32)).toBe(32);
    expect(zoomStep(32, 1, max)).toBeGreaterThan(32);
    expect(zoomStep(400, 1, max)).toBe(max);
    let bars = 32;
    for (let i = 0; i < 8; i++) bars = zoomStep(bars, -1, max);
    expect(bars).toBe(2);
    expect(VIEW_MIN_BARS).toBe(ZOOM_MIN_BARS);
  });

  test("the stage reports zoom and centre only in event handlers, never from an effect", () => {
    // Pin the effect and event boundaries that prevented the fast-pinch render loop (React #185).
    const effects = (source: string) => source.match(/^  use(?:Layout)?Effect\(\(\) => (?:\{\n[\s\S]*?^  }.*|[^\n]*)/gm) ?? [];
    const stageEffects = effects(waveform);
    expect(stageEffects).toHaveLength([...waveform.matchAll(/^  use(?:Layout)?Effect\(/gm)].length);
    expect(stageEffects.length).toBeGreaterThan(0);
    for (const effect of stageEffects) expect(effect).not.toContain("onViewChange");
    for (const effect of effects(dialog)) expect(effect).not.toContain("setViewState");
    expect(waveform.match(/\.onViewChange\(/g)).toHaveLength(2);
    expect(waveform).toMatch(/function reportWheel\([\s\S]*?P\.onViewChange\(next\);\n  }/);
    expect(waveform).toMatch(/function commit\([\s\S]*?P\.onViewChange\(\{ bars: P\.view\.bars, centerAudioS: center }\)/);
    const wheel = waveform.slice(waveform.indexOf("const onWheel ="), waveform.indexOf('el.addEventListener("wheel"'));
    expect(wheel.match(/\breportWheel\(/g)).toHaveLength(3);
    expect(waveform.match(/\breportWheel\(/g)).toHaveLength(4);
    expect(waveform).not.toMatch(/\bsetZoom\b|\bonZoomChange\b/);
  });

  test("wheelGate: a gesture steps at once, then once per 50 px of travel, keeping the rest", () => {
    const g: WheelGesture = { at: -Infinity, travel: 0 };
    expect(wheelGate(g, 4, 1000, 160, 50)).toBe(1);
    expect(wheelGate(g, 20, 1020, 160, 50)).toBe(0);
    expect(wheelGate(g, 20, 1040, 160, 50)).toBe(0);
    expect(wheelGate(g, 20, 1060, 160, 50)).toBe(1);
    expect(g.travel).toBe(10);
    expect(wheelGate(g, -4, 1300, 160, 50)).toBe(-1);
    expect(g.travel).toBe(0);
    expect(wheelGate(g, 0, 1310, 160, 50)).toBe(0);
    expect(g.at).toBe(1300);
    expect(wheelGate(g, -60, 1320, 160, 50)).toBe(-1);
  });

  test("wheelGate: the kept remainder stays under one step, so a reversed event never steps the old way", () => {
    const g: WheelGesture = { at: -Infinity, travel: 0 };
    expect(wheelGate(g, 4, 0, 160, 50)).toBe(1);
    expect(wheelGate(g, 120, 20, 160, 50)).toBe(1);
    expect(g.travel).toBe(20);
    expect(wheelGate(g, -1, 40, 160, 50)).toBe(0);
    // A Windows-style spin: 100 px notches, then one back.
    const w: WheelGesture = { at: -Infinity, travel: 0 };
    for (let i = 0; i < 4; i++) expect(wheelGate(w, 100, i * 40, 160, 50)).toBe(1);
    expect(wheelGate(w, -100, 160, 160, 50)).toBe(-1);
  });

  test("the stage takes the wheel: Shift steps through the gate, Ctrl (a pinch) stays smooth", () => {
    expect(waveform).toContain("const el = stage.current;");
    expect(waveform).toMatch(/if \(e\.shiftKey\) \{\s*const px = knobWheelPx\(e\);\s*const step = wheelGate\(/);
    expect(waveform).toContain("Math.exp(delta * 0.002)");
    expect(WAVEFORM_COPY.hint).toContain("Shift + ροδέλα: ζουμ");
  });

  test("ZoomControls: four Greek controls, each end off at its limit", () => {
    const max = 487;
    const renderZoom = (bars: number, canReset = true) => renderToStaticMarkup(
      <ZoomControls bars={bars} max={max} onZoom={noop} onReset={noop} canReset={canReset} />,
    );
    const html = renderZoom(8, false);
    expect(html).toContain(`aria-label="${CONTROL_COPY.zoom}"`);
    for (const label of [CONTROL_COPY.zoomOut, CONTROL_COPY.zoomIn, CONTROL_COPY.zoomReset]) expect(html).toContain(`aria-label="${label}"`);
    const button = (h: string, label: string) => { const at = h.indexOf(`aria-label="${label}"`); return h.slice(h.lastIndexOf("<button", at), h.indexOf(">", at)); };
    expect(button(html, CONTROL_COPY.zoomReset)).toContain('disabled=""');
    expect(button(html, CONTROL_COPY.zoomIn)).not.toContain('disabled=""');
    expect(button(renderZoom(2), CONTROL_COPY.zoomIn)).toContain('disabled=""');
    expect(button(renderZoom(32), CONTROL_COPY.zoomOut)).not.toContain('disabled=""');
    const widest = renderZoom(max);
    expect(button(widest, CONTROL_COPY.zoomOut)).toContain('disabled=""');
    expect(button(renderZoom(8), CONTROL_COPY.zoomReset)).not.toContain('disabled=""');
    expect(html).toContain('aria-valuetext="8 bars"');
    expect(renderZoom(5.7)).toContain('aria-valuetext="5,7 bars"');
    expect(renderZoom(212)).toContain('aria-valuetext="212 bars"');
    expect(widest).toContain('aria-valuetext="Όλο το ζεύγος · 487 bars"');
  });
});

describe("the tags on the overview", () => {
  const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
  const out: LaneSpec = { trackId: 1, revision: 1, grid, duration: 300, rate: 1, anchorS: 200 };
  const inn: LaneSpec = { trackId: 2, revision: 1, grid, duration: 300, rate: 1, anchorS: 16 };
  // Axis -200..284 s; a bar is 2 s.
  const win = { outStartS: 200, bars: 4 };
  test("a tag dims only where the view or the window lies under it", () => {
    expect(TAG_SHARE).toBe(0.3);
    expect(overviewTagDims(out, inn, { outStartS: 10, bars: 4 }, { centerAudioS: -180, bars: 8 })).toEqual({ out: true, in: false });
    expect(overviewTagDims(out, inn, win, { centerAudioS: 40, bars: 8 })).toEqual({ out: false, in: false });
    expect(overviewTagDims(out, inn, win, { centerAudioS: 270, bars: 8 })).toEqual({ out: false, in: true });
  });
});

describe("toasts stay in the window's corner", () => {
  test("the editor is an app window and a press on a toast is never a press outside it", () => {
    expect(src("lib/openWindows.ts")).toContain('"transition"');
    expect(dialog).toContain('noteWindowOpen("transition", open)');
    // The editor is only ever mounted open and closed by unmounting (SetColumn), so this cleanup is its one unregistration.
    expect(dialog).toContain('return () => noteWindowOpen("transition", false)');
    expect(dialog).toContain('closest("[data-sonner-toaster]")');
    expect(src("components/TourCoach.tsx")).toMatch(/OTHER_WINDOWS[^\n]*"transition"/);
    expect(TOAST_BAND).toBe(104);
  });

  test("the editor leaves room for a toast at 1300 and 1080 px, and meets it at 900 px", () => {
    const clearance = (windowHeight: number) => windowHeight - 40 - 16 - editorFit(windowHeight, 40).height;
    expect(clearance(1300)).toBeGreaterThanOrEqual(TOAST_BAND);
    expect(clearance(1080)).toBeGreaterThanOrEqual(TOAST_BAND);
    expect(clearance(900)).toBeLessThan(TOAST_BAND);
  });
});

const cardLoopsTab = (d: string) => {
  const card = d.slice(d.indexOf('role="alertdialog"'), d.indexOf("</DialogContent>"));
  return /onKeyDown=\{e => \{[\s\S]*e\.key !== "Tab"[\s\S]*first\.focus\(\)[\s\S]*last\.focus\(\)/.test(card);
};

describe("header and the unsaved-changes card", () => {
  test("icons in the title and on «Αποθήκευση»", () => {
    const title = dialog.slice(dialog.indexOf("<DialogTitle"), dialog.indexOf("</DialogTitle>"));
    expect(title).toContain("<Blend");
    const header = dialog.slice(dialog.indexOf("<header"), dialog.indexOf("</header>"));
    expect(header).toMatch(/<Save aria-hidden="true" \/>\{saving \? EDITOR_COPY\.saving : MIX_COPY\.save\}/);
  });

  test("the card dims the editor, Escape goes back, and its three buttons stand in order", () => {
    expect(dialog).toContain("inert={confirmClose}");
    // Escape follows the card's disabled buttons: while its save runs it does nothing (the body stays inert).
    // Then the curve step (custom-curves plan, «The interaction» 4): a running point drag, the selected point, the close.
    expect(dialog).toMatch(/onEscapeKeyDown=\{e => \{ if \(confirmClose\) \{ e\.preventDefault\(\); if \(!saving\) keepEditing\(\); return; \}\s*(?:\/\/[^\n]*\s*)?const step = escapeStep\(\{ dragging: cancelCurveRef\.current\?\.\(\) \?\? false, selected: shownSelected != null \}\);\s*if \(step === "point"\) setSelected\(null\);\s*if \(step !== "close"\) e\.preventDefault\(\);\s*\}\}/);
    // A second close request while the card is open keeps the control the card hands the focus back to.
    expect(dialog).toMatch(/if \(!dirty\) \{ onClose\(\); return; \}\s*if \(confirmClose\) return;/);
    // The card loops Tab over its own buttons (the dialog's loop would wrap onto the inert editor).
    expect(cardLoopsTab(dialog)).toBe(true);
    const card = dialog.slice(dialog.indexOf('role="alertdialog"'));
    const block = card.slice(0, card.indexOf("</DialogContent>"));
    const trash = block.indexOf("<Trash2"), pencil = block.indexOf("<Pencil"), save = block.indexOf("<Save");
    expect(trash).toBeGreaterThan(0);
    expect(pencil).toBeGreaterThan(trash);
    expect(save).toBeGreaterThan(pencil);
    expect(block.match(/disabled=\{saving\}/g)?.length).toBe(3);
    expect(block.slice(block.lastIndexOf("<Button", save))).toMatch(/^<Button autoFocus/);
  });

  test("the stage and placeholder share a single 40 px preview button; the overview keeps its gap", () => {
    expect(dialog).not.toContain("data-play-row");
    const overview = dialog.indexOf("<TransitionOverview");
    const button = dialog.indexOf("data-play-button");
    const options = dialog.indexOf("data-editor-options");
    const tempo = dialog.indexOf("<TempoMatch", options);
    const structure = dialog.indexOf("<TransitionStructureTiming", options);
    expect(options).toBeGreaterThan(overview);
    expect(tempo).toBeGreaterThan(options);
    expect(structure).toBeGreaterThan(tempo);
    expect(dialog.match(/data-play-button/g)).toHaveLength(1);
    expect(dialog).toMatch(/slots=\{\{\s*play,/);
    expect(dialog).toMatch(/<StagePlaceholder [^\n]*play=\{play\}/);
    expect(dialog).toMatch(/<div data-stage-play[^\n]*>\{play\}<\/div>/);
    expect(PLAY_SIZE).toBe(40);
    const control = dialog.slice(dialog.lastIndexOf("<Button", button), dialog.indexOf("</Button>", button));
    expect(control).toContain('size="icon-lg"');
    expect(control).toContain("onClick={togglePreview}");
    expect(control).toContain('aria-keyshortcuts="Space"');
    expect(control).toContain("disabled={!mixable && !previewing}");
    const gap = dialog.indexOf("data-overview-gap");
    expect(gap).toBeGreaterThan(overview);
    expect(gap).toBeLessThan(dialog.indexOf("<TransitionWaveform"));
    const gapTag = dialog.slice(dialog.lastIndexOf("<div", gap), dialog.indexOf("/>", gap));
    expect(gapTag).toContain('aria-hidden="true"');
    expect(gapTag).toContain("height: OVERVIEW_GAP");
  });

  test("opening focuses the pressed preset or first button without scrolling", () => {
    const focus = dialog.slice(dialog.indexOf("const focusPresets"), dialog.indexOf("const description"));
    expect(dialog).toContain("onOpenAutoFocus={focusPresets}");
    expect(focus).toContain('[data-transition-presets]');
    expect(focus).toMatch(/\[aria-pressed="true"\]'.*\?\? group.*"button".*\.focus\(\{ preventScroll: true \}\)/);
  });
});

describe("the new words are Greek", () => {
  test("copy", () => {
    for (const text of [MIX_COPY.unsavedText, MIX_COPY.keepEditing, EDITOR_COPY.unmixableChip, CONTROL_COPY.zoom, CONTROL_COPY.zoomIn,
      CONTROL_COPY.zoomOut, CONTROL_COPY.zoomReset, CONTROL_COPY.zoomWheel, STRUCTURE_COPY.scopeTip]) expect(text).toMatch(greek);
  });
});

test("the band is exactly as tall as the picker it holds (two lanes built these apart, 2026-12-14)", async () => {
  const { BAND_HEIGHT } = await import("../src/lib/transitions/editorLayout");
  const { PRESET_PICKER_HEIGHT } = await import("../src/lib/transitions/presetGroups");
  expect(BAND_HEIGHT).toBe(PRESET_PICKER_HEIGHT);
});
