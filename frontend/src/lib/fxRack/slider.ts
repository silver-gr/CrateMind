// The FX rack's sliders (`FxPreset.slider`): where a slider sits on its track, the value it gives, its text, its steps,
// and the work copy of the preset a voice plays while the slider is off its mark. A slider's position is an offset
// s in −1..1 from its mark (0): the mark is the preset's own value, so at 0 the engine plays the preset object itself.
// No DOM or worklet globals: the worklet core, the store, the row and bun tests import this file.
import type { FxPreset, FxSlider, SliderPath } from "./types";

/** One arrow key, wheel step or BEATS click: 1/40 of the track. Shift + wheel: 1/200. Page Up / Down: 1/4. */
export const SLIDER_STEP = 1 / 40;
export const SLIDER_FINE = 1 / 200;
export const SLIDER_PAGE = 1 / 4;
/** A glide this close to its target (in track lengths) lands on it exactly, so a return to the mark ends on 0. */
export const SLIDER_SNAP = 1e-4;
/** The whole track takes at least this long (s): a jump end to end is a short sweep, not a step (a step clicks). */
export const SLIDER_SWEEP_S = 0.5;
/** The cap's width (px): its centre runs from half of it in at the left end to half of it in at the right end. */
export const SLIDER_CAP_PX = 12;

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

/** The mark's place on the track, 0..1 (where `rest` falls between `lo` and `hi`). */
export function sliderRestX(sp: FxSlider): number {
  return sp.scale === "log" ? Math.log(sp.rest / sp.lo) / Math.log(sp.hi / sp.lo) : (sp.rest - sp.lo) / (sp.hi - sp.lo);
}
/** Track position (0..1) of offset s. */
export function sliderX(sp: FxSlider, s: number): number {
  const r = sliderRestX(sp);
  return clamp(s < 0 ? r + s * r : r + s * (1 - r), 0, 1);
}
/** Offset of track position x; within 1e-9 of the mark it is exactly 0. */
export function sliderAt(sp: FxSlider, x: number): number {
  const r = sliderRestX(sp), xc = clamp(x, 0, 1);
  if (Math.abs(xc - r) < 1e-9) return 0;
  return xc < r ? (xc - r) / r : (xc - r) / (1 - r);
}
/** The value at offset s: exactly `rest` at 0, `lo` at −1, `hi` at 1, geometric (`log`) or even (`lin`) along the track. */
export function sliderValue(sp: FxSlider, s: number): number {
  if (s === 0) return sp.rest;
  const end = s > 0 ? sp.hi : sp.lo, u = Math.abs(s);
  return sp.scale === "log" ? sp.rest * (end / sp.rest) ** u : sp.rest + (end - sp.rest) * u;
}
/** `steps` × `size` of the track from offset s, clamped at the ends; a step that crosses the mark stops on it. */
export function sliderStep(sp: FxSlider, s: number, steps: number, size = SLIDER_STEP): number {
  const r = sliderRestX(sp), x = sliderX(sp, s), next = clamp(x + steps * size, 0, 1);
  if ((x - r) * (next - r) < 0) return 0;
  return sliderAt(sp, next);
}
/** The offset after a key, or null for a key the slider does not take. */
export function sliderKeyOffset(sp: FxSlider, s: number, key: string): number | null {
  switch (key) {
    case "ArrowRight": case "ArrowUp": return sliderStep(sp, s, 1);
    case "ArrowLeft": case "ArrowDown": return sliderStep(sp, s, -1);
    case "PageUp": return sliderStep(sp, s, 1, SLIDER_PAGE);
    case "PageDown": return sliderStep(sp, s, -1, SLIDER_PAGE);
    case "Home": return -1;
    case "End": return 1;
    default: return null;
  }
}
/** Where a press at `clientX` puts the slider (track position): on the cap it stays at `x`, elsewhere it jumps there. */
export function sliderPressX(clientX: number, left: number, width: number, x: number): number {
  const span = Math.max(1, width - SLIDER_CAP_PX), at = clientX - left - SLIDER_CAP_PX / 2;
  return Math.abs(at - x * span) <= SLIDER_CAP_PX / 2 ? x : clamp(at / span, 0, 1);
}
/** Track position after a drag of `dx` px from the press at `x0`. */
export const sliderDragX = (x0: number, dx: number, width: number): number =>
  clamp(x0 + dx / Math.max(1, width - SLIDER_CAP_PX), 0, 1);
/** An offset from a message: finite and clamped to −1..1, else 0 (the mark). */
export const sliderOffsetOf = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? clamp(v, -1, 1) : 0);

/**
 * One chunk of a voice's glide from offset `cur` to `target`, along the track: the amount's one-pole (10 ms), never
 * faster than the whole track in SLIDER_SWEEP_S, landing exactly on `target` within SLIDER_SNAP.
 */
export function glideSlider(sp: FxSlider, cur: number, target: number, n: number, fs: number): number {
  const xc = sliderX(sp, cur), xt = sliderX(sp, target), lim = n / (SLIDER_SWEEP_S * fs);
  let xn = xt + (xc - xt) * Math.exp(-n / Math.max(1, 0.01 * fs));
  xn = clamp(xn, xc - lim, xc + lim);
  return Math.abs(xn - xt) < SLIDER_SNAP ? target : sliderAt(sp, xn);
}

/** Q of a band-pass whose −3 dB points are `octaves` apart. */
export const qOfOctaves = (octaves: number): number => { const x = 2 ** octaves; return Math.sqrt(x) / (x - 1); };
/** The band-pass width in octaves at Q `q` (its −3 dB points). */
export const octavesOfQ = (q: number): number => 2 * Math.log2((1 + Math.sqrt(1 + 4 * q * q)) / (2 * q));
/** A low- or high-pass's resonance peak over its pass band, in dB (0 up to Q = √½). */
export const peakDb = (q: number): number => (q <= Math.SQRT1_2 ? 0 : 20 * Math.log10(q / Math.sqrt(1 - 1 / (4 * q * q))));
/**
 * The level that keeps white noise through the TPT band-pass (blocks.ts `Svf`, peak 1) as loud at Q `q` as at `qRest`, at
 * centre `hz`: its noise power is k·g / (1 + k·g + g²), k = 1/Q, g = tan(π·hz/fs), with hz clamped as the filter clamps it.
 */
export function bpNoiseLevel(q: number, qRest: number, hz: number, fs: number): number {
  const g = Math.tan((Math.PI * clamp(hz, 10, 0.45 * fs)) / fs);
  return Math.sqrt(((q / qRest) * (1 + g / q + g * g)) / (1 + g / qRest + g * g));
}

type Node = Record<string | number, unknown>;
/** The value at `path` in a preset's data (undefined when the path does not exist). */
export function readPath(p: FxPreset, path: SliderPath): unknown {
  let o: unknown = p;
  for (const k of path) o = o === null || typeof o !== "object" ? undefined : (o as Node)[k];
  return o;
}
/**
 * The work copy a voice plays while its slider is off the mark: fresh objects along `slider.path` (everything else
 * shared with the preset, which is never written), plus `levelQ` on the first generator for a slider that keeps the
 * noise level. `write(v)` sets the value at the path. Made at a message, never per chunk.
 */
export function forkSlider(p: FxPreset): { work: FxPreset; write: (value: number) => void } {
  const sp = p.slider!;
  const work: Node = { ...(p as unknown as Node) };
  let src = p as unknown as Node, dst = work;
  for (let i = 0; i < sp.path.length - 1; i++) {
    const k = sp.path[i], child = src[k] as Node;
    const copy = (Array.isArray(child) ? [...child] : { ...child }) as Node;
    dst[k] = copy;
    src = child;
    dst = copy;
  }
  const leaf = dst, key = sp.path[sp.path.length - 1];
  if (sp.noiseLevel) (work.gens as Node[])[0].levelQ = sp.rest;
  return { work: work as unknown as FxPreset, write: v => { leaf[key] = v; } };
}

const kHz = (hz: number) => { const k = hz / 1000; return `${k >= 10 ? Math.round(k) : Number(k.toFixed(1))} kHz`; };
/** The value as the pill shows it (`short`) and as the slider's accessible value reads (`full`). */
export function sliderText(sp: FxSlider, s: number): { short: string; full: string } {
  const v = sliderValue(sp, s);
  switch (sp.unit) {
    case "peak": { const r = Math.round(peakDb(v)); const t = r === 0 ? "0 dB" : `+${r} dB`; return { short: t, full: t }; }
    case "octaves": { const o = octavesOfQ(v).toFixed(1); return { short: `${o} οκτ.`, full: `${o} οκτάβες` }; }
    case "toHz": return { short: kHz(v), full: `ως ${kHz(v)}` };
    case "hz": return { short: kHz(v), full: kHz(v) };
    case "ms": { const t = `${Math.round(v)} ms`; return { short: t, full: t }; }
    case "open": { const t = `${Math.round(v * 100)}%`; return { short: t, full: `${t} ανοιχτό` }; }
    case "bright": { const t = `${Math.round(sliderX(sp, s) * 100)}%`; return { short: t, full: `${t} φωτεινό` }; }
  }
}
/** The name under the slider: capitals without accents («Κατέβασμα» → «ΚΑΤΕΒΑΣΜΑ»). */
export const sliderLabel = (name: string): string => name.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();
