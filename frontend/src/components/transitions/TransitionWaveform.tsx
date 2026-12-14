import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type ReactNode } from "react";
import { animate, useReducedMotion } from "motion/react";
import { usePref, type Prefs } from "../../lib/prefs";
import { useTheme } from "../../lib/theme";
import { barSeconds, timeAfterBars } from "../../lib/beatGrid";
import { laneLabelGeometry, laneLabelStyle } from "../../lib/deckScroll";
import { acquireDetailWaveform, type DetailWaveform } from "../../lib/detailWaveform";
import { waveformColor, wavePaletteId } from "../../lib/wavePalette";
import { gridColors, gridStyle, GRID_BAR_COLOR, GRID_BEAT_COLOR } from "../../lib/gridStyle";
import { SECTION_COLOR } from "../../lib/sectionSpans";
import { isPhraseTime, type SectionKind } from "../../lib/trackStructure";
import { CURVE_EDIT_COPY } from "../../lib/transitions/copy";
import {
  curveBands, curveHit, curveMenu, editingShown, hitLines, insertShape, moveCurve, pointLabel, pointXY, pressCurve, releaseCurve, removePoint, samplesLine,
  shapeStart, type CurveBands, type CurveEdit, type CurveFamily, type CurveGeo, type CurveGesture, type CurveHit, type CurveMenuAction,
  type CurveMenuTarget, type CurveSelection, type CurveSide,
} from "../../lib/transitions/curveEdit";
import type { MenuSource } from "../../lib/menus/entries";
import { ActionContextMenu } from "../ui/context-menu";
import type { CurveSet, Lane } from "../../lib/transitions/curves";
import { PLAY_SIZE } from "../../lib/transitions/editorLayout";
import { lanePartRects, type LaneLabelExclusions } from "../../lib/transitions/laneParts";
import { phraseBars } from "../../lib/transitions/structurePlacement";
import { FAMILY_KEY, type CurveLine, type CurvePointKey, type LoopBeats } from "../../lib/transitions/types";
import {
  applyWheel, audioToSource, audioToX, curveLevel, curvePolyline, DRAG_THRESHOLD_PX, GRID_BAR_EVERY, gridDensity, hitTestWindow, LANE_GAP,
  laneBeats, laneColumns, markLabelPlacement, NARROW_WINDOW_PX, nudgeInLane, nudgeInLaneBar, playheadXs, rubberband, snapWindow, sourceToAudio,
  stageHeight, stepBars, stepBeat, STRIP_HEIGHT, viewGeometry, WAVEFORM_COPY, wheelGate, windowAudioS, windowDescription, xToAudio,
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

/** How much of a curve stays while another one is focused. */
const CURVE_FADED = 0.22;
/** Each family's colour on the lanes, as `drawCurves` paints it. */
const CURVE_INK: Record<CurveFamily, string> = { volume: "--cm-blue", eq: "--cm-amber", filter: "--cm-magenta" };
const SAMPLE_PICK = { volume: "volume", eq_lo: "eqLo", filter: "filter" } as const;

/** What the editor puts on the stage: «Παράθυρο» at the outgoing lane's top right, the zoom at the incoming lane's
 *  bottom left, «Είσοδος» at its bottom right, preview between the lanes and the warnings and «Διάρκεια» in the strip. */
export interface StageSlots {
  play?: ReactNode;
  outCorner?: ReactNode;
  inStart?: ReactNode;
  inCorner?: ReactNode;
  stripStart?: ReactNode;
  stripCenter?: ReactNode;
  stripEnd?: ReactNode;
}

type DragMode = "body" | "in" | "start" | "end" | "click";
interface Drag { mode: DragMode; pointerId: number; startX: number; origin: WindowState; moved: boolean }
interface LaneCache { key: string | null; canvas: HTMLCanvasElement | null; grid?: LaneSpec["grid"]; parts?: LaneSpec["parts"] }

const HANDLE_W = 8;
const HANDLE_H = 28;
const PLAY_HALF_WITH_PADDING = PLAY_SIZE / 2 + 6;
/** The preview playheads share the decks' playhead colour (the app's cyan in both themes). */
const PLAYHEAD = "--cm-cyan";
const NO_EXCLUSIONS: LaneLabelExclusions = { statusRight: null, cornerLeft: null };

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
  style: ReturnType<typeof laneLabelStyle>, partInk: (kind: SectionKind) => string) {
  const { halo } = gridColors(false);
  const { tagBorder, tagHeight, tagRadius, tagTextInset } = style;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const { label, numberX, tag } of labels) {
    const ink = label.tag && partInk(label.tag.kind);
    if (ink === "") continue;
    if (label.text) {
      ctx.strokeStyle = halo;
      ctx.lineWidth = style.haloWidth;
      ctx.globalAlpha = style.haloAlpha;
      ctx.strokeText(label.text, numberX, labelCenter);
      ctx.globalAlpha = 1;
      ctx.fillStyle = style.ink;
      ctx.fillText(label.text, numberX, labelCenter);
    }
    if (!tag || !label.tag || !ink) continue;
    const halfBorder = tagBorder / 2;
    ctx.beginPath();
    ctx.roundRect(tag.x + halfBorder, labelCenter - tagHeight / 2 + halfBorder,
      tag.width - tagBorder, tagHeight - tagBorder, tagRadius - halfBorder);
    // The opaque ground keeps waveform pixels out of the tag, even on a translucent stage.
    ctx.fillStyle = halo;
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.globalAlpha = tagAlpha;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = ink;
    ctx.lineWidth = tagBorder;
    ctx.stroke();
    ctx.globalAlpha = tagInkAlpha;
    ctx.fillText(label.tag.text, tag.x + tagTextInset, labelCenter);
    ctx.globalAlpha = 1;
  }
}

/** Two stacked zoomed waveforms (outgoing above, incoming below) on one audio axis, with the bar grid, the draggable
 *  N-bar window, the loop region, the automation curves and the preview playheads. */
export function TransitionWaveform(props: TransitionWaveformProps) {
  const { out, in: inn, window: win, laneHeight, view, drawRef, slots } = props;
  const stage = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** The last length handed to `onLiveBars` during an edge drag (null: none). */
  const liveBars = useRef<number | null>(null);
  const describedBy = useId();
  const [palette] = usePref("waveformPalette");
  const [strongGrid] = usePref("waveformStrongGrid");
  const [laneBarNumbers] = usePref("laneBarNumbers");
  const barMode: Prefs["laneBarNumbers"] = laneBarNumbers === "continuous" ? "continuous" : "phrase";
  const [prefReduce] = usePref("reduceMotion");
  const osReduce = useReducedMotion();
  const [theme] = useTheme();
  const viewNow = useRef(view);
  const wheelReports = useRef<TransitionView[]>([]);
  const outDetail = useDetail(out.trackId, out.revision);
  const inDetail = useDetail(inn.trackId, inn.revision);

  const size = useRef({ w: 0, h: 0, dpr: 1, out: NO_EXCLUSIONS, in: NO_EXCLUSIONS });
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

  const live = useRef({ props, outDetail, inDetail, palette, strongGrid, barMode, theme, reduce: !!osReduce || prefReduce });
  live.current = { props, outDetail, inDetail, palette, strongGrid, barMode, theme, reduce: !!osReduce || prefReduce };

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
    const inTop = height + LANE_GAP, bottom = inTop + height;
    return { out: { top: 0, bottom: height }, in: { top: inTop, bottom }, bottom };
  }

  /** The lane's static layers rendered into an offscreen canvas. Grid and parts can change between analyses. */
  function laneBitmap(which: "out" | "in", spec: LaneSpec, map: LaneMap, detail: DetailWaveform | null, g: ViewGeometry, top: number, bottom: number) {
    const { w, dpr } = size.current;
    const exclusions = size.current[which];
    const L = live.current;
    const W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round((bottom - top) * dpr));
    const hasPlay = Boolean(L.props.slots?.play);
    const key = [spec.trackId, spec.revision ?? 0, detail ? detail.digestHex || 1 : 0, W, H, dpr, L.palette, L.strongGrid, L.theme,
      g.centerAudioS, g.pxPerSec, map.anchorS, map.rate, spec.duration, hasPlay, L.barMode, exclusions.statusRight, exclusions.cornerLeft,
      (spec.marks ?? []).map(m => m.timeS).join(",")].join("|");
    const cache = caches.current[which];
    if (cache.key === key && cache.grid === spec.grid && cache.parts === spec.parts && cache.canvas) return cache.canvas;
    const c = cache.canvas ?? document.createElement("canvas");
    c.width = W; c.height = H;
    const ctx = c.getContext("2d");
    cache.key = null;
    cache.canvas = c;
    if (!ctx) return c;

    const audio0 = xToAudio(g, 0), audio1 = xToAudio(g, w);
    const beats = laneBeats({ grid: spec.grid, ...map }, audio0, audio1);
    const barPx = barSeconds(spec.grid, audioToSource(map, g.centerAudioS)) / map.rate * g.pxPerSec;
    const labelStyle = laneLabelStyle(L.strongGrid, false, dpr);
    ctx.font = labelStyle.font;
    const parts = lanePartRects(spec.parts, {
      grid: spec.grid, duration: spec.duration, beats, barPx, map, g, height: H, dpr, edge: which === "out" ? "top" : "bottom",
      mode: L.barMode, exclusions, measureText: text => ctx.measureText(text).width,
    });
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
    ctx.fillStyle = "#ffffff";
    ctx.globalAlpha = 0.04;
    ctx.fillRect(Math.max(0, xs), 0, Math.min(W, xe) - Math.max(0, xs), H);
    ctx.globalAlpha = 1;
    fillParts(parts.tints);
    if (detail) {
      const t0 = audioToSource(map, audio0), t1 = audioToSource(map, audio1);
      const cols = laneColumns(detail, t0, t1, W);
      // These lanes are a dark screen in both app themes, so CrateMind's colours are always the dark set.
      const half = H / 2, scale = (half - dpr) / 255, paletteId = wavePaletteId(L.palette, "dark");
      for (let x = 0; x < cols.length; x++) {
        const [rms, peak, r, gg, b] = cols[x];
        if (!peak) continue;
        const [cr, cg, cb] = waveformColor(r, gg, b, paletteId);
        ctx.fillStyle = `rgb(${cr | 0},${cg | 0},${cb | 0})`;
        const ph = Math.max(1, peak * scale), rh = Math.max(1, rms * scale);
        ctx.globalAlpha = 0.45;
        ctx.fillRect(x, half - ph, 1, 2 * ph);
        ctx.globalAlpha = 1;
        ctx.fillRect(x, half - rh, 1, 2 * rh);
      }
    }
    fillParts(parts.lines);
    drawGrid(ctx, spec, beats, barPx, g, H);
    drawLaneLabels(ctx, parts, labelStyle, partInk);
    drawMarks(ctx, spec, map, g, W, H, which === "out" ? "bottom" : "top", top);
    if (!missingPartColor) {
      cache.key = key;
      cache.grid = spec.grid;
      cache.parts = spec.parts;
    }
    return c;
  }

  /** The lane's amber markers, labelled on the edge the bar numbers do not use. */
  function drawMarks(ctx: CanvasRenderingContext2D, spec: LaneSpec, map: LaneMap, g: ViewGeometry, W: number, H: number, labelAt: "top" | "bottom", laneTop: number) {
    const { dpr } = size.current;
    const P = live.current.props;
    const amber = color("--cm-amber");
    const fontPx = 10, pad = Math.round(3 * dpr);
    const ty = labelAt === "top" ? Math.round(2 * dpr) : H - Math.round((fontPx + 5) * dpr);
    const top = ty - Math.round(dpr), height = Math.round((fontPx + 4) * dpr);
    const playX = g.width / 2 * dpr;
    const playY = (P.laneHeight + LANE_GAP / 2) * dpr - Math.round(laneTop * dpr);
    const half = PLAY_HALF_WITH_PADDING * dpr;
    const play = P.slots?.play ? { left: playX - half, right: playX + half, top: playY - half, bottom: playY + half } : undefined;
    ctx.font = `500 ${Math.round(fontPx * dpr)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textBaseline = "top";
    for (const m of spec.marks ?? []) {
      const x = Math.round(audioToX(g, sourceToAudio(map, m.timeS)) * dpr);
      if (x < 0 || x > W) continue;
      const lw = Math.max(2, Math.round(2 * dpr));
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = amber;
      ctx.fillRect(x - (lw >> 1), 0, lw, H);
      const width = ctx.measureText(m.label).width + 2 * pad;
      const left = markLabelPlacement(x, lw, W, { width, top, bottom: top + height }, play);
      if (left === null) continue;
      ctx.globalAlpha = 0.7;
      ctx.fillStyle = "#000000";
      ctx.fillRect(left, top, width, height);
      ctx.globalAlpha = 1;
      ctx.fillStyle = amber;
      ctx.fillText(m.label, left + pad, ty);
    }
    ctx.globalAlpha = 1;
  }

  function drawGrid(ctx: CanvasRenderingContext2D, spec: LaneSpec, beats: readonly AudioBeat[], barPx: number, g: ViewGeometry, H: number) {
    const { dpr } = size.current;
    const grid = spec.grid;
    const dim = grid.estimated && !grid.overridden ? 0.7 : 1;
    const style = gridStyle(live.current.strongGrid);
    const barColor = color(GRID_BAR_COLOR);
    const halo = Math.max(1, Math.round(dpr));
    const density = gridDensity(barPx);
    // The measured phrase lines on their bars, exactly where the planner snaps a structure window.
    const phrases = phraseBars(grid);
    for (const b of beats) {
      if (b.time < 0 || b.time > spec.duration || (!b.downbeat && density !== "beats")) continue;
      const x = Math.round(audioToX(g, b.audio) * dpr);
      const phrase = b.downbeat && isPhraseTime(phrases, b.time, 0.01);
      if (phrase || density === "beats" || (b.bar != null && (b.bar - 1) % GRID_BAR_EVERY[density] === 0)) {
        const line = phrase ? style.phrase : b.downbeat ? style.bar : style.beat;
        const lw = Math.max(1, Math.round(line.width * dpr));
        ctx.globalAlpha = line.halo * dim;
        ctx.fillStyle = "#000000";
        ctx.fillRect(x - (lw >> 1) - halo, 0, lw + 2 * halo, H);
        ctx.globalAlpha = line.alpha * dim;
        ctx.fillStyle = b.downbeat ? barColor : GRID_BEAT_COLOR;
        ctx.fillRect(x - (lw >> 1), 0, lw, H);
      }
    }
    ctx.globalAlpha = 1;
  }

  function strokeCurve(ctx: CanvasRenderingContext2D, pts: number[], stroke: string, alpha: number, dashed: boolean) {
    const { dpr } = size.current;
    if (pts.length < 4) return;
    ctx.beginPath();
    ctx.moveTo(pts[0] * dpr, pts[1] * dpr);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] * dpr, pts[i + 1] * dpr);
    ctx.setLineDash(dashed ? [4 * dpr, 3 * dpr] : []);
    ctx.lineJoin = "round";
    ctx.globalAlpha = 0.55 * alpha;
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 4 * dpr;
    ctx.stroke();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2 * dpr;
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

  /** The curve bands in the lanes' CSS px. */
  function bandsNow(): CurveBands {
    const { dpr } = size.current;
    const height = live.current.props.laneHeight;
    return curveBands(height, laneLabelGeometry("top", height * dpr, dpr).tintTop / dpr);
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

  /** The handles of the lit family (6 px and a white ring when selected or dragged), then the label of the handle under
   *  the pointer or dragged, in what is heard. Painted after the bracket. */
  function drawHandles(ctx: CanvasRenderingContext2D, geo: CurveGeo) {
    const E = live.current.props.edit;
    const family = E?.family;
    if (!E || !family || !E.lines || !E.playable || !E.editable.includes(family) || !editingShown(geo)) return;
    const { dpr, w, h } = size.current;
    const key = FAMILY_KEY[family];
    const g = curveDrag.current;
    const ink = color(CURVE_INK[family]);
    for (const side of ["out", "in"] as const) {
      const line = g && g.family === family && g.side === side ? g.line : E.lines[side];
      line.forEach((p, index) => {
        const { x, y } = pointXY(geo, key, side, p);
        const active = g ? g.family === family && g.side === side && g.index === index : E.selected?.side === side && E.selected.index === index;
        ctx.beginPath();
        ctx.arc(x * dpr, y * dpr, (active ? 6 : 4.5) * dpr, 0, 2 * Math.PI);
        ctx.fillStyle = ink;
        ctx.fill();
        ctx.lineWidth = 1.5 * dpr;
        ctx.strokeStyle = active ? "#ffffff" : "#000000";
        ctx.stroke();
      });
    }
    const at = g && g.family === family ? { side: g.side, index: g.index, line: g.line }
      : hoverPoint.current ? { ...hoverPoint.current, line: E.lines[hoverPoint.current.side] } : null;
    const point = at?.line[at.index];
    if (!at || !point) return;
    const text = pointLabel(key, point[1]);
    const { x, y } = pointXY(geo, key, at.side, point);
    const fontPx = 10, pad = 3, height = fontPx + 4;
    ctx.font = `500 ${Math.round(fontPx * dpr)}px ${color("--font-mono", "ui-monospace, monospace")}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const width = ctx.measureText(text).width / dpr + 2 * pad;
    // Above the point; below it where it would cover the outgoing lane's bar numbers or leave the lane; 4 px inside the canvas.
    let top = y - 9 - height;
    if (top < (at.side === "out" ? bandsNow().out.top : lanes().in.top + 4)) top = y + 9;
    const left = Math.min(Math.max(4, x - width / 2), w - 4 - width);
    top = Math.min(Math.max(4, top), h - 4 - height);
    ctx.globalAlpha = 0.7;
    ctx.fillStyle = "#000000";
    ctx.beginPath();
    ctx.roundRect(left * dpr, top * dpr, width * dpr, height * dpr, (height / 2) * dpr);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = ink;
    ctx.fillText(text, (left + pad) * dpr, (top + height / 2) * dpr);
  }

  function drawCurves(ctx: CanvasRenderingContext2D, curves: CurveSet, x0: number, x1: number) {
    const geo: CurveGeo = { x0, x1, bands: bandsNow() };
    const bands = [
      { side: "out" as const, lane: curves.out, ...geo.bands.out },
      { side: "in" as const, lane: curves.in, ...geo.bands.in },
    ];
    const any = (pick: (l: Lane) => Float32Array) => [curves.out, curves.in].some(l => pick(l).some(v => v !== 0));
    const eqActive = any(l => l.eqLo) || any(l => l.eqMid) || any(l => l.eqHi);
    const multiBand = any(l => l.eqMid) || any(l => l.eqHi);
    const filterActive = any(l => l.filter);
    const families: { kind: "volume" | "eq" | "filter"; key?: CurvePointKey; pick: (l: Lane) => Float32Array; color: string; active: boolean; dashed: boolean }[] = [
      // Dashes distinguish the filter where it overlaps another family.
      { kind: "filter", key: "filter", pick: l => l.filter, color: color("--cm-magenta"), active: filterActive, dashed: true },
      { kind: "eq", key: "eq_lo", pick: l => l.eqLo, color: color("--cm-amber"), active: eqActive, dashed: false },
      // Only the bass has a point key. The other EQ bands stay dashed samples.
      ...(multiBand ? [
        { kind: "eq" as const, pick: (l: Lane) => l.eqMid, color: color("--cm-amber"), active: true, dashed: true },
        { kind: "eq" as const, pick: (l: Lane) => l.eqHi, color: color("--cm-amber"), active: true, dashed: true },
      ] : []),
      { kind: "volume", key: "volume", pick: l => l.volume, color: color("--cm-blue"), active: true, dashed: false },
    ];
    // Inactive families first (35 %), active ones on top, and a focused family last at full strength over the faded rest.
    const focus = litFamily(geo);
    const rank = (f: typeof families[number]) => (f.kind === focus ? 2 : f.active ? 1 : 0);
    for (const pass of [0, 1, 2]) {
      for (const f of families) {
        if (rank(f) !== pass) continue;
        const alpha = (f.active || f.kind === focus ? 1 : 0.35) * (focus && f.kind !== focus ? CURVE_FADED : 1);
        for (const { side, lane, top, bottom } of bands) {
          // A line with points is drawn from them (exact): the running drag's, else the stored one; else the samples.
          const own = f.key ? pointsShown(f.key, side) : null;
          const key = f.key;
          const pts = own && key ? own.flatMap(p => { const at = pointXY(geo, key, side, p); return [at.x, at.y]; })
            : curvePolyline(Array.from(f.pick(lane), v => curveLevel(f.kind, v)), x0, x1, top, bottom);
          strokeCurve(ctx, pts, f.color, alpha, f.dashed);
        }
      }
    }
  }

  function draw() {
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
    ctx.clearRect(0, 0, el.width, el.height);
    const ob = laneBitmap("out", P.out, outMap, L.outDetail, g, ly.out.top, ly.out.bottom);
    const ib = laneBitmap("in", P.in, inMap, L.inDetail, g, ly.in.top, ly.in.bottom);
    if (ob) ctx.drawImage(ob, 0, Math.round(ly.out.top * dpr));
    if (ib) ctx.drawImage(ib, 0, Math.round(ly.in.top * dpr));

    const x0 = audioToX(g, winStart), x1 = audioToX(g, winEnd);
    const bottom = ly.bottom * dpr;
    ctx.fillStyle = "#ffffff";
    ctx.globalAlpha = 0.07 * bracketAlpha.current;
    ctx.fillRect(x0 * dpr, 0, (x1 - x0) * dpr, bottom);
    ctx.globalAlpha = 1;

    if (P.loopBeats) {
      const loopEnd = timeAfterBars(P.out.grid, ws.outStartS, P.loopBeats / 4);
      const lx1 = audioToX(g, sourceToAudio(outMap, loopEnd));
      ctx.fillStyle = color("--cm-amber");
      ctx.globalAlpha = 0.18;
      ctx.fillRect(x0 * dpr, ly.out.top * dpr, (Math.min(lx1, x1) - x0) * dpr, (ly.out.bottom - ly.out.top) * dpr);
      ctx.globalAlpha = 1;
    }

    if (P.curves) drawCurves(ctx, P.curves, x0, x1);

    // Window bracket: two edges with [ ] ticks and an 8 px grip each; the hovered (or dragged) edge brightens.
    const active = drag.current?.mode ?? hover.current;
    for (const [edge, x, dir] of [["start", x0, 1], ["end", x1, -1]] as const) {
      const bright = active === edge || active === "body";
      const a = (bright ? 1 : 0.7) * bracketAlpha.current;
      const px = Math.round(x * dpr), lw = Math.max(2, Math.round(2 * dpr)), tick = Math.round(8 * dpr);
      ctx.globalAlpha = 0.6 * a;
      ctx.fillStyle = "#000000";
      ctx.fillRect(px - lw / 2 - dpr, 0, lw + 2 * dpr, bottom);
      ctx.globalAlpha = a;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(px - lw / 2, 0, lw, bottom);
      ctx.fillRect(dir > 0 ? px - lw / 2 : px + lw / 2 - tick, 0, tick, lw);
      ctx.fillRect(dir > 0 ? px - lw / 2 : px + lw / 2 - tick, bottom - lw, tick, lw);
      if (P.slots?.play && Math.abs(x - g.width / 2) <= PLAY_HALF_WITH_PADDING + HANDLE_W / 2) continue;
      if (x1 - x0 < NARROW_WINDOW_PX) continue;
      const gy = (ly.out.bottom + ly.in.top) / 2 - HANDLE_H / 2;
      ctx.beginPath();
      ctx.roundRect((x - HANDLE_W / 2) * dpr, gy * dpr, HANDLE_W * dpr, HANDLE_H * dpr, 3 * dpr);
      ctx.fill();
      ctx.globalAlpha = 0.5 * a;
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = dpr;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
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

  useLayoutEffect(() => { colors.current.clear(); }, [theme]);

  // Controlled: once no drag or spring is running, the props are the truth again (a committed change has arrived, or was refused).
  useLayoutEffect(() => {
    if (!drag.current && !anim.current) pending.current = null;
    stableDraw();
  });

  const hasOutCorner = Boolean(slots?.outCorner), hasInStart = Boolean(slots?.inStart), hasInCorner = Boolean(slots?.inCorner);
  useLayoutEffect(() => {
    const el = wrap.current, c = canvas.current, root = stage.current;
    if (!el || !c || !root) return;
    const outCorner = root.querySelector<HTMLElement>('[data-lane-corner="out"]');
    const inStart = root.querySelector<HTMLElement>('[data-lane-corner="in-start"]');
    const inCorner = root.querySelector<HTMLElement>('[data-lane-corner="in"]');
    // The layout box, never getBoundingClientRect(): the dialog opens from a 0.96 scale, and a transform fires no
    // ResizeObserver, so a size read during it would stay for good (the hit tests then miss the drawn edges).
    const fit = (entries?: ResizeObserverEntry[]) => {
      const box = entries?.find(entry => entry.target === el)?.contentRect;
      const w = box?.width ?? (entries ? size.current.w : el.offsetWidth);
      const h = box?.height ?? (entries ? size.current.h : el.offsetHeight);
      const dpr = window.devicePixelRatio || 1;
      size.current = {
        w, h, dpr,
        out: { statusRight: null, cornerLeft: outCorner?.offsetWidth ? outCorner.offsetLeft : null },
        in: {
          statusRight: inStart?.offsetWidth ? inStart.offsetLeft + inStart.offsetWidth : null,
          cornerLeft: inCorner?.offsetWidth ? inCorner.offsetLeft : null,
        },
      };
      const width = Math.max(1, Math.round(w * dpr)), height = Math.max(1, Math.round(h * dpr));
      if (c.width !== width) c.width = width;
      if (c.height !== height) c.height = height;
      stableDraw();
    };
    fit();
    const ro = new ResizeObserver(entries => fit(entries));
    ro.observe(el);
    for (const corner of [outCorner, inStart, inCorner]) if (corner) ro.observe(corner);
    return () => ro.disconnect();
  }, [stableDraw, hasOutCorner, hasInStart, hasInCorner]);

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
        const bars = Math.round((atS - o.outStartS) / bar);
        pending.current = snapWindow({ ...o, bars: Math.max(1, bars) }, bounds.out, bounds.in, "beat");
      } else {
        // The start edge moves in whole bars and keeps the end where it is (snapWindow keeps it inside the track).
        const end = timeAfterBars(P.out.grid, o.outStartS, o.bars);
        const bars = Math.max(1, Math.min(32, Math.round((end - atS) / bar)));
        pending.current = snapWindow({ ...o, outStartS: timeAfterBars(P.out.grid, end, -bars), bars }, bounds.out, bounds.in, "beat");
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
    else if (d.mode === "in") settle(snapWindow(cur, bounds[0], bounds[1], "beat"));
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
      next = { ...ws, bars: stepBars(ws.bars, e.key === "]" ? 1 : -1) };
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
      className="@container/stage relative shrink-0 select-none overflow-hidden rounded-lg bg-black/80 text-cm-text ring-1 ring-white/10 dark:bg-black/40"
      style={{ height: stageHeight(laneHeight) }}
    >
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
        style={{ height: stageHeight(laneHeight) - STRIP_HEIGHT }}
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
      {slots?.play && <div data-stage-play className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: laneHeight + LANE_GAP / 2 }}>{slots.play}</div>}
      {slots?.outCorner && <div data-lane-corner="out" className="absolute top-1.5 right-1.5">{slots.outCorner}</div>}
      {slots?.inStart && <div data-lane-corner="in-start" className="absolute left-1.5" style={{ bottom: STRIP_HEIGHT + 6 }}>{slots.inStart}</div>}
      {slots?.inCorner && <div data-lane-corner="in" className="absolute right-1.5" style={{ bottom: STRIP_HEIGHT + 6 }}>{slots.inCorner}</div>}
      <StageStrip start={slots?.stripStart} center={slots?.stripCenter} end={slots?.stripEnd} />
    </div>
  );
}

/** The strip under the lanes: warnings, «Διάρκεια» fixed at the centre, then the optional intro choice. Its cells never
 *  wrap: content that does not fit is cut, the strip never grows. */
export function StageStrip({ start, center, end }: { start?: ReactNode; center?: ReactNode; end?: ReactNode }) {
  return (
    <div data-stage-strip className="absolute inset-x-0 bottom-0 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-2" style={{ height: STRIP_HEIGHT }}>
      <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">{start}</div>
      <div className="flex items-center">{center}</div>
      <div aria-hidden={end == null ? true : undefined} className="flex min-w-0 items-center gap-1.5 overflow-hidden">{end}</div>
    </div>
  );
}
