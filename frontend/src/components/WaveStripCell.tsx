import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { hoverFraction, pickSeconds, renderStripRGBA, stripTime, type WaveStrip } from "../lib/waveStrip";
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

/**
 * «Κυματομορφή» in a Library row: the track's mini waveform on one small canvas, drawn once per size and palette.
 * Hover shows the time under the pointer. With `onPick`, a plain click auditions the track from the time clicked (the
 * cell takes that click; a click with a modifier stays the row's: the selection, the Mac's menu); without it a click is
 * the row's (it opens the track), so the cell takes none itself.
 */
export function WaveStripCell({ trackId, width, height = 26, palette, onPick }: { trackId: number; width: number; height?: number; palette: WavePaletteId; onPick?: (seconds: number) => void }) {
  const strip = useWaveStrip(trackId);
  // Nothing while unknown or when the track has no stored waveform (it was never loaded on a deck).
  return strip ? <StripCanvas strip={strip} width={width} height={height} palette={palette} onPick={onPick} /> : null;
}

function StripCanvas({ strip, width, height, palette, onPick }: { strip: WaveStrip; width: number; height: number; palette: WavePaletteId; onPick?: (seconds: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const dpr = usePixelRatio();
  const cssWidth = Math.max(1, Math.round(width)), cssHeight = Math.max(1, Math.round(height));
  useLayoutEffect(() => {
    const target = canvas.current;
    const context = target?.getContext("2d");
    if (!target || !context) return;
    const w = Math.max(1, Math.round(cssWidth * dpr)), h = Math.max(1, Math.round(cssHeight * dpr));
    if (target.width !== w) target.width = w;
    if (target.height !== h) target.height = h;
    context.putImageData(new ImageData(stripPixels(strip, w, h, palette), w, h), 0, 0);
  }, [strip, cssWidth, cssHeight, palette, dpr]);
  return (
    <div data-wave-strip className={onPick ? "relative cursor-pointer" : "relative"} style={{ width: cssWidth, height: cssHeight }}
      onClick={onPick && (event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;   // the row's (selection, the Mac's menu)
        const fraction = hoverFraction(event.clientX, event.currentTarget.getBoundingClientRect());
        if (fraction == null) return;                       // hoverFraction is number | null
        event.stopPropagation();
        onPick(pickSeconds(strip, fraction));
      })}
      onPointerMove={event => {
        if (event.pointerType === "touch") return;
        setHover(hoverFraction(event.clientX, event.currentTarget.getBoundingClientRect()));
      }}
      onPointerLeave={() => setHover(null)}>
      <canvas ref={canvas} role="img" aria-label={`Κυματομορφή, ${stripTime(strip, 1)}${onPick ? ", κλικ για ακρόαση από το σημείο" : ""}`} className="block size-full" />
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
