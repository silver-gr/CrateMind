import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ZoomControls } from "../src/components/transitions/TransitionLength";
import { TAG_SHARE, overviewTagDims } from "../src/components/transitions/TransitionOverview";
import { StageStrip, TransitionWaveform } from "../src/components/transitions/TransitionWaveform";
import type { BeatGrid } from "../src/lib/beatGrid";
import { ZOOM_MAX_BARS, ZOOM_MIN_BARS } from "../src/lib/deckScroll";
import { CONTROL_COPY, EDITOR_COPY, MIX_COPY, STRUCTURE_COPY, type StretchChip } from "../src/lib/transitions/copy";
import {
  LANE_GAP, LANE_HEIGHT, STAGE_HEIGHT, STRIP_HEIGHT, VIEW_MAX_BARS, VIEW_MIN_BARS, WAVEFORM_COPY, wheelGate, zoomStep, type LaneSpec, type WheelGesture,
} from "../src/lib/transitions/dualWaveform";
import {
  BODY_PAD_Y, DIALOG_BORDER, EDITOR_HEIGHT, EDITOR_HEIGHT_CSS, EDITOR_TOP, HEADER_HEIGHT, LEFT_COLUMN_WIDTH, OVERVIEW_HEIGHT, OVERVIEW_GAP, PLAY_SIZE, TOAST_BAND,
} from "../src/lib/transitions/editorLayout";

/** The compact transition editor (the owner, 2026-12-10): a fixed 552 px window whose lanes never change size. */
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const dialog = src("components/transitions/TransitionEditorDialog.tsx");
const waveform = src("components/transitions/TransitionWaveform.tsx");
const noop = () => {};
const greek = /[Ͱ-Ͽἀ-῿]/;

describe("heights: one fixed number each", () => {
  test("the stage, the editor and where it stands", () => {
    expect(STAGE_HEIGHT).toBe(2 * LANE_HEIGHT + LANE_GAP + STRIP_HEIGHT);
    expect(EDITOR_HEIGHT).toBe(552);
    expect(EDITOR_HEIGHT).toBe(HEADER_HEIGHT + 2 * BODY_PAD_Y + OVERVIEW_HEIGHT + OVERVIEW_GAP + STAGE_HEIGHT + DIALOG_BORDER);
    expect(EDITOR_HEIGHT).toBeLessThanOrEqual(560);
    expect(OVERVIEW_GAP).toBe(8);
    expect(LANE_HEIGHT).toBe(190);
    expect(PLAY_SIZE).toBe(36);
    expect(EDITOR_HEIGHT_CSS).toBe("min(552px, calc(100dvh - var(--cm-titlebar-height) - 2rem))");
    expect(EDITOR_TOP).toBe("max(calc(var(--cm-titlebar-height) + 1rem), min(calc((100dvh + var(--cm-titlebar-height) - 552px) / 2), calc(100dvh - 656px)))");
  });

  test("the dialog takes them and nothing in it grows with the window", () => {
    expect(dialog).toContain("top: EDITOR_TOP");
    expect(dialog).toContain("height: EDITOR_HEIGHT_CSS");
    expect(dialog).not.toContain("min-h-40");
    expect(dialog).not.toMatch(/<TransitionWaveform[^>]*flex-1/);
    expect(dialog).not.toContain("bottom-4");
    expect(waveform).not.toContain("BADGE_H");
    expect(waveform).not.toContain("size.current.h -");
    expect(dialog).toContain(`grid-cols-[${LEFT_COLUMN_WIDTH}px_minmax(0,1fr)]`);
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
  const render = (stripStart?: React.ReactNode) => renderToStaticMarkup(
    <TransitionWaveform out={lane(1, 120)} in={lane(2, 16)} window={{ outStartS: 120, bars: 8 }} view={{ centerAudioS: 8, bars: 16 }}
      curves={null} loopBeats={null} playhead={() => null} drawRef={createRef() as React.MutableRefObject<(() => void) | null>}
      onWindowChange={noop} onViewChange={noop}
      slots={{ outCorner: <i data-slot="out" />, inStart: <i data-slot="in-start" />, inCorner: <i data-slot="in" />, stripStart, stripCenter: <i data-slot="center" />, stripEnd: <i data-slot="end" /> }} />,
  );

  test("a dark screen of 422 px; every control is a sibling of the lanes, never inside them", () => {
    const html = render();
    expect(html).toMatch(/^<div data-theme="dark" data-transition-stage="true"[^>]*style="height:422px"/);
    const wrapAt = html.indexOf("data-transition-waveform");
    const wrapEnd = html.indexOf("</div>", html.indexOf("</canvas>", wrapAt));
    for (const marker of ['data-lane-corner="out"', 'data-lane-corner="in-start"', 'data-lane-corner="in"', "data-stage-strip"]) {
      expect(html.indexOf(marker)).toBeGreaterThan(wrapEnd);
    }
    const strip = html.slice(html.indexOf("<div data-stage-strip"));
    expect(strip.slice(0, strip.indexOf(">"))).toContain("height:36px");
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
  test("steps of √2, clamped to 2..32 bars, the decks' range", () => {
    expect(zoomStep(8, -1)).toBeCloseTo(5.657, 3);
    expect(zoomStep(2, -1)).toBe(2);
    expect(zoomStep(32, 1)).toBe(32);
    let bars = 32;
    for (let i = 0; i < 8; i++) bars = zoomStep(bars, -1);
    expect(bars).toBe(2);
    expect(VIEW_MIN_BARS).toBe(ZOOM_MIN_BARS);
    expect(VIEW_MAX_BARS).toBe(ZOOM_MAX_BARS);
  });

  test("the stage reports its own zoom in the event, never from an effect", () => {
    // Two effects (the prop into the state, the state back to the parent) swapped values without end after a fast
    // pinch: React error #185 in the installed app, 2026-12-14. No DOM renderer runs effects in this suite, so the
    // source is pinned.
    expect(waveform).not.toMatch(/useEffect\(\(\) => \{[^}]*onZoomChange/);
    expect(waveform).toContain("live.current.props.onZoomChange?.(next)");
    expect(waveform).not.toMatch(/setZoom\(z =>/);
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
    const html = renderToStaticMarkup(<ZoomControls bars={8} onZoom={noop} onReset={noop} canReset={false} />);
    expect(html).toContain(`aria-label="${CONTROL_COPY.zoom}"`);
    for (const label of [CONTROL_COPY.zoomOut, CONTROL_COPY.zoomIn, CONTROL_COPY.zoomReset]) expect(html).toContain(`aria-label="${label}"`);
    const button = (h: string, label: string) => { const at = h.indexOf(`aria-label="${label}"`); return h.slice(h.lastIndexOf("<button", at), h.indexOf(">", at)); };
    expect(button(html, CONTROL_COPY.zoomReset)).toContain('disabled=""');
    expect(button(html, CONTROL_COPY.zoomIn)).not.toContain('disabled=""');
    expect(button(renderToStaticMarkup(<ZoomControls bars={2} onZoom={noop} onReset={noop} canReset />), CONTROL_COPY.zoomIn)).toContain('disabled=""');
    expect(button(renderToStaticMarkup(<ZoomControls bars={32} onZoom={noop} onReset={noop} canReset />), CONTROL_COPY.zoomOut)).toContain('disabled=""');
    expect(button(renderToStaticMarkup(<ZoomControls bars={8} onZoom={noop} onReset={noop} canReset />), CONTROL_COPY.zoomReset)).not.toContain('disabled=""');
    expect(html).toContain('aria-valuetext="8 bars"');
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

describe("toasts stand clear of the editor", () => {
  test("the editor is an app window and a press on a toast is never a press outside it", () => {
    expect(src("lib/openWindows.ts")).toContain('"transition"');
    expect(dialog).toContain('noteWindowOpen("transition", open)');
    // The editor is only ever mounted open and closed by unmounting (SetColumn), so this cleanup is its one unregistration.
    expect(dialog).toContain('return () => noteWindowOpen("transition", false)');
    expect(dialog).toContain('closest("[data-sonner-toaster]")');
    expect(src("components/TourCoach.tsx")).toMatch(/OTHER_WINDOWS[^\n]*"transition"/);
    expect(TOAST_BAND).toBe(104);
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
    expect(dialog).toMatch(/onEscapeKeyDown=\{e => \{ if \(confirmClose\) \{ e\.preventDefault\(\); if \(!saving\) keepEditing\(\); \} \}\}/);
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

  test("the preview button follows both switches in the parameter column; the overview keeps its gap", () => {
    expect(dialog).not.toContain("data-play-row");
    const params = dialog.indexOf("data-editor-params");
    const overview = dialog.indexOf("<TransitionOverview");
    const button = dialog.indexOf("data-play-button");
    const tempo = dialog.indexOf("<TempoMatch", params);
    const structure = dialog.indexOf("<TransitionStructureTiming", params);
    expect(params).toBeGreaterThan(0);
    expect(tempo).toBeGreaterThan(params);
    expect(structure).toBeGreaterThan(tempo);
    expect(button).toBeGreaterThan(structure);
    expect(button).toBeLessThan(overview);
    const control = dialog.slice(dialog.lastIndexOf("<Button", button), dialog.indexOf("</Button>", button));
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
});

describe("the new words are Greek", () => {
  test("copy", () => {
    for (const text of [MIX_COPY.unsavedText, MIX_COPY.keepEditing, EDITOR_COPY.unmixableChip, CONTROL_COPY.zoom, CONTROL_COPY.zoomIn,
      CONTROL_COPY.zoomOut, CONTROL_COPY.zoomReset, CONTROL_COPY.zoomWheel, STRUCTURE_COPY.scopeTip]) expect(text).toMatch(greek);
  });
});
