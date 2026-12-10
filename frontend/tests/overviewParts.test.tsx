// The deck's seek overview in the parts' colours: the strip and coloured ticks, and the switch off leaving the overview as
// it was. Moved from tests/sectionStrip.test.tsx (Part O owns this file).
import { afterEach, describe, expect, test } from 'bun:test';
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
