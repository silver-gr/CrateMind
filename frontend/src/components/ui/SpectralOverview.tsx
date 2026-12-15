import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from "react";
import type { DetailWaveform } from "../../lib/detailWaveform";
import { renderOverviewRGBA, OVERVIEW_MAX_WIDTH, OVERVIEW_MAX_HEIGHT } from "../../lib/overviewWaveform";
import { usePref } from "../../lib/prefs";
import { useTheme } from "../../lib/theme";
import { useColorPalette } from "../../lib/colorPalette";
import { wavePaletteId } from "../../lib/wavePalette";
import { partColour } from "../../lib/sectionSpans";
import { SECTION_STRIP_UNSURE_ALPHA } from "../../lib/deckScroll";
import type { SectionKind } from "../../lib/trackStructure";
import { cn } from "../../lib/cn";

/** A part of the track on the overview, as shares of its width (0..1). */
export type OverviewPart = { start: number; end: number; kind: SectionKind };

/** The few canvas calls `paintParts` makes, so a test can record them without a DOM. */
type PartsContext = Pick<CanvasRenderingContext2D, "fillRect" | "drawImage"> & {
  fillStyle: CanvasRenderingContext2D["fillStyle"];
  globalAlpha: number;
  globalCompositeOperation: GlobalCompositeOperation;
};

/**
 * «Μέρη»: each part's columns of the bitmap take the part's hue and chroma while keeping their own lightness (the `color`
 * blend), so loud passages stay lighter; that fill also paints the transparent pixels, so the uncoloured copy (`plain`) is
 * then drawn under `destination-in` to give the bitmap its shape back. A colour the engine cannot read (`fillStyle` still
 * `#000000` after it is set: no `oklch()`) leaves that part in its frequency colours. Unsure parts are tinted faintly.
 * Runs once per bitmap build, never per frame.
 */
export function paintParts(context: PartsContext, plain: CanvasImageSource, parts: readonly OverviewPart[], width: number, height: number,
  colour: (kind: SectionKind) => string, unsure: boolean): void {
  context.globalCompositeOperation = "color";
  context.globalAlpha = unsure ? SECTION_STRIP_UNSURE_ALPHA : 1;
  for (const part of parts) {
    const x0 = Math.max(0, Math.round(part.start * width));
    const x1 = Math.min(width, Math.round(part.end * width));
    if (x1 <= x0) continue;
    context.fillStyle = "#000";
    context.fillStyle = colour(part.kind);
    if (context.fillStyle === "#000000") continue;
    context.fillRect(x0, 0, x1 - x0, height);
  }
  context.globalCompositeOperation = "destination-in";
  context.globalAlpha = 1;
  context.drawImage(plain, 0, 0);
  context.globalCompositeOperation = "source-over";
}

/** Cached spectral bitmap; pointer handling and playhead positioning belong to the host. `parts`: each part in its colour. */
export function SpectralOverview({ data, progress = 0, className, drawRef, parts, unsure = false }: {
  data: DetailWaveform;
  progress?: number;
  className?: string;
  drawRef?: MutableRefObject<((progress: number) => void) | null>;
  /** «Μέρη»: the parts to colour, as shares of the width; none (or empty) keeps the frequency colours. */
  parts?: readonly OverviewPart[];
  /** The structure is not sure: the parts are tinted faintly. */
  unsure?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const bitmap = useRef<HTMLCanvasElement | null>(null);
  const [palettePref] = usePref("waveformPalette");
  const [theme] = useTheme();
  const accent = useColorPalette();
  const palette = wavePaletteId(palettePref, theme, accent);
  // The bitmap is rebuilt on a change of the parts' content, never of a new array with the same parts (the host
  // re-renders at the deck's timeupdate while it plays).
  const partsKey = useMemo(() => (parts?.length ? parts.map(p => `${p.start}:${p.end}:${p.kind}`).join("|") : ""), [parts]);
  const partsRef = useRef(parts);
  partsRef.current = parts;
  const draw = useCallback((_progress: number) => {
    const target = canvas.current, cached = bitmap.current;
    if (!target || !cached) return;
    if (target.width !== cached.width) target.width = cached.width;
    if (target.height !== cached.height) target.height = cached.height;
    const context = target.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, target.width, target.height);
    // Keep the entire spectral image readable before playback and after the playhead.
    context.drawImage(cached, 0, 0);
  }, []);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    let previousWidth = 0, previousHeight = 0;
    function build() {
      const bounds = element!.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const dpr = Math.max(.5, Math.min(4, window.devicePixelRatio || 1));
      const width = Math.max(1, Math.min(OVERVIEW_MAX_WIDTH, Math.round(bounds.width * dpr)));
      const height = Math.max(1, Math.min(OVERVIEW_MAX_HEIGHT, Math.round(bounds.height * dpr)));
      if (width === previousWidth && height === previousHeight) return;
      const cached = document.createElement("canvas");
      cached.width = width; cached.height = height;
      const context = cached.getContext("2d");
      if (!context) return;
      const image = new ImageData(renderOverviewRGBA(data, width, height, palette), width, height);
      context.putImageData(image, 0, 0);
      const shown = partsRef.current;
      if (partsKey && shown?.length) {
        const plain = document.createElement("canvas");
        plain.width = width; plain.height = height;
        plain.getContext("2d")?.putImageData(image, 0, 0);
        paintParts(context, plain, shown, width, height, kind => partColour(kind, theme), unsure);
      }
      bitmap.current = cached;
      previousWidth = width; previousHeight = height;
      draw(0);
    }
    const observer = new ResizeObserver(build);
    observer.observe(element);
    window.addEventListener("resize", build);
    build();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", build);
      bitmap.current = null;
    };
  }, [data, palette, draw, partsKey, unsure, theme, accent]);

  useEffect(() => {
    if (drawRef) drawRef.current = draw;
    return () => { if (drawRef?.current === draw) drawRef.current = null; };
  }, [draw, drawRef]);
  useEffect(() => { draw(progress); }, [draw, progress]);

  return <div ref={root} aria-hidden="true" className={cn("pointer-events-none relative h-full w-full overflow-hidden", className)}>
    <canvas ref={canvas} data-spectral-overview="true" className="absolute inset-0 h-full w-full" />
  </div>;
}
