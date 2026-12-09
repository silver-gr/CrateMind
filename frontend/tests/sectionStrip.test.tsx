// «Χρώματα στα μέρη του track»: the parts as spans, their place on a lane, the overview's strip and coloured ticks,
// and that the switch off leaves the overview as it was.
import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { sectionBands, timeColumn } from '../src/lib/deckScroll';
import { MIX_POINT_SECTION, SECTION_COLOR, SECTION_COLOURS_HELP, SECTION_COLOURS_LABEL, sectionSpans } from '../src/lib/sectionSpans';
import { sectionKinds, sectionMarks, sectionNames, structureDuration, type StructureSection, type TrackStructure } from '../src/lib/trackStructure';
import { SectionStripView } from '../src/components/StructureMarkers';
import { DeckOverview } from '../src/components/DeckHeader';
import { TooltipProvider } from '../src/components/ui/tooltip';
import { api } from '../src/lib/api';
import { DEFAULT_PREFS, setPref } from '../src/lib/prefs';
import { forgetStructures, peekTrackStructure } from '../src/lib/trackStructureStore';
import type { Track } from '../src/lib/types';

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
    expect(spans.map(s => s.kind)).toEqual(sectionKinds(sections));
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
  test('five distinct theme tokens, never cyan or rose, each defined in both themes', () => {
    const values = Object.values(SECTION_COLOR);
    expect(new Set(values).size).toBe(5);
    const css = read('../src/index.css');
    for (const v of values) {
      const name = /^var\((--cm-[\w-]+)\)$/.exec(v)?.[1];
      expect(name).toBeDefined();
      expect(name).not.toMatch(/cyan|rose/);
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

describe('the deck overview with the switch on and off', () => {
  const ID = 9301;
  const track: Track = { id: ID, absolute_path: '/synthetic/parts.wav', file_name: 'parts.wav', extension: 'wav', title: 'Μέρη', missing: false, play_count: 0 };
  const structure: TrackStructure = { track_id: ID, version: 4, quality: 0.9, sections, anchors: [16 * BAR, 72 * BAR], phrases: [] };
  const original = api.getTrackStructure;
  afterEach(() => {
    (api as { getTrackStructure: typeof api.getTrackStructure }).getTrackStructure = original;
    forgetStructures([ID]);
    setPref('waveformSections', DEFAULT_PREFS.waveformSections);
  });
  const overview = () => renderToString(<TooltipProvider><DeckOverview deck="A" track={track} time={10} duration={DURATION} progress={0.05}
    drawRef={{ current: null }} playheadRef={{ current: null }} canSeek onSeek={() => {}} /></TooltipProvider>);
  const firstTick = (html: string) => {
    const at = html.lastIndexOf('<button', html.indexOf('data-structure-marker'));
    if (html.indexOf('data-structure-marker') < 0 || at < 0) throw new Error('no tick rendered: the structure store was not seeded');
    return html.slice(at, html.indexOf('</button>', at) + '</button>'.length);
  };

  test('on by default: the strip and ticks in the colour of their part; off: the overview as before', async () => {
    expect(DEFAULT_PREFS.waveformSections).toBe(true);
    (api as { getTrackStructure: typeof api.getTrackStructure }).getTrackStructure = async (id: number) => ({ ...structure, track_id: id });
    peekTrackStructure(ID);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(peekTrackStructure(ID)).toBeTruthy();

    setPref('waveformSections', true);
    const on = overview();
    expect(on).toContain('data-section-strip');
    const tick = firstTick(on);
    expect(tick).toContain('bottom-1');
    expect(tick).toContain('h-2.5');
    expect(tick).toContain('bg-[var(--tick)]');
    expect(tick).toMatch(/--tick:var\(--cm-[\w-]+\)/);
    expect(tick).not.toContain('background-color');
    expect(tick).toContain('group-hover/mark:bg-cm-text');

    setPref('waveformSections', false);
    const off = overview();
    expect(off).not.toContain('data-section-strip');
    expect(off).not.toContain('--tick');
    const plain = firstTick(off);
    expect(plain).toContain('bottom-0');
    expect(plain).toContain('h-3.5');
    expect(plain).toMatch(/bg-cm-text\/(80|35)/);
  });
});

describe('the wiring', () => {
  const src = read('../src/components/DeckScrollWaveform.tsx');
  test('the lane draws the strip per frame, between the loop fill and the grid, never in a tile', () => {
    const strip = src.indexOf('if (L.spans.length)');
    expect(strip).toBeGreaterThan(src.indexOf('ctx.globalAlpha = LOOP_BAND_FILL;'));
    expect(strip).toBeLessThan(src.indexOf('if (L.grid) drawBeats('));
    expect(src).toContain('const barW = L.spans.length === L.marks.length ? Math.round(3 * dpr) : 0;');
    expect(src).toContain('barW + ctx.measureText(mark.text).width + 2 * pad');
    const body = src.slice(src.indexOf('function drawTiles('), src.indexOf('function drawBeats('));
    expect(body).not.toMatch(/sectionBands|SECTION_|\.spans/);
    const keyLine = read('../src/lib/deckScroll.ts').split('\n').find(line => line.startsWith('export const tileKey'))!;
    expect(keyLine).not.toMatch(/section|span/i);
    expect(src.split('requestAnimationFrame(').length - 1).toBe(1);
    expect(src).toContain('usePref("waveformSections")');
  });
  test('the popover and Settings bind the same switch with the same words', () => {
    for (const file of ['../src/components/WaveViewMenu.tsx', '../src/pages/Settings.tsx']) {
      const text = read(file);
      for (const word of ['SECTION_COLOURS_LABEL', 'SECTION_COLOURS_HELP', '"waveformSections"']) expect(text).toContain(word);
    }
    expect(read('../src/lib/sectionSpans.ts')).toContain('Χρώματα στα μέρη του track');
    expect(SECTION_COLOURS_LABEL).toBe('Χρώματα στα μέρη του track');
    expect(SECTION_COLOURS_HELP.length).toBeGreaterThan(0);
    const mark = read('../src/lib/trackStructure.ts').split('\n').find(line => line.startsWith('export type SectionMark '))!;
    expect(mark).not.toContain('kind');
  });
});
