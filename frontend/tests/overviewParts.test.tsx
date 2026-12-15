// The deck's seek overview in the parts' colours: the strip and coloured ticks only with «Επισήμανση μερών» on, the block
// row off and the frequency colours (exactly the old look); «Μέρη» tints the bitmap per part. Moved from
// tests/sectionStrip.test.tsx (Part O owns this file).
import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { paintParts, type OverviewPart } from '../src/components/ui/SpectralOverview';
import { SECTION_STRIP_UNSURE_ALPHA } from '../src/lib/deckScroll';
import { renderToString } from 'react-dom/server';
import type { StructureSection, TrackStructure } from '../src/lib/trackStructure';
import { DeckOverview } from '../src/components/DeckHeader';
import { TooltipProvider } from '../src/components/ui/tooltip';
import { api } from '../src/lib/api';
import { DEFAULT_PREFS, setPref } from '../src/lib/prefs';
import { forgetStructures, peekTrackStructure } from '../src/lib/trackStructureStore';
import type { Track } from '../src/lib/types';

// 150 BPM: a bar is 1.6 s. Intro 16 bars (from 0.2 s), build-up 8, main 32, break 16, main 32, closing 16.
const BAR = 1.6;
const sec = (startBar: number, bars: number, bass: boolean, kind?: string): StructureSection =>
  ({ start_s: startBar * BAR, beats: bars * 4, bass, level: bass ? 0.8 : 0.3, ...(kind ? { kind } : {}) });
const sections: StructureSection[] = [
  { ...sec(0, 16, false), start_s: 0.2 }, sec(16, 8, true, 'buildup'), sec(24, 32, true), sec(56, 16, false), sec(72, 32, true), sec(104, 16, false),
];
const DURATION = 120 * BAR;

describe('the deck overview with the switch on and off', () => {
  const ID = 9301;
  const track: Track = { id: ID, absolute_path: '/synthetic/parts.wav', file_name: 'parts.wav', extension: 'wav', title: 'Μέρη', missing: false, play_count: 0 };
  const structure: TrackStructure = { track_id: ID, version: 4, quality: 0.9, sections, anchors: [16 * BAR, 72 * BAR], phrases: [] };
  const original = api.getTrackStructure;
  afterEach(() => {
    (api as { getTrackStructure: typeof api.getTrackStructure }).getTrackStructure = original;
    forgetStructures([ID]);
    setPref('waveformSections', DEFAULT_PREFS.waveformSections);
    setPref('overviewBlocks', DEFAULT_PREFS.overviewBlocks);
    setPref('overviewColor', DEFAULT_PREFS.overviewColor);
  });
  const overview = () => renderToString(<TooltipProvider><DeckOverview deck="A" track={track} time={10} duration={DURATION} progress={0.05}
    drawRef={{ current: null }} playheadRef={{ current: null }} canSeek onSeek={() => {}} /></TooltipProvider>);
  const firstTick = (html: string) => {
    const at = html.lastIndexOf('<button', html.indexOf('data-structure-marker'));
    if (html.indexOf('data-structure-marker') < 0 || at < 0) throw new Error('no tick rendered: the structure store was not seeded');
    return html.slice(at, html.indexOf('</button>', at) + '</button>'.length);
  };

  const seed = async () => {
    (api as { getTrackStructure: typeof api.getTrackStructure }).getTrackStructure = async (id: number) => ({ ...structure, track_id: id });
    peekTrackStructure(ID);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(peekTrackStructure(ID)).toBeTruthy();
  };
  const plainTicks = (html: string) => {
    expect(html).not.toContain('data-section-strip');
    expect(html).not.toContain('--tick');
    const plain = firstTick(html);
    expect(plain).toContain('bottom-0');
    expect(plain).toContain('h-3.5');
    expect(plain).toMatch(/bg-cm-text\/(80|35)/);
  };

  test('the old look (strip and coloured ticks) only with the switch on, the block row off and the frequency colours', async () => {
    expect(DEFAULT_PREFS.waveformSections).toBe(true);
    await seed();
    setPref('overviewBlocks', false);
    setPref('overviewColor', 'frequency');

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
    plainTicks(overview());
  });

  test('by default (the block row on, «Μέρη»), and with either one alone, the ticks are plain on the bottom edge', async () => {
    await seed();
    setPref('waveformSections', true);
    expect(DEFAULT_PREFS.overviewBlocks).toBe(true);
    expect(DEFAULT_PREFS.overviewColor).toBe('sections');
    plainTicks(overview());
    setPref('overviewBlocks', false);
    plainTicks(overview());                       // «Μέρη» colours the overview itself
    setPref('overviewBlocks', true);
    setPref('overviewColor', 'frequency');
    plainTicks(overview());                       // the block row shows the parts
    // A stored value that is no choice reads as «Μέρη».
    setPref('overviewBlocks', false);
    setPref('overviewColor', 'other' as 'sections');
    plainTicks(overview());
  });

  test('the parts are mapped once per structure, grid, duration and colour choice, and the bitmap rebuilds on their content', () => {
    const header = readFileSync(new URL('../src/components/DeckHeader.tsx', import.meta.url), 'utf8');
    expect(header).toMatch(/const parts = useMemo\([\s\S]*?partSpans\(pb, seekDuration\)[\s\S]*?sectionSpans\(structure\.sections, seekDuration\)[\s\S]*?\}, \[structure, grid, seekDuration, colour\]\);/);
    expect(header).toContain('useDeckStructure(track.id)');
    expect(header).toContain('const colour = colourPref === "frequency" ? "frequency" : "sections";');
    expect(header).toContain('const strip = Boolean(sectionsOn) && !blocksOn && colour === "frequency";');
    const spectral = readFileSync(new URL('../src/components/ui/SpectralOverview.tsx', import.meta.url), 'utf8');
    // Built in the bitmap effect only (never in `draw`, which runs per frame while the deck plays).
    expect(spectral).toContain('}, [data, palette, draw, partsKey, unsure, theme, accent]);');
    expect(spectral.slice(spectral.indexOf('const draw = useCallback'), spectral.indexOf('useEffect(() => {'))).not.toContain('paintParts');
  });
});

describe('the parts painted on the overview bitmap', () => {
  type Op = [string, ...unknown[]];
  const fake = (supportsOklch = true) => {
    const ops: Op[] = [];
    let fill = '#000000';
    const context = {
      globalAlpha: 1, globalCompositeOperation: 'source-over' as GlobalCompositeOperation,
      get fillStyle() { return fill; },
      set fillStyle(value: string) { fill = value === '#000' ? '#000000' : supportsOklch || !value.startsWith('oklch') ? value : fill; },
      fillRect(...args: unknown[]) { ops.push(['fillRect', context.globalCompositeOperation, context.globalAlpha, fill, ...args]); },
      drawImage(...args: unknown[]) { ops.push(['drawImage', context.globalCompositeOperation, context.globalAlpha, ...args]); },
    };
    return { context, ops };
  };
  const parts: OverviewPart[] = [{ start: 0, end: 0.25, kind: 'intro' }, { start: 0.25, end: 0.75, kind: 'main' }, { start: 0.75, end: 1, kind: 'break' }];
  const colour = (kind: string) => `oklch(0.7 0.2 ${kind.length * 10})`;
  const plain = { plain: true } as unknown as CanvasImageSource;

  test('one `color` fill per part over its columns, then the uncoloured copy under `destination-in`, then back to source-over', () => {
    const { context, ops } = fake();
    paintParts(context as never, plain, parts, 400, 26, colour as never, false);
    expect(ops).toEqual([
      ['fillRect', 'color', 1, colour('intro'), 0, 0, 100, 26],
      ['fillRect', 'color', 1, colour('main'), 100, 0, 200, 26],
      ['fillRect', 'color', 1, colour('break'), 300, 0, 100, 26],
      ['drawImage', 'destination-in', 1, plain, 0, 0],
    ]);
    expect(context.globalCompositeOperation).toBe('source-over');
    expect(context.globalAlpha).toBe(1);
  });

  test('unsure: the tint at the strip\'s faint alpha; the shape is given back at full alpha', () => {
    const { context, ops } = fake();
    paintParts(context as never, plain, parts, 400, 26, colour as never, true);
    expect(ops.filter(op => op[0] === 'fillRect').every(op => op[2] === SECTION_STRIP_UNSURE_ALPHA)).toBe(true);
    expect(ops[ops.length - 1]).toEqual(['drawImage', 'destination-in', 1, plain, 0, 0]);
  });

  test('an engine that cannot read the colour leaves that part in its frequency colours, never black', () => {
    const { context, ops } = fake(false);
    paintParts(context as never, plain, parts, 400, 26, colour as never, false);
    expect(ops.filter(op => op[0] === 'fillRect')).toEqual([]);
    expect(ops).toEqual([['drawImage', 'destination-in', 1, plain, 0, 0]]);
  });

  test('a part narrower than a column is skipped', () => {
    const { context, ops } = fake();
    paintParts(context as never, plain, [{ start: 0.5, end: 0.5001, kind: 'main' }], 400, 26, colour as never, false);
    expect(ops.filter(op => op[0] === 'fillRect')).toEqual([]);
  });
});
