import { beatPosition, beatsInRange, type BeatGrid } from "./beatGrid";
import type { DetailWaveform } from "./detailWaveform";
import type { DensityTile } from "./waveformDensity";
import { PHRASE_BARS } from "./gridStyle";
import { isPhraseTime, type SectionKind } from "./trackStructure";
import { blockBarLabel, type PhraseBlocks } from "./phraseBlocks";
import { hostDelaySeconds } from "./hostDelay";
import { waveformColor, type WavePaletteId } from "./wavePalette";

export const ZOOM_MIN_BARS = 2;
export const ZOOM_MAX_BARS = 32;
export const ZOOM_DEFAULT_BARS = 8;
export const TILE_WIDTH_PX = 2048;
export const TILE_BYTE_CEILING = 32 * 1024 * 1024;
/** Shift the drawn position back by outputLatency x rate (source seconds). Off until the live check shows it is needed. */
export const COMPENSATE_OUTPUT_LATENCY = false;

export const clampZoom = (bars: number) =>
  Number.isNaN(bars) ? ZOOM_DEFAULT_BARS : Math.max(ZOOM_MIN_BARS, Math.min(ZOOM_MAX_BARS, bars));

/** Wheel / pinch (ctrl+wheel) zoom: scrolling down widens the view. */
export const zoomByWheel = (bars: number, deltaY: number) => clampZoom(bars * Math.exp(deltaY * 0.002));

/** The zoom slider's place, 0..1 on a log scale: 0 is 32 bars (widest), 1 is 2 bars, 0.5 is 8. */
export const zoomToSlider = (bars: number) => Math.log(ZOOM_MAX_BARS / clampZoom(bars)) / Math.log(ZOOM_MAX_BARS / ZOOM_MIN_BARS);
/** The zoom at a slider place (clamped to 0..1; not a number: the default). */
export const sliderToZoom = (s: number) => Number.isFinite(s) ? clampZoom(ZOOM_MAX_BARS * (ZOOM_MIN_BARS / ZOOM_MAX_BARS) ** Math.max(0, Math.min(1, s))) : ZOOM_DEFAULT_BARS;
/** The zoom in words: «8 bars», «5,7 bars» (one decimal, a Greek comma). */
export function zoomText(bars: number): string {
  const v = Math.round(clampZoom(bars) * 10) / 10;
  return `${Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", ",")} bars`;
}
/** A WebKit pinch: the zoom at the gesture's start divided by its scale (spreading the fingers zooms in). */
export const zoomByPinch = (startBars: number, scale: number) => clampZoom(Number.isFinite(scale) && scale > 0 ? startBars / scale : startBars);

/**
 * Source pixels per second. The window is `bars` bars of the deck's pitched tempo, so its source span is
 * bars*240/bpm whatever the rate (bpm*rate cancels): beat spacing is the same on beatmatched decks and
 * bending only changes how fast the tiles scroll, never their scale.
 */
export const viewPxPerSec = (widthCss: number, bars: number, bpm: number) =>
  widthCss * (Number.isFinite(bpm) && bpm > 0 ? bpm : 120) / (bars * 240);

/** A press on the lane that travels this many CSS pixels sideways is a drag; under it, a click. */
export const LANE_DRAG_PX = 4;

/**
 * What a primary-button press on the lane may become. A paused deck: "scrub" (a click seeks, a drag scrubs through the
 * jog session). A playing deck: "click" (a press released under LANE_DRAG_PX seeks once, with no stop; a drag does
 * nothing, because the scrub session used to stop the deck and start it again, 0.3 s of silence for a 4 px slip), and
 * nothing at all with Control held (a Mac's right-click). No source loaded: nothing to press on.
 */
export const lanePress = (play: { playing?: boolean } | null, ctrlKey = false): "none" | "click" | "scrub" =>
  play == null ? "none" : !play.playing ? "scrub" : ctrlKey ? "none" : "click";

/** Position to draw: the media's own currentTime, optionally minus the output latency in source-time units. */
export function displayPosition(currentTime: number, outputLatency: number, rate: number, compensate = COMPENSATE_OUTPUT_LATENCY): number {
  if (!compensate || !Number.isFinite(outputLatency) || outputLatency <= 0) return currentTime;
  return currentTime - outputLatency * (Number.isFinite(rate) && rate > 0 ? rate : 1);
}

/**
 * Per-lane shift of the drawn position by the master host's delay (`delayAt`, seconds), so the waveform shows what is heard.
 * Cueing, no media or no host: 0 at once. The first call (a remount mid-play) starts at the delay; otherwise the shift grows
 * only by the media's own advance (after Play the waveform holds still until the sound starts, never stepping back) and a
 * lower delay applies at once (`hostDelay` slews falls). Only the visuals use it: audio, sync and the clocks read the media.
 */
export function createVisualShift(delayAt: (nowMs: number) => number = hostDelaySeconds) {
  let shift = 0;
  let last: number | null = null;
  let first = true;
  return <P extends { position: number; rate: number; cueing?: boolean }>(p: P | null, nowMs: number): P | null => {
    const target = delayAt(nowMs);
    const rate = p && Number.isFinite(p.rate) && p.rate > 0 ? p.rate : 1;
    if (!p || p.cueing || !(target > 0)) shift = 0;
    else if (first) shift = target;
    else shift = Math.min(target, shift + (last == null ? 0 : Math.max(0, (p.position - last) / rate)));
    first = false;
    last = p ? p.position : null;
    return p && shift > 0 ? { ...p, position: Math.max(0, p.position - shift * rate) } : p;
  };
}

/** Tiles are rasterised at a density snapped to half-octave steps; drawImage x-scales to the exact view density. */
export const tileDensity = (pxPerSecView: number) => 2 ** (Math.round(Math.log2(Math.max(1e-3, pxPerSecView)) * 2) / 2);
export const drawScale = (pxPerSecView: number, tilePxPerSec: number) => pxPerSecView / tilePxPerSec;
export const tileSeconds = (tilePxPerSec: number) => TILE_WIDTH_PX / tilePxPerSec;

/** Inclusive tile index range covering the view plus one neighbour either side (clamped to the track). `halfSpanSec` is the
 *  span before the playhead and `afterSec` the span after it (the same by default, a centre playhead). */
export function tilesNeeded(position: number, halfSpanSec: number, tileSec: number, duration: number, afterSec = halfSpanSec): { visible: [number, number]; keep: [number, number] } {
  const last = Math.max(0, Math.ceil(duration / tileSec) - 1);
  const lo = Math.max(0, Math.min(last, Math.floor((position - halfSpanSec) / tileSec)));
  const hi = Math.max(0, Math.min(last, Math.floor((position + afterSec) / tileSec)));
  return { visible: [lo, hi], keep: [Math.max(0, lo - 1), Math.min(last, hi + 1)] };
}

/** Destination rectangle of a tile in device pixels; neighbours share rounded edges so there are no seams. */
export function tileDest(index: number, tileSec: number, position: number, centreDevX: number, pxPerSecDev: number): { x: number; w: number } {
  const x0 = timeColumn(index * tileSec, position, centreDevX, pxPerSecDev);
  const x1 = timeColumn((index + 1) * tileSec, position, centreDevX, pxPerSecDev);
  return { x: x0, w: x1 - x0 };
}

/** One raster level of lane tiles: density (px per second), tile height and raster dpr, the parts of a tile's key that a zoom or a resize changes. */
export interface TileLevel { density: number; height: number; dpr: number }
/** The level to borrow stand-in tiles from while the present level loads: the last fully drawn one, when it differs. */
export const standInLevel = (settled: TileLevel | null, now: TileLevel): TileLevel | null =>
  settled && (settled.density !== now.density || settled.height !== now.height || settled.dpr !== now.dpr) ? settled : null;
/** A missing tile needing more stand-in tiles than this gets none (a level far wider than the present one). */
const STAND_IN_MAX = 64;
/**
 * Where to draw stand-in tiles while the present level's `missing` visible tiles load: `clip`, the missing tiles'
 * rectangles (device px), and `tiles`, the indexes of the stand-in level (`fbTileSec` seconds a tile) that cover them,
 * each with its rectangle at the present scale. Empty without a duration or a tile length.
 */
export function standInPlan(missing: readonly number[], tileSec: number, fbTileSec: number, position: number, centreDevX: number, pxPerSecDev: number, duration: number): { clip: { x: number; w: number }[]; tiles: { index: number; x: number; w: number }[] } {
  const none = { clip: [], tiles: [] };
  if (!(duration > 0 && tileSec > 0 && fbTileSec > 0)) return none;
  const last = Math.max(0, Math.ceil(duration / fbTileSec) - 1);
  const clip: { x: number; w: number }[] = [];
  const indexes = new Set<number>();
  for (const i of missing) {
    clip.push(tileDest(i, tileSec, position, centreDevX, pxPerSecDev));
    const lo = Math.max(0, Math.min(last, Math.floor(i * tileSec / fbTileSec)));
    const hi = Math.max(0, Math.min(last, Math.ceil((i + 1) * tileSec / fbTileSec) - 1));
    if (hi - lo + 1 > STAND_IN_MAX) return none;
    for (let j = lo; j <= hi; j++) indexes.add(j);
  }
  const tiles = [...indexes].sort((a, b) => a - b).map(index => ({ index, ...tileDest(index, fbTileSec, position, centreDevX, pxPerSecDev) }));
  return { clip, tiles };
}

/** The device-pixel column a track time is drawn in: tiles, beat lines, cues and the on-beat check all use it. */
export const timeColumn = (time: number, position: number, centreDevX: number, pxPerSecDev: number) =>
  Math.round(centreDevX + (time - position) * pxPerSecDev);

/** The loop band's strengths on the lane: a translucent fill in the playhead's cyan, and a stronger line at each end. */
export const LOOP_BAND_FILL = 0.24;
export const LOOP_BAND_EDGE = 0.85;

/**
 * Where a deck's loop lies on its lane, in device pixels: the columns `timeColumn` gives its start and end (the ones beat lines
 * and cues at those times are drawn in), clipped to the lane. A loop narrower than a pixel is still one column wide. `startEdge`
 * and `endEdge` say whether that end is on the lane (an end scrolled off gets no edge line). Null when no part of it shows.
 * The scale is `viewPxPerSec`, which the pitch plays no part in, so the band is as wide at any rate.
 */
export function loopBand(loop: { start: number; end: number }, position: number, centreDevX: number, pxPerSecDev: number, widthDev: number): { x: number; w: number; startEdge: boolean; endEdge: boolean } | null {
  const a = timeColumn(loop.start, position, centreDevX, pxPerSecDev);
  const b = Math.max(a + 1, timeColumn(loop.end, position, centreDevX, pxPerSecDev));
  const x = Math.max(0, a), right = Math.min(widthDev, b);
  if (!(right > x)) return null;
  return { x, w: right - x, startEdge: a >= 0, endEdge: b <= widthDev };
}

/** The parts' strengths on a lane («Επισήμανση μερών»: the outer-edge line, the «Μέρη» colours, the labels' colour bars; sure, unsure structure). `SECTION_STRIP_PX` is the old strip's height, no longer drawn. */
export const SECTION_STRIP_PX = 4;
export const SECTION_STRIP_ALPHA = 0.9;
export const SECTION_STRIP_UNSURE_ALPHA = 0.45;

/**
 * Where each span (track seconds) lies on a lane, in device pixels: the columns `timeColumn` gives its start and end, clipped
 * to the lane. Neighbours share a column, so there is no gap or overlap; a span off the lane (or a scale that is not a
 * number) is left out. `index` is the span's place in `spans`.
 */
export function sectionBands(spans: readonly { start_s: number; end_s: number }[], position: number, centreDevX: number, pxPerSecDev: number, widthDev: number): { x: number; w: number; index: number }[] {
  const out: { x: number; w: number; index: number }[] = [];
  spans.forEach((span, index) => {
    const a = timeColumn(span.start_s, position, centreDevX, pxPerSecDev);
    const b = timeColumn(span.end_s, position, centreDevX, pxPerSecDev);
    const x = Math.max(0, a), right = Math.min(widthDev, b);
    if (right > x) out.push({ x, w: right - x, index });
  });
  return out;
}

/**
 * «Επισήμανση μερών» on the lanes, drawn per frame (never in a tile): a soft tint of each part's colour behind the waveform
 * (sure, unsure structure), a line on the outer edge (LANE_LINE_PX CSS px where the bass plays, 1 where not) and a tag
 * («1 Drop») after the bar number where a part starts.
 */
export const LANE_TINT_ALPHA = 0.16;
export const LANE_TINT_UNSURE_ALPHA = 0.08;
export const LANE_LINE_PX = 2;
export const LANE_LABEL_ROW_PX = 19;
export const LANE_TAG_ALPHA = 0.25;
export const LANE_TAG_UNSURE_ALPHA = 0.12;
export const LANE_TAG_PAD_PX = 4;
const LANE_LABEL_GAP_PX = 4;
const LANE_LABEL_HALO_PX = 1;
const LANE_TAG_BORDER_PX = 1;

/** Device pixels from the lane's outer edge. The row stays put when the tint or grid style changes. */
export function laneLabelGeometry(edge: "top" | "bottom", height: number, dpr: number) {
  const fromOuter = (inset: number, boxHeight: number) => edge === "top" ? inset : height - inset - boxHeight;
  const rowInset = (LANE_LINE_PX + LANE_LABEL_GAP_PX) * dpr;
  const rowHeight = LANE_LABEL_ROW_PX * dpr;
  const rowEnd = rowInset + rowHeight;
  const tintInset = Math.min(height, rowEnd + LANE_LABEL_GAP_PX * dpr);
  const tintHeight = height - tintInset;
  const line = (cssHeight: number) => {
    const lineHeight = Math.max(1, Math.round(cssHeight * dpr));
    return { top: fromOuter(0, lineHeight), height: lineHeight };
  };
  // The old standalone part mark sits 15 px in from the inner edge. Skip it when it would enter the label row.
  const fallbackHeight = Math.round(12 * dpr);
  const fallbackInset = height - Math.round(15 * dpr) - fallbackHeight;
  return {
    bassLine: line(LANE_LINE_PX),
    softLine: line(1),
    labelCenter: fromOuter(rowInset, rowHeight) + rowHeight / 2,
    tintTop: fromOuter(tintInset, tintHeight),
    tintHeight,
    fallbackTop: fallbackInset >= rowEnd ? fromOuter(fallbackInset, fallbackHeight) : null,
    fallbackHeight,
  };
}

/** Type and box metrics for the deck lanes. Dimensions are in device pixels. */
export function laneLabelStyle(strong: boolean, light: boolean, dpr: number) {
  const size = strong ? 13 : 12;
  return {
    font: `600 ${size * dpr}px "JetBrains Mono Variable", ui-monospace, monospace`,
    ink: light ? "#202127" : "#f5f5f5",
    haloWidth: LANE_LABEL_HALO_PX * dpr,
    haloAlpha: 0.6,
    tagBorder: LANE_TAG_BORDER_PX * dpr,
    tagRadius: 3 * dpr,
    tagHeight: (size + 2 * (2 + LANE_TAG_BORDER_PX)) * dpr,
    tagTextInset: (LANE_TAG_PAD_PX + LANE_TAG_BORDER_PX) * dpr,
  };
}

/** The painted span of a number, a tag or both, including the number's halo and the tag's border. */
export function laneLabelSpan(lineX: number, numberWidth: number, tagWidth: number | null, dpr: number) {
  const numberX = lineX + 3 * dpr;
  const haloSide = numberWidth ? LANE_LABEL_HALO_PX * dpr / 2 : 0;
  const tag = tagWidth == null ? null : {
    x: numberX + (numberWidth ? numberWidth + LANE_LABEL_GAP_PX * dpr : 0),
    width: tagWidth + 2 * (LANE_TAG_PAD_PX + LANE_TAG_BORDER_PX) * dpr,
  };
  return { numberX, tag, left: numberX - haloSide, right: tag ? tag.x + tag.width : numberX + numberWidth + haloSide };
}

/** Keep part starts first, then numbers from left to right. The status text occupies the row to its measured right edge. */
export function selectLaneLabels<T extends { left: number; right: number; part: boolean }>(labels: readonly T[], dpr: number, statusRight: number | null): T[] {
  const gap = LANE_LABEL_GAP_PX * dpr;
  const kept: T[] = [];
  const ordered = [...labels].sort((a, b) => Number(b.part) - Number(a.part) || a.left - b.left);
  for (const label of ordered) {
    if (statusRight != null && label.left < statusRight + gap) continue;
    if (kept.some(other => label.left < other.right + gap && label.right + gap > other.left)) continue;
    kept.push(label);
  }
  return kept;
}

/** A lane's label at one downbeat: the bar number (`text`, empty for a tag alone) and the part it starts, if tagged. */
export type LaneBarLabel = { text: string; tag: { text: string; kind: SectionKind } | null };

/**
 * The label a lane draws at a downbeat, or null for none. «phrase» with blocks: the bar in its phrase block
 * (`blockBarLabel`: 1 at each block's start, −1, −2 … before the first), shown at 1 and every `every` bars after it, at
 * every `every` bars before the first block, and on a measured phrase line; nothing left of 0:00. «continuous», or no
 * blocks: today's rule (bar 1, every `every` bars, measured phrase lines) and text. `tags` (with blocks): a part start at
 * or after 0:00 gets its part's name as a tag and is labelled even where `every` would skip it; in «continuous» a part
 * start before bar 1 has its tag alone. `guess` («?») follows the number.
 */
export function laneBarLabel(beat: { time: number; downbeat: boolean; bar: number | null }, o: {
  grid: BeatGrid; pb: PhraseBlocks | null; mode: "phrase" | "continuous"; every: number; trusted: boolean; guess: string; tags: boolean;
}): LaneBarLabel | null {
  if (!beat.downbeat) return null;
  const { grid, pb, every, guess } = o;
  const phraseLine = o.trusted && grid.phrases != null && isPhraseDownbeat(grid.phrases, beat.time, beat.bar);
  const tagsOn = o.tags && pb != null && beat.time >= 0;
  if (o.mode === "phrase" && pb) {
    if (beat.time < 0) return null;
    const { n, part } = blockBarLabel(pb, Math.round(beatPosition(grid, beat.time) / 4), "phrase");
    const tag = tagsOn && part ? { text: part.name, kind: part.kind } : null;
    const counted = n != null && (n > 0 ? (n - 1) % every === 0 : -n % every === 0);
    const text = n == null ? "" : `${n < 0 ? `\u2212${-n}` : n}${guess}`;
    if (!text && !tag) return null;
    if (!counted && !phraseLine && !tag) return null;
    return { text, tag };
  }
  const part = tagsOn ? blockBarLabel(pb!, Math.round(beatPosition(grid, beat.time) / 4), "continuous").part : null;
  const tag = part ? { text: part.name, kind: part.kind } : null;
  const numbered = beat.bar != null && ((beat.bar - 1) % every === 0 || phraseLine);
  if (!numbered && !tag) return null;
  return { text: beat.bar != null ? `${beat.bar}${guess}` : "", tag };
}

/** True when a beat line is drawn in the playhead's own column, so exactly one drawn position per beat counts. */
export const isOnBeat = (grid: BeatGrid, position: number, centreDevX: number, pxPerSecDev: number) =>
  beatsInRange(grid, position - 1 / pxPerSecDev, position + 1 / pxPerSecDev)
    .some(b => timeColumn(b.time, position, centreDevX, pxPerSecDev) === centreDevX);

export const tileBytes = (widthPx: number, heightPx: number) => widthPx * heightPx * 4;

/** Keys to evict, least recently used first (Map order), never touching `protectedKeys`, until the total fits the ceiling. */
export function evictLru(entries: ReadonlyMap<string, { bytes: number }>, protectedKeys: ReadonlySet<string>, ceiling = TILE_BYTE_CEILING): string[] {
  let total = 0;
  for (const e of entries.values()) total += e.bytes;
  const out: string[] = [];
  for (const [key, e] of entries) {
    if (total <= ceiling) break;
    if (protectedKeys.has(key)) continue;
    out.push(key);
    total -= e.bytes;
  }
  return out;
}

/**
 * [RMS, peak, red, green, blue] for [t0,t1), in linear Uint8 units.
 * Combine RMS via mean square and peaks via max. Average complete RGB samples so
 * separate transients cannot manufacture a saturated colour from channel maxima.
 */
export function sampleBands(w: DetailWaveform, t0: number, t1: number, out: number[] = [0, 0, 0, 0, 0]): number[] {
  out.fill(0);
  if (t1 < 0 || t0 >= w.duration || !w.frames) return out;
  const f0 = (t0 * w.sampleRate - w.win / 2) / w.hop;
  const f1 = (t1 * w.sampleRate - w.win / 2) / w.hop;
  let lo: number, hi: number;
  if (f1 - f0 < 1) {
    lo = hi = Math.max(0, Math.min(w.frames - 1, Math.floor((f0 + f1) / 2 + 0.5)));
  } else {
    lo = Math.max(0, Math.ceil(f0));
    hi = Math.min(w.frames - 1, Math.ceil(f1) - 1);
    // A zero-padded partial final block may have its nominal centre past duration.
    if (t1 >= w.duration) hi = w.frames - 1;
  }
  if (hi < lo) return out;
  for (let i = lo; i <= hi; i++) {
    out[0] += w.rms[i] * w.rms[i];
    out[1] = Math.max(out[1], w.peak[i]);
    out[2] += w.red[i]; out[3] += w.green[i]; out[4] += w.blue[i];
  }
  const count = hi - lo + 1;
  out[0] = Math.sqrt(out[0] / count);
  out[2] /= count; out[3] /= count; out[4] /= count;
  return out;
}

/** What every cached lane tile of one (track, detail revision, palette) starts with: a late tile of another palette never lands. */
export const tileKeyPrefix = (trackId: number, detailDigest: string, palette: WavePaletteId) => `${trackId}:${detailDigest}:${palette}:`;
/** A lane tile's cache key. The palette (with the app theme in it for CrateMind's colours) is part of it, so a switch never shows the other palette's tiles. */
export const tileKey = (trackId: number, detailDigest: string, palette: WavePaletteId, density: number, height: number, dpr: number, index: number) =>
  `${tileKeyPrefix(trackId, detailDigest, palette)}${density}:${height}:${dpr}:${index}`;

/** Colour an actual signed-PCM density tile. ImageData takes straight RGB, not premultiplied RGB. */
export function renderDensityTileRGBA(w: DetailWaveform, density: DensityTile, palette: WavePaletteId = "frequency"): Uint8ClampedArray<ArrayBuffer> {
  const { width, height, startSeconds, pixelsPerSecond, alpha } = density;
  const px = new Uint8ClampedArray(new ArrayBuffer(width * height * 4));
  const column = [0, 0, 0, 0, 0], rgb: [number, number, number] = [0, 0, 0];
  for (let x = 0; x < width; x++) {
    const t = Math.min(startSeconds + x / pixelsPerSecond, Math.max(0, w.duration - 1e-9));
    sampleBands(w, t, Math.min(t + 1 / pixelsPerSecond, w.duration), column);
    const [r, g, b] = waveformColor(column[2], column[3], column[4], palette, rgb);
    for (let y = 0; y < height; y++) {
      const i = y * width + x;
      if (!alpha[i]) continue;
      px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = alpha[i];
    }
  }
  return px;
}

/** Every bar is numbered when a bar is at least 34 px wide; zoomed out, only phrase starts are. (px per bar = lane width / bars, whatever the BPM.) */
export const barLabelEvery = (laneWidthCss: number, zoomBars: number) => laneWidthCss / clampZoom(zoomBars) >= 34 ? 1 : PHRASE_BARS;

/** Bar 1, 5, 9, …: the first bar of each phrase. */
export const isPhraseBar = (bar: number | null) => bar != null && (bar - 1) % PHRASE_BARS === 0;
/** How far (seconds) a downbeat may sit from a measured phrase line and still be it: far under a sixteenth at any tempo. */
const PHRASE_TOLERANCE_S = 0.02;
/**
 * Whether the downbeat at `time` gets the heavy phrase line. A grid with measured phrase lines uses them (8 bars apart,
 * counted from where the bass comes in); a phrase line that is not on a downbeat of the deck's grid is not drawn at
 * all. Without them: every PHRASE_BARS bars from bar 1.
 */
export const isPhraseDownbeat = (phrases: readonly number[] | undefined, time: number, bar: number | null) =>
  phrases ? isPhraseTime(phrases, time, PHRASE_TOLERANCE_S) : isPhraseBar(bar);

/** A bar number is skipped where the deck chip (left 32 px), the playhead caps (±8 px round `playheadLeft`, the lane's centre by default) or the downbeat overlay would cover it. */
export function barLabelVisible(left: number, width: number, laneWidth: number, overlayLeft: number | null, playheadLeft = laneWidth / 2): boolean {
  const mid = playheadLeft;
  if (left < 32 || (left < mid + 8 && left + width > mid - 8)) return false;
  return overlayLeft == null || left + width <= overlayLeft - 4;
}

/** «Θέση playhead» (`Prefs.waveformPlayhead`): the share of the lane's width left of the playhead. Anything else stored is the centre. */
export const playheadShare = (value: unknown): number => value === "third" ? 1 / 3 : value === "quarter" ? 0.25 : 0.5;

/** The track time under a lane x (CSS px from the lane's left), with the playhead at `share` of the width; never before 0. */
export const lanePointTime = (x: number, width: number, share: number, position: number, secondsPerPx: number) =>
  Math.max(0, position + (x - width * share) * secondsPerPx);
