import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act, createRef, useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { toast } from "sonner";
import { TransitionEditorDialog } from "../src/components/transitions/TransitionEditorDialog";
import * as overviewUi from "../src/components/transitions/TransitionOverview";
import * as paramsUi from "../src/components/transitions/TransitionParams";
import * as stageUi from "../src/components/transitions/TransitionWaveform";
import * as dialogUi from "../src/components/ui/dialog";
import * as lengthUi from "../src/components/transitions/TransitionLength";
import { ZoomControls } from "../src/components/transitions/TransitionLength";
import { CARD_TILE_WIDTH, CARD_WIDTH, TransitionOverview, linkPath, overviewCardModes } from "../src/components/transitions/TransitionOverview";
import { TransitionPresets } from "../src/components/transitions/TransitionPresets";
import { TransitionWaveform } from "../src/components/transitions/TransitionWaveform";
import { Button } from "../src/components/ui/button";
import { api } from "../src/lib/api";
import * as beatGrid from "../src/lib/beatGrid";
import type { BeatGrid } from "../src/lib/beatGrid";
import { ZOOM_MIN_BARS } from "../src/lib/deckScroll";
import * as player from "../src/lib/player";
import { getPref, resetPrefs, setPref } from "../src/lib/prefs";
import * as trackCues from "../src/lib/trackCues";
import * as trackDownbeat from "../src/lib/trackDownbeat";
import * as structures from "../src/lib/trackStructureStore";
import { CONTROL_COPY, EDITOR_COPY, GUIDE_COPY, MIX_COPY, STRUCTURE_COPY, type StretchChip } from "../src/lib/transitions/copy";
import {
  LABEL_ROW, LANE_GAP, STAGE_BORDER, VIEW_MIN_BARS, WAVEFORM_COPY, markLabelPlacement, stageHeight, wheelGate, zoomStep, type LaneSpec, type WheelGesture,
} from "../src/lib/transitions/dualWaveform";
import {
  BAND_GAP, BAND_HEIGHT, BAND_PAD_TOP, BODY_PAD_BOTTOM, BODY_PAD_TOP, BODY_PAD_X, COMPACT_BELOW, DIALOG_BORDER, EDITOR_MAX_WIDTH, EDITOR_TOP,
  HEADER_HEIGHT, LANE_MAX, LANE_MIN, OPTIONS_HEIGHT, OPTIONS_WIDTH, OPTIONS_WIDTH_COMPACT, OVERVIEW_HEIGHT, OVERVIEW_GAP, PLAY_SIZE, TOAST_BAND, EDITOR_MIN_WIDTH, editorFit, editorHeight, editorLimits, editorWidth,
} from "../src/lib/transitions/editorLayout";
import { CLASH_BARS } from "../src/lib/transitions/presetGuide";
import { HAND_PRESETS, HAND_RECIPES, PRESETS, swapBars } from "../src/lib/transitions/presets";
import type { Preset, SetTransition, TransitionParams } from "../src/lib/transitions/types";
import type { SetTrackRow, TrackCue } from "../src/lib/types";
import { onePage } from "./onePage";

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const dialog = src("components/transitions/TransitionEditorDialog.tsx");
const waveform = src("components/transitions/TransitionWaveform.tsx");
const noop = () => {};
const greek = /[Ͱ-Ͽἀ-῿]/;

describe("the editor fits its lanes to the app window", () => {
  test("the stage, the editor and where it stands", () => {
    // Label row, lane, rail, lane, label row, inside a 1 px frame.
    expect([LABEL_ROW, LANE_GAP, STAGE_BORDER, LANE_MIN]).toEqual([22, 36, 2, 84]);
    expect(stageHeight(LANE_MAX)).toBe(2 * LANE_MAX + 2 * LABEL_ROW + LANE_GAP + STAGE_BORDER);
    expect(stageHeight(228)).toBe(2 * 228 + 82);
    expect(editorHeight(0)).toBe(525);
    expect(editorHeight(228)).toBe(981);
    expect(editorHeight(228)).toBe(HEADER_HEIGHT + BODY_PAD_TOP + BODY_PAD_BOTTOM + OVERVIEW_HEIGHT + OVERVIEW_GAP + stageHeight(228) + BAND_GAP + BAND_HEIGHT + DIALOG_BORDER);
    expect([HEADER_HEIGHT, BODY_PAD_TOP, BODY_PAD_BOTTOM, BODY_PAD_X, OVERVIEW_HEIGHT]).toEqual([56, 14, 16, 20, 92]);
    expect(OVERVIEW_GAP).toBe(12);
    expect(BAND_GAP).toBe(14);
    expect(BAND_HEIGHT).toBe(237);
    expect(EDITOR_TOP).toBe("calc(var(--cm-titlebar-height) + 1rem)");
  });

  test.each([
    [1440, 1073, 274, false],
    [1391, 1073, 274, false],
    [1390, 981, 228, false],
    [1300, 981, 228, false],
    [1080, 981, 228, false],
    [900, 827, 151, false],
    [805, 733, 104, false],
    [768, 695, 85, false],
    [765, 693, 84, false],
    [764, 692, 84, true],
    [700, 628, 84, true],
  ])("at %i px the editor is %i px with %i px lanes and scroll=%s", (windowHeight, height, laneHeight, scroll) => {
    expect(editorFit(windowHeight, 40)).toEqual({ height, lane: laneHeight, scroll });
  });

  test("a size set by hand: the lanes take the height, within the window, and nothing else moves", () => {
    // 228 px more than the default in a tall window: 114 per lane. Without it, the default for that window.
    expect(editorFit(1440, 40, 1301)).toEqual({ height: 1301, lane: 388, scroll: false });
    expect(editorFit(1440, 40, null)).toEqual(editorFit(1440, 40));
    // An odd height gives its last pixel up, as two lanes share it.
    expect(editorFit(1300, 40, 1000)).toEqual({ height: 999, lane: 237, scroll: false });
    // Never shorter than the shortest lanes, never past the window; a height kept from a larger window is cut to this one.
    expect(editorFit(1300, 40, 100)).toEqual({ height: 693, lane: LANE_MIN, scroll: false });
    expect(editorFit(900, 40, 1381)).toEqual(editorFit(900, 40));
    expect(editorFit(700, 40, 1381)).toEqual({ height: 628, lane: LANE_MIN, scroll: true });
  });

  test("a width set by hand can pass the default 1,920 px, up to the window's edges, and goes no lower than 960", () => {
    expect([editorWidth(2300), editorWidth(1440)]).toEqual([1920, 1408]);
    expect([editorWidth(2300, 2200), editorWidth(2300, 5000), editorWidth(2300, 200)]).toEqual([2200, 2268, EDITOR_MIN_WIDTH]);
    // A narrower window still squeezes it.
    expect(editorWidth(900, 2200)).toBe(868);
    expect(editorLimits({ width: 2300, height: 1300, titlebar: 40 })).toEqual({
      halfWidth: 960, minHalfWidth: 480, maxHalfWidth: 1134, height: 981, minHeight: 693, maxHeight: 1228,
    });
    // In a small window the limits never cross.
    expect(editorLimits({ width: 900, height: 700, titlebar: 40 })).toEqual({
      halfWidth: 434, minHalfWidth: 434, maxHalfWidth: 434, height: 628, minHeight: 693, maxHeight: 693,
    });
  });

  test("the dialog centres the full-width stage above the picker and 420 px of options (304 px in a compact editor)", () => {
    expect(dialog).toContain("top: EDITOR_TOP");
    expect(dialog).toContain("height: fit.height, maxWidth: width");
    expect(EDITOR_MAX_WIDTH).toBe(1920);
    expect(dialog).toContain("cm-dense right-4 left-4 mx-auto");
    // A drag of its edge is followed at once, not eased over the entrance's 240 ms.
    expect(dialog).toContain("overflow-hidden p-0 transition-none");
    // On whole pixels at an odd window width too (measured 190.5 at 2,301 px before).
    expect(dialog).toContain("marginLeft: `max(0px, round(down, calc((100% - 2rem - ${width}px) / 2), 1px))`");
    expect(dialog).toContain('fit.scroll && "overflow-y-auto"');
    expect(dialog).toContain("style={{ padding: `${BODY_PAD_TOP}px ${BODY_PAD_X}px ${BODY_PAD_BOTTOM}px` }}");
    expect(dialog).not.toContain("min-h-40");
    expect(dialog).not.toMatch(/<TransitionWaveform[^>]*flex-1/);
    expect(dialog).not.toContain("bottom-4");
    expect(waveform).not.toContain("BADGE_H");
    expect(waveform).not.toContain("size.current.h -");
    expect([OPTIONS_WIDTH, OPTIONS_WIDTH_COMPACT, COMPACT_BELOW]).toEqual([420, 304, 1100]);
    // The dialog's inner wrapper is the container the compact rules ask.
    expect(dialog).toContain("@container/editor flex min-h-0 flex-1 flex-col");
    const band = dialog.slice(dialog.indexOf("<div data-editor-band"), dialog.indexOf("<TransitionPresets"));
    expect(band).toContain("grid shrink-0 grid-cols-[minmax(0,1fr)_var(--options)] gap-4 border-t border-cm-border");
    expect(band).toContain(`@max-[${COMPACT_BELOW}px]/editor:grid-cols-[minmax(0,1fr)_var(--options-compact)]`);
    expect(band).toContain("height: BAND_HEIGHT, paddingTop: BAND_PAD_TOP, \"--options\": `${OPTIONS_WIDTH}px`, \"--options-compact\": `${OPTIONS_WIDTH_COMPACT}px`");
    expect(dialog).toContain('<div data-editor-options className="flex min-w-0 flex-col gap-2.5 border-l border-cm-border pl-4">');
    const options = dialog.slice(dialog.indexOf("data-editor-options"), dialog.indexOf("</div>\n            </div>", dialog.indexOf("<TransitionStructureTiming")));
    expect(options).toMatch(new RegExp(`<div className="flex h-5 [^"]*@max-\\[${COMPACT_BELOW}px\\]/editor:hidden">\\s*<span className="micro-label w-20 shrink-0 text-cm-muted">\\{CONTROL_COPY\\.settings\\}</span>\\s*<span className="min-w-0 flex-1 truncate text-right text-2xs text-cm-faint">\\{CONTROL_COPY\\.settingsHint\\}</span>`));
    expect(options).toContain("<TransitionParams value={p} lit={family}");
    const switches = options.slice(options.indexOf("<div data-editor-switches"));
    expect(switches.slice(0, switches.indexOf(">"))).toContain("mt-0.5 flex h-7 shrink-0 items-center justify-between");
    for (const compact of ["mt-0", "h-15", "flex-col", "gap-1"]) expect(switches.slice(0, switches.indexOf(">"))).toContain(`@max-[${COMPACT_BELOW}px]/editor:${compact}`);
    expect(switches.indexOf("<TempoMatch")).toBeLessThan(switches.indexOf("<TransitionStructureTiming"));
    expect(dialog.indexOf("<TransitionWaveform")).toBeLessThan(dialog.indexOf("data-editor-band"));
    expect(dialog.indexOf("data-editor-band")).toBeLessThan(dialog.indexOf("<TransitionPresets"));
    expect(dialog.indexOf("<TransitionPresets")).toBeLessThan(dialog.indexOf("data-editor-options"));
    expect(dialog.indexOf("data-editor-options")).toBeLessThan(dialog.indexOf("<TransitionParams"));
    expect(dialog).toContain("resolved={state.row.resolved_preset}");
  });

  test("the options column is exactly as tall at full width and compact (D16)", () => {
    const rows = 4 * 32 + 3 * 8;
    expect(OPTIONS_HEIGHT).toBe(222);
    expect(20 + 10 + rows + 10 + 2 + 28).toBe(OPTIONS_HEIGHT);
    expect(rows + 10 + (2 * 28 + 4)).toBe(OPTIONS_HEIGHT);
  });

  test("at the app's narrowest window (800 px) a picker column keeps at least 72 px, and the picker's compact rules are there", () => {
    const content = 800 - 2 * 16 - 2 * BODY_PAD_X;
    const picker = content - 16 - OPTIONS_WIDTH_COMPACT;
    expect(content).toBeLessThan(COMPACT_BELOW);
    expect((picker - 4 * 6) / 5).toBeGreaterThanOrEqual(72);
    const html = renderToStaticMarkup(<TransitionPresets value="blend" onChange={noop} />);
    // The sketches need the width of a large window; under it every cell keeps its name and its verdict.
    expect(html).toContain("@max-[1700px]/editor:gap-1.5");
    expect(html.match(/<svg[^>]*class="shrink-0 fill-none @max-\[1900px\]\/editor:hidden"/g)).toHaveLength(11);
    expect(html.match(/<button[^>]*px-2\.5[^"]*@max-\[1900px\]\/editor:px-1\.5/g)).toHaveLength(11);
  });

  test("while the draft has no anchors the planner's fitted window is what the editor shows, plays and saves", () => {
    expect(dialog).toContain("const bars = fitted?.bars ?? Math.max(1, p.bars);");
    expect(dialog).toContain("bars: fitted?.bars });");
    expect(dialog).toContain("savePayload(state, fitted)");
    expect(dialog).toContain("beatOf(grids.out, outStartS) / span, bars) : null;");
    expect(dialog).toContain("seedLine(litKey, side, p, beatFraction, halfBars, bars);");
  });

  test("picking a type that brings its place freezes the window on screen first, then makes one edit", () => {
    const pick = dialog.slice(dialog.indexOf("const pickPreset ="), dialog.indexOf("// ---- guidance"));
    expect(pick.indexOf("ensureAnchors()")).toBeGreaterThan(0);
    expect(pick.indexOf("ensureAnchors()")).toBeLessThan(pick.indexOf("dispatch({"));
    expect(pick.match(/dispatch\(/g)).toHaveLength(1);
    expect(pick).toContain("setViewState(null)");
    expect(dialog).toContain("onChange={pickPreset}");
    // A recipe picked by hand reads the structure whatever the switch says.
    expect(dialog).toContain("planLanes(timing || handRecipe)");
    expect(dialog).toContain("planLanes(timing || isRecipe(preset))");
  });

  test("the warnings live only on the rail, which never wraps; the placeholder keeps the length unless cut", () => {
    expect(dialog).toContain("railWarnings: <TransitionWarnings");
    expect(dialog.match(/<TransitionWarnings/g)?.length).toBe(1);
    expect(dialog).toContain("grid={grids && gridChip(laneUnsure(grids.out), laneUnsure(grids.in))}");
    expect(src("components/transitions/TransitionLength.tsx")).not.toContain("flex-wrap");
    expect(src("components/transitions/TransitionStructureTiming.tsx")).not.toContain("<p");
    expect(dialog).toContain("railLength: duration");
    expect(dialog).toContain("railIntro: intro");
    expect(dialog).toContain("length={cut ? null : duration}");
  });
});

describe("the stage", () => {
  const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
  const lane = (trackId: number, anchorS: number): LaneSpec => ({ trackId, revision: 1, grid, duration: 300, rate: 1, anchorS });
  const render = (railWarnings?: React.ReactNode, laneHeight = LANE_MAX) => renderToStaticMarkup(
    <TransitionWaveform out={lane(1, 120)} in={lane(2, 16)} window={{ outStartS: 120, bars: 8 }} view={{ centerAudioS: 8, bars: 16 }}
      laneHeight={laneHeight} maxBars={202} pairCentre={82} windowCentre={8}
      curves={null} loopBeats={null} playhead={() => null} drawRef={createRef() as React.MutableRefObject<(() => void) | null>}
      onWindowChange={noop} onViewChange={noop}
      slots={{ play: <Button size="icon-sm" data-play-button />, outCorner: <i data-slot="out" />, zoom: <i data-slot="zoom" />, inCorner: <i data-slot="in" />,
        railLength: <i data-slot="length" />, railWarnings, railIntro: <i data-slot="intro" /> }} />,
  );
  const tag = (html: string, marker: string) => { const at = html.indexOf(marker); return html.slice(html.lastIndexOf("<div", at), html.indexOf(">", at)); };

  test.each([[228, 538], [274, 630], [84, 250]])("with %i px lanes the framed dark stage is %i px and its controls are siblings of the lanes", (laneHeight, height) => {
    const html = render(<i data-slot="warnings" />, laneHeight);
    expect(height).toBe(stageHeight(laneHeight));
    expect(html).toMatch(new RegExp(`^<div data-theme="dark" data-transition-stage="true"[^>]*style="height:${height}px"`));
    const root = html.slice(0, html.indexOf(">"));
    expect(root).toContain("overflow-hidden rounded-[10px] border border-cm-border bg-cm-bg-2");
    // The wrap and its canvas cover both rows, both lanes and the rail.
    const wrapAt = html.indexOf("data-transition-waveform");
    expect(html.slice(wrapAt, html.indexOf(">", wrapAt))).toContain(`height:${height - STAGE_BORDER}px`);
    // The lanes' ground lies behind the wrap, the rows and the rail are the frame's own.
    const ground = html.slice(0, wrapAt).match(/<div aria-hidden="true" class="absolute inset-x-0 bg-\(--cm-wave-bg\)" style="top:(\d+)px;height:(\d+)px"><\/div>/g);
    expect(ground).toEqual([
      `<div aria-hidden="true" class="absolute inset-x-0 bg-(--cm-wave-bg)" style="top:${LABEL_ROW}px;height:${laneHeight}px"></div>`,
      `<div aria-hidden="true" class="absolute inset-x-0 bg-(--cm-wave-bg)" style="top:${LABEL_ROW + laneHeight + LANE_GAP}px;height:${laneHeight}px"></div>`,
    ]);
    const wrapEnd = html.indexOf("</div>", html.indexOf("</canvas>", wrapAt));
    const markers = ['data-lane-corner="out"', 'data-rail="length"', 'data-rail="play"', 'data-rail="warnings"', 'data-rail="intro"', 'data-lane-corner="zoom"', 'data-lane-corner="in"'];
    // In reading and Tab order, every one after the wrap.
    const at = markers.map(marker => html.indexOf(marker));
    expect(at[0]).toBeGreaterThan(wrapEnd);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    for (const marker of markers.slice(1, 5)) {
      const group = tag(html, marker);
      expect(group).toContain("absolute top-0 left-0 flex items-center");
      expect(group).toContain(`top:${LABEL_ROW + laneHeight}px;height:${LANE_GAP}px`);
      // draw() places them: React renders no transform and no width on them.
      expect(group).not.toMatch(/transform|translate|width/);
    }
    expect(tag(html, 'data-rail="play"')).toContain("data-stage-play");
    expect(tag(html, 'data-lane-corner="out"')).toContain(`class="absolute right-2" style="top:${LABEL_ROW + 8}px"`);
    expect(tag(html, 'data-lane-corner="zoom"')).toContain(`class="absolute left-2" style="bottom:${LABEL_ROW + 8}px"`);
    expect(tag(html, 'data-lane-corner="in"')).toContain(`class="absolute right-2" style="bottom:${LABEL_ROW + 8}px"`);
    const play = html.slice(html.indexOf('data-rail="play"'), html.indexOf('data-rail="warnings"'));
    expect(play).toMatch(new RegExp(`\\bsize-${PLAY_SIZE / 4}\\b`));
    for (const slot of ["out", "length", "warnings", "intro", "zoom", "in"]) expect(html).toContain(`data-slot="${slot}"`);
    expect(html).not.toContain("data-stage-strip");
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
    // ▶ left the lanes: the stage's marks pass no play box.
    expect(waveform).toContain("markLabelPlacement(x, lw, W, { width, top, bottom: top + height });");
  });

  test("the rail draws the grips by the window's width, skipping one within ▶'s placed box, and places its groups", () => {
    const rail = waveform.slice(waveform.indexOf("  function drawRail("), waveform.indexOf("  function draw() {"));
    expect(rail).toContain("const rail = railLayout({");
    expect(rail).toContain("playWidth: hasPlay ? PLAY_SIZE : 0");
    expect(rail).toContain("const wide = x1 - x0 >= NARROW_WINDOW_PX;");
    expect(rail).toContain("[[x0, hasPlay ? rail.startGrip : wide], [x1, hasPlay ? rail.endGrip : wide]]");
    for (const group of ["railLength", "railPlay", "railWarnings", "railIntro"]) expect(rail).toContain(`place(${group}.current, `);
    expect(rail).toContain('querySelector<HTMLElement>("[data-natural-width]")');
    expect(rail).toContain("warnings.style.width = width");
    expect(rail).not.toContain("maxWidth");
    // The seconds are the shown window's, written by draw() into the length's empty span.
    expect(rail).toContain('querySelector("[data-rail-seconds]")');
    expect(waveform).toContain("drawRail(ctx, ws, x0, x1, winEnd - winStart);");
    expect(waveform).not.toMatch(/PLAY_HALF_WITH_PADDING|HANDLE_W|StageStrip|STRIP_HEIGHT/);
    expect(waveform).toContain('hit === "start" || hit === "end" ? "ew-resize"');
  });

  test("the warnings slot renders whatever it is given; its width comes only from draw()", () => {
    const html = render(<>{["Ένα", "Δύο", "Τρία"].map(label => <span key={label}>{label}</span>)}</>);
    const warnings = html.slice(html.indexOf('data-rail="warnings"'), html.indexOf('data-rail="intro"'));
    for (const label of ["Ένα", "Δύο", "Τρία"]) expect(warnings).toContain(label);
    expect(render()).not.toContain('data-rail="warnings"');
  });

  test("the placeholder keeps the frame: empty rows and lanes, the notice in the outgoing lane, the rail's groups centred", () => {
    const placeholder = dialog.slice(dialog.indexOf("function StagePlaceholder("), dialog.indexOf("/**", dialog.indexOf("function StagePlaceholder(")));
    expect(placeholder).toContain('<div data-theme="dark" data-transition-stage className={STAGE_FRAME} style={{ height: stageHeight(laneHeight) }}>');
    expect(placeholder).toContain("<StageGround laneHeight={laneHeight} />");
    expect(placeholder).toContain("style={{ top: LABEL_ROW, height: laneHeight }}>{text}</div>");
    expect(placeholder).toMatch(/justify-center gap-2" style=\{\{ top: railTop, height: LANE_GAP \}\}>\s*\{length\}\s*<div data-stage-play className="flex">\{play\}<\/div>\s*\{intro\}/);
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

describe("the cards on the overview", () => {
  const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };
  const out: LaneSpec = { trackId: 1, revision: 1, grid, duration: 300, rate: 1, anchorS: 200 };
  const inn: LaneSpec = { trackId: 2, revision: 1, grid, duration: 300, rate: 1, anchorS: 16 };
  // Axis -200..284 s (484 s) on a 1,000 px strip; a bar is 2 s. The outgoing row ends at 620 px, the incoming starts at 380.
  // A whole card is 240 px and its cover alone 48, both from 4 px outside the strip.
  const win = { outStartS: 200, bars: 4 };
  const px = 1000;
  const atPx = (lane: LaneSpec, x: number) => lane.anchorS + (-200 + (x / px) * 484) * lane.rate;

  test("a card is 240 px, its cover alone 48", () => expect([CARD_WIDTH, CARD_TILE_WIDTH]).toEqual([240, 48]));

  test("a card never covers the other track's row: it shrinks to its cover, then hides", () => {
    const view = { centerAudioS: 40, bars: 1 };
    const modes = (anchorS: number) => overviewCardModes(out, { ...inn, anchorS }, win, view, undefined, px);
    // The incoming row from 143 px, the outgoing one to 857: both covers fit beside them.
    expect(modes(150)).toEqual({ out: "tile", in: "tile" });
    // From 20 px, and to 980.
    expect(modes(190)).toEqual({ out: "hidden", in: "hidden" });
  });

  test("each card is whole, a tile or hidden, by what lies under it", () => {
    // The view and the window in the middle: both whole.
    expect(overviewCardModes(out, inn, win, { centerAudioS: 40, bars: 8 }, undefined, px)).toEqual({ out: "full", in: "full" });
    // The view beside the outgoing card but clear of its cover: the cover alone.
    expect(overviewCardModes(out, inn, win, { centerAudioS: -150, bars: 8 }, undefined, px)).toEqual({ out: "tile", in: "full" });
    // The view at the strip's start, over the cover too: hidden.
    expect(overviewCardModes(out, inn, win, { centerAudioS: -195, bars: 8 }, undefined, px)).toEqual({ out: "hidden", in: "full" });
    // The window band counts as the view does.
    expect(overviewCardModes(out, inn, { outStartS: 400, bars: 4 }, { centerAudioS: 40, bars: 8 }, undefined, px)).toEqual({ out: "full", in: "tile" });
  });

  test("a bracket counts, with 6 px of room each side", () => {
    const bracket = (lane: LaneSpec, x: number, kind: "end" | "start") => ({ kind, atS: atPx(lane, x), label: "", edges: [] });
    const view = { centerAudioS: 40, bars: 8 };
    expect(overviewCardModes(out, inn, win, view, { out: bracket(out, 200, "end"), in: bracket(inn, 800, "start") }, px)).toEqual({ out: "tile", in: "tile" });
    expect(overviewCardModes(out, inn, win, view, { out: bracket(out, 241, "end") }, px).out).toBe("tile");
    expect(overviewCardModes(out, inn, win, view, { out: bracket(out, 243, "end") }, px).out).toBe("full");
    expect(overviewCardModes(out, inn, win, view, { in: bracket(inn, 970, "start") }, px).in).toBe("hidden");
  });

  test("a press on the overview hides both cards until it ends anywhere; they never take the pointer", () => {
    const overview = src("components/transitions/TransitionOverview.tsx");
    expect(overview).toContain("onPointerDownCapture={onPointerDownCapture} onPointerDown={onPointerDown}");
    const press = overview.slice(overview.indexOf("const onPointerDownCapture"), overview.indexOf("const modes ="));
    expect(press).toContain("if (e.button !== 0 || endPress.current) return;");
    for (const event of ["pointerup", "pointercancel"]) {
      expect(press).toContain(`window.addEventListener("${event}", end)`);
      expect(press).toContain(`window.removeEventListener("${event}", end)`);
    }
    expect(overview).toContain("useEffect(() => () => endPress.current?.(), []);");
    expect(overview).toContain('const modes = pressing ? { out: "hidden", in: "hidden" } as const : overviewCardModes(out, inn, win, view, brackets, stripPx);');
    expect(overview).toContain("new ResizeObserver(");
    // The view box stands 3 px over the strip and the trays 4 px beside it: the dialog clips only sideways, with that room.
    expect(dialog).toContain('"relative shrink-0 overflow-x-clip overflow-y-visible px-1" style={{ height: OVERVIEW_HEIGHT }}');
    expect(overview).toContain("top-[-3px] bottom-[-3px]");
    const html = renderToStaticMarkup(
      <TransitionOverview out={out} in={inn} window={win} view={{ centerAudioS: 40, bars: 8 }} onViewChange={noop}
        card={(side, tile) => <i data-card={side} data-tile={String(tile)} />} />,
    );
    // A strip not measured yet has no room for a card; its width is read before the first paint.
    expect(html).not.toContain("data-overview-card");
    expect(overview).toMatch(/data-overview-card=\{side\}\s+className=\{cn\("pointer-events-none /);
  });

  test("the outgoing card stands low at the left and the incoming one high at the right, each beside the other's row", () => {
    const overview = src("components/transitions/TransitionOverview.tsx");
    expect(overview).toContain('side === "out" ? "bottom-0 -left-1" : "top-0 -right-1"');
    expect(overview).toContain('outgoing ? "top-1" : "bottom-1"');
    expect(dialog).toContain('side === "out" ? "bottom-0 left-0" : "top-0 right-0"');
    // Tray 36, gap 20, tray 36.
    expect(OVERVIEW_HEIGHT).toBe(2 * (28 + 2 * 4) + 20);
  });

  test("the dashed line leaves the end bracket, turns twice with round corners and reaches the start bracket, on half pixels", () => {
    expect(linkPath(300, 200)).toBe("M299.5 36V40.5Q299.5 46.5 293.5 46.5H206.5Q200.5 46.5 200.5 52.5V56");
    expect(linkPath(200, 300)).toBe("M199.5 36V40.5Q199.5 46.5 205.5 46.5H294.5Q300.5 46.5 300.5 52.5V56");
    // Closer than two corners: the corners shrink, and nothing is NaN.
    expect(linkPath(200, 203)).toBe("M199.5 36V44.5Q199.5 46.5 201.5 46.5H201.5Q203.5 46.5 203.5 48.5V56");
  });

  test("the dialog's cards: the cover, the title over the artist, and the BPM over the key's filled pill", () => {
    const card = dialog.slice(dialog.indexOf("function TrackCard("), dialog.indexOf("function StagePlaceholder("));
    expect(card).toContain('<Artwork seed={track.id} revision={track.modified_time} className="size-9" />');
    // «Έξοδος» and «Είσοδος» are for a screen reader only.
    expect(card).toContain('aria-label={side === "out" ? EDITOR_COPY.outgoing : EDITOR_COPY.incoming}');
    expect(card).toContain("<KeyPill track={track}");
    // «137BPM», never «137.0 BPM».
    expect(card).toContain('bpm.toFixed(1).replace(".0", "") : "—"}<span className="text-2xs text-cm-faint">BPM</span>');
    // A column as wide as its text would put the title's box on a fraction.
    expect(card).toContain("ref={holdWholeWidth}");
    expect(dialog).toContain("card={trackCard}");
    expect(dialog).not.toMatch(/overviewTagDims|LaneTag|OverviewTag/);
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

  test("the editor leaves room for a toast at 1300 px, and meets it at 1080 (accepted, plan Q2) and 900 px", () => {
    const clearance = (windowHeight: number) => windowHeight - 40 - 16 - editorFit(windowHeight, 40).height;
    expect(clearance(1300)).toBeGreaterThanOrEqual(TOAST_BAND);
    expect(clearance(1080)).toBeLessThan(TOAST_BAND);
    expect(clearance(900)).toBeLessThan(TOAST_BAND);
  });
});

const cardLoopsTab = (d: string) => {
  const card = d.slice(d.indexOf('role="alertdialog"'), d.indexOf("</DialogContent>"));
  return /onKeyDown=\{e => \{[\s\S]*e\.key !== "Tab"[\s\S]*first\.focus\(\)[\s\S]*last\.focus\(\)/.test(card);
};

describe("header and the unsaved-changes card", () => {
  test("the header: icon and display title, the unsaved mark, «Αποθήκευση» without an icon, a hairline, then close", () => {
    expect(HEADER_HEIGHT).toBe(56);
    const title = dialog.slice(dialog.indexOf("<DialogTitle"), dialog.indexOf("</DialogTitle>"));
    expect(title).toContain("<Blend");
    expect(title).toContain('className="title-display truncate text-lg font-medium"');
    const header = dialog.slice(dialog.indexOf("<header"), dialog.indexOf("</header>"));
    expect(header).toContain('<header className="flex h-14 ');
    expect(header).not.toContain("<Save");
    expect(header).toMatch(/\{dirty && \([\s\S]*bg-cm-amber[\s\S]*<span className="@max-\[900px\]\/editor:sr-only">\{MIX_COPY\.unsaved\}<\/span>/);
    const save = header.indexOf("{saving ? EDITOR_COPY.saving : MIX_COPY.save}");
    const rule = header.indexOf('<span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-cm-border" />');
    const close = header.indexOf('size="icon-sm" variant="ghost" aria-label={MIX_COPY.close}');
    expect(save).toBeGreaterThan(0);
    expect(rule).toBeGreaterThan(save);
    expect(close).toBeGreaterThan(rule);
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

  test("the stage and placeholder share a single 32 px preview button; the overview keeps its gap", () => {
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
    expect(PLAY_SIZE).toBe(32);
    const control = dialog.slice(dialog.lastIndexOf("<Button", button), dialog.indexOf("</Button>", button));
    expect(control).toContain('size="icon-sm"');
    expect(control).toContain("rounded-full");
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

  test("opening focuses the pressed preset, or the dialog itself, without scrolling", () => {
    const focus = dialog.slice(dialog.indexOf("const focusPresets"), dialog.indexOf("const description"));
    expect(dialog).toContain("onOpenAutoFocus={focusPresets}");
    // Never «the first button»: that is «Οδηγίες», which a wide editor does not show, and a hidden element takes no focus.
    expect(focus).toContain('[data-transition-presets] [aria-pressed="true"]');
    expect(focus).toContain("(pressed ?? contentRef.current)?.focus({ preventScroll: true })");
  });
});

describe("the new words are Greek", () => {
  test("copy", () => {
    for (const text of [MIX_COPY.unsavedText, MIX_COPY.keepEditing, EDITOR_COPY.unmixableChip, CONTROL_COPY.zoom, CONTROL_COPY.zoomIn,
      CONTROL_COPY.zoomOut, CONTROL_COPY.zoomReset, CONTROL_COPY.zoomWheel, STRUCTURE_COPY.scopeTip]) expect(text).toMatch(greek);
  });
});

test("the band is its hairline, its padding and the taller of the picker and the options (two lanes built these apart, 2026-12-14)", async () => {
  const { BAND_HEIGHT, BAND_PAD_TOP, OPTIONS_HEIGHT } = await import("../src/lib/transitions/editorLayout");
  const { PRESET_PICKER_HEIGHT } = await import("../src/lib/transitions/presetGroups");
  expect(BAND_HEIGHT).toBe(1 + BAND_PAD_TOP + Math.max(PRESET_PICKER_HEIGHT, OPTIONS_HEIGHT));
  expect([PRESET_PICKER_HEIGHT, OPTIONS_HEIGHT, BAND_HEIGHT]).toEqual([222, 222, 237]);
});

describe("the dialog on a made-up page: what the DJ does and the window it leaves", () => {
  const at = onePage();
  type Part = [bars: number, kind: "bass" | "quiet"];
  type Stage = ComponentProps<typeof stageUi.TransitionWaveform>;
  const RealStage = stageUi.TransitionWaveform;
  let realStage = false, stage: Stage, params: ComponentProps<typeof paramsUi.TransitionParams>, sent: (TransitionParams & { from_track_id: number })[];
  let tracks: Map<number, { dto: unknown; structure: unknown; cues: TrackCue[] }>;

  beforeEach(() => {
    resetPrefs(); sent = []; tracks = new Map(); realStage = false;
    spyOn(beatGrid, "useBeatGridDtoState").mockImplementation((id => tracks.get(id!)!.dto) as never);
    spyOn(structures, "useTrackStructureState").mockImplementation((id => tracks.get(id!)!.structure) as never);
    spyOn(trackCues, "useTrackCues").mockImplementation((id => ({ cues: tracks.get(id!)!.cues })) as never);
    spyOn(trackDownbeat, "useDownbeat").mockImplementation((() => ({ value: null })) as never);
    spyOn(player, "usePlayer").mockImplementation((() => ({ slots: {}, load() {}, deckIsPlaying: () => false })) as never);
    spyOn(api, "saveSetTransition").mockImplementation((async (set_id: number, body: TransitionParams & { from_track_id: number; to_track_id: number }) => {
      sent.push(body);
      return { ...body, id: 9, set_id, persisted: true, resolved_preset: null, reasons: [], updated_at: "2026-12-23T20:00:00" };
    }) as never);
    spyOn(toast, "success").mockReturnValue("");
    spyOn(dialogUi, "Dialog").mockImplementation((({ children }: { children: ReactNode }) => children) as never);
    spyOn(dialogUi, "DialogTitle").mockImplementation((({ children }: { children: ReactNode }) => <h2>{children}</h2>) as never);
    spyOn(dialogUi, "DialogDescription").mockImplementation((({ children }: { children: ReactNode }) => <p>{children}</p>) as never);
    // The box takes the opening focus as Radix gives it: asked first, itself unless that was prevented.
    spyOn(dialogUi, "DialogContent").mockImplementation((({ ref, children, onOpenAutoFocus, onKeyDown }: ComponentProps<typeof dialogUi.DialogContent>) => {
      const own = useRef<HTMLDivElement | null>(null);
      useEffect(() => {
        const opening = new Event("open", { cancelable: true });
        onOpenAutoFocus?.(opening);
        if (!opening.defaultPrevented) own.current!.focus();
      }, []); // eslint-disable-line react-hooks/exhaustive-deps
      return <div role="dialog" tabIndex={-1} onKeyDown={onKeyDown} ref={box => { own.current = box; (ref as { current: HTMLDivElement | null }).current = box; }}>{children}</div>;
    }) as never);
    spyOn(overviewUi, "TransitionOverview").mockImplementation((() => null) as never);
    // The page has no lists that open: the two that would are read by their props.
    spyOn(lengthUi, "IntroLead").mockImplementation((() => <i data-intro-lead />) as never);
    spyOn(paramsUi, "TransitionParams").mockImplementation(((p: typeof params) => { params = p; return null; }) as never);
    spyOn(stageUi, "TransitionWaveform").mockImplementation(((p: Stage) => {
      stage = p;
      if (realStage) return <RealStage {...p} slots={undefined} />;
      return <div data-fake-stage>{p.slots?.railLength}{p.slots?.railIntro}{p.slots?.outCorner}{p.slots?.inCorner}</div>;
    }) as never);
  });
  afterEach(() => { mock.restore(); resetPrefs(); });

  const track = (id: number, bpm: number, parts: Part[], key = "8A", cues: TrackCue[] = []) => {
    const bar = 240 / bpm;
    let bars = 0;
    const sections = parts.map(([n, kind]) => {
      const section = { start_s: bars * bar, beats: 4 * n, bass: kind === "bass", level: kind === "bass" ? 1 : 0.3 };
      bars += n;
      return section;
    });
    tracks.set(id, {
      cues, structure: { quality: 1, sections, anchors: [], phrases: [] },
      dto: { bpm, straight: true, anchor_s: 0, first_downbeat_index: null, beats: null, source: "cratemind", phrases: Array.from({ length: Math.ceil(bars / 8) }, (_, i) => 8 * i * bar) },
    });
    return { position: id, profile: null, track: { id, title: `Track ${id}`, file_name: `${id}.wav`, bpm, duration: bars * bar, key_text: key, modified_time: 1 } } as unknown as SetTrackRow;
  };
  const OUT: Part[] = [[32, "quiet"], [128, "bass"], [40, "quiet"]];
  const intro = (n: number): Part[] => [[n, "quiet"], [128, "bass"], [40, "quiet"]];
  const autoRow = (bpm: number, over: Partial<SetTransition> = {}): SetTransition => ({
    id: null, set_id: 7, from_track_id: 1, to_track_id: 2, persisted: false, preset: "auto", resolved_preset: "bass_swap", reasons: [], updated_at: null,
    ...PRESETS.bass_swap, bars: swapBars(bpm), out_anchor_s: null, in_anchor_s: null, tempo_match: true, curve_points: null, ...over,
  });
  const oldRow = (over: Partial<SetTransition> = {}) => autoRow(138, { id: 3, persisted: true, resolved_preset: null, preset: "blend", ...PRESETS.blend, ...over });
  const open = (from: SetTrackRow, to: SetTrackRow, row = autoRow(from.track.bpm!)) =>
    at.render(<TransitionEditorDialog open setId={7} from={from} to={to} transition={row} onClose={noop} onSaved={noop} />);
  const pick = (preset: Preset) => at.press(at.get(`[data-preset="${preset}"]`));
  const press = (label: string) => at.press(at.get(`[aria-label="${label}"]`));
  const change = (patch: Partial<TransitionParams>) => act(async () => params.onChange(patch));
  /** The window on screen in bars of each track. */
  const shown = () => {
    const at4 = (s: number, grid: BeatGrid) => Math.round((s / beatGrid.barSeconds(grid)) * 1000) / 1000;
    return { out: at4(stage.window.outStartS, stage.out.grid), in: at4(stage.in.anchorS, stage.in.grid), bars: stage.window.bars };
  };
  /** The view's edges in bars from the window's start. */
  const view = () => {
    const centre = stage.view.centerAudioS / beatGrid.barSeconds(stage.out.grid);
    return [centre - stage.view.bars / 2, centre + stage.view.bars / 2].map(x => Math.round(x * 100) / 100 + 0);
  };
  const pair = () => [track(1, 138, OUT), track(2, 138, intro(32))] as const;

  test("a recipe one bar shorter keeps its bass swap on its line in both tracks, and the bar put back is the same window", async () => {
    await open(...pair());
    await pick("bass_swap");
    expect(shown()).toEqual({ out: 128, in: 0, bars: 48 });
    await press(CONTROL_COPY.barsLess);
    // 47 bars swap after 24: on bar 160, where the outgoing bass stops, with the incoming bass (bar 32) on it.
    expect(shown()).toEqual({ out: 136, in: 8, bars: 47 });
    await press(CONTROL_COPY.barsMore);
    expect(shown()).toEqual({ out: 128, in: 0, bars: 48 });
    // Longer than the intro: the incoming track starts at its beginning, and the way back ends where it began.
    for (let i = 0; i < 12; i++) await press(CONTROL_COPY.barsMore);
    expect(shown()).toEqual({ out: 120, in: 0, bars: 60 });
    for (let i = 0; i < 12; i++) await press(CONTROL_COPY.barsLess);
    expect(shown()).toEqual({ out: 128, in: 0, bars: 48 });
  });
  test("with a short outro the window ends with the track, and the next bass still comes in on the swap", async () => {
    await open(track(1, 138, [[32, "quiet"], [128, "bass"], [16, "quiet"]]), track(2, 138, intro(32)));
    await pick("bass_swap");
    expect(shown()).toEqual({ out: 128, in: 0, bars: 48 });
    await press(CONTROL_COPY.barsLess);
    expect(shown()).toEqual({ out: 129, in: 8, bars: 47 });
    await press(CONTROL_COPY.barsMore);
    expect(shown()).toEqual({ out: 128, in: 0, bars: 48 });
  });
  test("on the lanes [ and ] and the window's edges set a recipe's length the same way", async () => {
    realStage = true;
    // The one call of the stage's drawing that the page does not know.
    const box = at.document.createElement.bind(at.document);
    at.document.createElement = tag => Object.assign(box(tag), { toggleAttribute() {} });
    await open(...pair());
    await pick("bass_swap");
    const lanes = at.get("[data-transition-waveform]");
    const drag = async (fromX: number, toX: number) => {
      const mouse = { pointerId: 1, isPrimary: true, button: 0, clientY: 200 };
      await at.send(lanes, "pointerdown", { ...mouse, clientX: fromX });
      await at.send(lanes, "pointermove", { ...mouse, clientX: toX });
      await at.send(lanes, "pointerup", { ...mouse, clientX: toX });
    };
    lanes.rect = { x: 0, y: 0, width: 960, height: 400 };
    await at.measured(lanes);
    lanes.focus();
    await at.key("BracketLeft", "[");
    expect(shown()).toEqual({ out: 144, in: 16, bars: 32 });
    await press(EDITOR_COPY.undo);
    expect(shown()).toEqual({ out: 128, in: 0, bars: 48 });
    // 96 bars on 960 px: the window stands from 240 to 720.
    for (const [from, to] of [[720, 640], [240, 320]]) {
      await act(async () => stage.onViewChange({ bars: 96, centerAudioS: 24 * 240 / 138 }));
      await drag(from, to);
      expect([from, shown()]).toEqual([from, { out: 136, in: 8, bars: 40 }]);
      await press(EDITOR_COPY.undo);
    }
  });
  test("a length edit leaves the waveforms still; the opening view opens again only when the window outgrows it", async () => {
    await open(...pair());
    await pick("bass_swap");
    expect(view()).toEqual([-24, 72]);
    await press(CONTROL_COPY.barsLess);
    expect(view()).toEqual([-32, 64]);
    // Zoomed in on the swap, which stays where it was on screen.
    await act(async () => stage.onViewChange({ bars: 8, centerAudioS: 24 * 240 / 138 }));
    await press(CONTROL_COPY.barsMore);
    expect(view()).toEqual([28, 36]);
    await at.unmount();
    await open(...pair());
    await pick("short_lull");
    expect([shown().bars, view()]).toEqual([4, [-2, 6]]);
    const field = at.get('input[role="spinbutton"]');
    await at.type(field, "24");
    await at.key("Enter", "Enter");
    expect(shown()).toEqual({ out: 136, in: 8, bars: 24 });
    expect(view()).toEqual([-12, 36]);
    await press(EDITOR_COPY.undo);
    expect([shown().bars, view()]).toEqual([4, [-2, 6]]);
  });
  test("an older type keeps its starts when only its length changes", async () => {
    await open(...pair(), oldRow({ out_anchor_s: 100 * 240 / 138, in_anchor_s: 0 }));
    await press(CONTROL_COPY.barsLess);
    expect(shown()).toEqual({ out: 100, in: 0, bars: 7 });
  });

  test("a setting or «Ταίριασμα tempo» changes on the window on screen, never another one", async () => {
    setPref("transitionStructureTiming", true);
    await open(track(1, 138, OUT), track(2, 140, intro(16)));
    const before = shown();
    expect(before).toEqual({ out: 144, in: 0, bars: 32 });
    await change({ filter_curve: "hpf_half_out" });
    expect(shown()).toEqual(before);
    await press(EDITOR_COPY.undo);
    expect(shown()).toEqual(before);
    expect(at.all("[data-unsaved-mark]")).toHaveLength(0);
    await at.unmount();
    // The switch off, as it is by default: «Αυτόματο» does not read the structure, the type it leaves behind does.
    setPref("transitionStructureTiming", false);
    await open(track(1, 138, OUT), track(2, 140, intro(16)));
    const loose = shown(), tempo = () => at.get('[data-editor-switches] [role="switch"]');
    expect(loose).toEqual({ out: 151, in: 0, bars: 48 });
    for (const on of ["false", "true"]) {
      await at.press(tempo());
      expect([tempo().getAttribute("aria-checked"), shown()]).toEqual([on, loose]);
    }
  });
  test("where no window fits, a setting saves no place", async () => {
    const [from, to] = pair();
    (from.track as { duration: number | null }).duration = null;
    await open(from, to);
    await change({ filter_curve: "hpf_half_out" });
    await act(async () => { at.all("button").find(b => b.textContent === MIX_COPY.save)!.click(); });
    expect(sent[0]).toMatchObject({ filter_curve: "hpf_half_out", out_anchor_s: null, in_anchor_s: null });
  });

  test("«Αποθήκευση» closes the editor once the row is saved; a failed save, or an edit made meanwhile, keeps it open", async () => {
    let closed = 0;
    const show = () => { const [from, to] = pair(); return at.render(<TransitionEditorDialog open setId={7} from={from} to={to} transition={autoRow(138)} onClose={() => { closed++; }} onSaved={noop} />); };
    const save = () => act(async () => { at.all("button").find(b => b.textContent === MIX_COPY.save)!.click(); });
    await show();
    await change({ filter_curve: "hpf_half_out" });
    await save();
    expect([sent.length, closed]).toEqual([1, 1]);
    await at.unmount();

    const failed = spyOn(toast, "error").mockReturnValue("");
    spyOn(api, "saveSetTransition").mockImplementation((async () => { throw new Error("offline"); }) as never);
    await show();
    await change({ filter_curve: "hpf_half_out" });
    await save();
    expect(failed).toHaveBeenCalledWith(EDITOR_COPY.saveFailed);
    expect(closed).toBe(1);
    await at.unmount();

    let answer!: () => void;
    spyOn(api, "saveSetTransition").mockImplementation(((set_id: number, body: TransitionParams) => new Promise(done => {
      answer = () => done({ ...body, id: 9, set_id, persisted: true, resolved_preset: null, reasons: [], updated_at: "2026-12-28T15:00:00" });
    })) as never);
    await show();
    await change({ filter_curve: "hpf_half_out" });
    await save();
    await change({ loop_beats: 4 });
    await act(async () => { answer(); });
    expect(closed).toBe(1);
  });

  test("the editor is resized by its right edge, its bottom edge and its corner; a drag is kept, a right click puts the default back", async () => {
    await open(...pair());
    const kept = () => [getPref("transitionEditorWidth"), getPref("transitionEditorHeight")];
    const drag = async (selector: string, dx: number, dy: number) => {
      await at.send(at.get(selector), "pointerdown", { button: 0, clientX: 500, clientY: 500 });
      await at.send(at.window, "pointermove", { clientX: 500 + dx, clientY: 500 + dy });
      await at.send(at.window, "pointerup", { clientX: 500 + dx, clientY: 500 + dy });
    };
    expect(kept()).toEqual([null, null]);
    // From 1,920 × 981 in a 2,300 × 1,300 window. The editor is centred: 100 px of its edge are 200 px of width.
    await drag("[data-editor-corner]", 100, 50);
    expect(kept()).toEqual([2120, 1031]);
    await drag('[aria-label="Πλάτος παραθύρου"]', -200, 80);
    expect(kept()).toEqual([1720, 1031]);
    await drag('[aria-label="Ύψος παραθύρου"]', 60, -5000);
    expect(kept()).toEqual([1720, 693]);
    await at.send(at.get("[data-editor-corner]"), "contextmenu", { button: 2 });
    expect(kept()).toEqual([null, null]);
  });

  test("undo and redo of a type open on the window they bring back; of a nudge they leave the waveforms still", async () => {
    await open(track(1, 138, [...OUT, [16, "bass"], [48, "quiet"]]), track(2, 138, intro(32)));
    const start = shown(), opening = view();
    for (const preset of ["borrowed_drop", "cut_on_one", "short_lull", "journey"] as const) {
      await pick(preset);
      const placed = shown(), there = view();
      await press(EDITOR_COPY.undo);
      expect([preset, shown(), view()]).toEqual([preset, start, opening]);
      await press(EDITOR_COPY.redo);
      expect([preset, shown(), view()]).toEqual([preset, placed, there]);
      // Zoomed in on the new place first: the type that comes back opens all the same.
      await act(async () => stage.onViewChange({ bars: 4, centerAudioS: 0 }));
      await press(EDITOR_COPY.undo);
      expect([preset, view()]).toEqual([preset, opening]);
    }
    await act(async () => stage.onViewChange({ bars: 8, centerAudioS: 4 * 240 / 138 }));
    await press(CONTROL_COPY.windowBarBack);
    expect(view()).toEqual([1, 9]);
    await press(EDITOR_COPY.undo);
    expect(view()).toEqual([0, 8]);
    // A window that would come back out of sight is shown, at the zoom in force.
    await act(async () => stage.onWindowChange({ outStartS: 20 * 240 / 138, bars: start.bars, inStartS: 0 }));
    await act(async () => stage.onViewChange({ bars: 64, centerAudioS: 24 * 240 / 138 }));
    await press(EDITOR_COPY.undo);
    expect([shown(), view()]).toEqual([start, [-8, 56]]);
  });

  test("a simple type after a recipe with a knob turned, or after «Χωρίς μετάβαση», finds its own place", async () => {
    const wanted = async (steps: () => Promise<void>) => { await open(...pair()); await steps(); await pick("fade"); const w = shown(); await at.unmount(); return w; };
    const own = await wanted(() => pick("bass_swap"));
    expect(own.bars).toBe(4);
    expect(own.out).toBeGreaterThan(160);
    expect(await wanted(async () => { await pick("bass_swap"); await change({ filter_curve: "hpf_half_out" }); })).toEqual(own);
    expect(await wanted(async () => { await pick("journey"); await pick("none"); })).toEqual(own);
    // Between simple types a window moved by hand stays, «Χωρίς μετάβαση» in between or not.
    await open(...pair(), oldRow({ out_anchor_s: 100 * 240 / 138, in_anchor_s: 0 }));
    await change({ filter_curve: "hpf_half_out" });
    await pick("none");
    await pick("fade");
    expect(shown()).toEqual({ out: 100, in: 0, bars: 4 });
  });

  test("on a key clash «Αλλαγή μπάσου» goes in with 8 bars, and a length set by hand stays", async () => {
    await open(track(1, 138, OUT, "8A"), track(2, 138, intro(32), "3B"));
    await pick("bass_swap");
    expect(shown()).toEqual({ out: 156, in: 28, bars: CLASH_BARS });
    expect(at.text()).toContain("(8A → 3B): γι' αυτό μπαίνει με 8 bars");
    await press(CONTROL_COPY.barsMore);
    expect(shown().bars).toBe(CLASH_BARS + 1);
    // The card follows the length on screen.
    expect(at.text()).toContain("(8A → 3B): με 9 bars οι μελωδίες μπλέκουν πιο πολύ απ' ό,τι με 8.");
    expect(at.text()).not.toContain("μπαίνει με 8 bars");
    await change({ loop_beats: 4 });
    expect(shown().bars).toBe(CLASH_BARS + 1);
  });

  test("the guidance reads the tracks' cues", async () => {
    const cue = (kind: TrackCue["kind"], bar: number) => ({ id: 1, track_id: 2, kind, position_ms: bar * 240_000 / 138, label: null, created_at: "", updated_at: "" }) as TrackCue;
    await open(track(1, 138, OUT), track(2, 138, intro(32), "8A", [cue("entry", 24)]), autoRow(138, { bars: 16 }));
    expect(at.text()).toContain("Από το entry cue το επόμενο έχει 8 bars χωρίς μπάσο");
    await at.unmount();
    const late: Part[] = [...OUT, [16, "bass"], [48, "quiet"]], tip = () => at.get('[data-preset="borrowed_drop"]').getAttribute("data-tip");
    await open(track(1, 138, late), track(2, 138, intro(32)));
    expect(tip()).toContain("στη θέση του πέφτει το επόμενο");
    await at.unmount();
    await open(track(1, 138, late, "8A", [cue("exit", 230)]), track(2, 138, intro(32)));
    expect(tip()).toContain(GUIDE_COPY.unknown.cue);
  });

  test("«Εισαγωγή» stands only where it changes the window: an older type without one of its own", async () => {
    const there = () => at.all("[data-intro-lead]").length > 0;
    setPref("transitionStructureTiming", true);
    await open(...pair(), oldRow());
    expect(there()).toBe(true);
    for (const preset of ["bass_swap", "fade"] as const) { await pick(preset); expect([preset, there()]).toEqual([preset, false]); }
    await at.unmount();
    await open(...pair(), oldRow({ in_anchor_s: 0, out_anchor_s: 200 }));
    expect(there()).toBe(false);
    await at.unmount();
    await open(...pair());
    expect(there()).toBe(false);
    await at.unmount();
    // The choice made for this track does not reach a type picked now, where nothing shows it.
    setPref("transitionIntroLeads", [[2, 16]]);
    await open(...pair());
    await pick("fade");
    expect(shown().bars).toBe(PRESETS.fade.bars);
  });

  test("a fitted «Αυτόματο» window moved by one bar is saved as «Αυτόματο», with the bars on screen", async () => {
    setPref("transitionStructureTiming", true);
    await open(track(1, 138, OUT), track(2, 138, intro(16)));
    expect(shown().bars).toBe(32);
    await press(CONTROL_COPY.windowBarBack);
    await act(async () => { at.all("button").find(b => b.textContent === MIX_COPY.save)!.click(); });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ preset: "auto", bars: 32, volume_curve: "carry" });
  });

  test("an older type has no cell to focus: the dialog itself takes the opening focus, so Space and ⌘Z reach it", async () => {
    for (const [preset, specs] of [["blend", PRESETS.blend], ["long_blend", HAND_PRESETS.long_blend], ["melt", PRESETS.melt]] as const) {
      await open(...pair(), oldRow({ preset, ...specs }));
      expect([preset, at.document.activeElement.getAttribute("role")]).toEqual([preset, "dialog"]);
      await at.unmount();
    }
    await open(...pair(), oldRow({ preset: "journey", ...HAND_RECIPES.journey }));
    expect(at.document.activeElement.getAttribute("data-preset")).toBe("journey");
  });
});
