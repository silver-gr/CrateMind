import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { renderDensityTileRGBA, tileKey, tileKeyPrefix } from '../src/lib/deckScroll';
import { renderOverviewRGBA } from '../src/lib/overviewWaveform';
import { renderStripRGBA } from '../src/lib/waveStrip';
import { CRATEMIND_DARK, CRATEMIND_LIGHT, fitChroma, oklchToSrgb, paletteAt, paletteColor, waveformColor, wavePaletteId, type WavePaletteId } from '../src/lib/wavePalette';
import type { DetailWaveform } from '../src/lib/detailWaveform';

/** OKLab of sRGB bytes, written here on its own so the module's conversion is checked against a second one. */
function oklab([r, g, b]: number[]): [number, number, number] {
  const lin = (x: number) => { x /= 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const l = Math.cbrt(.4122214708 * R + .5363325363 * G + .0514459929 * B);
  const m = Math.cbrt(.2119034982 * R + .6806995451 * G + .1073969566 * B);
  const s = Math.cbrt(.0883024619 * R + .2817188376 * G + .6299787005 * B);
  return [.2104542553 * l + .7936177850 * m - .0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .8086757660 * s];
}
const hueOf = (rgb: number[]) => { const [, a, b] = oklab(rgb); return (Math.atan2(b, a) * 180 / Math.PI + 360) % 360; };
const distance = (x: number[], y: number[]) => { const a = oklab(x), b = oklab(y); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };
const hueGap = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

// The stored (djay model) colours of the three bands and of the two common mixes, at full level and saturation.
const LOW = [255, 0, 0], MID = [0, 255, 102], HIGH = [0, 40, 255], KICK_AND_HATS = [255, 0, 255], LOW_MID = [255, 255, 0];
const IDS: WavePaletteId[] = ['frequency', 'cratemind-dark', 'cratemind-light'];
const ALTERNATE_BANDS = { copper: [36, 154, 82], forest: [148, 58, 115], cobalt: [256, 150, 62] } as const;
const ALTERNATE_PALETTES = ['copper', 'forest', 'cobalt'] as const;
const THEMES = ['dark', 'light'] as const;

describe('palette ids', () => {
  test('editing either custom colour repaints cached waves and leaves frequency RGB alone', () => {
    const pairs = ['custom-#F59A46-#B8E650', 'custom-#00AAFF-#B8E650', 'custom-#00AAFF-#CC2222'] as const;
    for (const theme of THEMES) {
      const ids = pairs.map(pair => wavePaletteId('theme', theme, pair));
      expect(new Set(ids.map(id => tileKey(1, 'same', id, 100, 40, 2, 0))).size).toBe(3);
      const low = (id: WavePaletteId) => waveformColor(255, 0, 0, id);
      const mid = (id: WavePaletteId) => waveformColor(0, 255, 102, id);
      const first = low(ids[0]);
      expect(low(ids[1])).not.toEqual(first);
      expect(mid(ids[1])).not.toEqual(mid(ids[2]));
      expect(distance(mid(ids[1]), waveformColor(0, 40, 255, ids[1]))).toBeGreaterThan(.1);
      expect(low(ids[0])).toEqual(first);
      for (const pair of pairs) expect(wavePaletteId('frequency', theme, pair)).toBe('frequency');
    }
  });
  test('the pref and the app theme give three different ids; the frequency colours ignore the theme', () => {
    expect(wavePaletteId('theme', 'dark')).toBe('cratemind-dark');
    expect(wavePaletteId('theme', 'light')).toBe('cratemind-light');
    expect(wavePaletteId('frequency', 'dark')).toBe('frequency');
    expect(wavePaletteId('frequency', 'light')).toBe('frequency');
  });
  test('a lane tile key carries the palette id, so no two palettes share a tile', () => {
    const allIds = [...IDS, ...ALTERNATE_PALETTES.flatMap(accent => THEMES.map(theme => wavePaletteId('theme', theme, accent)))];
    const keys = allIds.map(id => tileKey(7, 'abc', id, 256, 200, 2, 3));
    expect(new Set(keys).size).toBe(9);
    for (const [i, id] of allIds.entries()) {
      expect(keys[i].startsWith(tileKeyPrefix(7, 'abc', id))).toBe(true);
      for (const other of allIds) if (other !== id) expect(keys[i].startsWith(tileKeyPrefix(7, 'abc', other))).toBe(false);
    }
  });
});

describe('frequency colours', () => {
  test('ignore the app palette in either appearance', () => {
    for (const accent of ALTERNATE_PALETTES) for (const theme of THEMES) {
      expect(wavePaletteId('frequency', theme, accent)).toBe('frequency');
    }
  });
  test('stay the measured RGB', () => {
    for (const rgb of [[0, 0, 0], [51, 51, 51], [120, 80, 65], [35, 60, 100], LOW, HIGH]) expect(waveformColor(rgb[0], rgb[1], rgb[2], 'frequency')).toEqual(rgb as [number, number, number]);
  });
});

describe("CrateMind's colours", () => {
  test('each alternative maps lows, mids and highs to its own colours in both appearances', () => {
    for (const accent of ALTERNATE_PALETTES) for (const theme of THEMES) {
      const id = wavePaletteId('theme', theme, accent);
      for (const [index, [r, g, b]] of [LOW, MID, HIGH].entries()) {
        expect(hueGap(hueOf(waveformColor(r, g, b, id)), ALTERNATE_BANDS[accent][index])).toBeLessThan(12);
      }
      const floor = theme === 'light' ? CRATEMIND_LIGHT.floor : CRATEMIND_DARK.floor;
      expect(waveformColor(0, 0, 0, id)).toEqual([floor, floor, floor]);
    }
  });
  test('conversion: an OKLCH colour inside sRGB comes back as itself', () => {
    for (const [l, c, h] of [[.7, .1, 30], [.64, .2, 298], [.87, .15, 124], [.5, .05, 200]]) {
      const [L, a, b] = oklab(oklchToSrgb(l, fitChroma(l, c, h), h));
      expect(L).toBeCloseTo(l, 2);
      expect(Math.hypot(a, b)).toBeCloseTo(fitChroma(l, c, h), 2);
    }
    expect(fitChroma(.64, .4, 298)).toBeLessThan(.4);   // lowered to fit
    expect(fitChroma(.64, .05, 298)).toBe(.05);
  });
  test('each band has its own hue: violet lows, neon green mids, cyan highs, blue where kick and hats meet', () => {
    for (const id of ['cratemind-dark', 'cratemind-light'] as const) {
      const hue = (rgb: number[]) => hueOf(waveformColor(rgb[0], rgb[1], rgb[2], id));
      expect(hueGap(hue(LOW), 298)).toBeLessThan(12);
      expect(hueGap(hue(MID), 141)).toBeLessThan(12);
      expect(hueGap(hue(HIGH), 202)).toBeLessThan(14);
      expect(hueGap(hue(KICK_AND_HATS), 258)).toBeLessThan(14);
      const bands = [LOW, MID, HIGH, KICK_AND_HATS, LOW_MID].map(rgb => waveformColor(rgb[0], rgb[1], rgb[2], id));
      for (let i = 0; i < bands.length; i++) for (let j = i + 1; j < bands.length; j++) expect(distance(bands[i], bands[j])).toBeGreaterThan(.12);
    }
  });
  test('differ clearly from the frequency colours on the low end and the top; the mids are green in both', () => {
    // The first theme map moved real music's colours by about 0.04 (OKLab) and 7° of hue: the two settings looked the same.
    // Real music sits between the stored lows, highs and their mix (red, blue, magenta there): those must move far.
    const stored = (hue: number) => { const h6 = (hue % 1) * 6, x = 255 * (1 - Math.abs(h6 % 2 - 1));
      return h6 < 1 ? [255, x, 0] : h6 < 2 ? [x, 255, 0] : h6 < 3 ? [0, 255, x] : h6 < 4 ? [0, x, 255] : h6 < 5 ? [x, 0, 255] : [255, 0, x]; };
    for (const id of ['cratemind-dark', 'cratemind-light'] as const) {
      let near = 0;
      for (let i = 0; i < 400; i++) {
        const from = stored(i / 400), ours = waveformColor(from[0], from[1], from[2], id);
        if (hueGap(hueOf(from), hueOf(ours)) < 25) near++;
      }
      expect(near / 400).toBeLessThan(.3);
      // The band centres but the mids: lows, highs, and kick with hats.
      for (const hue of [0, .02, .65, .7, .83, .97]) {
        const from = stored(hue), ours = waveformColor(from[0], from[1], from[2], id);
        expect(hueGap(hueOf(from), hueOf(ours))).toBeGreaterThan(35);
        expect(distance(from, ours)).toBeGreaterThan(.1);
      }
    }
  });
  test("the bands are the app's own accents: the lows its violet, the highs its cyan (index.css)", () => {
    // The owner's rule of 2026-11-28: the waveform uses the theme's colours, even where the playhead shares one.
    const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
    const accent = (name: string) => Number(css.match(new RegExp(`--cm-${name}: oklch\\([\\d.]+ [\\d.]+ ([\\d.]+)\\)`))![1]);
    const hue = (rgb: number[]) => hueOf(waveformColor(rgb[0], rgb[1], rgb[2], 'cratemind-dark'));
    expect(hueGap(hue(LOW), accent('violet'))).toBeLessThan(12);
    expect(hueGap(hue(HIGH), accent('cyan'))).toBeLessThan(12);
    for (const rgb of [LOW, MID, HIGH, KICK_AND_HATS]) { const h = hue(rgb); expect(h > 120 && h < 310).toBe(true); }   // green to violet: no red, amber or rose
  });
  test('the map is continuous round the hue circle and every stop fits sRGB', () => {
    for (const spec of [CRATEMIND_DARK, CRATEMIND_LIGHT]) {
      let previous = paletteColor(255, 0, 0, spec).slice();
      for (let i = 1; i <= 720; i++) {
        const h6 = (i / 720) * 6 % 6, x = 255 * (1 - Math.abs(h6 % 2 - 1));
        const rgb = h6 < 1 ? [255, x, 0] : h6 < 2 ? [x, 255, 0] : h6 < 3 ? [0, 255, x] : h6 < 4 ? [0, x, 255] : h6 < 5 ? [x, 0, 255] : [255, 0, x];
        const colour = paletteColor(rgb[0], rgb[1], rgb[2], spec);
        expect(colour.every(v => v >= 0 && v <= 255)).toBe(true);
        expect(distance(previous, colour)).toBeLessThan(.04);
        previous = colour.slice();
      }
      expect(paletteAt(spec, 0)).toEqual(paletteAt(spec, 1));
    }
  });
  test('grey stays grey, silence is the floor, and a quieter column is nearer the floor', () => {
    for (const grey of [51, 128, 255]) {
      const dark = waveformColor(grey, grey, grey, 'cratemind-dark'), light = waveformColor(grey, grey, grey, 'cratemind-light');
      expect(Math.max(...dark) - Math.min(...dark)).toBeLessThan(1e-6);
      expect(Math.max(...light) - Math.min(...light)).toBeLessThan(1e-6);
    }
    expect(waveformColor(0, 0, 0, 'cratemind-dark')).toEqual([0, 0, 0]);
    expect(waveformColor(0, 0, 0, 'cratemind-light')).toEqual([CRATEMIND_LIGHT.floor, CRATEMIND_LIGHT.floor, CRATEMIND_LIGHT.floor]);
    const lightness = (rgb: number[], id: WavePaletteId) => oklab(waveformColor(rgb[0], rgb[1], rgb[2], id))[0];
    // Dark screen: louder is lighter. Light screen: louder is deeper, quiet fades into the paper.
    expect(lightness([255, 0, 0], 'cratemind-dark')).toBeGreaterThan(lightness([100, 0, 0], 'cratemind-dark'));
    expect(lightness([255, 0, 0], 'cratemind-light')).toBeLessThan(lightness([100, 0, 0], 'cratemind-light'));
  });
  test('a broadband column keeps its hue but loses chroma', () => {
    const pure = oklab(waveformColor(255, 0, 0, 'cratemind-dark')), mixed = oklab(waveformColor(255, 150, 150, 'cratemind-dark'));
    expect(Math.hypot(mixed[1], mixed[2])).toBeLessThan(Math.hypot(pure[1], pure[2]));
    expect(Math.hypot(mixed[1], mixed[2])).toBeGreaterThan(.05);
    expect(hueGap(hueOf(waveformColor(255, 150, 150, 'cratemind-dark')), hueOf(waveformColor(255, 0, 0, 'cratemind-dark')))).toBeLessThan(10);
  });
  test('the out buffer is reused, so a tile allocates no array per column', () => {
    const out: [number, number, number] = [0, 0, 0];
    for (const id of IDS) expect(waveformColor(10, 200, 30, id, out)).toBe(out);
  });
});

describe('the three renderers draw each palette differently from the same detail waveform', () => {
  const frames = 4000;
  const detail: DetailWaveform = { sampleRate: 44100, hop: 40, win: 40, frames, duration: frames * 40 / 44100, digestHex: 'd',
    rms: new Uint8Array(frames).fill(150), peak: new Uint8Array(frames).fill(220),
    red: new Uint8Array(frames).fill(255), green: new Uint8Array(frames).fill(20), blue: new Uint8Array(frames).fill(40) } as DetailWaveform;
  test('lane tiles', () => {
    const tile = { width: 8, height: 4, startSeconds: 0, pixelsPerSecond: 64, dpr: 1, alpha: new Uint8Array(32).fill(200) };
    const [f, d, l] = IDS.map(id => Array.from(renderDensityTileRGBA(detail, tile as never, id).slice(0, 4)));
    expect(f).toEqual([255, 20, 40, 200]);
    expect(distance(f, d)).toBeGreaterThan(.1); expect(distance(f, l)).toBeGreaterThan(.1); expect(distance(d, l)).toBeGreaterThan(.1);
    expect(d[3]).toBe(200); expect(l[3]).toBe(200);
  });
  test('changing the app palette recolours tiles, overviews and library strips without changing their shapes', () => {
    const tile = { width: 8, height: 4, startSeconds: 0, pixelsPerSecond: 64, dpr: 1, alpha: new Uint8Array(32).fill(200) };
    const strip = { duration: 1, level: new Uint8Array([0, 160, 255]), colour: new Uint8Array([0, 7, 7]) };
    const renderers = [
      (id: WavePaletteId) => renderDensityTileRGBA(detail, tile as never, id),
      (id: WavePaletteId) => renderOverviewRGBA(detail, 40, 40, id),
      (id: WavePaletteId) => renderStripRGBA(strip, 6, 8, id),
    ];
    for (const render of renderers) for (const theme of THEMES) {
      const original = render(wavePaletteId('theme', theme));
      for (const accent of ALTERNATE_PALETTES) {
        const rendered = render(wavePaletteId('theme', theme, accent));
        expect(rendered).not.toEqual(original);
        expect(rendered.filter((_, offset) => offset % 4 === 3)).toEqual(original.filter((_, offset) => offset % 4 === 3));
      }
    }
  });
  test('overviews', () => {
    const centre = (id: WavePaletteId) => { const px = renderOverviewRGBA(detail, 40, 40, id), i = (19 * 40 + 20) * 4; return [px[i], px[i + 1], px[i + 2]]; };
    const [f, d, l] = IDS.map(centre);
    expect(distance(f, d)).toBeGreaterThan(.08); expect(distance(f, l)).toBeGreaterThan(.08); expect(distance(d, l)).toBeGreaterThan(.08);
  });
});
