import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type ReactNode } from "react";
import { animate, useReducedMotion } from "motion/react";
import { usePref, type Prefs } from "../../lib/prefs";
import { useColorPalette } from "../../lib/colorPalette";
import { useTheme } from "../../lib/theme";
import { barSeconds, timeAfterBars } from "../../lib/beatGrid";
import { acquireDetailWaveform, type DetailWaveform } from "../../lib/detailWaveform";
import { gridStyle } from "../../lib/gridStyle";
import { SECTION_COLOR } from "../../lib/sectionSpans";
import { isPhraseTime, type SectionKind } from "../../lib/trackStructure";
import { CURVE_EDIT_COPY } from "../../lib/transitions/copy";
import {
  curveBands, curveHit, curveMenu, editingShown, halfBarUs, hitLines, insertShape, moveCurve, pointLabel, pointXY, pressCurve, releaseCurve, removePoint, samplesLine,
  shapeStart, type CurveBands, type CurveEdit, type CurveFamily, type CurveGeo, type CurveGesture, type CurveHit, type CurveMenuAction,
  type CurveMenuTarget, type CurveSelection, type CurveSide,
} from "../../lib/transitions/curveEdit";
import type { MenuSource } from "../../lib/menus/entries";
import { ActionContextMenu } from "../ui/context-menu";
import type { CurveSet } from "../../lib/transitions/curves";
import { PLAY_SIZE } from "../../lib/transitions/editorLayout";
import { editorLaneGeometry, editorLaneStyle, lanePartRects, laneUnsure, type LaneLabelExclusions } from "../../lib/transitions/laneParts";
import { BAND_ALPHA, bandLayers, laneGains } from "../../lib/transitions/laneWave";
import { formatSeconds, railLayout } from "../../lib/transitions/railLayout";
import { phraseBars } from "../../lib/transitions/structurePlacement";
import { BARS_MAX, FAMILY_KEY, type CurveLine, type CurvePointKey, type LoopBeats } from "../../lib/transitions/types";
import {
  applyWheel, audioToSource, audioToX, curveLevel, curvePolyline, DRAG_THRESHOLD_PX, GRID_BAR_EVERY, gridDensity, hitTestWindow, LABEL_ROW, LANE_GAP,
  laneBeats, laneColumns, markLabelPlacement, NARROW_WINDOW_PX, nudgeInLane, nudgeInLaneBar, playheadXs, rubberband, snapToBeat, snapWindow, sourceToAudio,
  STAGE_BORDER, stageHeight, stepBars, stepBeat, viewGeometry, WAVEFORM_COPY, wheelGate, windowAudioS, windowDescription, xToAudio,
  type AudioBeat, type LaneMap, type LaneSpec, type TransitionView, type ViewGeometry, type WheelAction, type WheelGesture, type WindowHit, type WindowState,
} from "../../lib/transitions/dualWaveform";
import { knobWheelPx, WHEEL_GAP_MS, WHEEL_PX } from "../ui/Knob";

export type { LaneSpec } from "../../lib/transitions/dualWaveform";

export interface TransitionWaveformProps {
  /** Outgoing lane. Its `anchorS` is the axis origin and must equal `window.outStartS` once a change is applied. */
  out: LaneSpec;
  /** Incoming lane; `anchorS` is the incoming start (inStartS) and `rate` is rateIn ?? 1. */
  in: LaneSpec;
  window: { outStartS: number; bars: number };
  laneHeight: number;
  /** The rendered zoom and centre in audio seconds (0 = window start). */
  view: TransitionView;
  maxBars: number;
  pairCentre: number;
  windowCentre: number;
  curves: CurveSet | null;
  /** The curve to keep at full strength while the others fade (its row in the options is pointed at, focused or open). */
  focusCurve?: "volume" | "eq" | "filter" | null;
  loopBeats: LoopBeats | null;
  /** Source positions of both decks during a preview (null when idle); read on every `drawRef` frame. */
  playhead: () => { outS: number; inS: number } | null;
  /** Set to this canvas's draw function; the parent's rAF calls it to move the playheads. */
  drawRef: MutableRefObject<(() => void) | null>;
  /**
   * A committed window change (drag release, keyboard). Controlled: the parent applies it, moving `out.anchorS` to
   * `outStartS` and `in.anchorS` to `inStartS` (when given). The stage also reports a view that
   * keeps the waveforms where they were on screen while the axis origin moves with the window.
   */
  onWindowChange(next: { outStartS: number; bars: number; inStartS?: number }): void;
  onViewChange(view: TransitionView): void;
  /** Click (no drag): seek the outgoing deck to this source second. */
  onSeek?(outS: number): void;
  /** The length a drag of the window's edge would give, while it runs; null once it ends. */
  onLiveBars?(bars: number | null): void;
  /** The window at another length when its type keeps the change on its line (a recipe); null or absent: a length moves the
   *  end, and the window's start edge moves the start. */
  resize?(bars: number): WindowState | null;
  /** Controls drawn over the stage at fixed places: siblings of the lanes, never inside them (the lanes capture the
   *  pointer on press and read the arrow keys). */
  slots?: StageSlots;
  /** Curves shaped by hand (D16 of the custom-curves plan); null or absent: the lanes edit no curve. */
  edit?: CurveEdit | null;
  /** The pointer lit a family's line (null: it left the lanes). */
  onCurveHover?(family: CurveFamily | null): void;
  onCurveSelect?(selected: CurveSelection | null): void;
  /** A committed line: one undo step per pointer gesture (`foldKey` only for keys that should fold). */
  onCurveChange?(family: CurveFamily, side: CurveSide, line: CurveLine, foldKey?: string): void;
  /** A press on a line of a window that cannot take points. */
  onCurveBlocked?(): void;
  /** Set to a function that aborts a running point drag: true when there was one (the held button then commits nothing). */
  cancelCurveRef?: MutableRefObject<(() => boolean) | null>;
}

/** Each family's colour on the lanes, as `drawCurves` paints it. */
const CURVE_INK: Record<CurveFamily, string> = { volume: "--cm-blue", eq: "--cm-amber", filter: "--cm-magenta" };
const SAMPLE_PICK = { volume: "volume", eq_lo: "eqLo", filter: "filter" } as const;

/** What the editor puts on the stage (D4, D7 of the redesign): «Παράθυρο» floating at the outgoing lane's top right, the
 *  zoom at the incoming lane's bottom left, «Είσοδος» at its bottom right; on the rail between the lanes, in this order,
 *  the length, preview, the warnings and «Εισαγωγή», placed by `railLayout` around the shown window. */
export interface StageSlots {
  play?: ReactNode;
  outCorner?: ReactNode;
  zoom?: ReactNode;
  inCorner?: ReactNode;
  railLength?: ReactNode;
  railWarnings?: ReactNode;
  railIntro?: ReactNode;
}

type DragMode = "body" | "in" | "start" | "end" | "click";
interface Drag { mode: DragMode; pointerId: number; startX: number; origin: WindowState; moved: boolean }
interface LaneCache {
  key: string | null;
  canvas: HTMLCanvasElement | null;
  grid?: LaneSpec["grid"];
  parts?: LaneSpec["parts"];
  curves?: CurveSet | null;
}

/** The rail's grips (D4): 8 × 24, on the rail's centre. */
const GRIP_W = 8;
const GRIP_H = 24;
/** The preview playheads share the decks' playhead colour (the app's cyan in both themes). */
const PLAYHEAD = "--cm-cyan";
/** The labels have rows of their own, so nothing on the stage covers them. */
const NO_EXCLUSIONS: LaneLabelExclusions = { statusRight: null, cornerLeft: null };
/** The stage's frame (D2): rows and rail on `--cm-bg-2`, the lanes on `--cm-wave-bg` (`StageGround`). The dark scope. */
export const STAGE_FRAME =
  "@container/stage relative shrink-0 select-none overflow-hidden rounded-[10px] border border-cm-border bg-cm-bg-2 text-cm-text " +
  "[&[data-yield]_[data-lane-corner]]:pointer-events-none [&[data-yield]_[data-lane-corner]]:opacity-25 " +
  "[&_[data-rail=warnings]_button]:bg-[color:color-mix(in_oklch,currentColor_10%,var(--cm-bg-2))]";
/** A group on the rail: the rail's height, its content centred; `draw()` sets its x. */
const RAIL_GROUP = "absolute top-0 left-0 flex items-center";

/** The two lanes' ground, behind the canvas. */
export function StageGround({ laneHeight }: { laneHeight: number }) {
  return <>
    <div aria-hidden="true" className="absolute inset-x-0 bg-(--cm-wave-bg)" style={{ top: LABEL_ROW, height: laneHeight }} />
    <div aria-hidden="true" className="absolute inset-x-0 bg-(--cm-wave-bg)" style={{ top: LABEL_ROW + laneHeight + LANE_GAP, height: laneHeight }} />
  </>;
}

/** A track's detail waveform (null while loading or when it failed: the grid and parts can still draw). */
function useDetail(trackId: number, revision: number | null | undefined): DetailWaveform | null {
  const key = `${trackId}:${revision ?? 0}`;
  const [state, setState] = useState<{ key: string; data: DetailWaveform | null } | null>(null);
  useEffect(() => {
    const held = acquireDetailWaveform(trackId, revision);
    let active = true;
    held.promise.then(data => { if (active) setState({ key, data }); }).catch(() => { if (active) setState({ key, data: null }); });
    return () => { active = false; held.release(); };
  }, [trackId, revision, key]);
  return state?.key === key ? state.data : null;
}

function drawLaneLabels(ctx: CanvasRenderingContext2D, { labels, labelCenter, tagAlpha, tagInkAlpha }: ReturnType<typeof lanePartRects>,
  style: ReturnType<typeof editorLaneStyle>, numberInk: string, partInk: (kind: SectionKind) => string, rowAlpha: number) {
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const { label, numberX, tag } of labels) {
    const ink = label.tag && partInk(label.tag.kind);
    if (ink === "") continue;
    if (label.text) {
      ctx.globalAlpha = rowAlpha;
      ctx.font = style.numberFont;
      ctx.fillStyle = numberInk;
      ctx.fillText(label.text, numberX, labelCenter);
    }
    if (!tag || !label.tag || !ink) continue;
    ctx.beginPath();
    ctx.roundRect(tag.x, labelCenter - style.tagHeight / 2, tag.width, style.tagHeight, style.tagRadius);
    ctx.fillStyle = ink;
    ctx.globalAlpha = tagAlpha * rowAlpha;
    ctx.fill();
    ctx.globalAlpha = tagInkAlpha * rowAlpha;
    ctx.font = style.tagFont;
    ctx.fillText(label.tag.text, tag.x + style.tagTextInset, labelCenter);
  }
  ctx.globalAlpha = 1;
}

/** Two stacked zoomed waveforms (outgoing above, incoming below) on one audio axis, with the bar grid, the draggable
 *  N-bar window, the loop region, the automation curves and the preview playheads. */
export function TransitionWaveform(props: TransitionWaveformProps) {
  const { out, in: inn, window: win, laneHeight, view, drawRef, slots } = props;
  const stage = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** The rail's groups, placed by `draw()` (React renders no transform on them). */
  const railLength = useRef<HTMLDivElement>(null);
  const railPlay = useRef<HTMLDivElement>(null);
  const railWarnings = useRef<HTMLDivElement>(null);
  const railIntro = useRef<HTMLDivElement>(null);
  /** The last length handed to `onLiveBars` during an edge drag (null: none). */
  const liveBars = useRef<number | null>(null);
  const describedBy = useId();
  const [strongGrid] = usePref("waveformStrongGrid");
  const [laneBarNumbers] = usePref("laneBarNumbers");
  const barMode: Prefs["laneBarNumbers"] = laneBarNumbers === "continuous" ? "continuous" : "phrase";
  const [prefReduce] = usePref("reduceMotion");
  const osReduce = useReducedMotion();
  const [theme] = useTheme();
  const accent = useColorPalette();
  const viewNow = useRef(view);
  const wheelReports = useRef<TransitionView[]>([]);
  const outDetail = useDetail(out.trackId, out.revision);
  const inDetail = useDetail(inn.trackId, inn.revision);

  /** The canvas's layout size, and the widths of the rail's length and «Εισαγωγή» groups (from the same observer). */
  const size = useRef({ w: 0, h: 0, dpr: 1, lengthW: 0, introW: 0 });
  const caches = useRef<{ out: LaneCache; in: LaneCache }>({ out: { key: null, canvas: null }, in: { key: null, canvas: null } });
  /** The window as drawn while a drag or the spring-back runs; null = the props. */
  const pending = useRef<WindowState | null>(null);
  const drag = useRef<Drag | null>(null);
  const anim = useRef<{ stop: () => void } | null>(null);
  /** Reduced motion: the snap is shown as a short opacity pulse of the bracket instead of a spring. */
  const pulse = useRef<{ stop: () => void } | null>(null);
  const hover = useRef<WindowHit>(null);
  const bracketAlpha = useRef(1);
  const colors = useRef(new Map<string, string>());

  const live = useRef({ props, outDetail, inDetail, strongGrid, barMode, theme, reduce: !!osReduce || prefReduce });
  live.current = { props, outDetail, inDetail, strongGrid, barMode, theme, reduce: !!osReduce || prefReduce };

  useLayoutEffect(() => {
    const rendered = live.current.props.view;
    // The dialog can render an earlier wheel report after a newer event has already advanced the ref.
    if (wheelReports.current.includes(rendered)) return;
    viewNow.current = rendered;
    wheelReports.current = [];
  }, [view.bars, view.centerAudioS]);

  /** Report in the wheel event only. Reporting from an effect caused the fast-pinch loop (React #185). */
  function reportWheel(action: WheelAction) {
    const P = live.current.props;
    const now = viewNow.current;
    const next = applyWheel(now, action, { max: P.maxBars, pairCentre: P.pairCentre, windowCentre: P.windowCentre });
    if (next === now) return;
    viewNow.current = next;
    const reports = wheelReports.current;
    reports.push(next);
    if (reports.length > 16) reports.shift();
    P.onViewChange(next);
  }

  function color(name: string, fallback = "#ffffff"): string {
    let v = colors.current.get(name);
    if (v === undefined) {
      v = getComputedStyle(wrap.current ?? document.documentElement).getPropertyValue(name).trim();
      if (v) colors.current.set(name, v);
    }
    return v || fallback;
  }

  function shown(): WindowState {
    const P = live.current.props;
    return pending.current ?? { outStartS: P.window.outStartS, bars: P.window.bars, inStartS: P.in.anchorS };
  }

  /** Lane transforms for a window state: the outgoing lane keeps the props' origin, the incoming lane rides on the window start. */
  function maps(ws: WindowState) {
    const P = live.current.props;
    const outMap: LaneMap = { anchorS: P.out.anchorS, rate: P.out.rate };
    const winStart = sourceToAudio(outMap, ws.outStartS);
    const winEnd = winStart + windowAudioS(P.out.grid, ws.outStartS, ws.bars, P.out.rate);
    const inRate = P.in.rate > 0 ? P.in.rate : 1;
    const inMap: LaneMap = { anchorS: ws.inStartS - winStart * inRate, rate: inRate };
    return { outMap, inMap, winStart, winEnd };
  }

  function geom(eventView?: TransitionView): ViewGeometry {
    const P = live.current.props;
    const barAudio = barSeconds(P.out.grid, P.out.anchorS) / (P.out.rate > 0 ? P.out.rate : 1);
    return viewGeometry(eventView ?? P.view, barAudio, size.current.w);
  }

  /** The bands change with the app window, independently of the transition window. */
  function lanes() {
    const height = live.current.props.laneHeight;
    const inTop = LABEL_ROW + height + LANE_GAP, bottom = inTop + height;
    return { out: { top: LABEL_ROW, bottom: LABEL_ROW + height }, in: { top: inTop, bottom }, bottom };
  }

  /** Layers cached for the shown view and window: the lane and its label row (the outgoing lane's above it,
   *  the incoming lane's below it). Grid and parts can change between analyses. */
  function laneBitmap(which: "out" | "in", spec: LaneSpec, map: LaneMap, detail: DetailWaveform | null, g: ViewGeometry, x0: number, x1: number) {
    const { w, dpr } = size.current;
    const L = live.current, P = L.props;
    const W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round((P.laneHeight + LABEL_ROW) * dpr));
    const key = [spec.trackId, spec.revision ?? 0, detail ? detail.digestHex || 1 : 0, W, H, dpr, L.strongGrid, L.theme,
      g.centerAudioS, g.pxPerSec, map.anchorS, map.rate, Math.round(x0 * dpr), Math.round(x1 * dpr), spec.duration, L.barMode,
      (spec.marks ?? []).map(m => m.timeS).join(",")].join("|");
    const cache = caches.current[which];
    if (cache.key === key && cache.grid === spec.grid && cache.parts === spec.parts && cache.curves === P.curves && cache.canvas) return cache.canvas;
    const c = cache.canvas ?? document.createElement("canvas");
    c.width = W; c.height = H;
    const ctx = c.getContext("2d");
    cache.key = null;
    cache.canvas = c;
    if (!ctx) return c;

    const audio0 = xToAudio(g, 0), audio1 = xToAudio(g, w);
    const beats = laneBeats({ grid: spec.grid, ...map }, audio0, audio1);
    const barPx = barSeconds(spec.grid, audioToSource(map, g.centerAudioS)) / map.rate * g.pxPerSec;
    const labelStyle = editorLaneStyle(dpr);
    const parts = lanePartRects(spec.parts, {
      grid: spec.grid, duration: spec.duration, beats, barPx, map, g, height: H, dpr, edge: which === "out" ? "top" : "bottom",
      mode: L.barMode, exclusions: NO_EXCLUSIONS, measureText: (text, kind) => {
        ctx.font = kind === "tag" ? labelStyle.tagFont : labelStyle.numberFont;
        return ctx.measureText(text).width;
      },
    });
    // The lane's slice of the bitmap: everything but the labels stays inside it.
    const { laneTop: laneY, laneHeight: laneH } = editorLaneGeometry(which === "out" ? "top" : "bottom", H, dpr);
    let missingPartColor = false;
    const partInk = (kind: SectionKind) => {
      const ink = color(SECTION_COLOR[kind].slice(4, -1), "");
      if (!ink) missingPartColor = true;
      return ink;
    };
    const fillParts = (rects: typeof parts.tints) => {
      for (const { x, y, width, height, kind, alpha } of rects) {
        const ink = partInk(kind);
        if (!ink) continue;
        ctx.fillStyle = ink;
        ctx.globalAlpha = alpha;
        ctx.fillRect(x, y, width, height);
      }
      ctx.globalAlpha = 1;
    };

    ctx.clearRect(0, 0, W, H);
    // The track's own extent: outside it the lane stays dark.
    const xs = audioToX(g, sourceToAudio(map, 0)) * dpr, xe = audioToX(g, sourceToAudio(map, spec.duration)) * dpr;
    ctx.fillStyle = color("--cm-contrast");
    ctx.globalAlpha = 0.04;
    ctx.fillRect(Math.max(0, xs), laneY, Math.min(W, xe) - Math.max(0, xs), laneH);
    ctx.globalAlpha = 1;
    fillParts(parts.tints);
    if (which === "in") drawEntryHatch(ctx, Math.min(W, x0 * dpr), laneY, laneH);
    if (detail) {
      const t0 = audioToSource(map, audio0), t1 = audioToSource(map, audio1);
      const cols = laneColumns(detail, t0, t1, W);
      const center = laneY + laneH / 2, half = laneH / 2 - dpr;
      const start = x0 * dpr, span = (x1 - x0) * dpr;
      const gains = { lo: 1, mid: 1, hi: 1 };
      const layers = { ghost: 0, lo: 0, mid: 0, hi: 0 };
      const bands = ["ghost", "lo", "mid", "hi"] as const;
      ctx.fillStyle = color(which === "out" ? "--cm-deck-a" : "--cm-deck-b");
      for (let x = 0; x < cols.length; x++) {
        const [rms, peak, r, gg, b] = cols[x];
        if (!peak) continue;
        laneGains(P.curves, which, (x + 0.5 - start) / span, gains);
        bandLayers(rms, peak, r, gg, b, gains, half, layers);
        for (const band of bands) {
          const height = layers[band];
          if (height <= 0) continue;
          ctx.globalAlpha = BAND_ALPHA[band];
          ctx.fillRect(x, center - height, 1, 2 * height);
        }
      }
      ctx.globalAlpha = 1;
    }
    const unsure = laneUnsure(spec.grid);
    drawGrid(ctx, spec, beats, barPx, g, laneY, laneH, unsure);
    fillParts(parts.lines);
    drawLaneLabels(ctx, parts, labelStyle, color(labelStyle.numberInk), partInk, unsure ? 0.55 : 1);
    drawMarks(ctx, spec, map, g, W, laneY, laneH, which === "out" ? "bottom" : "top", "line");
    if (!missingPartColor) {
      cache.key = key;
      cache.grid = spec.grid;
      cache.parts = spec.parts;
      cache.curves = P.curves;
    }
    return c;
  }

  /** The incoming lane before entry, clipped to the lane and the shown window's start. */
  function drawEntryHatch(ctx: CanvasRenderingContext2D, end: number, laneY: number, laneH: number) {
    if (end <= 0) return;
    const { dpr } = size.current;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, laneY, end, laneH);
    ctx.clip();
    ctx.beginPath();
    const spacing = 8 * Math.SQRT2 * dpr;
    for (let x = 0; x <= end + laneH + spacing; x += spacing) {
      ctx.moveTo(x, laneY);
      ctx.lineTo(x - laneH, laneY + laneH);
    }
    ctx.strokeStyle = color("--cm-border");
    ctx.lineWidth = dpr;
    ctx.stroke();
    ctx.restore();
  }

  /** The lane's amber markers, labelled on its inner edge (away from its label row). Device pixels: the lane's slice.
   *  The line goes into the lane bitmap; the label is painted in `draw()` over the curves (under the points), so a curve
   *  never strikes it through. */
  function drawMarks(ctx: CanvasRenderingContext2D, spec: LaneSpec, map: LaneMap, g: ViewGeometry, W: number, laneY: number, laneH: number, labelAt: "top" | "bottom", what: "line" | "label") {
    const { dpr } = size.current;
    const amber = color("--cm-amber");
    const pad = 6 * dpr, height = 16 * dpr;
    const top = labelAt === "top" ? laneY + 6 * dpr : laneY + laneH - height - 6 * dpr;
    const ground = color("--cm-wave-bg");
    ctx.font = `500 ${11 * dpr}px ${color("--font-sans", "ui-sans-serif, system-ui, sans-serif")}`;
    ctx.textBaseline = "middle";
    for (const m of spec.marks ?? []) {
      const x = Math.round(audioToX(g, sourceToAudio(map, m.timeS)) * dpr);
      if (x < 0 || x > W) continue;
      const lw = Math.max(2, Math.round(2 * dpr));
      if (what === "line") {
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = amber;
        ctx.fillRect(x - (lw >> 1), laneY, lw, laneH);
        continue;
      }
      const width = ctx.measureText(m.label).width + 2 * pad;
      const left = markLabelPlacement(x, lw, W, { width, top, bottom: top + height });
      if (left === null) continue;
      ctx.globalAlpha = 1;
      ctx.fillStyle = ground;
      ctx.beginPath();
      ctx.roundRect(left, top, width, height, 4 * dpr);
      ctx.fill();
      ctx.fillStyle = amber;
      ctx.fillText(m.label, left + pad, top + height / 2);
    }
    ctx.globalAlpha = 1;
  }

  /** Beat and bar lines in `--cm-wave-seam` (beats at half), the measured phrase lines as the decks draw them; only in
   *  the lane's slice (`laneY`, `laneH`, device pixels). */
  function drawGrid(ctx: CanvasRenderingContext2D, spec: LaneSpec, beats: readonly AudioBeat[], barPx: number, g: ViewGeometry, laneY: number, laneH: number, unsure: boolean) {
    const { dpr } = size.current;
    const grid = spec.grid;
    const style = gridStyle(live.current.strongGrid);
    const barColor = color("--cm-chartreuse");
    const seam = color("--cm-wave-seam");
    const ground = color("--cm-wave-bg");
    const halo = Math.max(1, Math.round(dpr));
    const density = gridDensity(barPx);
    // The measured phrase lines exactly where the planner puts a structure window: on a bar, or two beats inside one.
    const phrases = phraseBars(grid);
    ctx.save();
    ctx.setLineDash(unsure ? [3 * dpr, 4 * dpr] : []);
    const paintLine = (x: number, width: number, ink: string, alpha: number) => {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = ink;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x, laneY);
      ctx.lineTo(x, laneY + laneH);
      ctx.stroke();
    };
    for (const b of beats) {
      if (b.time < 0 || b.time > spec.duration) continue;
      const x = Math.round(audioToX(g, b.audio) * dpr);
      const phrase = isPhraseTime(phrases, b.time, 0.01);
      if (phrase || density === "beats" || (b.bar != null && (b.bar - 1) % GRID_BAR_EVERY[density] === 0)) {
        const line = phrase ? style.phrase : b.downbeat ? style.bar : style.beat;
        const lw = Math.max(1, Math.round(line.width * dpr));
        const center = x - (lw >> 1) + lw / 2;
        if (phrase) paintLine(center, lw + 2 * halo, ground, line.halo);
        paintLine(center, lw, phrase ? barColor : seam, phrase ? line.alpha : b.downbeat ? 1 : 0.5);
      }
    }
    ctx.restore();
  }

  function strokeCurve(ctx: CanvasRenderingContext2D, pts: number[], ink: string,
    { width, alpha, dashed = false, halo = false }: { width: number; alpha: number; dashed?: boolean; halo?: boolean }) {
    const { dpr } = size.current;
    if (pts.length < 4) return;
    ctx.beginPath();
    ctx.moveTo(pts[0] * dpr, pts[1] * dpr);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] * dpr, pts[i + 1] * dpr);
    ctx.setLineDash(dashed ? [4 * dpr, 3 * dpr] : []);
    ctx.lineJoin = "round";
    if (halo) {
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = color("--cm-wave-bg");
      ctx.lineWidth = 6 * dpr;
      ctx.stroke();
    }
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = ink;
    ctx.lineWidth = width * dpr;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // ---- curves shaped by hand -------------------------------------------------------------------------------
  /** The running point drag (null: none). */
  const curveDrag = useRef<(CurveGesture & { pointerId: number }) | null>(null);
  /** The handle under the pointer, for its label. */
  const hoverPoint = useRef<CurveSelection | null>(null);
  /** The family this stage lit through `onCurveHover` (null: none). */
  const litByHover = useRef<CurveFamily | null>(null);

  /** The curve bands in the stage's CSS px: 16 px inside each lane (D3 of the redesign). */
  function bandsNow(): CurveBands {
    return curveBands(live.current.props.laneHeight, 11, LABEL_ROW);
  }

  function curveGeoNow(): CurveGeo {
    const { winStart, winEnd } = maps(shown());
    const g = geom();
    return { x0: audioToX(g, winStart), x1: audioToX(g, winEnd), bands: bandsNow() };
  }

  /** The family drawn lit: the dialog's (a line under the pointer, else a row), only the row's under `EDIT_MIN_PX`. */
  function litFamily(geo: CurveGeo): CurveFamily | null {
    const P = live.current.props;
    return P.edit && editingShown(geo) ? P.edit.family : P.focusCurve ?? null;
  }

  /** A line drawn from its points: the running drag's, else the stored one; null: draw the samples. */
  function pointsShown(key: CurvePointKey, side: CurveSide): CurveLine | null {
    const g = curveDrag.current;
    if (g && FAMILY_KEY[g.family] === key && g.side === side) return g.line;
    return live.current.props.edit?.stored?.[key]?.[side] ?? null;
  }

  function curveHitAt(x: number, y: number, geo = curveGeoNow()): CurveHit {
    const P = live.current.props, E = P.edit;
    if (!E) return null;
    const c = P.curves;
    const lines = hitLines(E, (key, side) => (c ? samplesLine(c[side][SAMPLE_PICK[key]]) : null), curveDrag.current);
    return curveHit(x, y, geo, lines, E.family, E.selected);
  }

  function light(family: CurveFamily | null) {
    if (litByHover.current === family) return;
    litByHover.current = family;
    live.current.props.onCurveHover?.(family);
  }

  /** Hollow rings for the lit family, filled when selected or dragged. The hovered or dragged point gets a value tag. */
  function drawHandles(ctx: CanvasRenderingContext2D, geo: CurveGeo) {
    const E = live.current.props.edit;
    const family = E?.family;
    if (!E || !family || !E.lines || !E.playable || !E.editable.includes(family) || !editingShown(geo)) return;
    const { dpr, w, h } = size.current;
    const key = FAMILY_KEY[family];
    const g = curveDrag.current;
    const ink = color(CURVE_INK[family]), ground = color("--cm-wave-bg");
    for (const side of ["out", "in"] as const) {
      const line = g && g.family === family && g.side === side ? g.line : E.lines[side];
      line.forEach((p, index) => {
        const { x, y } = pointXY(geo, key, side, p);
        const active = g ? g.family === family && g.side === side && g.index === index : E.selected?.side === side && E.selected.index === index;
        ctx.beginPath();
        ctx.arc(x * dpr, y * dpr, 4 * dpr, 0, 2 * Math.PI);
        ctx.fillStyle = active ? ink : ground;
        ctx.fill();
        ctx.lineWidth = 2 * dpr;
        ctx.strokeStyle = ink;
        ctx.stroke();
      });
    }
    const at = g && g.family === family ? { side: g.side, index: g.index, line: g.line }
      : hoverPoint.current ? { ...hoverPoint.current, line: E.lines[hoverPoint.current.side] } : null;
    const point = at?.line[at.index];
    if (!at || !point) return;
    const text = pointLabel(key, point[1]);
    const { x, y } = pointXY(geo, key, at.side, point);
    const pad = 6, height = 18;
    ctx.font = `600 ${11 * dpr}px ${color("--font-mono", "ui-monospace, monospace")}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const width = ctx.measureText(text).width / dpr + 2 * pad;
    // Keep the tag on the lane when the point is too close to its top.
    let top = y - 10 - height;
    if (top < lanes()[at.side].top + 4) top = y + 10;
    const left = Math.min(Math.max(4, x - width / 2), w - 4 - width);
    top = Math.min(Math.max(4, top), h - 4 - height);
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.roundRect(left * dpr, top * dpr, width * dpr, height * dpr, 5 * dpr);
    ctx.fill();
    ctx.fillStyle = color("--cm-bg");
    ctx.fillText(text, (left + pad) * dpr, (top + height / 2) * dpr);
  }

  function drawCurves(ctx: CanvasRenderingContext2D, curves: CurveSet, x0: number, x1: number) {
    const geo: CurveGeo = { x0, x1, bands: bandsNow() };
    const bands = [
      { side: "out" as const, lane: curves.out, ...geo.bands.out },
      { side: "in" as const, lane: curves.in, ...geo.bands.in },
    ];
    const focus = litFamily(geo);
    const multiBand = focus === "eq" && bands.some(({ lane }) => lane.eqMid.some(v => v !== 0) || lane.eqHi.some(v => v !== 0));
    for (const lit of [false, true]) {
      for (const kind of ["filter", "eq", "volume"] as const) {
        if ((kind === focus) !== lit) continue;
        const key = FAMILY_KEY[kind], ink = color(CURVE_INK[kind]);
        for (const { side, lane, top, bottom } of bands) {
          const polyline = (values: Float32Array) => curvePolyline(Array.from(values, v => curveLevel(kind, v)), x0, x1, top, bottom);
          if (lit && kind === "eq" && multiBand) {
            for (const values of [lane.eqMid, lane.eqHi]) {
              strokeCurve(ctx, polyline(values), ink, { width: 1, alpha: 1, dashed: true });
            }
          }
          // A line with points is drawn from them (exact): the running drag's, else the stored one; else the samples.
          const own = pointsShown(key, side);
          const values = lane[SAMPLE_PICK[key]];
          const neutral = !lit && kind === "filter" && (own ? own.every(([, v]) => v === 0) : values.every(v => v === 0));
          const pts = own ? own.flatMap(p => { const at = pointXY(geo, key, side, p); return [at.x, at.y]; }) : polyline(values);
          strokeCurve(ctx, pts, ink, { width: lit ? 2.25 : 1.5, alpha: neutral || (focus && !lit) ? 0.55 : 1, dashed: neutral, halo: lit });
        }
      }
    }
  }

  /** The rail between the lanes (D4 of the redesign): its track, the window's bar and bar ticks, the grips; then the
   *  groups on it follow the shown window, so a drag moves them frame by frame, and the length shows its seconds. */
  function drawRail(ctx: CanvasRenderingContext2D, ws: WindowState, x0: number, x1: number, seconds: number) {
    const { w, dpr, lengthW, introW } = size.current;
    const P = live.current.props;
    const top = lanes().out.bottom, mid = top + LANE_GAP / 2;
    ctx.fillStyle = color("--cm-border");
    ctx.fillRect(0, Math.round((mid - 1) * dpr), Math.round(w * dpr), Math.max(1, Math.round(2 * dpr)));
    // Bar ticks 6 px above and below the window's bar, half-bar ticks 3 px; the half-bars go under 6 px apart, all under 4.
    const barPx = (x1 - x0) / Math.max(1, ws.bars);
    if (barPx >= 4) {
      const tickW = Math.max(1, Math.round(dpr));
      ctx.fillStyle = color("--cm-faint");
      ctx.globalAlpha = 0.7;
      halfBarUs(P.out.grid, ws.outStartS, ws.bars).forEach((u, k) => {
        const half = k % 2 === 1;
        if (half && barPx / 2 < 6) return;
        const x = Math.round((x0 + u * (x1 - x0)) * dpr) - (tickW >> 1), len = (half ? 3 : 6) * dpr;
        ctx.fillRect(x, (mid - 4) * dpr - len, tickW, len);
        ctx.fillRect(x, (mid + 4) * dpr, tickW, len);
      });
    }
    const alpha = bracketAlpha.current;
    const cyan = color("--cm-cyan");
    ctx.fillStyle = cyan;
    ctx.globalAlpha = 0.45 * alpha;
    ctx.beginPath();
    ctx.roundRect(x0 * dpr, (mid - 3) * dpr, Math.max(0, x1 - x0) * dpr, 6 * dpr, 3 * dpr);
    ctx.fill();

    const hasPlay = Boolean(P.slots?.play);
    const naturalWidth = Number(railWarnings.current?.querySelector<HTMLElement>("[data-natural-width]")?.dataset.naturalWidth) || 0;
    const rail = railLayout({
      width: w, x0, x1, lengthWidth: lengthW, playWidth: hasPlay ? PLAY_SIZE : 0, warningsNaturalWidth: naturalWidth, introWidth: introW,
    });
    // By the window's width only (as before), and never under ▶'s placed box.
    const wide = x1 - x0 >= NARROW_WINDOW_PX;
    ctx.globalAlpha = alpha;
    for (const [x, shownGrip] of [[x0, hasPlay ? rail.startGrip : wide], [x1, hasPlay ? rail.endGrip : wide]] as const) {
      if (!shownGrip) continue;
      ctx.beginPath();
      ctx.roundRect((x - GRIP_W / 2) * dpr, (mid - GRIP_H / 2) * dpr, GRIP_W * dpr, GRIP_H * dpr, 4 * dpr);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    const place = (el: HTMLElement | null, x: number) => {
      const transform = `translateX(${Math.round(x)}px)`;
      if (el && el.style.transform !== transform) el.style.transform = transform;
    };
    place(railLength.current, rail.lengthX);
    place(railPlay.current, rail.playX - PLAY_SIZE / 2);
    place(railWarnings.current, rail.warningsX);
    place(railIntro.current, rail.introX);
    const warnings = railWarnings.current, width = `${Math.max(0, Math.ceil(rail.warningsWidth))}px`;
    if (warnings && warnings.style.width !== width) warnings.style.width = width;
    const secondsEl = railLength.current?.querySelector("[data-rail-seconds]");
    const text = formatSeconds(seconds);
    if (secondsEl && secondsEl.textContent !== text) secondsEl.textContent = text;
  }

  function draw() {
    stage.current?.toggleAttribute("data-yield", curveDrag.current !== null);
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const { w, h, dpr } = size.current;
    if (w < 2 || h < 2) return;
    const L = live.current, P = L.props;
    const ws = shown();
    const { outMap, inMap, winStart, winEnd } = maps(ws);
    const g = geom();
    const ly = lanes();
    const x0 = audioToX(g, winStart), x1 = audioToX(g, winEnd);
    ctx.clearRect(0, 0, el.width, el.height);
    // Each bitmap holds its lane and label row: the outgoing one from the top, the incoming one from its lane's top.
    const ob = laneBitmap("out", P.out, outMap, L.outDetail, g, x0, x1);
    const ib = laneBitmap("in", P.in, inMap, L.inDetail, g, x0, x1);
    if (ob) ctx.drawImage(ob, 0, 0);
    if (ib) ctx.drawImage(ib, 0, Math.round(ly.in.top * dpr));

    // The window on the lanes (D5): a faint fill on each lane, never on the rows or the rail.
    ctx.fillStyle = color("--cm-contrast");
    ctx.globalAlpha = 0.04 * bracketAlpha.current;
    for (const band of [ly.out, ly.in]) ctx.fillRect(x0 * dpr, band.top * dpr, (x1 - x0) * dpr, (band.bottom - band.top) * dpr);
    ctx.globalAlpha = 1;

    if (P.loopBeats) {
      const loopEnd = timeAfterBars(P.out.grid, ws.outStartS, P.loopBeats / 4);
      const lx1 = audioToX(g, sourceToAudio(outMap, loopEnd));
      ctx.fillStyle = color("--cm-chartreuse");
      ctx.globalAlpha = 0.18;
      ctx.fillRect(x0 * dpr, ly.out.top * dpr, (Math.min(lx1, x1) - x0) * dpr, (ly.out.bottom - ly.out.top) * dpr);
      ctx.globalAlpha = 1;
    }

    if (P.curves) drawCurves(ctx, P.curves, x0, x1);

    // The window's edges: 1 px from the outgoing lane's top to the incoming lane's bottom; the hovered (or dragged) edge brightens.
    const active = drag.current?.mode ?? hover.current;
    const edgeW = Math.max(1, Math.round(dpr));
    ctx.fillStyle = color("--cm-line");
    for (const [edge, x] of [["start", x0], ["end", x1]] as const) {
      ctx.globalAlpha = (active === edge || active === "body" ? 0.9 : 0.45) * bracketAlpha.current;
      ctx.fillRect(Math.round(x * dpr) - (edgeW >> 1), ly.out.top * dpr, edgeW, (ly.in.bottom - ly.out.top) * dpr);
    }
    ctx.globalAlpha = 1;
    // The amber marks' labels over the curves and the window's edges, under the points.
    const W = el.width;
    drawMarks(ctx, P.out, outMap, g, W, ly.out.top * dpr, (ly.out.bottom - ly.out.top) * dpr, "bottom", "label");
    drawMarks(ctx, P.in, inMap, g, W, ly.in.top * dpr, (ly.in.bottom - ly.in.top) * dpr, "top", "label");
    drawRail(ctx, ws, x0, x1, winEnd - winStart);
    drawHandles(ctx, { x0, x1, bands: bandsNow() });

    const play = P.playhead();
    if (play) {
      const p = playheadXs(g, outMap, inMap, play);
      ctx.fillStyle = color(PLAYHEAD);
      const lw = Math.max(2, Math.round(2 * dpr));
      for (const [x, band] of [[p.out, ly.out], [p.in, ly.in]] as const) {
        if (x < -2 || x > w + 2) continue;
        ctx.fillRect(Math.round(x * dpr) - lw / 2, band.top * dpr, lw, (band.bottom - band.top) * dpr);
      }
    }
  }

  const drawLatest = useRef(draw);
  drawLatest.current = draw;
  const stableDraw = useCallback(() => drawLatest.current(), []);

  useEffect(() => {
    drawRef.current = stableDraw;
    return () => { if (drawRef.current === stableDraw) drawRef.current = null; };
  }, [drawRef, stableDraw]);

  useLayoutEffect(() => { colors.current.clear(); }, [theme, accent]);

  // Controlled: once no drag or spring is running, the props are the truth again (a committed change has arrived, or was refused).
  useLayoutEffect(() => {
    if (!drag.current && !anim.current) pending.current = null;
    stableDraw();
  });

  const hasLength = Boolean(slots?.railLength), hasIntro = Boolean(slots?.railIntro);
  useLayoutEffect(() => {
    const el = wrap.current, c = canvas.current;
    if (!el || !c) return;
    // The layout box, never getBoundingClientRect(): the dialog opens from a 0.96 scale, and a transform fires no
    // ResizeObserver, so a size read during it would stay for good (the hit tests then miss the drawn edges). The rail's
    // groups are measured by the same observer (their own transforms fire nothing either).
    const fit = (entries?: ResizeObserverEntry[]) => {
      const box = entries?.find(entry => entry.target === el)?.contentRect;
      const w = box?.width ?? (entries ? size.current.w : el.offsetWidth);
      const h = box?.height ?? (entries ? size.current.h : el.offsetHeight);
      const dpr = window.devicePixelRatio || 1;
      size.current = { w, h, dpr, lengthW: railLength.current?.offsetWidth ?? 0, introW: railIntro.current?.offsetWidth ?? 0 };
      const width = Math.max(1, Math.round(w * dpr)), height = Math.max(1, Math.round(h * dpr));
      if (c.width !== width) c.width = width;
      if (c.height !== height) c.height = height;
      stableDraw();
    };
    fit();
    const ro = new ResizeObserver(entries => fit(entries));
    ro.observe(el);
    for (const group of [railLength.current, railIntro.current]) if (group) ro.observe(group);
    return () => ro.disconnect();
  }, [stableDraw, hasLength, hasIntro]);

  useEffect(() => () => { anim.current?.stop(); pulse.current?.stop(); }, []);

  /** Hand a settled window to the parent; the waveforms stay put on screen while the axis origin follows the window,
   *  unless the window would end up partly off screen: then the view re-centres on it. */
  function commit(ws: WindowState) {
    const P = live.current.props;
    const { outMap } = maps(ws);
    let center = P.view.centerAudioS - sourceToAudio(outMap, ws.outStartS);
    const g = geom();
    const half = g.width / 2 / g.pxPerSec;
    const len = windowAudioS(P.out.grid, ws.outStartS, ws.bars, P.out.rate);
    if (center - half > 0 || center + half < len) center = len <= 2 * half ? len / 2 : half * 0.9;
    pending.current = ws;
    const changed = Math.abs(ws.outStartS - P.window.outStartS) > 1e-9 || ws.bars !== P.window.bars || Math.abs(ws.inStartS - P.in.anchorS) > 1e-9;
    if (changed) P.onWindowChange({ outStartS: ws.outStartS, bars: ws.bars, inStartS: ws.inStartS });
    if (Math.abs(center - P.view.centerAudioS) > 1e-9) P.onViewChange({ bars: P.view.bars, centerAudioS: center });
    if (!changed) pending.current = null;
    stableDraw();
  }

  /** Commit the snapped target at once (so a close or a preview right after the release sees it), then spring only the
   *  drawing from where the drag left it (an opacity pulse under reduced motion). */
  function settle(target: WindowState) {
    const from = pending.current ?? target;
    const same = Math.abs(from.outStartS - target.outStartS) < 1e-6 && Math.abs(from.inStartS - target.inStartS) < 1e-6;
    commit(target);
    if (same) return;
    if (live.current.reduce) {
      pulse.current?.stop();
      pulse.current = animate(0.4, 1, { duration: 0.15, ease: "easeOut", onUpdate: v => { bracketAlpha.current = v; stableDraw(); } });
      return;
    }
    pending.current = from;
    anim.current = animate(0, 1, {
      type: "spring", bounce: 0, duration: 0.3,
      onUpdate: p => {
        pending.current = { outStartS: from.outStartS + (target.outStartS - from.outStartS) * p, inStartS: from.inStartS + (target.inStartS - from.inStartS) * p, bars: target.bars };
        stableDraw();
      },
      onComplete: () => { anim.current = null; pending.current = null; stableDraw(); },
    });
  }

  /** Into the canvas's layout pixels (the dialog's open and close animations scale the box on screen). */
  const localX = (e: { clientX: number }) => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return e.clientX;
    return r.width > 0 ? (e.clientX - r.left) * (size.current.w / r.width) : e.clientX - r.left;
  };
  const localY = (e: { clientY: number }) => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return e.clientY;
    return r.height > 0 ? (e.clientY - r.top) * (size.current.h / r.height) : e.clientY - r.top;
  };

  function hitAt(x: number): WindowHit {
    const { winStart, winEnd } = maps(shown());
    const g = geom();
    return hitTestWindow(x, audioToX(g, winStart), audioToX(g, winEnd));
  }

  function setCursor(hit: WindowHit, dragging: boolean) {
    const el = wrap.current;
    if (!el) return;
    el.style.cursor = hit === "start" || hit === "end" ? "ew-resize" : hit === "body" ? (dragging ? "grabbing" : "grab") : props.onSeek ? "pointer" : "default";
  }

  function setCurveCursor(kind: "point" | "line", dragging: boolean) {
    const el = wrap.current;
    if (el) el.style.cursor = kind === "line" ? "copy" : dragging ? "grabbing" : "grab";
  }

  /** A press on a handle grabs it; a press on the lit line adds a point (on a window that cannot take one it says
   *  why). A line of a family not lit yet is lit first. False: the press is the window's. */
  function curveDown(e: PointerEvent<HTMLDivElement>, x: number): boolean {
    const P = live.current.props, E = P.edit;
    if (!E) return false;
    const y = localY(e);
    const hit = curveHitAt(x, y);
    if (hit?.kind !== "point" && hit?.kind !== "line") return false;
    // Alt + a press in the window still moves the entry.
    if (hit.kind === "line" && e.altKey) return false;
    if (!E.playable) { P.onCurveBlocked?.(); return true; }
    if (hit.family !== E.family || !E.lines) { light(hit.family); return true; }
    curveDrag.current = { ...pressCurve(hit, E.lines, E.halfBars, x, y), pointerId: e.pointerId };
    hoverPoint.current = null;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus({ preventScroll: true });
    setCurveCursor("point", true);
    stableDraw();
    return true;
  }

  /** A running point drag follows the pointer (true while one runs). */
  function curveMove(e: PointerEvent<HTMLDivElement>, x: number): boolean {
    const g = curveDrag.current;
    if (!g) return false;
    if (g.pointerId !== e.pointerId) return true;
    const next = moveCurve(g, x, localY(e), curveGeoNow(), live.current.props.edit?.halfBars ?? []);
    if (next !== g) { curveDrag.current = { ...next, pointerId: g.pointerId }; stableDraw(); }
    return true;
  }

  /** With no button down: a line or handle within reach lights its family and sets the cursor (true); the lit family
   *  stays over empty lane. */
  function curveHover(x: number, y: number): boolean {
    if (!live.current.props.edit) return false;
    const hit = curveHitAt(x, y);
    const point = hit?.kind === "point" ? { side: hit.side, index: hit.index } : null;
    let changed = point?.side !== hoverPoint.current?.side || point?.index !== hoverPoint.current?.index;
    hoverPoint.current = point;
    if (hit?.kind !== "point" && hit?.kind !== "line") {
      if (changed) stableDraw();
      return false;
    }
    light(hit.family);
    if (hover.current) { hover.current = null; changed = true; }
    setCurveCursor(hit.kind, false);
    if (changed) stableDraw();
    return true;
  }

  /** The release of a point drag: one commit, then the point is selected; a cancelled one changes nothing. */
  function curveUp(e: PointerEvent<HTMLDivElement>, cancelled: boolean): boolean {
    const g = curveDrag.current;
    if (!g || g.pointerId !== e.pointerId) return false;
    curveDrag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const P = live.current.props;
    if (!cancelled) {
      const { line, select } = releaseCurve(g);
      if (line) P.onCurveChange?.(g.family, g.side, line);
      P.onCurveSelect?.(select);
    }
    const x = localX(e);
    if (!curveHover(x, localY(e))) setCursor(hitAt(x), false);
    stableDraw();
    return true;
  }

  /** Escape during a point drag (the dialog asks through `cancelCurveRef`): the drag ends where it began. */
  function cancelCurve(): boolean {
    const g = curveDrag.current;
    if (!g) return false;
    curveDrag.current = null;
    const el = wrap.current;
    if (el?.hasPointerCapture(g.pointerId)) el.releasePointerCapture(g.pointerId);
    setCursor(null, false);
    stableDraw();
    return true;
  }
  const cancelLatest = useRef(cancelCurve);
  cancelLatest.current = cancelCurve;
  const cancelCurveRef = props.cancelCurveRef;
  useEffect(() => {
    if (!cancelCurveRef) return undefined;
    const cancel = () => cancelLatest.current();
    cancelCurveRef.current = cancel;
    return () => { if (cancelCurveRef.current === cancel) cancelCurveRef.current = null; };
  }, [cancelCurveRef]);

  /** A double-click on a handle that is not an end removes it. */
  function onDoubleClick(e: MouseEvent<HTMLDivElement>) {
    const P = live.current.props, E = P.edit;
    if (!E?.lines || !E.family || !E.playable || curveDrag.current) return;
    const hit = curveHitAt(localX(e), localY(e));
    if (hit?.kind !== "point" || hit.family !== E.family) return;
    const line = removePoint(E.lines[hit.side], hit.index, FAMILY_KEY[hit.family], hit.side);
    if (!line) return;
    hoverPoint.current = null;
    P.onCurveChange?.(hit.family, hit.side, line);
    P.onCurveSelect?.(null);
  }

  function onLeave() {
    if (drag.current || curveDrag.current || curveMenuOpen.current) return;
    const redraw = hover.current != null || hoverPoint.current != null;
    hover.current = null;
    hoverPoint.current = null;
    light(null);
    if (redraw) stableDraw();
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !e.isPrimary || e.ctrlKey) return;
    // Interrupt a running spring from its presented value: the new drag starts where the window is drawn.
    if (anim.current) { anim.current.stop(); anim.current = null; }
    const x = localX(e);
    if (curveDown(e, x)) return;
    const hit = hitAt(x);
    const mode: DragMode = hit === "start" || hit === "end" ? hit : hit === "body" ? (e.altKey ? "in" : "body") : "click";
    drag.current = { mode, pointerId: e.pointerId, startX: x, origin: shown(), moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus({ preventScroll: true });
    setCursor(hit, true);
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const x = localX(e);
    if (curveMove(e, x)) return;
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) {
      if (d) return;
      if (curveHover(x, localY(e))) return;
      const hit = hitAt(x);
      if (hit !== hover.current) { hover.current = hit; setCursor(hit, false); stableDraw(); }
      return;
    }
    const dx = x - d.startX;
    if (!d.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
    d.moved = true;
    if (d.mode === "click") return;
    const P = live.current.props;
    const g = geom();
    const dA = dx / g.pxPerSec;
    const o = d.origin;
    const bounds = { out: { grid: P.out.grid, duration: P.out.duration, rate: P.out.rate }, in: { grid: P.in.grid, duration: P.in.duration, rate: P.in.rate } };
    if (d.mode === "body") {
      const span = timeAfterBars(P.out.grid, o.outStartS, o.bars) - o.outStartS;
      const raw = o.outStartS + dA * P.out.rate;
      pending.current = { ...o, outStartS: banded(raw, 0, P.out.duration - span, P.out.rate, g) };
    } else if (d.mode === "in") {
      const inRate = P.in.rate > 0 ? P.in.rate : 1;
      const span = windowAudioS(P.out.grid, o.outStartS, o.bars, P.out.rate) * inRate;
      const raw = o.inStartS - dA * inRate; // dragging the incoming lane right starts it earlier in its track
      pending.current = { ...o, inStartS: banded(raw, 0, P.in.duration - span, inRate, g) };
    } else {
      const { outMap } = maps(o);
      const atS = audioToSource(outMap, xToAudio(g, x));
      const bar = barSeconds(P.out.grid, o.outStartS);
      if (d.mode === "end") {
        const bars = Math.max(1, Math.round((atS - o.outStartS) / bar));
        pending.current = snapWindow(P.resize?.(bars) ?? { ...o, bars }, bounds.out, bounds.in, "beat");
      } else {
        // The start edge moves in whole bars and keeps the end where it is (snapWindow keeps it inside the track). On a recipe
        // either edge sets the length and the change keeps its line, so the next track's bass does not slide off it.
        const end = timeAfterBars(P.out.grid, o.outStartS, o.bars);
        const bars = Math.max(1, Math.min(BARS_MAX, Math.round((end - atS) / bar)));
        pending.current = snapWindow(P.resize?.(bars) ?? { ...o, outStartS: timeAfterBars(P.out.grid, end, -bars), bars }, bounds.out, bounds.in, "beat");
      }
      const nowBars = pending.current.bars;
      if (nowBars !== (liveBars.current ?? o.bars)) { liveBars.current = nowBars; P.onLiveBars?.(nowBars); }
    }
    stableDraw();
  }

  /** A source position past [lo, hi] follows the pointer with rubber-band resistance (in screen px). */
  function banded(raw: number, lo: number, hi: number, rate: number, g: ViewGeometry): number {
    const pxPerSource = g.pxPerSec / rate;
    if (raw < lo) return lo + rubberband((raw - lo) * pxPerSource, g.width) / pxPerSource;
    if (raw > hi) return hi + rubberband((raw - hi) * pxPerSource, g.width) / pxPerSource;
    return raw;
  }

  function endDrag(e: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    if (curveUp(e, cancelled)) return;
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (liveBars.current !== null) { liveBars.current = null; live.current.props.onLiveBars?.(null); }
    const P = live.current.props;
    const x = localX(e);
    setCursor(hitAt(x), false);
    if (!d.moved || d.mode === "click") {
      if (!cancelled && !d.moved && d.mode !== "start" && d.mode !== "end" && P.onSeek) {
        const { outMap } = maps(shown());
        P.onSeek(Math.min(P.out.duration, Math.max(0, audioToSource(outMap, xToAudio(geom(), x)))));
      }
      pending.current = null; // a press that stopped a settle spring leaves no in-between drawn: the props are committed
      stableDraw();
      return;
    }
    // A drag the OS cancels (an edge swipe, a lost pen) changes nothing: the window goes back to where it was.
    if (cancelled) { pending.current = null; stableDraw(); return; }
    const cur = pending.current ?? d.origin;
    const bounds = [{ grid: P.out.grid, duration: P.out.duration, rate: P.out.rate }, { grid: P.in.grid, duration: P.in.duration, rate: P.in.rate }] as const;
    if (d.mode === "body") settle(snapWindow(cur, bounds[0], bounds[1], "bar"));
    // The entry the pointer let go of is no beat yet, and `snapWindow` keeps the one it is given.
    else if (d.mode === "in") settle(snapWindow({ ...cur, inStartS: snapToBeat(P.in.grid, cur.inStartS, "nearest") }, bounds[0], bounds[1], "beat"));
    else commit(cur);
  }

  /** Delete or Backspace removes the selected point (not an end); called before `onKeyDown`. */
  function onCurveDelete(e: KeyboardEvent<HTMLDivElement>): boolean {
    if ((e.key !== "Delete" && e.key !== "Backspace") || e.altKey || e.ctrlKey || e.metaKey) return false;
    const P = live.current.props, E = P.edit, sel = E?.selected;
    if (!E || !sel || !E.family || !E.lines || !E.playable || curveDrag.current || !editingShown(curveGeoNow())) return false;
    const line = removePoint(E.lines[sel.side], sel.index, FAMILY_KEY[E.family], sel.side);
    if (!line) return false;
    e.preventDefault();
    e.stopPropagation();
    P.onCurveChange?.(E.family, sel.side, line);
    P.onCurveSelect?.(null);
    return true;
  }

  /** What a right-click on a curve found, kept by the wrap's own `onContextMenu` for `pick` (taken once). */
  const curveMenuAt = useRef<CurveMenuTarget | null>(null);
  /** The curve menu is open: the lit line stays lit while the pointer is over the menu. */
  const curveMenuOpen = useRef(false);

  /** A right-click never starts a gesture: it runs before the menu's own handler, resolves the hit, lights its line and
   *  keeps what the menu will act on. Nothing is kept (so no menu) for a keyboard menu, a running drag, empty lane, an
   *  edge, the body, a window under 80 px or one that cannot take points, or a line of a family not lit yet. */
  function onCurveContextMenu(e: MouseEvent<HTMLDivElement>) {
    curveMenuAt.current = null;
    const E = live.current.props.edit;
    if (!E || (e.nativeEvent as globalThis.PointerEvent).pointerType === "" || curveDrag.current || drag.current) return;
    const x = localX(e), geo = curveGeoNow();
    const hit = curveHitAt(x, localY(e), geo);
    if (hit?.kind !== "point" && hit?.kind !== "line") return;
    light(hit.family);
    if (!E.playable || !editingShown(geo) || hit.family !== E.family || !E.lines) return;
    curveMenuAt.current = { hit, line: E.lines[hit.side], u: Math.min(1, Math.max(0, (x - geo.x0) / (geo.x1 - geo.x0))) };
  }

  function pickCurveMenu(): CurveMenuTarget | null {
    const target = curveMenuAt.current;
    curveMenuAt.current = null;
    return target;
  }

  /** A menu entry: one `curvePoints` commit (one undo step), on the line as it was when the menu opened. */
  function curveMenuAct(t: CurveMenuTarget, action: CurveMenuAction) {
    const P = live.current.props, E = P.edit, { hit } = t;
    if (!E?.playable) return;
    const line = action.kind === "shape" ? insertShape(t.line, action.shape, shapeStart(t.u, E.halfBars), E.halfBars, hit.family, hit.side)
      : hit.kind === "point" ? removePoint(t.line, hit.index, FAMILY_KEY[hit.family], hit.side) : null;
    if (!line) return;
    hoverPoint.current = null;
    P.onCurveChange?.(hit.family, hit.side, line);
    P.onCurveSelect?.(null);
  }

  const curveMenuSource: MenuSource<CurveMenuTarget> = {
    entries: t => curveMenu(t.hit, t.line, action => curveMenuAct(t, action)),
    onOpenChange: open => {
      curveMenuOpen.current = open;
      if (open) return;
      hoverPoint.current = null;
      light(null);
      stableDraw();
    },
  };

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (drag.current) return;
    const P = live.current.props;
    // During a settle spring the committed window is the props' one: step from it, not from the drawn in-between.
    const ws = anim.current ? { outStartS: P.window.outStartS, bars: P.window.bars, inStartS: P.in.anchorS } : shown();
    let next: WindowState | null = null;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const dir = e.key === "ArrowRight" ? 1 : -1;
      if (e.altKey && e.shiftKey) next = { ...ws, inStartS: nudgeInLaneBar(P.in.grid, ws.inStartS, dir) };
      else if (e.altKey) next = { ...ws, inStartS: nudgeInLane(P.in.grid, ws.inStartS, dir) };
      else if (e.shiftKey) next = { ...ws, outStartS: timeAfterBars(P.out.grid, ws.outStartS, dir) };
      else next = { ...ws, outStartS: stepBeat(P.out.grid, ws.outStartS, dir) };
    } else if ((e.key === "[" || e.key === "]") && !e.metaKey && !e.ctrlKey) {
      const bars = stepBars(ws.bars, e.key === "]" ? 1 : -1);
      next = P.resize?.(bars) ?? { ...ws, bars };
    }
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    if (anim.current) { anim.current.stop(); anim.current = null; }
    commit(snapWindow(next, { grid: P.out.grid, duration: P.out.duration, rate: P.out.rate }, { grid: P.in.grid, duration: P.in.duration, rate: P.in.rate }, "beat"));
  }

  // Over the whole stage (its corner controls and strip too): the wheel pans; Shift + wheel steps the zoom by √2 as the
  // decks' knobs step (one step when a gesture starts, then one per 50 px of travel); Ctrl + wheel (a trackpad pinch)
  // zooms smoothly. Non-passive so the dialog does not scroll.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const gesture: WheelGesture = { at: -Infinity, travel: 0 };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey) {
        const delta = e.deltaY || e.deltaX;
        reportWheel({ kind: "factor", by: Math.exp(delta * 0.002) });
        return;
      }
      if (e.shiftKey) {
        const px = knobWheelPx(e);
        const step = wheelGate(gesture, px, e.timeStamp, WHEEL_GAP_MS, WHEEL_PX);
        if (step) reportWheel({ kind: "step", dir: step });
        return;
      }
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!d) return;
      reportWheel({ kind: "pan", audioS: d / geom(viewNow.current).pxPerSec });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={stage}
      data-theme="dark"
      data-transition-stage
      className={STAGE_FRAME}
      style={{ height: stageHeight(laneHeight) }}
    >
      <StageGround laneHeight={laneHeight} />
      {/* The menu closes onto the lanes, not onto the page: ⌘Z right after an inserted shape must reach the dialog. */}
      <ActionContextMenu pick={pickCurveMenu} menu={props.edit ? curveMenuSource : undefined}
        onCloseAutoFocus={e => { e.preventDefault(); wrap.current?.focus({ preventScroll: true }); }}>
      <div
        ref={wrap}
        role="group"
        tabIndex={0}
        aria-label={WAVEFORM_COPY.label}
        aria-describedby={describedBy}
        aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowLeft Alt+Shift+ArrowRight [ ]"
        data-transition-waveform
        className="absolute inset-x-0 top-0 touch-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        style={{ height: stageHeight(laneHeight) - STAGE_BORDER }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={e => endDrag(e, false)}
        onPointerCancel={e => endDrag(e, true)}
        onPointerLeave={onLeave}
        onDoubleClick={onDoubleClick}
        onContextMenu={onCurveContextMenu}
        onKeyDown={e => { if (!onCurveDelete(e)) onKeyDown(e); }}
      >
        <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-hidden="true" />
        <span id={describedBy} className="sr-only">
          {windowDescription(out.grid, win.outStartS, win.bars)}. {WAVEFORM_COPY.hint}
          {props.edit?.family && props.edit.editable.includes(props.edit.family) ? ` ${CURVE_EDIT_COPY.hint}` : null}
        </span>
      </div>
      </ActionContextMenu>
      {/* In reading (and Tab) order: «Παράθυρο», the rail's groups left to right, the zoom, «Είσοδος». */}
      {slots?.outCorner && <div data-lane-corner="out" className="absolute right-2" style={{ top: LABEL_ROW + 8 }}>{slots.outCorner}</div>}
      {slots?.railLength && <div ref={railLength} data-rail="length" className={RAIL_GROUP} style={{ top: LABEL_ROW + laneHeight, height: LANE_GAP }}>{slots.railLength}</div>}
      {slots?.play && <div ref={railPlay} data-stage-play data-rail="play" className={RAIL_GROUP} style={{ top: LABEL_ROW + laneHeight, height: LANE_GAP }}>{slots.play}</div>}
      {slots?.railWarnings && <div ref={railWarnings} data-rail="warnings" className={RAIL_GROUP} style={{ top: LABEL_ROW + laneHeight, height: LANE_GAP }}>{slots.railWarnings}</div>}
      {slots?.railIntro && <div ref={railIntro} data-rail="intro" className={RAIL_GROUP} style={{ top: LABEL_ROW + laneHeight, height: LANE_GAP }}>{slots.railIntro}</div>}
      {slots?.zoom && <div data-lane-corner="zoom" className="absolute left-2" style={{ bottom: LABEL_ROW + 8 }}>{slots.zoom}</div>}
      {slots?.inCorner && <div data-lane-corner="in" className="absolute right-2" style={{ bottom: LABEL_ROW + 8 }}>{slots.inCorner}</div>}
    </div>
  );
}
