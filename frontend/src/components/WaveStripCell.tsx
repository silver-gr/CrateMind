import { useLayoutEffect, useRef, useState } from "react";
import { renderStripRGBA, stripTime, type WaveStrip } from "../lib/waveStrip";
import { useWaveStrip } from "../lib/waveStripStore";
import type { WavePaletteId } from "../lib/wavePalette";

/** Rendered pixels per strip, by size and palette; a strip that is forgotten (a scan, a removal) takes its pixels with it. */
const rendered = new WeakMap<WaveStrip, Map<string, Uint8ClampedArray<ArrayBuffer>>>();

export function stripPixels(strip: WaveStrip, width: number, height: number, palette: WavePaletteId): Uint8ClampedArray<ArrayBuffer> {
  let sizes = rendered.get(strip);
  if (!sizes) { sizes = new Map(); rendered.set(strip, sizes); }
  const key = `${width}x${height}:${palette}`;
  let pixels = sizes.get(key);
  if (!pixels) {
    pixels = renderStripRGBA(strip, width, height, palette);
    if (sizes.size >= 4) sizes.delete(sizes.keys().next().value!);   // a resize leaves the older sizes behind
    sizes.set(key, pixels);
  }
  return pixels;
}

/**
 * «Κυματομορφή» in a Library row: the track's mini waveform on one small canvas, drawn once per size and palette.
 * Hover shows the time under the pointer; a click is the row's (it opens the track), so the cell takes none itself.
 */
export function WaveStripCell({ trackId, width, height = 26, palette }: { trackId: number; width: number; height?: number; palette: WavePaletteId }) {
  const strip = useWaveStrip(trackId);
  // Nothing while unknown or when the track has no stored waveform (it was never loaded on a deck).
  return strip ? <StripCanvas strip={strip} width={width} height={height} palette={palette} /> : null;
}

function StripCanvas({ strip, width, height, palette }: { strip: WaveStrip; width: number; height: number; palette: WavePaletteId }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const cssWidth = Math.max(1, Math.round(width));
  useLayoutEffect(() => {
    const target = canvas.current;
    const context = target?.getContext("2d");
    if (!target || !context) return;
    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    const w = Math.round(cssWidth * dpr), h = Math.round(height * dpr);
    if (target.width !== w) target.width = w;
    if (target.height !== h) target.height = h;
    context.putImageData(new ImageData(stripPixels(strip, w, h, palette), w, h), 0, 0);
  }, [strip, cssWidth, height, palette]);
  return (
    <div data-wave-strip className="relative" style={{ width: cssWidth, height }}
      onPointerMove={event => {
        if (event.pointerType === "touch") return;
        const box = event.currentTarget.getBoundingClientRect();
        setHover(box.width > 0 ? Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) : null);
      }}
      onPointerLeave={() => setHover(null)}>
      <canvas ref={canvas} role="img" aria-label={`Κυματομορφή, ${stripTime(strip, 1)}`} className="block size-full" />
      {hover != null && (
        <>
          <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-cm-text/70" style={{ left: `${hover * 100}%` }} />
          <span aria-hidden className="pointer-events-none absolute top-0 rounded bg-cm-bg-2/90 px-1 leading-4 font-mono text-2xs tabular-nums text-cm-text shadow-sm"
            style={hover > .5 ? { right: `${(1 - hover) * 100}%` } : { left: `${hover * 100}%` }}>
            {stripTime(strip, hover)}
          </span>
        </>
      )}
    </div>
  );
}
