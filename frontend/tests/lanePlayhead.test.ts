// «Θέση playhead»: where the playhead stands on the two big lanes (centre, 1/3, 1/4), and that the centre draws as before.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { barLabelVisible, isOnBeat, lanePointTime, loopBand, playheadShare, tilesNeeded, timeColumn } from '../src/lib/deckScroll';
import { DEFAULT_PREFS } from '../src/lib/prefs';
import type { BeatGrid } from '../src/lib/beatGrid';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the playhead share', () => {
  test('centre by default; third and quarter; anything else stored is the centre', () => {
    expect(DEFAULT_PREFS.waveformPlayhead).toBe('center');
    expect(playheadShare('center')).toBe(0.5);
    expect(playheadShare('third')).toBe(1 / 3);
    expect(playheadShare('quarter')).toBe(0.25);
    for (const odd of [undefined, 'left', 7, null, 'constructor']) expect(playheadShare(odd)).toBe(0.5);
  });

  test('at the centre the playhead column and the spans are exactly the old ones', () => {
    for (const w of [1280, 1601, 933.5]) for (const dpr of [1, 1.5, 2]) {
      expect(Math.round(w * playheadShare('center') * dpr)).toBe(Math.round(w / 2 * dpr));
      for (const px of [37.5, 100, 333.3]) expect(w * 0.5 / px).toBe(w / 2 / px);
    }
  });
});

describe('what the lane draws round a moved playhead', () => {
  test('tiles: a span before and a span after; the 4-argument calls are unchanged', () => {
    expect(tilesNeeded(50, 5, 20, 200, 15).visible).toEqual([2, 3]);
    expect(tilesNeeded(50, 15, 20, 200, 5).visible).toEqual([1, 2]);
    expect(tilesNeeded(50, 10, 20, 200)).toEqual({ visible: [2, 3], keep: [1, 4] });
    expect(tilesNeeded(1, 10, 20, 200)).toEqual({ visible: [0, 0], keep: [0, 1] });
    expect(tilesNeeded(199, 50, 20, 200).keep[1]).toBe(9);
  });

  test('bar numbers give way to the caps wherever the playhead stands', () => {
    expect(barLabelVisible(636, 14, 1280, null)).toBe(false);
    expect(barLabelVisible(636, 14, 1280, null, 1280 / 3)).toBe(true);
    expect(barLabelVisible(420, 14, 1280, null, 1280 / 3)).toBe(false);
    expect(barLabelVisible(20, 14, 1280, null, 320)).toBe(false);
  });

  test('a click maps to the time under the pointer, measured from the moved playhead, never before 0', () => {
    const w = 1280, pos = 64.2, spp = 0.0123;
    for (let i = 0; i < 20; i++) {
      const x = i * 67.3;
      expect(lanePointTime(x, w, 0.5, pos, spp)).toBe(Math.max(0, pos + (x - w / 2) * spp));
    }
    for (const share of [0.5, 1 / 3, 0.25]) for (const dpr of [1, 2]) for (const px of [80, 213.7]) {
      const cx = Math.round(w * share * dpr);
      for (const t of [60.1, 61, 64.2, 66.66, 70]) {
        const x = timeColumn(t, pos, cx, px * dpr) / dpr;
        const back = lanePointTime(x, w, share, pos, 1 / px);
        expect(Math.abs(back - t)).toBeLessThanOrEqual(1 / (px * dpr) + 1e-9);
      }
      expect(lanePointTime(0, w, share, 0.1, 1 / px)).toBe(0);
    }
  });

  test('with the playhead at a third, the loop band and the on-beat check follow its column', () => {
    const w = 1280, dpr = 2, pxDev = 150 * dpr, cx = Math.round(w / 3 * dpr), widthDev = w * dpr;
    const pos = 31.7;
    expect(loopBand({ start: pos, end: pos + 2 }, pos, cx, pxDev, widthDev)!.x).toBe(cx);
    const period = 60 / 145;
    const grid: BeatGrid = { kind: 'straight', anchor: 0.021, period, estimated: false, overridden: false };
    for (let px = 0; px < 2 * period * pxDev; px++) {
      const position = 30 + px / pxDev;
      const nearest = Math.round((position - grid.anchor) / period);
      const onColumn = timeColumn(grid.anchor + nearest * period, position, cx, pxDev) === cx;
      expect(isOnBeat(grid, position, cx, pxDev)).toBe(onColumn);
    }
  });
});

describe('the wiring', () => {
  test('the lane draws round the shared playhead column and never at w / 2', () => {
    const src = read('../src/components/DeckScrollWaveform.tsx');
    expect(src).toContain('const cx = Math.round(w * head * dpr);');
    expect(src).not.toContain('w / 2');
    expect(src).not.toContain('rect.width / 2');
    expect(src.split('playhead: playheadPref').length - 1).toBe(2);
  });

  test('the caps follow the playhead and the waveform menu stands in the top-right corner in full mode', () => {
    const src = read('../src/components/DeckViewSlot.tsx');
    expect(src).not.toContain('left-1/2');
    expect(src).toContain('playheadShare(');
    expect(src.split('<WaveViewMenu').length - 1).toBe(1);
    const at = src.indexOf('<WaveViewMenu');
    expect(src).toContain('{mode === "full" && <WaveViewMenu tipSide={tipSide} buttonClass={spineBtn} />}');
    expect(at).toBeGreaterThan(src.indexOf('<FactsCentre />'));
    expect(at).toBeLessThan(src.indexOf('data-waveform-view-toggles'));
  });

  test('MiniPlayer knows nothing of the view options', () => {
    const src = read('../src/components/MiniPlayer.tsx');
    for (const word of ['waveformPlayhead', 'WaveViewMenu', 'waveformZoomBars']) expect(src).not.toContain(word);
  });

  test('the popover: Greek words, the tooltip off while open, the open look on aria-expanded', () => {
    const src = read('../src/components/WaveViewMenu.tsx');
    for (const text of ['Ρυθμίσεις κυματομορφών', 'Θέση playhead', 'Κέντρο', 'Στο 1/3', 'Στο 1/4', 'ChoiceSwitch', 'off={open}', 'aria-expanded:']) expect(src).toContain(text);
    for (const text of ['data-[state=open]:', 'text-[', 'title=']) expect(src).not.toContain(text);
    expect(src).toContain('import { RotateCcw, SlidersHorizontal } from "../lib/icons";');
    expect(src).not.toMatch(/from ["'](lucide-react|@tabler\/icons-react)/);
  });
});
