import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { SECTION_STRIP_UNSURE_ALPHA } from "../lib/deckScroll";
import { cn } from "../lib/cn";
import { SECTION_COLOR, sectionSpans, type SectionSpan } from "../lib/sectionSpans";
import type { Theme } from "../lib/theme";
import { mapBlocks, STRUCTURE_SURE, structureDuration, structureSummary, type SectionKind, type StructureSummary } from "../lib/trackStructure";
import { useStructureSummary } from "../lib/trackStructureStore";
import { hoverFraction, partAt, partColumns, pickSeconds, renderStripRGBA, stepWavePoint, stripHoverText, stripTime, type WaveStrip } from "../lib/waveStrip";
import { useWaveStrip } from "../lib/waveStripStore";
import type { WavePaletteId } from "../lib/wavePalette";

/** Rendered pixels of the strips drawn last, by size and palette. Bounded: the store keeps every strip for the app's run,
 * and a strip's pixels at 2x are about 50 KiB, so only the most recently drawn are kept (a remount on scroll redraws
 * from here; an older strip is rendered again, about a millisecond). */
export const RENDERED_STRIPS = 240;
const SIZES_PER_STRIP = 2;
const rendered = new Map<WaveStrip, Map<string, Uint8ClampedArray<ArrayBuffer>>>();

export function stripPixels(strip: WaveStrip, width: number, height: number, palette: WavePaletteId): Uint8ClampedArray<ArrayBuffer> {
  let sizes = rendered.get(strip);
  if (sizes) rendered.delete(strip);   // moved to the newest end
  else sizes = new Map();
  rendered.set(strip, sizes);
  if (rendered.size > RENDERED_STRIPS) rendered.delete(rendered.keys().next().value!);
  const key = `${width}x${height}:${palette}`;
  let pixels = sizes.get(key);
  if (!pixels) {
    pixels = renderStripRGBA(strip, width, height, palette);
    if (sizes.size >= SIZES_PER_STRIP) sizes.delete(sizes.keys().next().value!);   // a resize leaves the older size behind
    sizes.set(key, pixels);
  }
  return pixels;
}

/** How many strips have rendered pixels kept (for tests). */
export const renderedStripCount = () => rendered.size;

// The screen's pixel ratio: it changes when the window moves to another display or zooms. Each drawn cell watches it with
// a `matchMedia` listener of its own (a few dozen on screen at most).
const ratio = () => (typeof window === "undefined" ? 1 : Math.min(3, Math.max(1, window.devicePixelRatio || 1)));
function subscribeRatio(listener: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  let query: MediaQueryList | null = null;
  const watch = () => {
    query?.removeEventListener("change", changed);
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    query.addEventListener("change", changed);
  };
  function changed() { watch(); listener(); }
  watch();
  return () => query?.removeEventListener("change", changed);
}
const usePixelRatio = () => useSyncExternalStore(subscribeRatio, ratio, () => 1);

// Canvas cannot read CSS variables: each part colour is resolved once per theme, and kept only once it is not empty (a
// read before the stylesheet settled is tried again on the next draw).
const partColours = new Map<string, string>();
function partColour(theme: Theme, kind: SectionKind): string {
  const value = SECTION_COLOR[kind];
  const name = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  if (!name) return value;
  const key = `${theme}:${name}`;
  let resolved = partColours.get(key);
  if (!resolved) {
    resolved = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    if (resolved) partColours.set(key, resolved);
  }
  return resolved;
}

/** The track's structure as the cell shows it: the last one it had for this track stays while an analysis's new answer is
 *  on its way (the store forgets every structure when an analysis finishes), so the colours do not blink. */
function useCellStructure(trackId: number): StructureSummary | null | undefined {
  const value = useStructureSummary(trackId);
  const kept = useRef<{ trackId: number; value: StructureSummary | null } | null>(null);
  if (value !== undefined) kept.current = { trackId, value };
  else if (kept.current?.trackId !== trackId) kept.current = null;
  return value !== undefined ? value : kept.current?.value;
}

type CellProps = {
  trackId: number; width: number; height?: number; palette: WavePaletteId; theme: Theme;
  /** `track.duration`: the block fallback's length when the track has no strip. */
  duration?: number | null;
  tabIndex?: number;
  onPick?: (seconds: number) => void;
};

/**
 * «Κυματομορφή» in a Library row: the track's mini waveform on one small canvas, each bar in the colour of the part it
 * falls in (`SECTION_COLOR`; laid over the waveform's own colours at 45% for an unsure structure, none without one).
 * A track with a structure and no strip shows its parts as blocks (the old «Δομή» column's shapes). Hover names the part
 * and the time under the pointer in one label at the lower-left corner. With `onPick`, a plain click auditions
 * the track from the time clicked (the cell takes that click; a click with a modifier stays the row's: the selection, the
 * Mac's menu); without it a click is the row's (it opens the track), so the cell takes none itself.
 */
export function WaveStripCell({ trackId, width, height = 26, palette, theme, duration, tabIndex = 0, onPick }: CellProps) {
  const strip = useWaveStrip(trackId);
  const structure = useCellStructure(trackId);
  // Nothing until both are known: the two stores answer in either order, and drawing one before the other would flash
  // every analysed row (palette colours before the parts' colours, or blocks before the waveform).
  if (strip === undefined || structure === undefined) return null;
  const sections = structure && structure.sections.length ? structure : null;   // no sections counts as no structure
  const unsure = !!sections && !(sections.quality >= STRUCTURE_SURE);
  if (strip) return <StripCanvas strip={strip} structure={sections} unsure={unsure} width={width} height={height} palette={palette} theme={theme} tabIndex={tabIndex} onPick={onPick} />;
  if (!sections) return null;   // neither
  const length = duration != null && duration > 0 ? duration : structureDuration(sections.sections);
  return <PartBlocks structure={sections} unsure={unsure} duration={length} width={width} height={height} tabIndex={tabIndex} onPick={length > 0 ? onPick : undefined} />;
}

function cellLabel(duration: number, structure: StructureSummary | null): string {
  return `Κυματομορφή, ${stripTime({ duration }, 1)}${structure ? `, δομή: ${structureSummary(structure.sections)}` : ""}`;
}

/** The pointer's place (the point a click plays from), the hovered part's outline, and one label pinned at the box's
 *  lower-left corner with the part's name and the time under the pointer (djay's list waveform). */
function useWavePoint(duration: number, spans: readonly SectionSpan[], unsure: boolean, label: string, tabIndex: number, onPick?: (seconds: number) => void) {
  const [pointer, setPointer] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const point = Math.min(seconds, pickSeconds({ duration }, 1));
  const hover = focused && onPick ? point / duration : pointer;
  const handlers = {
    onClick: onPick && ((event: MouseEvent<HTMLDivElement>) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;   // the row's (selection, the Mac's menu)
      const fraction = event.detail === 0 ? point / duration : hoverFraction(event.clientX, event.currentTarget.getBoundingClientRect());
      if (fraction == null) return;                       // hoverFraction is number | null
      event.stopPropagation();
      onPick(pickSeconds({ duration }, fraction));
    }),
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "touch") return;
      setPointer(hoverFraction(event.clientX, event.currentTarget.getBoundingClientRect()));
    },
    onPointerLeave: () => setPointer(null),
    ...(onPick && {
      role: "slider",
      tabIndex,
      "aria-label": label,
      "aria-description": "Με τα βέλη διαλέγεις σημείο. Με Enter ακούς από εκεί.",
      "aria-valuemin": 0,
      "aria-valuemax": pickSeconds({ duration }, 1),
      "aria-valuenow": point,
      "aria-valuetext": stripTime({ duration }, point / duration),
      onFocus: (event: FocusEvent<HTMLDivElement>) => setFocused(event.currentTarget.matches(":focus-visible")),
      onBlur: () => setFocused(false),
      onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          if (!event.repeat) onPick(point);
          return;
        }
        const next = stepWavePoint(event.key, point, duration);
        if (next != null) {
          event.preventDefault();
          setFocused(true);
          setSeconds(next);
        }
      },
    }),
  };
  let overlay: ReactNode = null;
  if (hover != null) {
    const part = partAt(spans, hover * duration);
    const time = stripTime({ duration }, hover);
    const text = stripHoverText(part, unsure, time);
    overlay = (
      <>
        {part && (
          <span aria-hidden data-part-hover className="pointer-events-none absolute inset-y-0 rounded-sm ring-1 ring-inset ring-cm-text/40"
            style={{ left: `${part.start_s / duration * 100}%`, width: `${(part.end_s - part.start_s) / duration * 100}%` }} />
        )}
        <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-cm-text/70" style={{ left: `${hover * 100}%` }} />
        <span aria-hidden data-part-label className="pointer-events-none absolute bottom-0 left-0 max-w-full truncate rounded bg-cm-bg-2/90 px-1 leading-4 text-2xs font-semibold text-cm-text shadow-sm">
          {text.slice(0, text.length - time.length)}<span className="font-mono tabular-nums">{time}</span>
        </span>
      </>
    );
  }
  return { handlers, overlay };
}

const WAVE_FOCUS = "cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-cm-cyan";

function StripCanvas({ strip, structure, unsure, width, height, palette, theme, tabIndex, onPick }: {
  strip: WaveStrip; structure: StructureSummary | null; unsure: boolean; width: number; height: number; palette: WavePaletteId; theme: Theme;
  tabIndex: number; onPick?: (seconds: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dpr = usePixelRatio();
  const cssWidth = Math.max(1, Math.round(width)), cssHeight = Math.max(1, Math.round(height));
  const spans = useMemo(() => (structure ? sectionSpans(structure.sections, strip.duration) : []), [structure, strip.duration]);
  useLayoutEffect(() => {
    const target = canvas.current;
    const context = target?.getContext("2d");
    if (!target || !context) return;
    const w = Math.max(1, Math.round(cssWidth * dpr)), h = Math.max(1, Math.round(cssHeight * dpr));
    if (target.width !== w) target.width = w;
    if (target.height !== h) target.height = h;
    context.putImageData(new ImageData(stripPixels(strip, w, h, palette), w, h), 0, 0);
    if (!spans.length) return;
    // The parts' colours over the bars only ("source-atop" keeps every pixel's alpha, so the shape is the strip's own).
    context.globalCompositeOperation = "source-atop";
    context.globalAlpha = unsure ? SECTION_STRIP_UNSURE_ALPHA : 1;
    for (const column of partColumns(spans, strip.duration, w)) {
      // A colour the engine refuses (an old WebKit without oklch()) leaves the fill as it was: that part keeps its own colours.
      context.fillStyle = "#000";
      const colour = partColour(theme, column.kind);
      if (colour) context.fillStyle = colour;
      if (context.fillStyle === "#000000") continue;
      context.fillRect(column.x, 0, column.w, h);
    }
    context.globalCompositeOperation = "source-over";
    context.globalAlpha = 1;
  }, [strip, spans, unsure, theme, cssWidth, cssHeight, palette, dpr]);
  const label = cellLabel(strip.duration, structure);
  const { handlers, overlay } = useWavePoint(strip.duration, spans, unsure, label, tabIndex, onPick);
  return (
    <div data-wave-strip className={cn("relative", onPick && WAVE_FOCUS)} style={{ width: cssWidth, height: cssHeight }} {...handlers}>
      <canvas ref={canvas} {...(onPick ? { "aria-hidden": true } : { role: "img", "aria-label": label })} className="block size-full" />
      {overlay}
    </div>
  );
}

/** A track with a structure and no strip: its parts as blocks in their colours in a 10 px band, full height where the
 *  bass plays, 6 px for a build-up and 3 px elsewhere; faint for an unsure structure. */
function PartBlocks({ structure, unsure, duration, width, height, tabIndex, onPick }: {
  structure: StructureSummary; unsure: boolean; duration: number; width: number; height: number;
  tabIndex: number; onPick?: (seconds: number) => void;
}) {
  const cssWidth = Math.max(1, Math.round(width)), cssHeight = Math.max(1, Math.round(height));
  const spans = useMemo(() => sectionSpans(structure.sections, duration), [structure, duration]);
  const blocks = mapBlocks(structure.sections, duration);
  const label = cellLabel(duration, structure);
  const { handlers, overlay } = useWavePoint(duration, spans, unsure, label, tabIndex, onPick);
  return (
    <div data-wave-strip className={cn("relative", onPick && WAVE_FOCUS)} style={{ width: cssWidth, height: cssHeight }} {...handlers}>
      <div {...(onPick ? { "aria-hidden": true } : { role: "img", "aria-label": label })} data-part-blocks
        className="absolute inset-x-0 top-1/2 -mt-[5px] h-2.5" style={unsure ? { opacity: SECTION_STRIP_UNSURE_ALPHA } : undefined}>
        {blocks.map((block, i) => (
          <span key={i} aria-hidden data-section-kind={block.kind} className={cn("absolute bottom-0 rounded-[1.5px]",
            block.kind === "buildup" ? "h-[6px]" : block.bass ? "h-full" : "h-[3px]")}
            style={{ left: `${block.left * 100}%`, width: `max(1px, calc(${block.width * 100}% - 1px))`, backgroundColor: SECTION_COLOR[block.kind] }} />
        ))}
      </div>
      {overlay}
    </div>
  );
}
