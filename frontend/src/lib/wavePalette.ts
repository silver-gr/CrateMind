/**
 * CrateMind's own waveform colours («Χρώματα κυματομορφής»: «CrateMind»).
 *
 * The stored detail colour (CMWD red/green/blue, `waveform_color.py`) is djay's model: an HSV colour whose hue is the
 * circular mean of the six band hues (lows 0, mids about 0.40, highs about 0.65; a kick with hats lands between highs and
 * lows, about 0.83), whose saturation says how much one band leads (0.3 broadband … 1 one band) and whose value is the level.
 * This module reads those three back and paints them in the app's own hues, in OKLCH. Nothing is analysed again.
 *
 * Quiet Void uses the app's original accents (the owner's choice of 2026-11-28, over a first set of violet, lime, amber and rose
 * that kept away from the playhead's cyan and read as off-theme):
 *   lows (kick, bass) → violet · kick and hats together → blue · highs (hats, noise, snare rolls) → cyan ·
 *   highs with mids → teal · mids (leads, pads, voices) → neon green · mids with lows (rare) → a pale lavender, then a
 *   pale green, so that no strong hue is used for two different mixes.
 * Lows and kick-with-hats are far from the stored colours (red and magenta there); the mids are green in both settings.
 * The low end is the deepest colour and the mids and highs the lightest, so the bands differ in more than hue. A broadband
 * column (a full drop) loses chroma, toward white on the dark screen and toward ink on the light one.
 */
import type { ColorPalette, PresetPalette } from "./colorPalette";
import { accentLch } from "./customPalette";
import type { Theme } from "./theme";

/** The stored pref ("theme" is CrateMind's palette; the value's name is older than the palette). */
export type WaveformPalette = "theme" | "frequency";
/** Rendered-waveform cache identity, including appearance and accent for CrateMind colours. */
type AlternatePalette = Exclude<PresetPalette, "quiet">;
type FixedWave = `${"cratemind" | AlternatePalette}-${Theme}`;
type CustomWave = `${Exclude<ColorPalette, PresetPalette>}-${Theme}`;
export type WavePaletteId = "frequency" | FixedWave | CustomWave;

export const wavePaletteId = (palette: WaveformPalette, theme: Theme, accent: ColorPalette = "quiet"): WavePaletteId =>
  palette === "frequency" ? "frequency" : `${accent === "quiet" ? "cratemind" : accent}-${theme}`;

export const isLightWavePalette = (palette: WavePaletteId): boolean => palette.endsWith("-light");

/** One stop of the map: the stored (djay) hue 0..1, then the OKLCH lightness, chroma and hue (degrees, increasing) it becomes. */
export type PaletteStop = readonly [storedHue: number, l: number, c: number, h: number];
export interface PaletteSpec {
  /** Stops by rising stored hue; the first is repeated at stored hue 1. A chroma above what sRGB holds means "as strong as fits". */
  stops: readonly PaletteStop[];
  /** OKLab lightness of the neutral a broadband column pales toward (white on the dark screen, ink on the light one). */
  neutralL: number;
  /** Level 0: the sRGB byte the colour fades to (black on the dark screen, the paper grey on the light one). */
  floor: number;
}

/** Night Void: the app's hues at the strongest chroma sRGB holds. */
export const CRATEMIND_DARK: PaletteSpec = {
  stops: [
    [0, .56, .4, 297],      // lows: violet
    [.20, .92, .03, 297],   // lows + mids (rare): fades to a near white, so no strong hue stands for two mixes
    [.30, .90, .12, 141],
    [.40, .88, .4, 141],    // mids: neon green
    [.525, .87, .4, 172],   // mids + highs: teal
    [.65, .86, .4, 200],    // highs: cyan
    [.74, .76, .4, 228],    // highs over a little low end
    [.83, .66, .4, 258],    // highs + lows (kick and hats together): blue
    [.92, .59, .4, 282],    // lows under a little top end
  ],
  neutralL: .95, floor: 0,
};
/** Solar Void: the same hues at the light theme's ink strength; loud is deep, quiet fades into the paper. */
export const CRATEMIND_LIGHT: PaletteSpec = {
  stops: [
    [0, .44, .4, 297],
    [.20, .56, .03, 297],
    [.30, .60, .10, 141],
    [.40, .64, .4, 141],
    [.525, .62, .4, 172],
    [.65, .60, .4, 205],
    [.74, .55, .4, 230],
    [.83, .50, .4, 258],
    [.92, .46, .4, 282],
  ],
  neutralL: .42, floor: 226,
};

const HUE_STEPS = 256, SAT_STEPS = 32;

function oklabToSrgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + .3963377774 * a + .2158037573 * b) ** 3;
  const m = (L - .1055613458 * a - .0638541728 * b) ** 3;
  const s = (L - .0894841775 * a - 1.2914855480 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
    -.0041960863 * l - .7034186147 * m + 1.7076147010 * s];
}
const encode = (x: number) => 255 * (x <= .0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - .055);
const inGamut = (rgb: number[]) => rgb.every(x => x >= -1e-4 && x <= 1 + 1e-4);

/** The largest chroma up to `c` that sRGB holds at this lightness and hue. */
export function fitChroma(l: number, c: number, hDeg: number): number {
  const h = hDeg * Math.PI / 180, cos = Math.cos(h), sin = Math.sin(h);
  if (inGamut(oklabToSrgb(l, c * cos, c * sin))) return c;
  let lo = 0, hi = c;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklabToSrgb(l, mid * cos, mid * sin))) lo = mid; else hi = mid;
  }
  return lo;
}

/** sRGB bytes of an OKLCH colour that is inside sRGB (see fitChroma). */
export function oklchToSrgb(l: number, c: number, hDeg: number): [number, number, number] {
  const h = hDeg * Math.PI / 180;
  return oklabToSrgb(l, c * Math.cos(h), c * Math.sin(h)).map(x => encode(Math.max(0, Math.min(1, x)))) as [number, number, number];
}

/** The OKLCH colour a fully saturated stored hue (0..1) becomes. */
export function paletteAt(spec: PaletteSpec, storedHue: number): [l: number, c: number, h: number] {
  const stops = spec.stops, first = stops[0];
  const hue = ((storedHue % 1) + 1) % 1;
  let i = 0;
  while (i < stops.length - 1 && hue >= stops[i + 1][0]) i++;
  const lo = stops[i], hi = i + 1 < stops.length ? stops[i + 1] : [1 + first[0], first[1], first[2], first[3] + 360] as const;
  // Each segment takes the short way round between its two stops' hues.
  let hiH = hi[3];
  while (hiH < lo[3] - 180) hiH += 360;
  while (hiH > lo[3] + 180) hiH -= 360;
  const t = (hue - lo[0]) / (hi[0] - lo[0]);
  return [lo[1] + (hi[1] - lo[1]) * t, lo[2] + (hi[2] - lo[2]) * t, lo[3] + (hiH - lo[3]) * t];
}

/** Full-level sRGB bytes for every (hue, saturation) step: (HUE_STEPS + 1) × (SAT_STEPS + 1) triples. */
function buildTable(spec: PaletteSpec): Float32Array {
  const table = new Float32Array((HUE_STEPS + 1) * (SAT_STEPS + 1) * 3);
  for (let hi = 0; hi <= HUE_STEPS; hi++) {
    const [l, c, h] = paletteAt(spec, hi / HUE_STEPS);
    for (let si = 0; si <= SAT_STEPS; si++) {
      // Saturation 1 is one band alone, 0.3 a broadband column. Chroma falls slowly (power 0.4) and the lightness leans
      // toward the neutral only for the most mixed columns, so mixed music keeps its colour instead of going pastel.
      const sat = si / SAT_STEPS, light = l + (spec.neutralL - l) * Math.pow(1 - sat, 2.5);
      const rgb = oklchToSrgb(light, si === 0 ? 0 : fitChroma(light, c, h) * Math.pow(sat, .4), h);
      table.set(si === 0 ? [rgb[0], rgb[0], rgb[0]] : rgb, (hi * (SAT_STEPS + 1) + si) * 3);
    }
  }
  return table;
}

/** Chroma and hue by stored hue. Cobalt passes through neutral between distant band colours. */
type BandColour = readonly [storedHue: number, chroma: number, hue: number];
const ALTERNATE_BANDS: Record<AlternatePalette, readonly BandColour[]> = {
  copper: [
    [0, .15, 36], [.20, .04, 36], [.30, .08, 154], [.40, .15, 154],
    [.525, .11, 115], [.65, .15, 82], [.74, .13, 69], [.83, .11, 56], [.92, .13, 45],
  ],
  forest: [
    [0, .13, 148], [.20, .04, 148], [.30, .10, 58], [.40, .14, 58],
    [.525, .11, 89], [.65, .16, 115], [.74, .14, 123], [.83, .12, 132], [.92, .13, 140],
  ],
  cobalt: [
    [0, .16, 256], [.15, 0, 256], [.23, 0, 150], [.30, .08, 150], [.40, .14, 150],
    [.525, .11, 108], [.65, .15, 62], [.74, .13, 67], [.83, .10, 72], [.89, 0, 72], [.94, 0, 256],
  ],
};

function alternateSpec(base: PaletteSpec, accent: AlternatePalette): PaletteSpec {
  return {
    ...base,
    stops: ALTERNATE_BANDS[accent].map(([storedHue, chroma, hue]) =>
      [storedHue, paletteAt(base, storedHue)[0], chroma, hue]),
  };
}

const PALETTES: Record<FixedWave, PaletteSpec> = {
  "cratemind-dark": CRATEMIND_DARK,
  "cratemind-light": CRATEMIND_LIGHT,
  "copper-dark": alternateSpec(CRATEMIND_DARK, "copper"),
  "copper-light": alternateSpec(CRATEMIND_LIGHT, "copper"),
  "forest-dark": alternateSpec(CRATEMIND_DARK, "forest"),
  "forest-light": alternateSpec(CRATEMIND_LIGHT, "forest"),
  "cobalt-dark": alternateSpec(CRATEMIND_DARK, "cobalt"),
  "cobalt-light": alternateSpec(CRATEMIND_LIGHT, "cobalt"),
};

// Keep only the last custom pair. Dragging a colour picker must not retain one lookup table per colour.
let custom: { id: CustomWave; spec: PaletteSpec } | undefined;
function waveSpec(id: FixedWave | CustomWave): PaletteSpec {
  if (id === custom?.id) return custom.spec;
  if (isFixedWave(id)) return PALETTES[id];
  const [, primary, secondary] = id.split("-");
  const a = accentLch(primary), b = accentLch(secondary);
  const base = isLightWavePalette(id) ? CRATEMIND_LIGHT : CRATEMIND_DARK;
  // Bass takes A, mids take B and highs keep a light neutral edge. Cross neutral before
  // changing hue, so opposite picks do not introduce a third saturated colour.
  const spec: PaletteSpec = {
    ...base,
    stops: [
      [0, Math.min(.18, a.c), a.h], [.16, 0, a.h], [.22, 0, b.h],
      [.4, Math.min(.18, b.c), b.h], [.65, 0, b.h], [.74, 0, a.h],
      [.83, Math.min(.09, a.c), a.h],
    ].map(([at, chroma, hue]) => [at, paletteAt(base, at)[0], chroma, hue]),
  };
  custom = { id, spec };
  return spec;
}

function isFixedWave(id: FixedWave | CustomWave): id is FixedWave {
  return !id.startsWith("custom-");
}

const tables = new WeakMap<PaletteSpec, Float32Array>();
function tableOf(spec: PaletteSpec): Float32Array {
  let table = tables.get(spec);
  if (!table) { table = buildTable(spec); tables.set(spec, table); }
  return table;
}

/**
 * A stored colour (bytes, fractions allowed) in the given palette: its hue picks the band colour, its saturation how far
 * from the neutral, its value (the level) how far from the floor. Grey in is grey out; nothing is brighter than the input.
 */
export function paletteColor(r: number, g: number, b: number, spec: PaletteSpec, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  const table = tableOf(spec), row = SAT_STEPS + 1, value = max / 255, floor = spec.floor * (1 - value);
  if (max <= 0) { out[0] = out[1] = out[2] = spec.floor; return out; }
  let hue = 0;
  if (delta > 1e-6) {
    hue = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    hue = ((hue / 6) % 1 + 1) % 1;
  }
  const hf = hue * HUE_STEPS, h0 = Math.floor(hf), ht = hf - h0;
  const sf = Math.min(1, delta / max) * SAT_STEPS, s0 = Math.min(SAT_STEPS - 1, Math.floor(sf)), st = sf - s0;
  const a = (h0 * row + s0) * 3, c = ((h0 + 1) * row + s0) * 3;
  for (let ch = 0; ch < 3; ch++) {
    const low = table[a + ch] + (table[a + 3 + ch] - table[a + ch]) * st;
    const high = table[c + ch] + (table[c + 3 + ch] - table[c + ch]) * st;
    out[ch] = floor + value * (low + (high - low) * ht);
  }
  return out;
}

/** Shared by the deck lanes, overviews and Library strips. The frequency colours stay the measured RGB. */
export function waveformColor(r: number, g: number, b: number, palette: WavePaletteId, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  if (palette === "frequency") { out[0] = r; out[1] = g; out[2] = b; return out; }
  return paletteColor(r, g, b, waveSpec(palette), out);
}
