import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { acquireDetailWaveform, type DetailWaveform } from "../lib/detailWaveform";
import { BAR_LINE_GUESS_HINT, barLineUncertain, beatsInRange, downbeatAfter, type BeatGrid } from "../lib/beatGrid";
import { useDownbeat } from "../lib/trackDownbeat";
import {
  barLabelEvery, barLabelVisible, clampZoom, createVisualShift, evictLru, isOnBeat, isPhraseDownbeat, lanePress,
  loopBand, renderDensityTileRGBA, tileBytes, tileDensity, tileDest, tileKey, tileKeyPrefix, tileSeconds,
  tilesNeeded, timeColumn, viewPxPerSec, zoomByWheel, zoomByPinch, playheadShare, lanePointTime, standInLevel,
  standInPlan, type TileLevel, sectionBands, laneBarLabel, laneLabelGeometry, laneLabelSpan, laneLabelStyle,
  selectLaneLabels, type LaneBarLabel, SECTION_STRIP_ALPHA, SECTION_STRIP_UNSURE_ALPHA, LANE_TINT_ALPHA,
  LANE_TINT_UNSURE_ALPHA, LANE_TAG_ALPHA, LANE_TAG_UNSURE_ALPHA, TILE_WIDTH_PX, TILE_BYTE_CEILING,
  LOOP_BAND_FILL, LOOP_BAND_EDGE, LANE_DRAG_PX,
} from "../lib/deckScroll";
import { DensityTileQueue, DENSITY_MIN_PPS, DENSITY_MAX_PPS, DENSITY_MAX_HEIGHT, type DensityRequest } from "../lib/waveformDensity";
import { usePref, setPref } from "../lib/prefs";
import { useColorPalette } from "../lib/colorPalette";
import { wavePaletteId } from "../lib/wavePalette";
import { gridColors, gridStyle } from "../lib/gridStyle";
import { useTheme, type Theme } from "../lib/theme";
import { waveCueMarker } from "./PlayerCues";
import type { CuePadSlots } from "../lib/cuePads";
import type { TrackCue } from "../lib/types";
import { cn } from "../lib/cn";
import { EQ_FLAT_KEY } from "../lib/waveEq";
import { laneEqKey, recolourTile, type TileEq } from "../lib/waveEqTile";
import type { StretchDeck } from "../lib/audio/stretchDeck";
import type { DeckId } from "../lib/player";
import { transportOwnerOf } from "../lib/mix/deckTransport";
import { sectionMarks, STRUCTURE_SURE, type SectionMark } from "../lib/trackStructure";
import { useDeckStructure } from "../lib/trackStructureStore";
import { partColour, SECTION_COLOR, sectionSpans, type SectionSpan } from "../lib/sectionSpans";
import { partSpans, phraseBlocks, type PhraseBlocks } from "../lib/phraseBlocks";
import type { SectionKind } from "../lib/trackStructure";

const NO_MARKS: SectionMark[] = [];
const NO_SPANS: SectionSpan[] = [];
const NO_BANDS: { x: number; w: number; index: number }[] = [];

/**
 * Sets a part's colour as the fill. False when the engine cannot take it (no `oklch()`, or the token is not resolved yet):
 * the caller then skips the fill, so a part keeps its frequency colours instead of turning black.
 */
function partFill(ctx: CanvasRenderingContext2D, kind: SectionKind, theme: Theme): boolean {
  ctx.fillStyle = "#000";
  ctx.fillStyle = partColour(kind, theme);
  return ctx.fillStyle !== "#000000";
}

/**
 * `cueing`: paused or jogging, when the playhead lights green on a beat so a scrub lands on it.
 * `playing`: the deck plays now, so a press on the lane is a click seek or nothing, never a scrub (see `lanePress`).
 * `loop`: the loop the deck's engine runs now (track seconds), drawn as a band on the lane; null or absent without one.
 */
export interface DeckPlayback { position: number; rate: number; cueing?: boolean; playing?: boolean; loop?: { start: number; end: number } | null }

/** A host's own playhead place and zoom, in place of the two preferences of today's decks. */
export interface LaneView { playhead: "center" | "third" | "quarter"; zoomBars: number; onZoom(bars: number): void }

const PLAYHEAD = "var(--cm-playhead)";
const PLAYHEAD_ON_BEAT = "var(--cm-deck-b)";

/** A palette edit reuses the tile's shape. With EQ following off, its ink stays at EQ_FLAT_KEY. */
interface Tile { canvas: HTMLCanvasElement; bytes: number; ink: TileEq }

/**
 * Scrolling signed-PCM density waveform under the playhead (the lane's centre by default). It owns no clock: the host rAF calls `drawRef.current()`
 * each frame, and the position is read from the media (`getPlayback`) at that moment. No React state per frame.
 */
export function DeckScrollWaveform({ trackId, revision, bpm, grid, cues, cueSlots, getPlayback, drawRef, eqDeck, eqEngine, onScrub, onScrubHold, onSeek, durationS, edge, view, className }: {
  trackId: number;
  revision?: number | null;
  /** Tempo used to size the bar window when there is no grid. */
  bpm: number | null;
  grid: BeatGrid | null;
  cues: TrackCue[];
  /** The deck's cue pad layout: a cue on a pad is drawn in that pad's colour with its number. */
  cueSlots?: CuePadSlots;
  getPlayback: () => DeckPlayback | null;
  drawRef: MutableRefObject<(() => void) | null>;
  /** With «Η κυματομορφή ακολουθεί το EQ» on, the deck whose LOW / MID / HIGH recolour this lane, and its engine (a transition's own EQ). */
  eqDeck?: DeckId;
  eqEngine?: MutableRefObject<StretchDeck | null>;
  /** Drag: move the playhead by this many source seconds (the host's jog session). */
  onScrub: (deltaSec: number) => void;
  /** True while a drag is in progress, so the jog session is not finished (and playback resumed) mid-drag. */
  onScrubHold: (held: boolean) => void;
  onSeek: (seconds: number) => void;
  /** Track duration from the library (the bound the backend checks a stored downbeat against). */
  durationS?: number | null;
  /** The lane's outer edge in the stacked screen: bar numbers, status and the downbeat overlay sit there; cue tags hang from the inner (seam) edge. */
  edge: "top" | "bottom";
  view?: LaneView;
  className?: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [storedZoom] = usePref("waveformZoomBars");
  const zoomBars = view?.zoomBars ?? storedZoom;
  const zoomTo = useRef((_bars: number) => {});
  zoomTo.current = view?.onZoom ?? (bars => setPref("waveformZoomBars", bars));
  const [palettePref] = usePref("waveformPalette");
  const [strongGrid] = usePref("waveformStrongGrid");
  const [translucent] = usePref("waveformTranslucent");
  const [followEqPref] = usePref("waveformFollowEq");
  // «Χρώμα στις μεγάλες κυματομορφές» «Μέρη»: each part in its flat colour, so the tiles no longer follow the EQ.
  const [laneColor] = usePref("laneColor");
  const followEq = followEqPref && laneColor !== "sections";
  const [laneBarNumbers] = usePref("laneBarNumbers");
  const [storedPlayhead] = usePref("waveformPlayhead");
  const playheadPref = view?.playhead ?? storedPlayhead;
  const [sectionsOn] = usePref("waveformSections");
  // Canvas cannot read CSS variables: colour tokens are resolved once per appearance and accent.
  const [theme] = useTheme();
  const accent = useColorPalette();
  const palette = wavePaletteId(palettePref, theme, accent);
  const colors = useRef(new Map<string, string>());
  useLayoutEffect(() => { colors.current.clear(); }, [theme, accent]);
  function color(value: string): string {
    const name = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
    if (!name) return value;
    let resolved = colors.current.get(name);
    if (resolved === undefined) {
      resolved = getComputedStyle(wrap.current ?? document.documentElement).getPropertyValue(name).trim() || "#ffffff";
      colors.current.set(name, resolved);
    }
    return resolved;
  }
  useEffect(() => { tiles.current.clear(); densityQueue.current?.reset(); }, [followEq]);
  // «Η κυματομορφή ακολουθεί το EQ»: the EQ this frame draws (null while the setting is off), when tiles were last recoloured, one pending extra frame, and since when the deck plays.
  const eqLane = useRef({ key: null as number | null, painted: 0, frame: 0, playingSince: 0 });
  const frameSoon = () => { eqLane.current.frame ||= requestAnimationFrame(() => { eqLane.current.frame = 0; latestDraw.current(); }); };
  const [detail, setDetail] = useState<{ id: number; data: DetailWaveform | null } | null>(null);
  const tiles = useRef(new Map<string, Tile>());
  /** The last tile level whose visible tiles were all drawn: its tiles stand in while a new zoom level loads. */
  const settled = useRef<TileLevel | null>(null);
  const densityQueue = useRef<DensityTileQueue | null>(null);
  const [densityStatus, setDensityStatus] = useState<"loading" | "error" | null>(null);
  const densityStatusRef = useRef<typeof densityStatus>(null);
  const size = useRef({ w: 0, h: 0, dpr: 1 });
  const overlay = useRef<HTMLDivElement>(null);
  /** The outer-edge overlay's left edge in CSS px, so bar numbers are not drawn under it. */
  const overlayBox = useRef<{ left: number } | null>(null);
  const status = useRef<HTMLSpanElement>(null);
  const statusBox = useRef<{ right: number } | null>(null);
  const [shift] = useState(() => createVisualShift());
  const live = useRef({ detail: null as DetailWaveform | null, grid, cues, cueSlots, bpm, zoomBars, trackId, palette, getPlayback, effBpm: null as number | null, strongGrid, translucent, edge, light: theme === "light", marks: NO_MARKS, eqDeck: followEq ? eqDeck : undefined, eqEngine, playhead: playheadPref, spans: NO_SPANS, unsure: false, pb: null as PhraseBlocks | null, partColours: false, sectionsOn: false, tags: false, barMode: "phrase" as "phrase" | "continuous", theme: theme as Theme });
  const loaded = detail?.id === trackId;
  const statusText = !loaded || (detail.data && densityStatus === "loading") ? "Φόρτωση κυματομορφής…"
    : !detail.data || densityStatus === "error" ? "Μη διαθέσιμη λεπτομερής κυματομορφή" : null;
  const gridTag = grid?.estimated && !grid.overridden ? "estimated" : grid && !grid.estimated && grid.source === "djay" ? "djay" : null;
  const downbeat = useDownbeat(trackId);
  const effBpm = useMemo(() => grid ? 60 / (grid.kind === "straight" ? grid.period : medianPeriod(grid)) : null, [grid]);
  // Where the track's parts start (bass in, break, …), from its measured structure; none for a track without one. The deck's
  // structure keeps the track's last answer while an analysis's new one is on its way.
  const structure = useDeckStructure(trackId) ?? null;
  const marks = useMemo(() => structure ? sectionMarks(structure.sections) : NO_MARKS, [structure]);
  // The parts and their phrase blocks on this deck's grid (null without a structure or a grid they can stand on).
  const duration = durationS ?? (detail?.id === trackId ? detail.data?.duration : undefined) ?? 0;
  const pb = useMemo(() => phraseBlocks(structure, grid, duration), [structure, grid, duration]);
  // The parts as spans, for the part colours, the tint and the outer-edge line (and the marks' colour bars): on the blocks'
  // bar lines when there are blocks, else at the measured section starts.
  const spans = useMemo(() => !structure ? NO_SPANS : pb ? partSpans(pb, duration) : sectionSpans(structure.sections, durationS ?? 0), [structure, pb, duration, durationS]);
  const unsure = !!structure && structure.quality < STRUCTURE_SURE;
  const partColours = laneColor === "sections";
  const barMode = laneBarNumbers === "continuous" ? "continuous" : "phrase";

  useEffect(() => {
    const held = acquireDetailWaveform(trackId, revision);
    let active = true;
    tiles.current.clear();
    densityQueue.current?.reset();
    setDetail(null);
    // Clear right before the new detail lands so a frame between the clear and the response cannot cache tiles of the old data.
    held.promise.then(data => { if (active) { tiles.current.clear(); setDetail({ id: trackId, data }); } }).catch(() => { if (active) { tiles.current.clear(); setDetail({ id: trackId, data: null }); } });
    return () => { active = false; held.release(); };
  }, [trackId, revision]);

  function draw() {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const { w, h, dpr } = size.current;
    if (w < 2 || h < 2) return;
    const L = live.current;
    const play = L.getPlayback();
    ctx.clearRect(0, 0, el.width, el.height);
    if (!play) return;
    const pxView = viewPxPerSec(w, clampZoom(L.zoomBars), L.effBpm ?? L.bpm ?? 120);
    const head = playheadShare(L.playhead);
    const before = w * head / pxView, after = w * (1 - head) / pxView;
    const cx = Math.round(w * head * dpr);
    const t0 = play.position - before, t1 = play.position + after;
    const geometry = laneLabelGeometry(L.edge, el.height, dpr);
    if (L.eqDeck) {
      // A transition's own EQ counts while it owns the deck or the deck has played for half a second: the engine's
      // stage reports stale values once a paused deck sends it silence (measured in WebKit), so a paused deck shows the knobs alone.
      const e = eqLane.current, now = performance.now();
      if (play.cueing) e.playingSince = 0; else e.playingSince ||= now;
      const stage = transportOwnerOf(L.eqDeck) !== null || (e.playingSince > 0 && now - e.playingSince > 500);
      e.key = laneEqKey(L.eqDeck, stage ? L.eqEngine?.current ?? null : null);
    } else eqLane.current.key = null;
    // The loop band is drawn here, every frame, over the tiles: it is never part of a tile or of a tile's key. Without a loop this is one check.
    const band = play.loop ? loopBand(play.loop, play.position, cx, pxView * dpr, el.width) : null;
    if (L.detail) drawTiles(ctx, L.detail, play.position, pxView, cx, dpr, h, before, after);
    // The parts, drawn here every frame (never in a tile): «Μέρη» colours the waveform's own pixels flat in each part's colour
    // (source-atop), then «Επισήμανση μερών» lays a soft tint of the part behind it (destination-over). Fainter for an unsure structure.
    const bands = L.spans.length && (L.partColours || L.sectionsOn) ? sectionBands(L.spans, play.position, cx, pxView * dpr, el.width) : NO_BANDS;
    if (L.partColours && bands.length) {
      ctx.globalCompositeOperation = "source-atop";
      ctx.globalAlpha = L.unsure ? SECTION_STRIP_UNSURE_ALPHA : 1;
      for (const b of bands) if (partFill(ctx, L.spans[b.index].kind, L.theme)) ctx.fillRect(b.x, 0, b.w, el.height);
      ctx.globalCompositeOperation = "source-over";
    }
    if (L.sectionsOn && bands.length) {
      ctx.globalCompositeOperation = "destination-over";
      ctx.globalAlpha = L.unsure ? LANE_TINT_UNSURE_ALPHA : LANE_TINT_ALPHA;
      for (const b of bands) if (partFill(ctx, L.spans[b.index].kind, L.theme)) ctx.fillRect(b.x, geometry.tintTop, b.w, geometry.tintHeight);
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.globalAlpha = 1;
    if (band) {
      // The fill lies over the waveform and under the grid, so beat lines, bar numbers and cues keep their full strength.
      ctx.fillStyle = color(PLAYHEAD);
      ctx.globalAlpha = LOOP_BAND_FILL;
      ctx.fillRect(band.x, 0, band.w, el.height);
      ctx.globalAlpha = 1;
    }
    // «Επισήμανση μερών»: a line in the part's colour on the outer edge, LANE_LINE_PX where the bass plays and one pixel where
    // it does not. The grid, bar numbers and tags, loop edges, cues and the playhead come after.
    if (L.sectionsOn && bands.length) {
      ctx.globalAlpha = L.unsure ? SECTION_STRIP_UNSURE_ALPHA : SECTION_STRIP_ALPHA;
      for (const b of bands) {
        const s = L.spans[b.index];
        const line = s.bass ? geometry.bassLine : geometry.softLine;
        if (partFill(ctx, s.kind, L.theme)) ctx.fillRect(b.x, line.top, b.w, line.height);
      }
      ctx.globalAlpha = 1;
    }
    if (L.grid) drawBeats(ctx, L.grid, t0, t1, play.position, pxView, cx, w, dpr, el.height, geometry.labelCenter);
    if (band) {
      // Its two ends: one CSS pixel each, inside the band, over the beat line a quantized loop starts and ends on; cues and the playhead come after.
      const edge = Math.min(band.w, Math.max(1, Math.round(dpr)));
      ctx.fillStyle = color(PLAYHEAD);
      ctx.globalAlpha = LOOP_BAND_EDGE;
      if (band.startEdge) ctx.fillRect(band.x, 0, edge, el.height);
      if (band.endEdge && (band.w > edge || !band.startEdge)) ctx.fillRect(band.x + band.w - edge, 0, edge, el.height);
      ctx.globalAlpha = 1;
    }
    for (const cue of L.cues) {
      const t = cue.position_ms / 1000;
      if (t < t0 || t > t1) continue;
      const x = timeColumn(t, play.position, cx, pxView * dpr);
      const marker = waveCueMarker(cue, L.cueSlots);
      ctx.fillStyle = color(marker.color);
      ctx.fillRect(x - Math.round(dpr), 0, Math.max(2, Math.round(2 * dpr)), el.height);
      if (marker.pad == null) {
        ctx.fillRect(x, L.edge === "top" ? el.height - Math.round(6 * dpr) : 0, Math.round(8 * dpr), Math.round(6 * dpr));
        continue;
      }
      // Pad number tag on the inner (seam) edge, clear of the outer-edge overlay. The pad colours follow the theme: the light hues on
      // the dark screen take a black digit, the deep Solar Void hues on the white screen a white one.
      const tag = Math.round(12 * dpr);
      const top = L.edge === "top" ? el.height - tag : 0;
      ctx.fillRect(x, top, tag, tag);
      ctx.fillStyle = L.light ? "#ffffff" : "#000000";
      ctx.font = `700 ${Math.round(9 * dpr)}px "JetBrains Mono Variable", ui-monospace, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(marker.pad), x + tag / 2, top + tag / 2 + Math.round(dpr / 2));
      ctx.textAlign = "start";
    }
    // Part starts: a short dim label («Break · 16 bars») one row in from the inner edge, clear of the cue tags there and of
    // the bar numbers on the outer edge. Parts with bass read a little brighter than parts without. Not while the parts are
    // tagged beside their bar numbers («1 Drop»).
    const { fallbackTop: y, fallbackHeight: box } = geometry;
    if (L.marks.length && !L.tags && y != null) {
      const ink = gridColors(L.light);
      const pad = Math.round(3 * dpr);
      // With the parts' colours on, a 3 px bar in the part's colour (taken by index) leads each label.
      const barW = L.sectionsOn && L.spans.length === L.marks.length ? Math.round(3 * dpr) : 0;
      ctx.font = `600 ${Math.round(9 * dpr)}px "JetBrains Mono Variable", ui-monospace, monospace`;
      ctx.textBaseline = "middle";
      for (let i = 0; i < L.marks.length; i++) {
        const mark = L.marks[i];
        if (mark.time_s < t0 || mark.time_s > t1) continue;
        const x = timeColumn(mark.time_s, play.position, cx, pxView * dpr) + Math.round(3 * dpr);
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = ink.halo;
        ctx.fillRect(x, y, barW + ctx.measureText(mark.text).width + 2 * pad, box);
        if (barW) { ctx.globalAlpha = L.unsure ? SECTION_STRIP_UNSURE_ALPHA : SECTION_STRIP_ALPHA; ctx.fillStyle = color(SECTION_COLOR[L.spans[i].kind]); ctx.fillRect(x, y, barW, box); }
        ctx.globalAlpha = mark.bass ? 0.85 : 0.55;
        ctx.fillStyle = ink.beat;
        ctx.fillText(mark.text, x + barW + pad, y + box / 2 + Math.round(dpr / 2));
      }
      ctx.globalAlpha = 1;
    }
    // The shared playhead: a static glow behind a 2px line. The lanes touch, so A's and B's lines join into one through the seam.
    // While cueing (paused or jogging) it turns green only when a beat line is in its own pixel column, so a scrub can stop exactly on the beat.
    const onBeat = play.cueing && L.grid != null && isOnBeat(L.grid, play.position, cx, pxView * dpr);
    ctx.fillStyle = color(onBeat ? PLAYHEAD_ON_BEAT : PLAYHEAD);
    ctx.globalAlpha = 0.22;
    ctx.fillRect(cx - Math.round(3 * dpr), 0, Math.round(6 * dpr), el.height);
    ctx.globalAlpha = 1;
    ctx.fillRect(cx - Math.round(dpr), 0, Math.max(2, Math.round(2 * dpr)), el.height);
  }
  live.current = { detail: detail?.id === trackId ? detail.data : null, grid, cues, cueSlots, bpm, zoomBars, trackId, palette, getPlayback: () => shift(getPlayback(), performance.now()), effBpm, strongGrid, translucent, edge, light: theme === "light", marks, eqDeck: followEq ? eqDeck : undefined, eqEngine, playhead: playheadPref, spans, unsure, pb, partColours, sectionsOn, tags: sectionsOn && pb != null, barMode, theme };
  drawRef.current = draw;
  const latestDraw = useRef(draw);
  latestDraw.current = draw;
  const previousPalette = useRef(palette);
  useLayoutEffect(() => {
    const previous = previousPalette.current;
    previousPalette.current = palette;
    const { detail, trackId } = live.current;
    if (!detail || previous === palette) return;
    // The alpha mask is independent of colour. Repaint it before draw() requests a new set
    // of density tiles, preserving the current EQ and LRU order. Discard stale source revisions.
    const oldPrefix = tileKeyPrefix(trackId, detail.digestHex, previous);
    const newPrefix = tileKeyPrefix(trackId, detail.digestHex, palette);
    const painted = new Map<string, Tile>();
    for (const [key, tile] of tiles.current) {
      if (key.startsWith(oldPrefix) && recolourTile(tile.canvas, detail, tile.ink, palette, tile.ink.key)) {
        painted.set(newPrefix + key.slice(oldPrefix.length), tile);
      }
    }
    tiles.current = painted;
  }, [palette]);
  if (!densityQueue.current) densityQueue.current = new DensityTileQueue({
    onTile: (request, density) => {
      const L = live.current;
      if (!L.detail || L.trackId !== request.trackId || L.detail.digestHex !== request.detailDigest
        || !request.key.startsWith(tileKeyPrefix(L.trackId, L.detail.digestHex, L.palette))) return;
      const c = document.createElement("canvas");
      c.width = density.width; c.height = density.height;
      const context = c.getContext("2d");
      if (!context) throw new Error("density canvas unavailable");
      context.putImageData(new ImageData(renderDensityTileRGBA(L.detail, density, L.palette), density.width, density.height), 0, 0);
      const tile: Tile = { canvas: c, bytes: tileBytes(density.width, density.height),
        ink: { start: density.startSeconds, pps: density.pixelsPerSecond, key: EQ_FLAT_KEY } };
      tiles.current.set(request.key, tile);
      // Only canvases are retained; the alpha response becomes collectible here.
    },
    onChange: () => latestDraw.current(),
  });
  // The host rAF keeps calling drawRef: drop this closure (and the tiles it pins) on unmount.
  useEffect(() => () => {
    tiles.current.clear();
    densityQueue.current?.reset();
    cancelAnimationFrame(eqLane.current.frame);
    if (drawRef.current === latestDraw.current) drawRef.current = null;
  }, [drawRef]);

  function drawTiles(ctx: CanvasRenderingContext2D, data: DetailWaveform, position: number, pxView: number, cx: number, dpr: number, h: number, before: number, after: number) {
    // Cap raster dimensions and reserve LRU room for visible tiles plus neighbours.
    let rasterDpr = Math.max(.5, Math.min(8, dpr, DENSITY_MAX_HEIGHT / h));
    let density = 0, tileH = 0;
    for (;;) {
      density = Math.max(DENSITY_MIN_PPS, Math.min(DENSITY_MAX_PPS, tileDensity(pxView * rasterDpr)));
      tileH = Math.max(2, Math.min(DENSITY_MAX_HEIGHT, Math.round(h * rasterDpr)));
      const estimatedTiles = Math.ceil((before + after) * density / TILE_WIDTH_PX) + 4;
      if (estimatedTiles * tileBytes(TILE_WIDTH_PX, tileH) <= TILE_BYTE_CEILING || rasterDpr <= .5) break;
      rasterDpr = Math.max(.5, rasterDpr * .8);
    }
    const tileSec = tileSeconds(density);
    const { visible, keep } = tilesNeeded(position, before, tileSec, data.duration, after);
    const keepKeys = new Set<string>(), requests: DensityRequest[] = [], missingVisible: string[] = [], missingIdx: number[] = [];
    const track = live.current.trackId, selectedPalette = live.current.palette;
    const keyFor = (i: number) => tileKey(track, data.digestHex, selectedPalette, density, tileH, rasterDpr, i);
    const centreTile = Math.floor(position / tileSec);
    // Tiles are recoloured for a new EQ at most once per 12 ms (timed from the draw's start), so the re-renders a burst of controller
    // messages causes between frames recolour nothing; a paused deck has no host loop, so it asks for one frame to catch up.
    const eqNow = performance.now(), eq = eqLane.current.key, eqDue = eq !== null && eqNow - eqLane.current.painted >= 12;
    let eqPainted = false;
    // «Διαφανές πάνελ»: only the waveform fades; grid, cues and playhead are drawn after the reset at full strength.
    ctx.globalAlpha = live.current.translucent ? 0.7 : 1;
    const order = Array.from({ length: keep[1] - keep[0] + 1 }, (_, i) => keep[0] + i).sort((a, b) => {
      const av = a >= visible[0] && a <= visible[1], bv = b >= visible[0] && b <= visible[1];
      return Number(bv) - Number(av) || Math.abs(a - centreTile) - Math.abs(b - centreTile);
    });
    for (const i of order) {
      const key = keyFor(i); keepKeys.add(key);
      const isVisible = i >= visible[0] && i <= visible[1];
      const tile = tiles.current.get(key);
      if (tile) {
        tiles.current.delete(key); tiles.current.set(key, tile);
        if (isVisible) {
          if (eq !== null && tile.ink.key !== eq) {
            if (!eqDue) { if (!eqLane.current.playingSince) frameSoon(); }
            else if (recolourTile(tile.canvas, data, tile.ink, selectedPalette, eq)) { tile.ink.key = eq; eqPainted = true; }
          }
          const d = tileDest(i, tileSec, position, cx, pxView * dpr);
          if (d.w > 0) ctx.drawImage(tile.canvas, 0, 0, TILE_WIDTH_PX, tileH, d.x, 0, d.w, ctx.canvas.height);
        }
      } else {
        requests.push({ key, trackId: track, detailDigest: data.digestHex, visible: isVisible, tileIndex: i, pixelsPerSecond: density, height: tileH, dpr: rasterDpr });
        if (isVisible) { missingVisible.push(key); missingIdx.push(i); }
      }
    }
    // While visible tiles of this level load (a new zoom), the last fully drawn level's tiles stand in, stretched to this
    // scale and clipped to the missing tiles. They are touched as recently used but never kept from eviction, never recoloured.
    const level: TileLevel = { density, height: tileH, dpr: rasterDpr };
    let covered = false;
    if (!missingIdx.length) settled.current = level;
    else {
      const from = standInLevel(settled.current, level);
      const plan = from ? standInPlan(missingIdx, tileSec, tileSeconds(from.density), position, cx, pxView * dpr, data.duration) : null;
      if (from && plan && plan.tiles.length) {
        ctx.save(); ctx.beginPath();
        for (const c of plan.clip) ctx.rect(c.x, 0, c.w, ctx.canvas.height);
        ctx.clip();
        covered = true;
        for (const t of plan.tiles) {
          const key = tileKey(track, data.digestHex, selectedPalette, from.density, from.height, from.dpr, t.index);
          const tile = tiles.current.get(key);
          if (!tile) { covered = false; continue; }
          tiles.current.delete(key); tiles.current.set(key, tile);
          if (t.w > 0) ctx.drawImage(tile.canvas, 0, 0, TILE_WIDTH_PX, from.height, t.x, 0, t.w, ctx.canvas.height);
        }
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    if (eqPainted) eqLane.current.painted = eqNow;
    for (const key of evictLru(tiles.current, keepKeys)) tiles.current.delete(key);
    densityQueue.current?.update(requests);
    const status = missingVisible.length ? (missingVisible.some(key => densityQueue.current?.failed(key)) ? "error" : covered ? null : "loading") : null;
    if (status !== densityStatusRef.current) { densityStatusRef.current = status; setDensityStatus(status); }
  }

  function drawBeats(ctx: CanvasRenderingContext2D, g: BeatGrid, t0: number, t1: number, position: number, pxView: number, cx: number, w: number, dpr: number, H: number, labelCenter: number) {
    const dim = g.estimated && !g.overridden ? 0.7 : 1;
    const style = gridStyle(live.current.strongGrid);
    const L = live.current;
    const labelStyle = laneLabelStyle(L.strongGrid, L.light, dpr);
    ctx.font = labelStyle.font;
    const ink = gridColors(live.current.light);
    const halo = Math.max(1, Math.round(dpr)); // a contrasting edge each side keeps the lines readable on the waveform colours
    const every = barLabelEvery(w, live.current.zoomBars);
    // Phrase lines claim a phrase structure, so only a trusted grid gets them (bar 1 of an estimate is arbitrary).
    const trusted = !(g.estimated && !g.overridden);
    const guess = barLineUncertain(g) ? "?" : "";   // a bar line CrateMind is unsure of: «12?»; nothing that counts bars changes
    const labels: (ReturnType<typeof laneLabelSpan> & { label: LaneBarLabel; part: boolean })[] = [];
    const playheadLeft = w * playheadShare(L.playhead);
    for (const b of beatsInRange(g, t0, t1)) {
      const x = timeColumn(b.time, position, cx, pxView * dpr);
      const line = b.downbeat ? (trusted && isPhraseDownbeat(g.phrases, b.time, b.bar) ? style.phrase : style.bar) : style.beat;
      const lw = Math.max(1, Math.round(line.width * dpr));
      ctx.globalAlpha = line.halo * dim;
      ctx.fillStyle = ink.halo;
      ctx.fillRect(x - (lw >> 1) - halo, 0, lw + 2 * halo, H);
      ctx.globalAlpha = line.alpha * dim;
      ctx.fillStyle = b.downbeat ? ink.bar : ink.beat;
      ctx.fillRect(x - (lw >> 1), 0, lw, H);
      // Zoomed out, every 4th bar is numbered, and so is each measured phrase line (they can start on any bar). By phrase (the
      // default), bars count from 1 in each phrase block, and negative before the first; a part's start carries its tag («1 Drop»).
      const label = laneBarLabel(b, { grid: g, pb: L.pb, mode: L.barMode, every, trusted, guess, tags: L.tags });
      if (!label) continue;
      const numberWidth = label.text ? ctx.measureText(label.text).width : 0;
      const tagWidth = label.tag ? ctx.measureText(label.tag.text).width : null;
      const span = laneLabelSpan(x, numberWidth, tagWidth, dpr);
      if (barLabelVisible(span.left / dpr, (span.right - span.left) / dpr, w, overlayBox.current?.left ?? null, playheadLeft)) {
        labels.push({ ...span, label, part: label.tag != null });
      }
    }
    ctx.globalAlpha = 1;

    // Paint the chosen labels over the finished grid, with their numbers and tags on one centre line.
    const statusRight = statusBox.current == null ? null : statusBox.current.right * dpr;
    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    for (const { label, numberX, tag } of selectLaneLabels(labels, dpr, statusRight)) {
      if (label.text) {
        ctx.strokeStyle = ink.halo;
        ctx.lineWidth = labelStyle.haloWidth;
        ctx.globalAlpha = labelStyle.haloAlpha;
        ctx.strokeText(label.text, numberX, labelCenter);
        ctx.globalAlpha = 1;
        ctx.fillStyle = labelStyle.ink;
        ctx.fillText(label.text, numberX, labelCenter);
      }
      if (!tag || !label.tag) continue;
      const { tagBorder, tagHeight, tagRadius, tagTextInset } = labelStyle;
      const halfBorder = tagBorder / 2;
      ctx.beginPath();
      ctx.roundRect(tag.x + halfBorder, labelCenter - tagHeight / 2 + halfBorder,
        tag.width - tagBorder, tagHeight - tagBorder, tagRadius - halfBorder);
      // The opaque ground keeps waveform pixels out of the tag, even with a translucent panel.
      ctx.fillStyle = ink.halo;
      ctx.fill();
      if (!partFill(ctx, label.tag.kind, L.theme)) ctx.fillStyle = labelStyle.ink;
      ctx.globalAlpha = L.unsure ? LANE_TAG_UNSURE_ALPHA : LANE_TAG_ALPHA;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = tagBorder;
      ctx.stroke();
      ctx.globalAlpha = L.unsure ? 0.72 : 1;
      ctx.fillText(label.tag.text, tag.x + tagTextInset, labelCenter);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  useEffect(() => {
    const el = wrap.current;
    const c = canvas.current;
    if (!el || !c) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      size.current = { w: r.width, h: r.height, dpr };
      c.width = Math.max(1, Math.round(r.width * dpr));
      c.height = Math.max(1, Math.round(r.height * dpr));
      tiles.current.clear();
      densityQueue.current?.reset();
      draw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Measure the outer-edge text and controls when they mount or resize, so labels give them room.
  useLayoutEffect(() => {
    const el = wrap.current;
    const o = overlay.current;
    if (!el || !o) return;
    const s = status.current;
    const measure = () => {
      const r = el.getBoundingClientRect(), b = o.getBoundingClientRect();
      overlayBox.current = b.width > 0 ? { left: b.left - r.left } : null;
      statusBox.current = s ? { right: s.getBoundingClientRect().right - r.left } : null;
      latestDraw.current();
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(o);
    if (s) ro.observe(s);
    return () => ro.disconnect();
  }, [statusText, gridTag]);

  // Repaint when something other than the clock changed (paused deck, new grid / cues / zoom / data).
  useEffect(() => { draw(); });

  // Wheel / trackpad pinch (ctrl+wheel) zoom, non-passive so the page does not scroll. WebKit also sends its own pinch
  // (gesture events; Chromium and WebView2 never do): the zoom at the gesture's start divided by its scale.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomTo.current(zoomByWheel(live.current.zoomBars, e.ctrlKey ? d * 3 : d));
    };
    let pinchStart: number | null = null;
    const onGestureStart = (e: Event) => { e.preventDefault(); pinchStart = live.current.zoomBars; };
    const onGestureChange = (e: Event) => { e.preventDefault(); pinchStart ??= live.current.zoomBars; zoomTo.current(zoomByPinch(pinchStart, (e as Event & { scale: number }).scale)); };
    const onGestureEnd = () => { pinchStart = null; };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    el.addEventListener("gestureend", onGestureEnd);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
      el.removeEventListener("gestureend", onGestureEnd);
    };
  }, []);

  // One pointer surface: a click seeks to the pointed time (one seek, on a playing deck too), and a drag scrubs through
  // the host's jog session on a deck that was paused at the press. A drag on a playing deck does nothing (lanePress).
  const drag = useRef<{ x: number; moved: boolean; start: number; scrub: boolean } | null>(null);
  function secondsPerPx() {
    const L = live.current;
    return 1 / viewPxPerSec(size.current.w, clampZoom(L.zoomBars), L.effBpm ?? L.bpm ?? 120);
  }

  function pressDownbeat(op: "set" | "prev" | "next") {
    const L = live.current;
    const play = L.getPlayback();
    if (!play || !L.grid) return;
    const v = downbeatAfter(L.grid, play.position, op, durationS ?? L.detail?.duration);
    if (Number.isFinite(v)) void downbeat.set(v);
  }
  const showDownbeat = grid != null || downbeat.value != null;
  const barGuess = barLineUncertain(grid);   // DOWNBEAT says the bar line is a guess (see the «?» bar numbers)
  // Fixed light text: the overlay is a dark chip in both themes.
  const dbButton = "h-4 min-w-4 rounded bg-white/10 px-1 text-legend leading-none text-white/80 hover:text-white disabled:opacity-40 disabled:hover:text-white/80";

  return (
    <div ref={wrap} data-deck-scroll-waveform className={cn("group/lane relative touch-none select-none overflow-hidden", className)}
      onPointerDown={e => {
        const press = e.button === 0 ? lanePress(live.current.getPlayback(), e.ctrlKey) : "none";
        if (press === "none") return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, moved: false, start: e.clientX, scrub: press === "scrub" };
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (!d) return;
        if (!d.moved && Math.abs(e.clientX - d.start) < LANE_DRAG_PX) return;
        if (!d.moved && d.scrub) onScrubHold(true);
        d.moved = true; // from here the press is a drag: it never ends in a click seek
        if (!d.scrub) return; // the deck played at the press: a drag does nothing
        onScrub(-(e.clientX - d.x) * secondsPerPx());
        d.x = e.clientX;
      }}
      onPointerUp={e => {
        const d = drag.current;
        drag.current = null;
        if (d?.moved && d.scrub) onScrubHold(false);
        if (!d || d.moved) return;
        const play = live.current.getPlayback();
        if (!play) return;
        const rect = e.currentTarget.getBoundingClientRect();
        onSeek(lanePointTime(e.clientX - rect.left, rect.width, playheadShare(live.current.playhead), play.position, secondsPerPx()));
      }}
      onPointerCancel={() => { if (drag.current?.moved && drag.current.scrub) onScrubHold(false); drag.current = null; }}
    >
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-hidden="true" />
      {statusText && (
        <span ref={status} role="status" aria-live="polite" className={cn("pointer-events-none absolute left-8 text-legend text-cm-muted", edge === "top" ? "top-1" : "bottom-1")}>
          {statusText}
        </span>
      )}
      {/* Outer edge, right: a dark tint with white labels in both themes (a dark chip on the white Solar Void screen) and a blur, so the waveform shows through.
          The grid's tag («εκτίμηση», «djay») always shows. The DOWNBEAT tools are preparation tools: they show only while the pointer is over this lane
          or one of them has keyboard focus (and always on touch, which has no hover), so the lane's look-ahead end is clear during a set. */}
      <div ref={overlay} className={cn("absolute right-1 flex items-center gap-1 rounded-md border border-white/10 bg-black/30 px-1 py-0.5 backdrop-blur-sm", edge === "top" ? "top-1" : "bottom-1",
        !gridTag && "opacity-0 focus-within:opacity-100 group-hover/lane:opacity-100 [@media(hover:none)]:opacity-100")} onPointerDown={e => e.stopPropagation()}>
        {gridTag === "estimated" && <span className="pointer-events-none text-legend text-white/70">εκτίμηση</span>}
        {gridTag === "djay" && <span className="pointer-events-none text-legend font-semibold text-[var(--deck)]" title="Beatgrid από djay">djay</span>}
        {showDownbeat && (
          <span data-downbeat-tools className="sr-only items-center gap-1 focus-within:not-sr-only focus-within:flex group-hover/lane:not-sr-only group-hover/lane:flex [@media(hover:none)]:not-sr-only [@media(hover:none)]:flex">
            <span className={cn("text-[9px] font-semibold tracking-wide text-white/70", barGuess ? "cursor-help" : "pointer-events-none")} title={barGuess ? BAR_LINE_GUESS_HINT : undefined}>{barGuess ? "DOWNBEAT ?" : "DOWNBEAT"}</span>
            <button type="button" className={dbButton} disabled={!downbeat.ready || !grid} aria-label="Ορισμός downbeat στη θέση αναπαραγωγής" title="Ορισμός downbeat στη θέση αναπαραγωγής" onClick={() => pressDownbeat("set")}>Ορισμός</button>
            <button type="button" className={dbButton} disabled={!downbeat.ready || !grid} aria-label="Downbeat ένα beat νωρίτερα" title="Downbeat ένα beat νωρίτερα" onClick={() => pressDownbeat("prev")}>◀</button>
            <button type="button" className={dbButton} disabled={!downbeat.ready || !grid} aria-label="Downbeat ένα beat αργότερα" title="Downbeat ένα beat αργότερα" onClick={() => pressDownbeat("next")}>▶</button>
            {downbeat.value != null && (
              <button type="button" className={dbButton} aria-label="Επαναφορά downbeat" title="Επαναφορά downbeat" onClick={() => void downbeat.reset()}>↺</button>
            )}
          </span>
        )}
      </div>
    </div>
  );
}

function medianPeriod(g: Extract<BeatGrid, { kind: "list" }>): number {
  const gaps: number[] = [];
  for (let i = 1; i < g.times.length; i++) gaps.push(g.times[i] - g.times[i - 1]);
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1] || 0.5;
}
