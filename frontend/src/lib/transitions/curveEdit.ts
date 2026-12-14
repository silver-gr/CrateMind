// Shaping a curve by hand on the editor's lanes (pure: no DOM, no React). Plan `.omc/plans/2026-12-14-custom-curves.md`:
// D6 (half-bar lines), D16 (the stage's contract), D17 (the bands clear ▶) and «The interaction». The stage
// (`TransitionWaveform.tsx`) resolves every pointer event through `curveHit` and runs one point's gesture through
// `pressCurve` → `moveCurve` → `releaseCurve`; the dialog owns the state and asks `escapeStep` what Escape does next.
import { timeAfterBars, type BeatGrid } from "../beatGrid";
import { ShapeRampDown, ShapeRampUp, ShapeSquare, ShapeTriangle, Trash2, type AppIcon } from "../icons";
import { SEPARATOR, tidy, type MenuEntry } from "../menus/entries";
import { eqDb, filterParams, lowKillHz } from "../mixer";
import { CURVE_EDIT_COPY } from "./copy";
import { lineError, lockedEnd, pointsAt, POINTS_MAX } from "./curvePoints";
import { curveLevel, DRAG_THRESHOLD_PX, hitTestWindow, LANE_GAP } from "./dualWaveform";
import { FAMILY_KEY, type CurveLine, type CurvePoint, type CurvePointKey, type CurvePoints } from "./types";

/** A curve as the lanes draw it (the options rows' families). */
export type CurveFamily = keyof typeof FAMILY_KEY;
export type CurveSide = "out" | "in";
export interface CurveSelection { side: CurveSide; index: number }

/** What the dialog hands the stage (D16). On the stage `null` means exactly the stage as it was before points. */
export interface CurveEdit {
  /** The lit family: the line under the pointer, else the options row pointed at, focused or open. */
  family: CurveFamily | null;
  editable: readonly CurveFamily[];
  stored: CurvePoints | null;
  /** The lit family's lines: stored ones, or seeds from its named shape. Null when the lit family is not editable. */
  lines: { out: CurveLine; in: CurveLine } | null;
  halfBars: readonly number[];
  selected: CurveSelection | null;
  /** The window on screen is the one the planner plays (D6): only then can points be edited. */
  playable: boolean;
}

/** A line is within reach at 6 px, a point at 9 px. */
export const LINE_HIT_PX = 6;
export const POINT_HIT_PX = 9;
/** Under 80 px of window on screen no handles are drawn and nothing lights. */
export const EDIT_MIN_PX = 80;
/** Distances this close count as a tie. */
const TIE_PX = 0.5;
/** The bands' outer padding, and their inner edge's distance from the rail (D17; since the redesign's D3 ▶ is on the
 *  rail, so a plain 16 px, as far in as the outer edge). */
export const BAND_PAD = 5;
export const BAND_INNER_CLEAR = 16;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** Rounded to a millionth; −0 becomes 0. */
const round6 = (x: number) => { const r = Math.round(x * 1e6) / 1e6; return r === 0 ? 0 : r; };

/** D6: the window's half-bar lines as fractions of its time on the outgoing grid; the first is 0, the last 1. */
export function halfBarUs(grid: BeatGrid, outStartS: number, bars: number): number[] {
  const n = Math.round(2 * bars);
  const span = timeAfterBars(grid, outStartS, bars) - outStartS;
  if (!(n > 0) || !(span > 0)) return [];
  return Array.from({ length: n + 1 }, (_, k) =>
    k === 0 ? 0 : k === n ? 1 : round6((timeAfterBars(grid, outStartS, k / 2) - outStartS) / span));
}

export interface Band { top: number; bottom: number }
export interface CurveBands { out: Band; in: Band }
/** Where the curves are drawn, in the stage's CSS px: `outerInset` + `BAND_PAD` in from each lane's outer edge and
 *  `BAND_INNER_CLEAR` from the rail; `top` is the outgoing lane's top (the label row above it). */
export function curveBands(laneHeight: number, outerInset: number, top = 0): CurveBands {
  const inTop = top + laneHeight + LANE_GAP;
  return {
    out: { top: top + outerInset + BAND_PAD, bottom: top + laneHeight - BAND_INNER_CLEAR },
    in: { top: inTop + BAND_INNER_CLEAR, bottom: inTop + laneHeight - outerInset - BAND_PAD },
  };
}

const KIND: Record<CurvePointKey, CurveFamily> = { volume: "volume", eq_lo: "eq", filter: "filter" };
/** The drawn 0..1 level of a value, as `curveLevel` draws it. */
export const levelOf = (key: CurvePointKey, v: number) => curveLevel(KIND[key], v);
/** The value at a drawn level: gain, bass cut or signed filter. */
export function valueOf(key: CurvePointKey, level: number): number {
  const l = clamp01(level);
  if (key === "volume") return l;
  if (key === "eq_lo") return l - 1;
  return 2 * l - 1;
}

/** The window on screen and the bands, in the stage's CSS px. */
export interface CurveGeo { x0: number; x1: number; bands: CurveBands }
export function pointXY(geo: CurveGeo, key: CurvePointKey, side: CurveSide, [u, v]: CurvePoint): { x: number; y: number } {
  const band = geo.bands[side];
  return { x: geo.x0 + (geo.x1 - geo.x0) * u, y: band.bottom + (band.top - band.bottom) * levelOf(key, v) };
}
export const editingShown = (geo: CurveGeo) => geo.x1 - geo.x0 >= EDIT_MIN_PX;

/** A line the pointer can reach; only the lit family's lines carry handles. `drawn` is the line as drawn when it
 *  differs from `line` (a seed under its named shape's samples); the pointer reaches what is drawn. */
export interface HitLine { family: CurveFamily; side: CurveSide; line: CurveLine; handles: boolean; drawn?: CurveLine | null }

/** `n` samples at u = i/(n−1) as a line (the drawn named shape, for reaching a family that is not lit). */
export const samplesLine = (samples: ArrayLike<number>): CurveLine =>
  Array.from(samples, (v, i): CurvePoint => [samples.length > 1 ? i / (samples.length - 1) : 0, v]);

/** The editable lines the pointer can reach: a running gesture's line, the lit family's lines, a stored line, else the
 *  drawn samples (`sampled`). */
export function hitLines(edit: CurveEdit, sampled: (key: CurvePointKey, side: CurveSide) => CurveLine | null,
  pending?: { family: CurveFamily; side: CurveSide; line: CurveLine } | null): HitLine[] {
  const lines: HitLine[] = [];
  for (const family of edit.editable) {
    const key = FAMILY_KEY[family];
    for (const side of ["out", "in"] as const) {
      const lit = family === edit.family && edit.lines ? edit.lines[side] : null;
      const own = pending && pending.family === family && pending.side === side ? pending.line : null;
      const stored = edit.stored?.[key]?.[side];
      const drawn = own ?? (stored?.length ? stored : sampled(key, side));
      const line = own ?? lit ?? drawn;
      if (line && line.length) lines.push({ family, side, line, handles: lit != null && edit.playable, drawn: drawn !== line ? drawn : null });
    }
  }
  return lines;
}

export type CurveHit =
  | { kind: "point"; family: CurveFamily; side: CurveSide; index: number }
  | { kind: "edge"; edge: "start" | "end" }
  | { kind: "line"; family: CurveFamily; side: CurveSide; u: number }
  | { kind: "body" }
  | null;

const ORDER: readonly CurveFamily[] = ["volume", "eq", "filter"];
const lexLess = (a: readonly number[], b: readonly number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};

function segmentDistance(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len > 0 ? clamp01(((x - ax) * dx + (y - ay) * dy) / len) : 0;
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/** Distance in px from the pointer to a drawn line (its steps included). */
function lineDistance(x: number, y: number, geo: CurveGeo, l: HitLine): number {
  const key = FAMILY_KEY[l.family], line = l.drawn?.length ? l.drawn : l.line;
  let best = Infinity;
  let a = pointXY(geo, key, l.side, line[0]);
  if (line.length === 1) return Math.hypot(x - a.x, y - a.y);
  for (let i = 1; i < line.length; i++) {
    const b = pointXY(geo, key, l.side, line[i]);
    if (Math.min(a.x, b.x) - LINE_HIT_PX <= x && x <= Math.max(a.x, b.x) + LINE_HIT_PX) {
      best = Math.min(best, segmentDistance(x, y, a.x, a.y, b.x, b.y));
    }
    a = b;
  }
  return best;
}

/**
 * The one resolver for hover, press, double-click and right-click: a point > a window edge > a line > the window's
 * body. Points: the nearest within 9 px; on a tie (a step) unlocked before locked, selected before unselected, then the
 * earlier point left of its x and the later right of it. Lines: the nearest within 6 px; on a tie the lit family, then
 * volume, EQ, filter. Under `EDIT_MIN_PX` of window only the edges and body remain.
 */
export function curveHit(x: number, y: number, geo: CurveGeo, lines: readonly HitLine[], lit: CurveFamily | null,
  selected: CurveSelection | null): CurveHit {
  const win = hitTestWindow(x, geo.x0, geo.x1);
  const editing = editingShown(geo);
  if (editing) {
    let best: { hit: CurveHit; d: number; rank: number[] } | null = null;
    for (const l of lines) {
      if (!l.handles) continue;
      const key = FAMILY_KEY[l.family], last = l.line.length - 1;
      for (let index = 0; index <= last; index++) {
        const at = pointXY(geo, key, l.side, l.line[index]);
        const d = Math.hypot(x - at.x, y - at.y);
        if (d > POINT_HIT_PX) continue;
        const locked = index === last && lockedEnd(key, l.side) != null;
        const chosen = l.family === lit && selected?.side === l.side && selected.index === index;
        const rank = [locked ? 1 : 0, chosen ? 0 : 1, x < at.x ? index : -index];
        if (!best || d < best.d - TIE_PX || (Math.abs(d - best.d) <= TIE_PX && lexLess(rank, best.rank))) {
          best = { hit: { kind: "point", family: l.family, side: l.side, index }, d, rank };
        }
      }
    }
    if (best) return best.hit;
  }
  if (win === "start" || win === "end") return { kind: "edge", edge: win };
  if (editing) {
    let best: { l: HitLine; d: number } | null = null;
    for (const l of lines) {
      const d = lineDistance(x, y, geo, l);
      if (d > LINE_HIT_PX) continue;
      const better = !best || d < best.d - TIE_PX || (Math.abs(d - best.d) <= TIE_PX
        && lexLess([l.family === lit ? 0 : 1, ORDER.indexOf(l.family)], [best.l.family === lit ? 0 : 1, ORDER.indexOf(best.l.family)]));
      if (better) best = { l, d };
    }
    if (best) {
      const width = geo.x1 - geo.x0;
      return { kind: "line", family: best.l.family, side: best.l.side, u: width > 0 ? clamp01((x - geo.x0) / width) : 0 };
    }
  }
  return win === "body" ? { kind: "body" } : null;
}

/** The segment of a line that holds `u` (never a step's zero-length one): points `i` and `i + 1`. */
function segmentAt(line: CurveLine, u: number): number {
  let last = 0;
  for (let i = 0; i < line.length - 1; i++) {
    if (line[i][0] === line[i + 1][0]) continue;
    last = i;
    if (line[i][0] <= u && u < line[i + 1][0]) return i;
  }
  return last;
}

/** A point on the line at the free half-bar line nearest `u` between the two points around it; null when none is free
 *  there or the line is full. */
export function addOnLine(line: CurveLine, u: number, halfBars: readonly number[]): { line: CurveLine; index: number } | null {
  if (line.length < 2 || line.length >= POINTS_MAX) return null;
  const i = segmentAt(line, u);
  const a = line[i][0], b = line[i + 1][0];
  let at: number | null = null;
  for (const h of halfBars) if (h > a && h < b && (at == null || Math.abs(h - u) < Math.abs(at - u))) at = h;
  if (at == null) return null;
  const index = i + 1;
  return { line: [...line.slice(0, index), [at, round6(pointsAt(line, at))], ...line.slice(index)], index };
}

/** The line without an interior point; null for an end or a result that would not be valid. */
export function removePoint(line: CurveLine, index: number, key: CurvePointKey, side: CurveSide): CurveLine | null {
  if (!Number.isInteger(index) || index <= 0 || index >= line.length - 1) return null;
  const next = [...line.slice(0, index), ...line.slice(index + 1)];
  return lineError(next, key, side) ? null : next;
}

const sameLine = (a: CurveLine, b: CurveLine) => a === b || (a.length === b.length && a.every(([u, v], i) => b[i][0] === u && b[i][1] === v));

/** One point's gesture: `origin` is the line before the press, `base` the line with an added point (else `origin`),
 *  `line` what is drawn while it runs. */
export interface CurveGesture {
  family: CurveFamily;
  side: CurveSide;
  origin: CurveLine;
  base: CurveLine;
  line: CurveLine;
  index: number;
  added: boolean;
  startX: number;
  startY: number;
  moved: boolean;
}

/** A press on a point grabs it; a press on a line adds a point there (or grabs the nearer point around the press when
 *  no half-bar line is free or the line is full). */
export function pressCurve(hit: Extract<CurveHit, { kind: "point" | "line" }>, lines: { out: CurveLine; in: CurveLine },
  halfBars: readonly number[], x: number, y: number): CurveGesture {
  const origin = lines[hit.side];
  const start = { family: hit.family, side: hit.side, origin, startX: x, startY: y, moved: false };
  if (hit.kind === "point") return { ...start, base: origin, line: origin, index: hit.index, added: false };
  const added = addOnLine(origin, hit.u, halfBars);
  if (added) return { ...start, base: added.line, line: added.line, index: added.index, added: true };
  const i = segmentAt(origin, hit.u);
  const index = Math.abs(hit.u - origin[i][0]) <= Math.abs(origin[i + 1][0] - hit.u) ? i : i + 1;
  return { ...start, base: origin, line: origin, index, added: false };
}

/** Sideways: the half-bar line nearest `target` between the neighbours, onto a neighbour's line only when that line
 *  holds one point (a step), never onto 0. Off the lines and with none allowed, the point stays. */
function slideU(line: CurveLine, i: number, target: number, halfBars: readonly number[]): number {
  const prev = line[i - 1][0], next = line[i + 1][0];
  const others = (u: number) => line.reduce((n, p, k) => n + (k !== i && p[0] === u ? 1 : 0), 0);
  let best = line[i][0], bestD = Infinity;
  for (const h of halfBars) {
    if (h <= 0 || h < prev || h > next) continue;
    if ((h === prev || h === next) && others(h) > 1) continue;
    const d = Math.abs(h - target);
    if (d < bestD) { best = h; bestD = d; }
  }
  return best;
}

/** Past 4 px in any direction the point follows: up and down sets its value, sideways snaps line by line. The ends
 *  move in level only and a locked end not at all; a result that is not a valid line is not taken. */
export function moveCurve(g: CurveGesture, x: number, y: number, geo: CurveGeo, halfBars: readonly number[]): CurveGesture {
  const dx = x - g.startX, dy = y - g.startY;
  if (!g.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return g;
  const key = FAMILY_KEY[g.family], last = g.base.length - 1, i = g.index;
  if (i === last && lockedEnd(key, g.side) != null) return { ...g, moved: true, line: g.base };
  const band = geo.bands[g.side], [u0, v0] = g.base[i];
  const height = band.bottom - band.top, width = geo.x1 - geo.x0;
  const value = round6(valueOf(key, height > 0 ? levelOf(key, v0) - dy / height : levelOf(key, v0)));
  // D10: a dragged filter point snaps to neutral within ±0.03.
  const v = key === "filter" && Math.abs(value) <= 0.03 ? 0 : value;
  const u = i > 0 && i < last ? slideU(g.base, i, width > 0 ? u0 + dx / width : u0, halfBars) : u0;
  const next = g.base.map((p, k): CurvePoint => (k === i ? [u, v] : p));
  return { ...g, moved: true, line: lineError(next, key, g.side) ? g.line : next };
}

/** The release: the line to commit (null when nothing changed) and the point to select. A press that added a point
 *  and did not move commits that point. */
export function releaseCurve(g: CurveGesture): { line: CurveLine | null; select: CurveSelection } {
  const line = g.moved ? g.line : g.base;
  const valid = !lineError(line, FAMILY_KEY[g.family], g.side);
  return { line: valid && !sameLine(line, g.origin) ? line : null, select: { side: g.side, index: g.index } };
}

/** The shapes the right-click menu inserts over one bar. A sine is left out: on half-bar lines a one-bar sine is a
 *  triangle (curved segments are Later). */
export type ShapeKind = "triangle" | "rampUp" | "rampDown" | "square";
export const SHAPE_KINDS: readonly ShapeKind[] = ["triangle", "rampUp", "rampDown", "square"];
const SHAPE_ICON: Record<ShapeKind, AppIcon> = { triangle: ShapeTriangle, rampUp: ShapeRampUp, rampDown: ShapeRampDown, square: ShapeSquare };

/** The half-bar line a shape starts on: the one nearest `u`, moved left so one bar fits (a 1-bar window: its start).
 *  −1 when the window holds no whole bar. */
export function shapeStart(u: number, halfBars: readonly number[]): number {
  const last = halfBars.length - 1;
  if (last < 2) return -1;
  let k = 0;
  for (let i = 1; i <= last; i++) if (Math.abs(halfBars[i] - u) < Math.abs(halfBars[k] - u)) k = i;
  return Math.min(k, last - 2);
}

/** The value a line comes in with at `u` (the earlier point of a step there). */
function leftLimit(line: CurveLine, u: number): number {
  const i = line.findIndex(p => p[0] >= u);
  if (i < 0) return line[line.length - 1][1];
  if (i === 0 || line[i][0] === u) return line[i][1];
  const [au, av] = line[i - 1], [bu, bv] = line[i];
  return av + (bv - av) * ((u - au) / (bu - au));
}

/**
 * A shape over the bar from half-bar line `k0` (two half-bars). `base` is the line's level where the bar starts (its
 * left limit, or its first point at 0); `shifted` is half the drawn height away from it: down from the upper half (the
 * middle included), up from the lower. Triangle: base, `shifted` on the middle line, base. Ramp up: the lower of the two
 * rising to the higher; ramp down the other way. Square: `shifted` held across the bar. Every point in the bar is
 * replaced and each end joins the line's own level with a step only where they differ; at 0 the shape's value is the
 * line's start (never two points at 0), at 1 it is the line's end, unless the end is locked: then the locked value
 * follows it as a step. Null when the bar does not fit, nothing would change or the result is not a valid line.
 */
export function insertShape(line: CurveLine, kind: ShapeKind, k0: number, halfBars: readonly number[], family: CurveFamily,
  side: CurveSide): CurveLine | null {
  if (line.length < 2 || !Number.isInteger(k0) || k0 < 0 || k0 + 2 >= halfBars.length) return null;
  const key = FAMILY_KEY[family];
  const ua = halfBars[k0], um = halfBars[k0 + 1], ub = halfBars[k0 + 2];
  const base = round6(ua === 0 ? line[0][1] : leftLimit(line, ua));
  const level = levelOf(key, base);
  const shifted = round6(valueOf(key, level >= 0.5 ? level - 0.5 : level + 0.5));
  const lo = Math.min(base, shifted), hi = Math.max(base, shifted);
  const shape: CurveLine = kind === "triangle" ? [[ua, base], [um, shifted], [ub, base]]
    : kind === "rampUp" ? [[ua, lo], [ub, hi]]
    : kind === "rampDown" ? [[ua, hi], [ub, lo]]
    : [[ua, shifted], [ub, shifted]];
  const first = shape[0][1], end = shape[shape.length - 1][1];
  const next: CurvePoint[] = line.filter(p => p[0] < ua);
  if (ua > 0 && base !== first) next.push([ua, base]);
  next.push(...shape);
  const locked = ub === 1 ? lockedEnd(key, side) : null;
  const own = ub === 1 ? locked : round6(pointsAt(line, ub));
  if (own != null && own !== end) next.push([ub, own]);
  next.push(...line.filter(p => p[0] > ub));
  return lineError(next, key, side) || sameLine(next, line) ? null : next;
}

/** What a right-click menu entry asks for. */
export type CurveMenuAction = { kind: "remove" } | { kind: "shape"; shape: ShapeKind };
/** What a right-click on a curve found: the hit, its line when the menu opened and the click's place in the window. */
export interface CurveMenuTarget { hit: Extract<CurveHit, { kind: "point" | "line" }>; line: CurveLine; u: number }

/** The right-click menu on a curve: «Αφαίρεση σημείου» on a point that is not an end, a separator, then «Εισαγωγή
 *  σχήματος» and its four shapes. A window edge, the body or empty lane has no menu (empty). `line` is the hit's line. */
export function curveMenu(hit: CurveHit, line: CurveLine | null, act: (action: CurveMenuAction) => void): MenuEntry[] {
  if ((hit?.kind !== "point" && hit?.kind !== "line") || !line) return [];
  const removable = hit.kind === "point" && removePoint(line, hit.index, FAMILY_KEY[hit.family], hit.side) != null;
  return tidy([
    removable && { type: "item", label: CURVE_EDIT_COPY.removePoint, icon: Trash2, onSelect: () => act({ kind: "remove" }) },
    removable && SEPARATOR,
    { type: "label", label: CURVE_EDIT_COPY.insertShape },
    ...SHAPE_KINDS.map((shape): MenuEntry => ({ type: "item", label: CURVE_EDIT_COPY[shape], icon: SHAPE_ICON[shape], onSelect: () => act({ kind: "shape", shape }) })),
  ]);
}

/** Greek comma and a true minus, with rounded zero unsigned. */
const decimal = (x: number, digits = 1) => {
  const rounded = Math.abs(x).toFixed(digits);
  const text = rounded.replace(".", ",");
  return x < 0 && Number(rounded) !== 0 ? `−${text}` : text;
};
/** What is heard at a point (D11), using the mixer's EQ and filter mappings. */
export function pointLabel(key: CurvePointKey, v: number): string {
  if (key === "volume") return v > 0 ? `${decimal(20 * Math.log10(v))} dB` : "−∞ dB";
  if (key === "eq_lo") {
    const shelf = `${decimal(eqDb(v))} dB`;
    const hpHz = lowKillHz(v);
    return hpHz > 0 ? `${shelf} · HP ${Math.round(hpHz)} Hz` : shelf;
  }
  const { neutral, lpHz, hpHz } = filterParams(v, 48000);
  if (neutral) return "Χωρίς φίλτρο";
  const hz = hpHz > 0 ? hpHz : lpHz;
  const frequency = hz < 1000 ? `${Math.round(hz)} Hz` : `${decimal(hz / 1000, 2)} kHz`;
  return `${hpHz > 0 ? "HP" : "LP"} ${frequency}`;
}

/** What Escape does when the unsaved-changes card is not open: abort a running point drag, else drop the selected
 *  point, else close as before. */
export type EscapeStep = "drag" | "point" | "close";
export function escapeStep(s: { dragging: boolean; selected: boolean }): EscapeStep {
  if (s.dragging) return "drag";
  if (s.selected) return "point";
  return "close";
}
