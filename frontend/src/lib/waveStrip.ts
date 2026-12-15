/**
 * The list's mini waveform («Κυματομορφή», a Library column, shown by default since 2026-12-10, with the track's parts
 * in their colours): about 120 columns of level and
 * colour per track, made by the backend from the stored detail waveform (`backend/app/services/waveform_strip.py`).
 * Two bytes a column: the RMS level (the track's highest peak is 255), then the hue in the high five bits (32 steps)
 * and the saturation in the low three (0..7). This module only decodes and paints; nothing here fetches.
 *
 * The colour is painted as the deck's seek overview paints it (`overviewWaveform.ts`): full-strength hue colour, scaled
 * by the level's brightness, then through «Χρώματα κυματομορφής» (`waveformColor`), so the strip and the deck agree.
 */
import { isLightWavePalette, waveformColor, type WavePaletteId } from "./wavePalette";
import type { SectionSpan } from "./sectionSpans";
import type { SectionKind } from "./trackStructure";

/** What the route answers for a track that has a stored waveform (null when it has none). */
export interface WaveStripDto { duration: number; strip: string }
export interface WaveStrip { duration: number; level: Uint8Array; colour: Uint8Array }

/** The backend's step counts (`HUE_STEPS`, `SAT_STEPS` in waveform_strip.py; tests/waveStrip.test.ts reads them). */
export const HUE_STEPS = 32;
export const SAT_STEPS = 7;

export function decodeStrip(dto: WaveStripDto | null | undefined): WaveStrip | null {
  if (!dto || typeof dto.strip !== "string" || !Number.isFinite(dto.duration) || !(dto.duration > 0)) return null;
  let raw: string;
  try { raw = atob(dto.strip); } catch { return null; }
  const columns = raw.length >> 1;
  if (!columns || raw.length % 2) return null;
  const level = new Uint8Array(columns), colour = new Uint8Array(columns);
  for (let i = 0; i < columns; i++) { level[i] = raw.charCodeAt(2 * i); colour[i] = raw.charCodeAt(2 * i + 1); }
  return { duration: dto.duration, level, colour };
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));
/** `brightness` of overviewWaveform.ts and waveform_color.py: the level's dB on djay's two-slope scale (compared with
 * the Python one through backend/tests/fixtures/twins/wave_strip_vectors.json). */
export function brightness(rms: number) {
  if (rms <= 0) return 0;
  const db = 20 * Math.log10(rms);
  return clamp(db < -36 ? .2 * (db + 50) / 14 : .2 + .8 * (db + 36) / 27);
}

/** One column's sRGB bytes: its hue and saturation at full value, lit by its level, in the chosen palette. */
export function stripColour(colourByte: number, level: number, palette: WavePaletteId, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const hue = (colourByte >> 3) / HUE_STEPS, sat = (colourByte & 7) / SAT_STEPS;
  const sector = hue * 6, i = Math.floor(sector) % 6, f = sector - Math.floor(sector);
  const p = 1 - sat, q = 1 - sat * f, t = 1 - sat * (1 - f);
  const [r, g, b] = [[1, t, p], [q, 1, p], [p, 1, t], [p, q, 1], [t, p, 1], [1, p, q]][i];
  // The overview's scale: djay's 0.52 ceiling and a small lift on the dark screen; the whole way on the light one.
  const paper = isLightWavePalette(palette), gain = paper ? 1 : .52, lift = paper ? 0 : .03;
  const scale = brightness(level / 255) * gain;
  return waveformColor(255 * (.9 * r * scale + lift), 255 * (.9 * g * scale + lift), 255 * (.9 * b * scale + lift), palette, out);
}

/**
 * The strip as RGBA pixels, `width` × `height` device pixels: one bar per pixel column, mirrored round the middle line,
 * its height the column's level against the track's loudest column (so every track uses its row's height), at least one
 * pixel where there is sound and nothing where there is silence. Colours are lifted (×1.6 on the dark screen) so a
 * 24 px strip reads as clearly as the deck's taller overview. A pixel narrower than a column shows the loudest column
 * it covers, so a short drop or break never falls between two pixels.
 */
export function renderStripRGBA(strip: WaveStrip, width: number, height: number, palette: WavePaletteId): Uint8ClampedArray<ArrayBuffer> {
  const w = Math.max(1, Math.floor(width)), h = Math.max(1, Math.floor(height));
  const rgba = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  const n = strip.level.length;
  if (!n) return rgba;
  let top = 0;
  for (let i = 0; i < n; i++) if (strip.level[i] > top) top = strip.level[i];
  if (!top) return rgba;
  const half = h / 2, rgb: [number, number, number] = [0, 0, 0], lift = isLightWavePalette(palette) ? 1 : 1.6;
  for (let x = 0; x < w; x++) {
    const first = Math.min(n - 1, Math.floor(x * n / w)), end = Math.min(n, Math.max(first + 1, Math.floor((x + 1) * n / w)));
    let column = first;
    for (let c = first + 1; c < end; c++) if (strip.level[c] > strip.level[column]) column = c;
    const level = strip.level[column];
    if (!level) continue;
    stripColour(strip.colour[column], level, palette, rgb);
    const extent = Math.max(.5, half * level / top);
    const low = Math.max(0, Math.floor(half - extent)), high = Math.min(h - 1, Math.ceil(half + extent) - 1);
    for (let y = low; y <= high; y++) {
      // The bar's two outer rows are half-covered when its edge falls inside them, so a low bar is not a hard block.
      const cover = Math.min(1, extent - Math.abs(y + .5 - half) + .5);
      const index = (y * w + x) * 4;
      rgba[index] = rgb[0] * lift; rgba[index + 1] = rgb[1] * lift; rgba[index + 2] = rgb[2] * lift;
      rgba[index + 3] = 255 * Math.max(.35, cover);
    }
  }
  return rgba;
}

/** The time under the pointer: `fraction` (0..1) of the strip's width as m:ss of the track. */
export function stripTime(strip: Pick<WaveStrip, "duration">, fraction: number): string {
  const s = Math.max(0, Math.round(clamp(fraction) * strip.duration));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Where a click at `fraction` of the strip starts the audition: never inside the last 2 s. */
export function pickSeconds(strip: Pick<WaveStrip, "duration">, fraction: number): number {
  return Math.max(0, Math.min(clamp(fraction) * strip.duration, strip.duration - 2));
}

/** A keyboard step uses the same playable endpoints as a click on the strip. */
export function stepWavePoint(key: string, seconds: number, duration: number): number | null {
  const end = pickSeconds({ duration }, 1);
  if (key === "Home") return 0;
  if (key === "End") return end;
  if (key === "ArrowLeft" || key === "ArrowDown") return Math.max(0, seconds - 5);
  if (key === "ArrowRight" || key === "ArrowUp") return Math.min(end, seconds + 5);
  return null;
}

/** Where the pointer is along a strip drawn in `box`: 0..1, or null for a box with no width. */
export function hoverFraction(clientX: number, box: { left: number; width: number }): number | null {
  return box.width > 0 ? clamp((clientX - box.left) / box.width) : null;
}

/** The part under `seconds`: start inclusive, end exclusive, and the last part with any length includes the end. */
export function partAt(spans: readonly SectionSpan[], seconds: number): SectionSpan | null {
  if (!Number.isFinite(seconds)) return null;
  for (const span of spans) if (seconds >= span.start_s && seconds < span.end_s) return span;
  for (let i = spans.length - 1; i >= 0; i--) {
    if (spans[i].end_s > spans[i].start_s) return seconds === spans[i].end_s ? spans[i] : null;
  }
  return null;
}

/**
 * The parts as whole columns of a `width`-pixel strip, to tint them: each starts at its rounded share of the width and
 * ends where the next starts, the first at 0 and the last at `width`, so the columns cover the strip once with no gap.
 * A part narrower than half a pixel gives no column.
 */
export function partColumns(spans: readonly SectionSpan[], duration: number, width: number): { x: number; w: number; kind: SectionKind }[] {
  const w = Math.floor(width);
  if (!spans.length || !(duration > 0) || !(w > 0)) return [];
  const starts = spans.map((span, i) => (i === 0 ? 0 : Math.max(0, Math.min(w, Math.round(span.start_s / duration * w)))));
  const out: { x: number; w: number; kind: SectionKind }[] = [];
  let at = 0;
  spans.forEach((span, i) => {
    const end = i + 1 < spans.length ? Math.max(at, starts[i + 1]) : w;
    if (end > at) out.push({ x: at, w: end - at, kind: span.kind });
    at = Math.max(at, end);
  });
  return out;
}

/**
 * The label pinned at the cell's lower-left corner while the pointer is over it (djay's list waveform): the hovered
 * part's name and the time under the pointer, «Drop · 2:31»; «≈ Drop · 2:31» for an unsure structure; the time alone
 * without a part.
 */
export function stripHoverText(span: SectionSpan | null, unsure: boolean, time: string): string {
  return span ? `${unsure ? "≈ " : ""}${span.name} · ${time}` : time;
}
