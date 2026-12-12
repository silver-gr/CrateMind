// «Επισήμανση μερών»: the parts as spans, their place on a lane, the overview's strip, and the words the switch is shown
// with. The deck overview's test is in tests/overviewParts.test.tsx, the lane's wiring in tests/laneParts.test.ts.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { sectionBands, timeColumn } from '../src/lib/deckScroll';
import { MIX_POINT_SECTION, SECTION_COLOR, SECTION_COLOURS_HELP, SECTION_COLOURS_LABEL, SECTION_COLOURS_SHORT, sectionSpans } from '../src/lib/sectionSpans';
import { sectionMarks, sectionNames, structureDuration, type StructureSection } from '../src/lib/trackStructure';
import { SectionStripView } from '../src/components/StructureMarkers';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

// 150 BPM: a bar is 1.6 s. Intro 16 bars (from 0.2 s), build-up 8, main 32, break 16, main 32, closing 16.
const BAR = 1.6;
const sec = (startBar: number, bars: number, bass: boolean, kind?: string): StructureSection =>
  ({ start_s: startBar * BAR, beats: bars * 4, bass, level: bass ? 0.8 : 0.3, ...(kind ? { kind } : {}) });
const sections: StructureSection[] = [
  { ...sec(0, 16, false), start_s: 0.2 }, sec(16, 8, true, 'buildup'), sec(24, 32, true), sec(56, 16, false), sec(72, 32, true), sec(104, 16, false),
];
const DURATION = 120 * BAR;

describe('the parts as spans', () => {
  test('one span per part, covering the track once from 0 to the duration', () => {
    const spans = sectionSpans(sections, DURATION);
    expect(spans.length).toBe(sections.length);
    expect(spans.length).toBe(sectionMarks(sections).length);
    expect(spans[0].start_s).toBe(0);
    for (let i = 1; i < spans.length; i++) expect(spans[i].start_s).toBe(spans[i - 1].end_s);
    expect(spans[spans.length - 1].end_s).toBe(DURATION);
    expect(spans.map(s => s.kind)).toEqual(["intro", "buildup", "drop", "break", "drop", "outro"]);
    expect(spans.map(s => s.name)).toEqual(sectionNames(sections));
    expect(spans.map(s => s.bass)).toEqual(sections.map(s => s.bass));
  });
  test('a duration shorter than the last start gives no negative width; an unknown duration falls back to the structure', () => {
    for (const s of sectionSpans(sections, 80 * BAR)) expect(s.end_s).toBeGreaterThanOrEqual(s.start_s);
    for (const bad of [0, NaN]) expect(sectionSpans(sections, bad).at(-1)!.end_s).toBe(structureDuration(sections));
    expect(sectionSpans([], DURATION)).toEqual([]);
  });
});

describe('the spans on a lane', () => {
  const spans = sectionSpans(sections, DURATION);
  test('edges are the columns of their times, neighbours abut, clipped to the lane, off-lane spans left out', () => {
    const position = 40 * BAR, cx = 853, px = 2 * 30, width = 2560;
    const bands = sectionBands(spans, position, cx, px, width);
    expect(bands.length).toBeGreaterThan(1);
    expect(bands.length).toBeLessThan(spans.length);
    for (const b of bands) {
      const s = spans[b.index];
      expect(b.x).toBe(Math.max(0, timeColumn(s.start_s, position, cx, px)));
      expect(b.x + b.w).toBe(Math.min(width, timeColumn(s.end_s, position, cx, px)));
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(width);
    }
    for (let i = 1; i < bands.length; i++) expect(bands[i - 1].x + bands[i - 1].w).toBe(bands[i].x);
    expect(sectionBands(spans, position, cx, NaN, width)).toEqual([]);
  });
});

describe('the colours', () => {
  test('six role colours, with shared neutral edges and groove, each defined in both themes', () => {
    const values = Object.values(SECTION_COLOR);
    expect(new Set(values).size).toBe(6);
    expect(SECTION_COLOR.intro).toBe(SECTION_COLOR.outro);
    expect(SECTION_COLOR.main).toBe(SECTION_COLOR.groove);
    expect(SECTION_COLOR.drop).not.toBe(SECTION_COLOR.groove);
    const css = read('../src/index.css');
    for (const v of values) {
      const name = /^var\((--cm-[\w-]+)\)$/.exec(v)?.[1];
      expect(name).toBeDefined();
      expect(name).toMatch(/^--cm-part-/);
      expect(css.split(`${name}:`).length - 1).toBeGreaterThanOrEqual(2);
    }
    expect(Object.keys(MIX_POINT_SECTION).sort()).toEqual(['break', 'build-up', 'first-bass', 'last-out', 'return']);
  });
});

describe('the overview strip', () => {
  const spans = sectionSpans(sections, DURATION);
  test('one block per part, widths summing to the whole, half height without bass, faint when unsure', () => {
    const html = renderToStaticMarkup(<SectionStripView spans={spans} duration={DURATION} unsure={false} />);
    expect(html.split('data-section-kind=').length - 1).toBe(spans.length);
    const widths = [...html.matchAll(/width:([\d.e+-]+)%/g)].map(m => Number(m[1]));
    expect(widths.length).toBe(spans.length);
    expect(Math.abs(widths.reduce((a, b) => a + b, 0) - 100)).toBeLessThanOrEqual(0.01);
    const heights = [...html.matchAll(/height:(100|50)%/g)].map(m => m[1]);
    expect(heights).toEqual(spans.map(s => s.bass ? '100' : '50'));
    expect(html).toContain('pointer-events-none');
    expect(html).not.toContain('opacity-45');
    expect(renderToStaticMarkup(<SectionStripView spans={spans} duration={DURATION} unsure />)).toContain('opacity-45');
  });
});

describe('the wiring', () => {
  test('the popover and Settings bind the same switch with the same words', () => {
    const settings = read('../src/components/WaveformStructureSettings.tsx');
    for (const word of ['SECTION_COLOURS_LABEL', 'SECTION_COLOURS_HELP', '"waveformSections"']) expect(settings).toContain(word);
    const popover = read('../src/components/WaveViewMenu.tsx');
    for (const word of ['SECTION_COLOURS_LABEL', 'SECTION_COLOURS_SHORT', '"waveformSections"']) expect(popover).toContain(word);
    expect(read('../src/lib/sectionSpans.ts')).toContain('Επισήμανση μερών');
    expect(SECTION_COLOURS_LABEL).toBe('Επισήμανση μερών');
    expect(SECTION_COLOURS_HELP.length).toBeGreaterThan(0);
    expect(SECTION_COLOURS_SHORT.length).toBeGreaterThan(0);
    const mark = read('../src/lib/trackStructure.ts').split('\n').find(line => line.startsWith('export type SectionMark '))!;
    expect(mark).not.toContain('kind');
  });
});
