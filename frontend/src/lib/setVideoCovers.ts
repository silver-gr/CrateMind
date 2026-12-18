// «Πακέτο για YouTube»: the video's cover, drawn by the page on a canvas at 2560 × 1440 (the bundled ffmpeg has no text
// filter, so the page sets the Greek titles; backend services/set_video.py stacks what it gets). Three styles (internal
// ids never shown), the layout maths the backend trusts (the box's rect, the layers over his loops) and the drawing.
// Only what WebKit's canvas has: no ctx.filter, no letterSpacing, no CSS colours; a blur is a scaled-down copy drawn back
// up, tracked type is set glyph by glyph. Design units are output pixels.
import { COVER_FONT } from "./setVideo";
import type { RecordingEnvelope, SetVideoArtItem, SetVideoRender } from "./types";

export const COVER_W = 2560;
export const COVER_H = 1440;
export const COVER_FPS = 30;

// ── Styles and remembered choices ──────────────────────────────────────────────────────────────────────────────────

export type CoverStyle = "cratemind" | "waveform" | "own";

/** The styles in the order the window offers them; the default, «CrateMind», first (the 2026-12-09 cover). */
export const COVER_STYLES: readonly { id: CoverStyle; label: string }[] = [
  { id: "cratemind", label: "CrateMind" },
  { id: "waveform", label: "Κυματομορφή" },
  { id: "own", label: "Δικά μου γραφικά" },
];

type NamedPlace = "top-left" | "top-right" | "left" | "right" | "bottom-left" | "bottom-right";
/** A named place, or where he dragged the box in the preview: its centre in the video's 2560 × 1440. */
export type BoxPlace = NamedPlace | `at:${number},${number}`;
export const BOX_PLACES: readonly { id: NamedPlace; label: string }[] = [
  { id: "top-left", label: "Πάνω αριστερά" },
  { id: "top-right", label: "Πάνω δεξιά" },
  { id: "left", label: "Αριστερά" },
  { id: "right", label: "Δεξιά" },
  { id: "bottom-left", label: "Κάτω αριστερά" },
  { id: "bottom-right", label: "Κάτω δεξιά" },
];

const DRAGGED = /^at:(\d{1,4}),(\d{1,4})$/;

/** The centre of a dragged box, or null for a named place. */
export function draggedCentre(place: string): { x: number; y: number } | null {
  const match = DRAGGED.exec(place);
  return match ? { x: Number(match[1]), y: Number(match[2]) } : null;
}

/** Where «Κυματομορφή» writes «CrateMind»: above the title, or in the free band under the waveform. */
export type MarkPlace = "top-left" | "top" | "top-right" | "bottom-left" | "bottom" | "bottom-right";
export const MARK_PLACES: readonly { id: MarkPlace; label: string }[] = [
  { id: "top-left", label: "Πάνω αριστερά" },
  { id: "top", label: "Πάνω στο κέντρο" },
  { id: "top-right", label: "Πάνω δεξιά" },
  { id: "bottom-left", label: "Κάτω αριστερά" },
  { id: "bottom", label: "Κάτω στο κέντρο" },
  { id: "bottom-right", label: "Κάτω δεξιά" },
];

/** The sizes the sliders offer, as a percentage of the designed size. */
export const SIZE_MIN = 30;
export const SIZE_MAX = 300;
export const SIZE_STEP = 5;
const sizeOf = (value: unknown) =>
  (typeof value === "number" && Number.isFinite(value) ? Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(value))) : 100);

/** «Κίνηση φόντου»: a background loop runs through the first minute, then once at every 5-minute (default) or 2-minute mark. */
export type MotionEvery = 300 | 120;
export const MOTION_CHOICES: readonly { value: MotionEvery; label: string }[] = [
  { value: 300, label: "Πρώτο λεπτό, μετά κάθε 5 λεπτά" },
  { value: 120, label: "Πρώτο λεπτό, μετά κάθε 2 λεπτά" },
];

/** «Τα αρχεία μου» as rows with names, or as thumbnails alone. */
export type ArtView = "list" | "grid";

export interface SetVideoPrefs {
  setVideoStyle: CoverStyle;
  setVideoDjName: string;
  /** "style" or the id of one of «Τα αρχεία μου». */
  setVideoGround: string;
  /** "cratemind", "none" or an image's id (style «Δικά μου γραφικά»). */
  setVideoLogo: string;
  /** "none" or an id. */
  setVideoBox: string;
  setVideoBoxPlace: BoxPlace;
  /** Percent of the designed size, like `setVideoMarkSize`. */
  setVideoBoxSize: number;
  setVideoMarkPlace: MarkPlace;
  setVideoMarkSize: number;
  setVideoMotionEvery: MotionEvery;
  setVideoArtView: ArtView;
}

export const SET_VIDEO_DEFAULTS: SetVideoPrefs = {
  setVideoStyle: "cratemind",
  setVideoDjName: "",
  setVideoGround: "style",
  setVideoLogo: "cratemind",
  setVideoBox: "none",
  setVideoBoxPlace: "bottom-right",
  setVideoBoxSize: 100,
  setVideoMarkPlace: "top-left",
  setVideoMarkSize: 100,
  setVideoMotionEvery: 300,
  setVideoArtView: "list",
};

export const DJ_NAME_MAX = 60;
const ART_ID = /^[0-9a-f]{16}$/;

export function isArtId(value: unknown): value is string {
  return typeof value === "string" && ART_ID.test(value);
}

/** A DJ name as typed: control characters out, at most 60 characters (no forced capitals). */
export function cleanDjName(value: unknown): string {
  if (typeof value !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return Array.from(value.replace(/[\u0000-\u001f\u007f]/g, "")).slice(0, DJ_NAME_MAX).join("");
}

/** The set-video keys that are present in `values`, each made valid (a stored value from an older or foreign blob). */
export function normalizeSetVideoValues(values: Partial<Record<keyof SetVideoPrefs, unknown>>): Partial<SetVideoPrefs> {
  const out: Partial<SetVideoPrefs> = {};
  if ("setVideoStyle" in values) {
    out.setVideoStyle = COVER_STYLES.some(style => style.id === values.setVideoStyle) ? values.setVideoStyle as CoverStyle : SET_VIDEO_DEFAULTS.setVideoStyle;
  }
  if ("setVideoDjName" in values) out.setVideoDjName = cleanDjName(values.setVideoDjName);
  if ("setVideoGround" in values) out.setVideoGround = isArtId(values.setVideoGround) ? values.setVideoGround : "style";
  if ("setVideoLogo" in values) {
    const logo = values.setVideoLogo;
    out.setVideoLogo = logo === "cratemind" || logo === "none" || isArtId(logo) ? logo : SET_VIDEO_DEFAULTS.setVideoLogo;
  }
  if ("setVideoBox" in values) out.setVideoBox = isArtId(values.setVideoBox) ? values.setVideoBox : "none";
  if ("setVideoBoxPlace" in values) {
    const place = values.setVideoBoxPlace;
    out.setVideoBoxPlace = BOX_PLACES.some(entry => entry.id === place) || (typeof place === "string" && draggedCentre(place))
      ? place as BoxPlace : SET_VIDEO_DEFAULTS.setVideoBoxPlace;
  }
  if ("setVideoBoxSize" in values) out.setVideoBoxSize = sizeOf(values.setVideoBoxSize);
  if ("setVideoMarkPlace" in values) {
    out.setVideoMarkPlace = MARK_PLACES.some(entry => entry.id === values.setVideoMarkPlace)
      ? values.setVideoMarkPlace as MarkPlace : SET_VIDEO_DEFAULTS.setVideoMarkPlace;
  }
  if ("setVideoMarkSize" in values) out.setVideoMarkSize = sizeOf(values.setVideoMarkSize);
  if ("setVideoMotionEvery" in values) out.setVideoMotionEvery = values.setVideoMotionEvery === 120 ? 120 : 300;
  if ("setVideoArtView" in values) out.setVideoArtView = values.setVideoArtView === "grid" ? "grid" : "list";
  return out;
}

/** All of them, valid, from a stored blob (missing ones are the defaults). */
export function normalizeSetVideoPrefs(stored: Partial<Record<keyof SetVideoPrefs, unknown>> | null | undefined): SetVideoPrefs {
  const present = Object.fromEntries(Object.entries(stored ?? {}).filter(([key]) => key in SET_VIDEO_DEFAULTS));
  return { ...SET_VIDEO_DEFAULTS, ...normalizeSetVideoValues(present) };
}

/** The choices the window works with: the remembered ones, a missing asset falling back to the style's ground and to no
 *  logo or box, a logo always a still picture. */
export interface CoverChoices {
  style: CoverStyle;
  djName: string;
  ground: string;
  logo: string;
  box: string;
  place: BoxPlace;
  boxSize: number;
  markPlace: MarkPlace;
  markSize: number;
  every: MotionEvery;
}

export function effectiveChoices(prefs: Omit<SetVideoPrefs, "setVideoArtView">, items: readonly SetVideoArtItem[]): CoverChoices {
  const byId = new Map(items.map(item => [item.id, item]));
  const logo = prefs.setVideoLogo;
  return {
    style: prefs.setVideoStyle,
    djName: prefs.setVideoDjName,
    ground: byId.has(prefs.setVideoGround) ? prefs.setVideoGround : "style",
    logo: logo === "cratemind" ? logo : byId.get(logo)?.kind === "image" ? logo : "none",
    box: byId.has(prefs.setVideoBox) ? prefs.setVideoBox : "none",
    place: prefs.setVideoBoxPlace,
    boxSize: prefs.setVideoBoxSize,
    markPlace: prefs.setVideoMarkPlace,
    markSize: prefs.setVideoMarkSize,
    every: prefs.setVideoMotionEvery,
  };
}

/** Why the chosen style draws no DJ name (shown under the disabled field), or null when it draws one. */
export function djNameReason(style: CoverStyle, logo: string): string | null {
  if (style === "cratemind") return "Το εξώφυλλο «CrateMind» δείχνει μόνο τον τίτλο.";
  if (style === "own" && isArtId(logo)) return "Το λογότυπό σου γράφει ήδη το όνομά σου.";
  return null;
}

// ── Layout ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Rect { x: number; y: number; w: number; h: number }

/** The strip every style carries: «LIVE SET · date» and the length on the meta row, the set's loudness as bars below. */
export interface StripLayout { x: number; w: number; metaTop: number; metaSize: number; barsTop: number; barsH: number }

export function stripOf(style: CoverStyle): StripLayout {
  // «Κυματομορφή» makes the waveform the hero, full width, its meta row on the waveform's ends.
  if (style === "waveform") return { x: 160, w: 2240, metaTop: 800, metaSize: 30, barsTop: 852, barsH: 384 };
  return { x: 300, w: 1960, metaTop: 1176, metaSize: 24, barsTop: 1214, barsH: 118 }; // cover.html#a
}

/** A line of type: `y` is its baseline; it shrinks by 4 du steps from `size` to `floor` to fit `w`, and is never cut. */
export interface TextSlot { x: number; y: number; w: number; size: number; floor: number; align: "left" | "center" }

export interface CoverSlots {
  strip: StripLayout;
  title: TextSlot;
  djName: TextSlot | null;
  /** «Δικά μου γραφικά»: where the logo is fitted. */
  logo: Rect | null;
}

// Baselines of a line box of line-height 1 from its top, for these faces (cover.html set the type that way).
const SANS_BASE = 0.87;
const MONO_BASE = 0.86;
export const metaBaseline = (strip: StripLayout) => strip.metaTop + Math.round(strip.metaSize * MONO_BASE);

/** Where each style sets its text. `logoAspect`: his logo's or the emblem's width / height (none: null). */
export function coverSlots(style: CoverStyle, opts: { djName: boolean; logoAspect: number | null }): CoverSlots {
  const strip = stripOf(style);
  if (style === "cratemind") {
    // The title only, centred on the strip's meta row between «LIVE SET · date» and the length.
    return { strip, title: { x: COVER_W / 2, y: metaBaseline(strip), w: 1100, size: 40, floor: 24, align: "center" }, djName: null, logo: null };
  }
  if (style === "waveform") {
    const titleY = opts.djName ? 640 : 560;
    return {
      strip,
      title: { x: 160, y: titleY, w: 2240, size: 150, floor: 64, align: "left" },
      djName: opts.djName ? { x: 160, y: 450, w: 2240, size: 52, floor: 32, align: "left" } : null,
      logo: null,
    };
  }
  // «Δικά μου γραφικά»: logo, DJ name, title as one block, centred in the room above the strip.
  let logo: Rect | null = null;
  if (opts.logoAspect && opts.logoAspect > 0) {
    const w = Math.min(1500, 760 * opts.logoAspect);
    logo = { x: 0, y: 0, w: Math.round(w), h: Math.round(w / opts.logoAspect) };
  }
  const nameSize = 44, titleSize = 104;
  const parts = [logo ? logo.h : 0, logo ? 72 : 0, opts.djName ? nameSize + 28 : 0, titleSize];
  const room = strip.metaTop - 40;
  let top = Math.max(60, Math.round((room - parts.reduce((sum, part) => sum + part, 0)) / 2));
  if (logo) { logo = { ...logo, x: Math.round((COVER_W - logo.w) / 2), y: top }; top += logo.h + 72; }
  let djName: TextSlot | null = null;
  if (opts.djName) { djName = { x: COVER_W / 2, y: top + Math.round(nameSize * SANS_BASE), w: 1600, size: nameSize, floor: 28, align: "center" }; top += nameSize + 28; }
  return { strip, logo, djName, title: { x: COVER_W / 2, y: top + Math.round(titleSize * 0.8), w: 2000, size: titleSize, floor: 48, align: "center" } };
}

const MARK_SIZE = 64;
const CAP = 0.72; // the wordmark's capital height, as a share of its size

/** «CrateMind» on «Κυματομορφή»: along the top it grows downwards, at the bottom it stays centred under the waveform. */
export function markSlot(place: MarkPlace, percent: number): { x: number; y: number; size: number; align: "left" | "center" | "right" } {
  const strip = stripOf("waveform");
  const size = MARK_SIZE * percent / 100;
  const align = place.endsWith("left") ? "left" : place.endsWith("right") ? "right" : "center";
  const under = (strip.barsTop + strip.barsH + COVER_H) / 2;
  return {
    x: align === "left" ? strip.x : align === "right" ? strip.x + strip.w : COVER_W / 2,
    y: Math.round(place.startsWith("top") ? 154 + CAP * size : under + CAP * size / 2), size, align,
  };
}

export const BOX_H = 432; // 30% of the frame's height
export const BOX_MAX_W = 768; // 30% of its width
export const BOX_MARGIN = 72;
export const BOX_MIN = 32;

/** The box's rect for an asset of `aspect` (w / h) at `place`, `size` percent of the designed one; the backend fits the
 *  loop inside it, centred. A large one may reach over the strip, never out of the frame. */
export function boxRect(place: BoxPlace, aspect: number, style: CoverStyle, size = 100): Rect {
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  let h = BOX_H, w = BOX_H * ratio;
  if (w > BOX_MAX_W) { w = BOX_MAX_W; h = BOX_MAX_W / ratio; }
  w = Math.max(BOX_MIN, Math.round(w * size / 100));
  h = Math.max(BOX_MIN, Math.round(h * size / 100));
  const centre = draggedCentre(place);
  if (centre) {
    return {
      x: Math.min(COVER_W - w, Math.max(0, Math.round(centre.x - w / 2))),
      y: Math.min(COVER_H - h, Math.max(0, Math.round(centre.y - h / 2))), w, h,
    };
  }
  const metaTop = stripOf(style).metaTop;
  const left = BOX_MARGIN, right = COVER_W - BOX_MARGIN - w;
  switch (place as NamedPlace) {
    case "top-left": return { x: left, y: BOX_MARGIN, w, h };
    case "top-right": return { x: right, y: BOX_MARGIN, w, h };
    case "left": return { x: left, y: Math.max(BOX_MARGIN, Math.round((metaTop - h) / 2)), w, h };
    case "right": return { x: right, y: Math.max(BOX_MARGIN, Math.round((metaTop - h) / 2)), w, h };
    case "bottom-left": return { x: left, y: Math.max(BOX_MARGIN, metaTop - 40 - h), w, h };
    case "bottom-right": return { x: right, y: Math.max(BOX_MARGIN, metaTop - 40 - h), w, h };
  }
}

// ── What is drawn on which layer ───────────────────────────────────────────────────────────────────────────────────

/** The parts of one drawn layer: `ground` (the style's or his picture), `mood` (vignette, scrim), a still `box`,
 *  `front` (everything else) and the overlay `grain`, which goes on opaque layers only. */
export interface CoverParts { ground: boolean; mood: boolean; box: boolean; front: boolean; grain: boolean }

const FLAT: CoverParts = { ground: true, mood: true, box: true, front: true, grain: true };
const FRONT: CoverParts = { ground: false, mood: false, box: false, front: true, grain: false };

export type LayerPlan =
  | { animated: false; image: CoverParts }
  | { animated: true; back: CoverParts; front: CoverParts; groundLoop: string | null; boxLoop: string | null };

type Choice = { id: string; kind: SetVideoArtItem["kind"] } | null;

/** A still background and a still box keep the video a still (one flattened picture); any loop makes it animated. With
 *  a background loop the back layer is the mood (and a still box) over nothing; with only a box loop it is the opaque
 *  ground and mood. The front is always transparent. */
export function layerPlan(ground: Choice, box: Choice): LayerPlan {
  const groundLoop = ground?.kind === "loop" ? ground.id : null;
  const boxLoop = box?.kind === "loop" ? box.id : null;
  if (!groundLoop && !boxLoop) return { animated: false, image: FLAT };
  if (groundLoop) return { animated: true, back: { ground: false, mood: true, box: !boxLoop, front: false, grain: false }, front: FRONT, groundLoop, boxLoop };
  return { animated: true, back: { ground: true, mood: true, box: false, front: false, grain: true }, front: FRONT, groundLoop, boxLoop };
}

/** The line under the preview: still or animated, the size and rate, and what moves when. */
export function videoSummary(plan: LayerPlan, every: MotionEvery): string {
  const frame = `${COVER_W} × ${COVER_H} · ${COVER_FPS} fps`;
  if (!plan.animated) return `Ακίνητη εικόνα · ${frame}`;
  const minutes = every === 120 ? 2 : 5;
  const ground = `το φόντο κινείται στο πρώτο λεπτό και κάθε ${minutes} λεπτά`;
  const moves = plan.groundLoop && plan.boxLoop ? `${ground}, το κουτί σε όλο το βίντεο`
    : plan.groundLoop ? ground : "το κουτί κινείται σε όλο το βίντεο";
  return `Κινούμενο · ${frame} · ${moves}`;
}

// ── The strip's bars ───────────────────────────────────────────────────────────────────────────────────────────────

const ENVELOPE_FLOOR = 0.04;

export interface Bar { x: number; core: number; halo: number }

/** Half-heights of the strip's bars, 2 du wide every 3 du (cover.html#a): the RMS as the core, the peaks as a faint
 *  halo, shaped `max(0, (v − 0.04) / (max − 0.04))^1.35`. None when the recording is all but silent. */
export function stripBars(envelope: Pick<RecordingEnvelope, "rms" | "peak"> | null, width: number, height: number): Bar[] {
  const rms = envelope?.rms ?? [];
  const peak = envelope?.peak ?? [];
  if (!rms.length) return [];
  const hi = rms.reduce((max, value) => (value > max ? value : max), 0);
  if (!(hi > ENVELOPE_FLOOR)) return [];
  const mid = height / 2;
  const lift = (10 * height) / 118;
  const shape = (value: number) => Math.pow(Math.max(0, (value - ENVELOPE_FLOOR) / (hi - ENVELOPE_FLOOR)), 1.35);
  const at = (values: number[], x: number) => values[Math.min(values.length - 1, Math.floor((x * values.length) / width))] ?? 0;
  const bars: Bar[] = [];
  for (let x = 0; x < width; x += 3) {
    const core = Math.min(mid - 2, shape(at(rms, x)) * (mid - 6));
    const halo = peak.length ? Math.min(mid - 2, core + shape(at(peak, x) * 0.55) * lift) : core;
    bars.push({ x, core, halo });
  }
  return bars;
}

// ── Drawing ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Anything a canvas draws that knows its size (an ImageBitmap, a loaded image, a canvas). */
export type CoverImage = CanvasImageSource & { width: number; height: number };

export interface CoverScene {
  style: CoverStyle;
  title: string;
  /** "" when the style draws none (see `djNameReason`). */
  djName: string;
  /** «17.12.2026», or "" when the start is unknown. */
  date: string;
  /** The recording's length as `lengthText` writes it, or "". */
  length: string;
  envelope: Pick<RecordingEnvelope, "rms" | "peak"> | null;
  /** His picture, or a loop's first frame; null draws the style's own ground. */
  ground: CoverImage | null;
  /** «Δικά μου γραφικά»: his logo, the app's emblem ("cratemind") or none. */
  logo: CoverImage | "cratemind" | null;
  /** The app's emblem (public/logo-color.png), null until it loaded. */
  emblem: CoverImage | null;
  /** A still box drawn by the page (in the preview, a loop's first frame too). */
  box: { image: CoverImage; rect: Rect } | null;
  /** «CrateMind» on «Κυματομορφή»: its place and its percent of the designed size. */
  mark: { place: MarkPlace; size: number };
}

export interface CoverReport {
  /** The title's final size, null when it is empty. */
  titleSize: number | null;
  /** The title had to shrink under the style's floor (24 du for «CrateMind») to fit. */
  titleShrunk: boolean;
}

interface Pen { ctx: CanvasRenderingContext2D; k: number }

const INK = "#f1f2f4";
const FAINT = "#a2a4ac";
const META_INK = "rgba(185,197,220,0.78)";
const CYAN: Rgb = [37, 221, 237];
const BLUE: Rgb = [76, 159, 255];
const VIOLET: Rgb = [184, 132, 255];
type Rgb = readonly [number, number, number];
const rgba = ([r, g, b]: Rgb, a: number) => `rgba(${r},${g},${b},${a})`;

function canvasOf(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(w));
  canvas.height = Math.max(1, Math.ceil(h));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return [canvas, ctx];
}

/** A scratch layer of `w × h` design units at the pen's scale, drawn in the same units. */
function scratch(pen: Pen, w: number, h: number): Pen & { canvas: HTMLCanvasElement } {
  const [canvas, ctx] = canvasOf(w * pen.k, h * pen.k);
  ctx.scale(pen.k, pen.k);
  return { canvas, ctx, k: pen.k };
}

/** A shadow (a CSS drop-shadow's blur radius) at the pen's scale: canvas shadows ignore the transform. */
function shadow(pen: Pen, blur: number, color: string, dy = 0) {
  pen.ctx.shadowBlur = blur * pen.k;
  pen.ctx.shadowColor = color;
  pen.ctx.shadowOffsetX = 0;
  pen.ctx.shadowOffsetY = dy * pen.k;
}

function noShadow(ctx: CanvasRenderingContext2D) {
  ctx.shadowBlur = 0;
  ctx.shadowColor = "rgba(0,0,0,0)";
  ctx.shadowOffsetY = 0;
}

/** `img` blurred by about `blur` du: halved until a pixel is about half the blur, so drawn back up at the size
 *  returned it is a soft copy. The copy spans the image plus `pad` all round. */
function blurred(pen: Pen, img: CoverImage, w: number, h: number, blur: number): { canvas: HTMLCanvasElement; pad: number } {
  const pad = blur * 2;
  let [canvas, ctx] = canvasOf((w + 2 * pad) * pen.k, (h + 2 * pad) * pen.k);
  ctx.drawImage(img, pad * pen.k, pad * pen.k, w * pen.k, h * pen.k);
  for (let factor = 2; factor <= (blur * pen.k) / 2; factor *= 2) {
    const [next, nextCtx] = canvasOf(canvas.width / 2, canvas.height / 2);
    nextCtx.drawImage(canvas, 0, 0, next.width, next.height);
    canvas = next;
    ctx = nextCtx;
  }
  return { canvas, pad };
}

function drawBlurred(pen: Pen, img: CoverImage, x: number, y: number, w: number, h: number, blur: number, alpha: number) {
  const soft = blurred(pen, img, w, h, blur);
  pen.ctx.save();
  pen.ctx.globalAlpha = alpha;
  pen.ctx.drawImage(soft.canvas, x - soft.pad, y - soft.pad, w + 2 * soft.pad, h + 2 * soft.pad);
  pen.ctx.restore();
}

/** An elliptical radial wash over the whole frame (a CSS `radial-gradient(rx ry at cx cy, …)`). */
function ellipse(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, stops: [number, string][]) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx / ry, 1);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, ry);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  ctx.fillStyle = gradient;
  ctx.fillRect((-cx * ry) / rx, -cy, (COVER_W * ry) / rx, COVER_H);
  ctx.restore();
}

/** `img` scaled to cover `rect` (cropped centred) or fitted inside it (`contain`). */
function drawFitted(ctx: CanvasRenderingContext2D, img: CoverImage, rect: Rect, mode: "cover" | "contain") {
  const scale = mode === "cover" ? Math.max(rect.w / img.width, rect.h / img.height) : Math.min(rect.w / img.width, rect.h / img.height);
  const w = img.width * scale, h = img.height * scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  ctx.drawImage(img, rect.x + (rect.w - w) / 2, rect.y + (rect.h - h) / 2, w, h);
  ctx.restore();
}

const font = (weight: number, size: number, family: string) => `${weight} ${size}px ${family}`;

/** The width of `text` set with `tracking` du between glyphs (none after the last). */
function trackedWidth(ctx: CanvasRenderingContext2D, text: string, tracking: number): number {
  const glyphs = Array.from(text);
  return glyphs.reduce((sum, glyph) => sum + ctx.measureText(glyph).width, 0) + tracking * Math.max(0, glyphs.length - 1);
}

/** Tracked type, glyph by glyph (WebKit's canvas has no letterSpacing). Returns the x after the last glyph. */
function fillTracked(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, tracking: number): number {
  for (const glyph of Array.from(text)) {
    ctx.fillText(glyph, x, y);
    x += ctx.measureText(glyph).width + tracking;
  }
  return x;
}

/** The size at which `text` fits `slot.w`: down by 4 from `slot.size` to `slot.floor`, and further only if it must
 *  (a title is never cut). Leaves `ctx.font` at that size. */
function fitSize(ctx: CanvasRenderingContext2D, text: string, slot: TextSlot, weight: number, family: string, tracking = 0): number {
  let size = slot.size;
  const width = () => (tracking ? trackedWidth(ctx, text, tracking * size) : ctx.measureText(text).width);
  ctx.font = font(weight, size, family);
  while (size > slot.floor && width() > slot.w) { size -= 4; ctx.font = font(weight, size, family); }
  while (size > 8 && width() > slot.w) { size -= 1; ctx.font = font(weight, size, family); }
  return size;
}

function fillSlot(ctx: CanvasRenderingContext2D, text: string, slot: TextSlot, weight: number, family: string, tracking = 0): number {
  const size = fitSize(ctx, text, slot, weight, family, tracking);
  const width = tracking ? trackedWidth(ctx, text, tracking * size) : ctx.measureText(text).width;
  const x = slot.align === "center" ? slot.x - width / 2 : slot.x;
  if (tracking) fillTracked(ctx, text, x, slot.y, tracking * size);
  else ctx.fillText(text, x, slot.y);
  return size;
}

let grainTile: HTMLCanvasElement | null = null;

/** A 512 du tile of seeded grey noise (the same every time), laid over opaque layers at 7% in overlay. */
function grain(pen: Pen) {
  if (!grainTile) {
    const [canvas, ctx] = canvasOf(512, 512);
    const image = ctx.createImageData(512, 512);
    let seed = 0x2d9c3a1;
    for (let i = 0; i < image.data.length; i += 4) {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      const value = ((t ^ (t >>> 14)) >>> 0) % 256;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    grainTile = canvas;
  }
  const pattern = pen.ctx.createPattern(grainTile, "repeat");
  if (!pattern) return;
  pen.ctx.save();
  pen.ctx.globalAlpha = 0.07;
  pen.ctx.globalCompositeOperation = "overlay";
  pen.ctx.fillStyle = pattern;
  pen.ctx.fillRect(0, 0, COVER_W, COVER_H);
  pen.ctx.restore();
}

// The night void and the app's Neon Aurora washes (cover.html#a's sky, top wash last in CSS, first painted here last).
const SKY: { at: [number, number]; r: [number, number]; rgb: Rgb; a: number }[] = [
  { at: [0.02, 0.96], r: [0.30, 0.36], rgb: [0, 118, 134], a: 0.22 },
  { at: [0.98, 1.00], r: [0.34, 0.40], rgb: [159, 0, 137], a: 0.34 },
  { at: [0.50, 1.12], r: [0.60, 0.46], rgb: [22, 51, 177], a: 0.60 },
  { at: [0.90, 0.18], r: [0.38, 0.52], rgb: [0, 141, 181], a: 0.36 },
  { at: [0.14, 0.04], r: [0.42, 0.58], rgb: [92, 31, 170], a: 0.62 },
];

function paintGround(pen: Pen, scene: CoverScene) {
  const { ctx } = pen;
  if (scene.ground) {
    ctx.fillStyle = "#0b0d12";
    ctx.fillRect(0, 0, COVER_W, COVER_H);
    drawFitted(ctx, scene.ground, { x: 0, y: 0, w: COVER_W, h: COVER_H }, "cover");
    return;
  }
  if (scene.style === "cratemind") {
    const base = ctx.createLinearGradient(0, 0, 0, COVER_H);
    base.addColorStop(0, "#07080e");
    base.addColorStop(1, "#04050a");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, COVER_W, COVER_H);
    for (const wash of SKY) {
      ellipse(ctx, wash.at[0] * COVER_W, wash.at[1] * COVER_H, wash.r[0] * COVER_W, wash.r[1] * COVER_H,
        [[0, rgba(wash.rgb, wash.a)], [0.72, rgba(wash.rgb, 0)], [1, rgba(wash.rgb, 0)]]);
    }
    return;
  }
  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, COVER_W, COVER_H);
  if (scene.style === "waveform") {
    // The app's dark ground with its cyan and violet light.
    for (const [x, y, r, rgb, a] of [[520, 260, 1100, [94, 231, 255], 0.16], [2100, 1180, 1200, [167, 139, 250], 0.18]] as const) {
      ellipse(ctx, x, y, r, r, [[0, rgba(rgb, a)], [1, rgba(rgb, 0)]]);
    }
  }
}

function paintMood(pen: Pen, scene: CoverScene) {
  const { ctx } = pen;
  const edge = scene.style === "cratemind" ? 0.72 : scene.style === "waveform" ? 0.5 : 0.6;
  ellipse(ctx, COVER_W / 2, COVER_H * 0.42, COVER_W * 1.15, COVER_H * 0.95, [[0, "rgba(0,0,0,0)"], [0.52, "rgba(0,0,0,0)"], [1, `rgba(0,0,0,${edge})`]]);
  if (scene.style === "own") {
    // A scrim under the strip, so it reads over any picture.
    const scrim = ctx.createLinearGradient(0, COVER_H * 0.7, 0, COVER_H);
    scrim.addColorStop(0, "rgba(0,0,0,0)");
    scrim.addColorStop(1, "rgba(0,0,0,0.62)");
    ctx.fillStyle = scrim;
    ctx.fillRect(0, COVER_H * 0.7, COVER_W, COVER_H * 0.3);
  }
}

/** The record the emblem sits on: grooves, four lit rings, the cyan and violet light wedges, cut under the strip. */
function paintDisc(pen: Pen, cx: number, cy: number, m: number, sheen: number) {
  const R = m * 1.6;
  const disc = scratch(pen, 2 * R, 2 * R);
  const ctx = disc.ctx;
  ctx.translate(R, R);
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.075)";
  for (let r = 4.5; r < R; r += 5) { ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke(); }
  ctx.lineWidth = 2;
  for (const [f, a] of [[0.66, 0.26], [0.86, 0.18], [1.12, 0.15], [1.42, 0.11]] as const) {
    ctx.strokeStyle = `rgba(255,255,255,${a})`;
    ctx.beginPath();
    ctx.arc(0, 0, m * f + 1.25, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (typeof ctx.createConicGradient === "function") {
    const wedges = ctx.createConicGradient(((sheen - 90) * Math.PI) / 180, 0, 0);
    for (const [deg, color] of [[0, rgba(CYAN, 0)], [10, rgba(CYAN, 0)], [38, rgba(CYAN, 0.55)], [70, rgba(CYAN, 0)],
      [190, rgba(VIOLET, 0)], [218, rgba(VIOLET, 0.55)], [250, rgba(VIOLET, 0)], [360, rgba(VIOLET, 0)]] as const) {
      wedges.addColorStop(deg / 360, color);
    }
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = wedges;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = "destination-in";
  const ring = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
  for (const [at, a] of [[0, 0], [0.3125, 0], [0.3625, 1], [0.65625, 0.55], [1, 0]] as const) ring.addColorStop(at, `rgba(0,0,0,${a})`);
  ctx.fillStyle = ring;
  ctx.fillRect(-R, -R, 2 * R, 2 * R);
  // cover.html#a: the disc fades out between 260 and 420 du under its centre, above the strip.
  const cut = ctx.createLinearGradient(0, 260, 0, 420);
  cut.addColorStop(0, "rgba(0,0,0,1)");
  cut.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = cut;
  ctx.fillRect(-R, -R, 2 * R, 2 * R);
  pen.ctx.drawImage(disc.canvas, cx - R, cy - R, 2 * R, 2 * R);
}

/** The lit lip round the record: a 2.5 du ring in a cyan-to-violet conic light with its glow. */
function paintOrbit(pen: Pen, cx: number, cy: number, r: number, lip: number) {
  const { ctx } = pen;
  let stroke: CanvasGradient | string = rgba(CYAN, 0.9);
  if (typeof ctx.createConicGradient === "function") {
    const lit = ctx.createConicGradient(((lip - 90) * Math.PI) / 180, cx, cy);
    for (const [at, color] of [[0, rgba(CYAN, 0)], [0.52, rgba(CYAN, 0)], [0.7, rgba(CYAN, 0.95)], [0.84, rgba(VIOLET, 0.95)], [1, rgba(VIOLET, 0)]] as const) {
      lit.addColorStop(at, color);
    }
    stroke = lit;
  }
  ctx.save();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 2.5;
  for (const [blur, color] of [[26, rgba(VIOLET, 0.55)], [10, rgba(CYAN, 0.8)]] as const) {
    shadow(pen, blur, color);
    ctx.beginPath();
    ctx.arc(cx, cy, r - 1.25, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/** The wide blue flare and the 2 du anamorphic beam that stops at the emblem's rim. */
function paintFlares(pen: Pen, cx: number, cy: number, s: number) {
  const { ctx } = pen;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.beginPath();
  ctx.rect(cx - 940, cy - 110, 1880, 220);
  ctx.clip();
  ellipse(ctx, cx, cy, 940, 90, [[0, rgba(BLUE, 0.3)], [0.7, rgba(BLUE, 0.06)], [1, rgba(BLUE, 0)]]);
  ctx.restore();

  const beam = scratch(pen, COVER_W, 40);
  const line = beam.ctx.createLinearGradient(0, 0, COVER_W, 0);
  for (const [at, color] of [[0, rgba(CYAN, 0)], [0.06, rgba(CYAN, 0)], [0.3, rgba(CYAN, 0.35)], [0.5, "rgba(207,255,255,0.85)"],
    [0.7, rgba(VIOLET, 0.35)], [0.94, rgba(VIOLET, 0)], [1, rgba(VIOLET, 0)]] as const) {
    line.addColorStop(at, color);
  }
  beam.ctx.fillStyle = line;
  shadow(beam, 8, rgba(CYAN, 0.9));
  beam.ctx.fillRect(0, 19, COVER_W, 2);
  noShadow(beam.ctx);
  beam.ctx.globalCompositeOperation = "destination-out";
  const gap = beam.ctx.createLinearGradient(0, 0, COVER_W, 0);
  const stop = (x: number) => Math.min(1, Math.max(0, x / COVER_W));
  gap.addColorStop(0, "rgba(0,0,0,0)");
  gap.addColorStop(stop(cx - s * 0.56), "rgba(0,0,0,0)");
  gap.addColorStop(stop(cx - s * 0.47), "rgba(0,0,0,1)");
  gap.addColorStop(stop(cx + s * 0.47), "rgba(0,0,0,1)");
  gap.addColorStop(stop(cx + s * 0.56), "rgba(0,0,0,0)");
  gap.addColorStop(1, "rgba(0,0,0,0)");
  beam.ctx.fillStyle = gap;
  beam.ctx.fillRect(0, 0, COVER_W, 40);
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.globalCompositeOperation = "lighter";
  ctx.drawImage(beam.canvas, 0, cy - 20, COVER_W, 40);
  ctx.restore();
}

/** The emblem with its bloom and halo (blurred copies) and a hairline of light. */
function paintEmblem(pen: Pen, emblem: CoverImage, cx: number, cy: number, s: number, bloom = true) {
  const { ctx } = pen;
  if (bloom) drawBlurred(pen, emblem, cx - s * 0.68, cy - s * 0.68, s * 1.36, s * 1.36, 110, 0.55);
  drawBlurred(pen, emblem, cx - s / 2, cy - s / 2, s, s, 26, 0.7);
  ctx.save();
  shadow(pen, 2, "rgba(255,255,255,0.35)");
  ctx.drawImage(emblem, cx - s / 2, cy - s / 2, s, s);
  ctx.restore();
}

/** «CrateMind» in Geist 800, white into cyan into violet, with its glow. */
function paintWordmark(pen: Pen, x: number, baseline: number, size: number, align: "left" | "center" | "right") {
  const { ctx } = pen;
  ctx.save();
  ctx.font = font(800, size, COVER_FONT.wordmark);
  const tracking = -0.04 * size;
  const width = trackedWidth(ctx, "CrateMind", tracking);
  const left = align === "center" ? x - width / 2 : align === "right" ? x - width : x;
  const fill = ctx.createLinearGradient(left, 0, left + width, 0);
  fill.addColorStop(0, INK);
  fill.addColorStop(0.26, INK);
  fill.addColorStop(0.62, "#71defd");
  fill.addColorStop(1, "#ba94ff");
  ctx.fillStyle = fill;
  shadow(pen, 30, "rgba(0,0,0,0.6)", 6);
  fillTracked(ctx, "CrateMind", left, baseline, tracking);
  shadow(pen, 28, rgba(CYAN, 0.28));
  fillTracked(ctx, "CrateMind", left, baseline, tracking);
  ctx.restore();
}

/** The strip: «LIVE SET · date» at its left end and the length at its right on the meta row, then the bars. */
function paintStrip(pen: Pen, strip: StripLayout, scene: CoverScene) {
  const { ctx } = pen;
  const y = metaBaseline(strip);
  const tracking = 0.08 * strip.metaSize;
  ctx.save();
  ctx.textBaseline = "alphabetic";
  let x = strip.x;
  const parts: [string, boolean][] = scene.date ? [["LIVE SET ", false], ["·", true], [` ${scene.date}`, false]] : [["LIVE SET", false]];
  for (const [text, dot] of parts) {
    ctx.font = font(dot ? 600 : 500, strip.metaSize, COVER_FONT.mono);
    ctx.fillStyle = dot ? rgba(CYAN, 1) : META_INK;
    x = fillTracked(ctx, text, x, y, tracking);
  }
  if (scene.length) {
    ctx.font = font(500, strip.metaSize, COVER_FONT.mono);
    ctx.fillStyle = META_INK;
    fillTracked(ctx, scene.length, strip.x + strip.w - trackedWidth(ctx, scene.length, tracking), y, tracking);
  }
  ctx.restore();

  const bars = stripBars(scene.envelope, strip.w, strip.barsH);
  if (!bars.length) return;
  const wave = scratch(pen, strip.w, strip.barsH);
  const w = wave.ctx;
  const mid = strip.barsH / 2;
  const colour = w.createLinearGradient(0, 0, strip.w, 0);
  colour.addColorStop(0, "#4fd8ec");
  colour.addColorStop(0.38, "#5f8dff");
  colour.addColorStop(0.72, "#b47dff");
  colour.addColorStop(1, "#ff4fb4");
  w.fillStyle = colour;
  for (const bar of bars) {
    w.globalAlpha = 0.28;
    w.fillRect(bar.x, mid - bar.halo, 2, bar.halo * 2);
    w.globalAlpha = 0.92;
    w.fillRect(bar.x, mid - bar.core, 2, bar.core * 2);
  }
  w.globalAlpha = 1;
  w.globalCompositeOperation = "destination-in";
  const fade = w.createLinearGradient(0, 0, strip.w, 0);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(0.06, "rgba(0,0,0,1)");
  fade.addColorStop(0.94, "rgba(0,0,0,1)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  w.fillStyle = fade;
  w.fillRect(0, 0, strip.w, strip.barsH);
  ctx.save();
  shadow(pen, 12, "rgba(95,141,255,0.55)");
  ctx.drawImage(wave.canvas, strip.x, strip.barsTop, strip.w, strip.barsH);
  ctx.restore();
}

function paintFront(pen: Pen, scene: CoverScene): CoverReport {
  const { ctx } = pen;
  const logoAspect = scene.logo === "cratemind" ? 1 : scene.logo ? scene.logo.width / scene.logo.height : null;
  const slots = coverSlots(scene.style, { djName: Boolean(scene.djName.trim()), logoAspect: scene.style === "own" ? logoAspect : null });
  ctx.textBaseline = "alphabetic";
  if (scene.style === "cratemind") {
    const cx = COVER_W / 2, cy = 548, s = 580;
    paintDisc(pen, cx, cy, s, 28);
    paintFlares(pen, cx, cy, s);
    paintOrbit(pen, cx, cy, 355, 296);
    if (scene.emblem) paintEmblem(pen, scene.emblem, cx, cy, s);
    paintWordmark(pen, cx, 896 + Math.round(172 * SANS_BASE), 172, "center");
    ctx.save();
    ctx.font = font(600, 30, COVER_FONT.sans);
    ctx.fillStyle = FAINT;
    const tracking = 0.62 * 30;
    fillTracked(ctx, "DJ INTELLIGENCE", cx - trackedWidth(ctx, "DJ INTELLIGENCE", tracking) / 2, 1102 + Math.round(30 * SANS_BASE), tracking);
    ctx.restore();
  } else if (scene.style === "waveform") {
    const mark = markSlot(scene.mark.place, scene.mark.size);
    paintWordmark(pen, mark.x, mark.y, mark.size, mark.align);
  } else if (slots.logo) {
    if (scene.logo === "cratemind" && scene.emblem) {
      const s = Math.min(slots.logo.w, slots.logo.h);
      paintEmblem(pen, scene.emblem, slots.logo.x + slots.logo.w / 2, slots.logo.y + slots.logo.h / 2, s, false);
    } else if (scene.logo && scene.logo !== "cratemind") {
      ctx.save();
      shadow(pen, 40, "rgba(0,0,0,0.45)", 8);
      drawFitted(ctx, scene.logo, slots.logo, "contain");
      ctx.restore();
    }
  }

  if (slots.djName && scene.djName.trim()) {
    ctx.save();
    ctx.fillStyle = rgba(CYAN, 1);
    if (scene.style === "own") shadow(pen, 18, "rgba(0,0,0,0.55)", 3);
    fillSlot(ctx, scene.djName.trim(), slots.djName, 600, COVER_FONT.sans, 0.06);
    ctx.restore();
  }

  const title = scene.title.trim();
  let titleSize: number | null = null;
  if (title) {
    ctx.save();
    ctx.fillStyle = INK;
    if (scene.style !== "cratemind") shadow(pen, 24, "rgba(0,0,0,0.5)", 4);
    titleSize = fillSlot(ctx, title, slots.title, 600, COVER_FONT.title);
    ctx.restore();
  }
  paintStrip(pen, slots.strip, scene);
  return { titleSize, titleShrunk: titleSize !== null && titleSize < slots.title.floor };
}

/**
 * Draws `parts` of the cover into `ctx` at `scale` (1 for the video's 2560 × 1440, 0.375 for the 960 × 540 preview),
 * over a cleared canvas. Fonts must be loaded first (`loadCoverFonts`).
 */
export function paintCover(ctx: CanvasRenderingContext2D, scene: CoverScene, parts: CoverParts, scale = 1): CoverReport {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  noShadow(ctx);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const pen: Pen = { ctx, k: scale };
  if (parts.ground) paintGround(pen, scene);
  if (parts.mood) paintMood(pen, scene);
  if (parts.box && scene.box) drawFitted(ctx, scene.box.image, scene.box.rect, "contain");
  let report: CoverReport = { titleSize: null, titleShrunk: false };
  if (parts.front) report = paintFront(pen, scene);
  if (parts.grain) grain(pen);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return report;
}

/** The preview as two ready pictures with the box between them, stacked as the video stacks them: moving or resizing the
 *  box costs no new drawing of the rest. What moves is shown by its first frame. */
export interface PreviewLayers {
  report: CoverReport;
  paint: (ctx: CanvasRenderingContext2D, box: CoverScene["box"]) => void;
}

export function previewLayers(scene: CoverScene, width: number, height: number): PreviewLayers {
  const scale = width / COVER_W;
  const [back, backCtx] = canvasOf(width, height);
  const [front, frontCtx] = canvasOf(width, height);
  paintCover(backCtx, scene, { ground: true, mood: true, box: false, front: false, grain: true }, scale);
  const report = paintCover(frontCtx, scene, FRONT, scale);
  return {
    report,
    paint: (ctx, box) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(back, 0, 0);
      if (box) {
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        drawFitted(ctx, box.image, box.rect, "contain");
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
      ctx.drawImage(front, 0, 0);
    },
  };
}

/** The fonts the cover uses, loaded for `text` (Fontsource splits Greek and Latin into faces of their own). */
export async function loadCoverFonts(text: string): Promise<void> {
  const fonts = typeof document !== "undefined" ? document.fonts : undefined;
  if (!fonts) return;
  const sample = `${text} CrateMind DJ INTELLIGENCE LIVE SET 0123456789·.: ΑαΩω`;
  await Promise.all([
    font(800, 64, COVER_FONT.wordmark), font(600, 40, COVER_FONT.title), font(600, 30, COVER_FONT.sans),
    font(500, 24, COVER_FONT.mono), font(600, 24, COVER_FONT.mono),
  ].map(face => fonts.load(face, sample).catch(() => [])));
}

let emblem: Promise<CoverImage | null> | null = null;

/** The app's emblem (public/logo-color.png, 800 px), once. */
export function loadEmblem(): Promise<CoverImage | null> {
  if (typeof Image === "undefined") return Promise.resolve(null);
  emblem ??= new Promise<CoverImage | null>(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => { emblem = null; resolve(null); };
    img.src = "/logo-color.png";
  });
  return emblem;
}

const PICTURE_MAX_W = 3840;
const PICTURE_MAX_H = 2160;

/** One of his pictures (or a loop's first frame) ready to draw: decoded, and brought down to 3840 × 2160 at most so a
 *  large original does not stay in memory at full size. */
export async function decodePicture(blob: Blob): Promise<CoverImage> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, PICTURE_MAX_W / bitmap.width, PICTURE_MAX_H / bitmap.height);
  if (scale >= 1) return bitmap;
  const [canvas, ctx] = canvasOf(bitmap.width * scale, bitmap.height * scale);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

/** Frees a decoded picture the window no longer needs. */
export function closePicture(image: CoverImage | null | undefined) {
  if (image && "close" in image && typeof image.close === "function") image.close();
}

/** The scene for the chosen style and art. `preview`: loops show their first frame (the video stacks the loops
 *  itself, so a render draws only a still box). A picture not decoded yet draws as the style's own. */
export function coverScene(input: {
  cover: CoverChoices;
  items: readonly SetVideoArtItem[];
  title: string;
  date: string;
  length: string;
  envelope: Pick<RecordingEnvelope, "rms" | "peak"> | null;
  pictures: ReadonlyMap<string, CoverImage>;
  emblem: CoverImage | null;
  preview: boolean;
}): CoverScene {
  const { cover, pictures } = input;
  const boxItem = input.items.find(item => item.id === cover.box);
  const boxImage = boxItem && (boxItem.kind === "image" || input.preview) ? pictures.get(boxItem.id) : undefined;
  return {
    style: cover.style,
    title: input.title,
    djName: djNameReason(cover.style, cover.logo) ? "" : cover.djName,
    date: input.date,
    length: input.length,
    envelope: input.envelope,
    ground: cover.ground === "style" ? null : pictures.get(cover.ground) ?? null,
    logo: cover.style !== "own" || cover.logo === "none" ? null : cover.logo === "cratemind" ? "cratemind" : pictures.get(cover.logo) ?? null,
    emblem: input.emblem,
    box: boxItem && boxImage ? { image: boxImage, rect: boxRect(cover.place, boxItem.width / boxItem.height, cover.style, cover.boxSize) } : null,
    mark: { place: cover.markPlace, size: cover.markSize },
  };
}

/** The plan for the chosen art (see `layerPlan`). */
export function planFor(cover: CoverChoices, items: readonly SetVideoArtItem[]): LayerPlan {
  const pick = (id: string) => {
    const item = items.find(entry => entry.id === id);
    return item ? { id: item.id, kind: item.kind } : null;
  };
  return layerPlan(pick(cover.ground), pick(cover.box));
}

async function png(scene: CoverScene, parts: CoverParts): Promise<Blob> {
  const [canvas, ctx] = canvasOf(COVER_W, COVER_H);
  paintCover(ctx, scene, parts, 1);
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("png"))), "image/png"));
}

/** What the backend gets for `plan`: one flattened picture, or the back and front layers with the loops it stacks. */
export async function renderCover(scene: CoverScene, plan: LayerPlan, loops: { boxRect: Rect | null; every: MotionEvery }): Promise<SetVideoRender> {
  if (!plan.animated) return { image: await png(scene, plan.image) };
  const back = await png(scene, plan.back);
  const front = await png(scene, plan.front);
  return {
    back, front,
    ground: plan.groundLoop,
    box: plan.boxLoop,
    boxRect: plan.boxLoop ? loops.boxRect : null,
    every: plan.groundLoop ? loops.every : null,
  };
}
