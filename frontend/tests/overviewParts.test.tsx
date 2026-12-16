// The deck's seek overview in the parts' colours: the strip and coloured ticks only with «Επισήμανση μερών» on, the block
// row off and the frequency colours (exactly the old look); «Μέρη» tints the bitmap per part. Moved from
// tests/sectionStrip.test.tsx (Part O owns this file).
import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SpectralOverview, paintParts, type OverviewPart } from '../src/components/ui/SpectralOverview';
import type { DetailWaveform } from '../src/lib/detailWaveform';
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
    // Built in the bitmap effect only (never in `draw`, which only copies the bitmap to the canvas).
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

describe('the still overview (performance, 2026-12-17)', () => {
  const bytes = () => new Uint8Array(64).fill(120);
  const WAVE: DetailWaveform = { version: 2, sampleRate: 44100, hop: 512, win: 1024, frames: 64, duration: 1, digestHex: '', rms: bytes(), peak: bytes(), red: bytes(), green: bytes(), blue: bytes() };
  test('it is drawn when its bitmap is built (first, on a resize, new parts or another palette), never for the playhead', async () => {
    let draws = 0;
    const box = { width: 400, height: 26 };
    const canvas = () => ({ clearRect() {}, putImageData() {}, fillRect() {}, drawImage() { draws++; }, fillStyle: '', globalAlpha: 1, globalCompositeOperation: 'source-over' });
    class Host extends EventTarget {
      readonly nodeType = 1;
      readonly namespaceURI = 'http://www.w3.org/1999/xhtml';
      readonly style = { setProperty() {} };
      textContent = ''; width = 0; height = 0;
      constructor(readonly ownerDocument: EventTarget, readonly tagName: string) { super(); }
      setAttribute() {} removeAttribute() {} appendChild() {} insertBefore() {} removeChild() {}
      getBoundingClientRect() { return box; }
      getContext() { return this.context ??= canvas(); }
      private context?: ReturnType<typeof canvas>;
    }
    const observers = new Set<() => void>();
    const document = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null,
      documentElement: { dataset: {} }, createElement(name: string) { return new Host(document, name.toUpperCase()); } });
    const globals = {
      document, window: Object.assign(new EventTarget(), { document, devicePixelRatio: 1, HTMLIFrameElement: class {} }), IS_REACT_ACT_ENVIRONMENT: true,
      getComputedStyle: () => ({ getPropertyValue: () => '' }), // no colour read: none is cached for other tests
      ImageData: class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} },
      ResizeObserver: class { constructor(private fn: () => void) {} observe() { observers.add(this.fn); } disconnect() { observers.delete(this.fn); } },
    };
    const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
    for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    const root = createRoot(new Host(document, 'DIV') as unknown as Element);
    const drawRef = { current: null as ((progress: number) => void) | null };
    const parts: OverviewPart[] = [{ start: 0, end: 1, kind: 'main' }];
    /** How many pictures one step draws on the visible canvas. */
    const drawnBy = async (step: () => void) => { draws = 0; await act(async () => step()); return draws; };
    const show = (progress: number, shown?: OverviewPart[]) => root.render(<SpectralOverview data={WAVE} progress={progress} drawRef={drawRef} parts={shown} />);
    try {
      expect(await drawnBy(() => show(0))).toBe(1);
      // The deck's clock: its render four times a second, and whatever it calls per frame.
      expect(await drawnBy(() => show(0.4))).toBe(0);
      expect(await drawnBy(() => drawRef.current?.(0.5))).toBe(0);
      box.width = 500;
      expect(await drawnBy(() => observers.forEach(fn => fn()))).toBe(1);
      expect(await drawnBy(() => observers.forEach(fn => fn()))).toBe(0); // the same size
      expect(await drawnBy(() => show(0.4, parts))).toBe(2); // the parts' shape, then the picture
      expect(await drawnBy(() => show(0.5, [...parts]))).toBe(0); // the same parts in a new array
      expect(await drawnBy(() => show(0.5))).toBe(1);
      expect(await drawnBy(() => setPref('waveformPalette', DEFAULT_PREFS.waveformPalette === 'theme' ? 'frequency' : 'theme'))).toBe(1);
    } finally {
      await act(async () => root.unmount());
      setPref('waveformPalette', DEFAULT_PREFS.waveformPalette);
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
    expect(observers.size).toBe(0);
  });

  /** Runs the deck's real playhead effect over a fake clock and element. */
  function playhead(overview: object | null) {
    const source = readFileSync(new URL('../src/components/MiniPlayer.tsx', import.meta.url), 'utf8');
    const from = source.indexOf('  // Smooth playhead: while playing');
    const to = source.indexOf('  function hasCurrentSource(', from);
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    const code = new Bun.Transpiler({ loader: 'tsx' }).transformSync(source.slice(from, to));
    const writes: string[] = [];
    const audio = { currentTime: 0, duration: 400 };
    let frame = () => {};
    const scope = {
      playing: true, current: { id: 1 }, view: { overview }, hasCurrentSource: () => true,
      mediaRef: { current: audio }, waveDrawRef: { current: null }, deckDrawRef: { current: null },
      playheadRef: { current: { style: { set transform(value: string) { writes.push(value); } } } },
      requestAnimationFrame: (fn: () => void) => { frame = fn; return 1; }, cancelAnimationFrame() {},
      useEffect: (run: () => void) => run(),
    };
    new Function('scope', `const { ${Object.keys(scope).join(', ')} } = scope;\n${code}`)(scope);
    return { writes, at: (seconds: number) => { audio.currentTime = seconds; frame(); } };
  }

  test('the playhead moves in steps of 0.05%, and writes nothing between them', () => {
    const deck = playhead(null);
    for (let i = 0; i <= 720; i++) deck.at(100 + i / 72); // 10 s at 72 frames a second: 2.5% of the track
    expect(deck.writes).toHaveLength(51);
    expect(deck.writes[0]).toBe('translateX(25%)');
    expect(deck.writes[1]).toBe('translateX(25.05%)');
    expect(deck.writes.at(-1)).toBe('translateX(27.5%)');
  });

  test('in the whole-tracks layout the steps are 0.02%', () => {
    const deck = playhead({});
    for (let i = 0; i <= 720; i++) deck.at(100 + i / 72);
    expect(deck.writes).toHaveLength(126);
    expect(deck.writes[1]).toBe('translateX(25.02%)');
  });

  test('a seek or a scrub is written in its own frame, both ways and to the ends', () => {
    const deck = playhead(null);
    for (const seconds of [100, 300, 299, 0, 400]) deck.at(seconds);
    expect(deck.writes).toEqual(['translateX(25%)', 'translateX(75%)', 'translateX(74.75%)', 'translateX(0%)', 'translateX(100%)']);
  });
});
