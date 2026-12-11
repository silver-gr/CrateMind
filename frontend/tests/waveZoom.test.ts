// The lanes' zoom: the popover's log slider and its words, a WebKit pinch, and the stand-in tiles while a new level loads.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { sliderToZoom, standInLevel, standInPlan, tileDest, timeColumn, zoomByPinch, zoomText, zoomToSlider } from '../src/lib/deckScroll';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the zoom slider', () => {
  test('0 is 32 bars, 1 is 2 bars, the middle is 8', () => {
    expect(zoomToSlider(32)).toBe(0);
    expect(zoomToSlider(2)).toBe(1);
    expect(zoomToSlider(8)).toBeCloseTo(0.5, 10);
  });
  test('round trip, strictly decreasing in bars, and clamped', () => {
    for (const bars of [2, 2.5, 5.66, 8, 11.3, 32]) expect(sliderToZoom(zoomToSlider(bars))).toBeCloseTo(bars, 9);
    const steps = [2, 2.5, 4, 5.66, 8, 11.3, 16, 23, 32].map(zoomToSlider);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1]);
    expect(sliderToZoom(-1)).toBe(32);
    expect(sliderToZoom(2)).toBe(2);
    expect(sliderToZoom(NaN)).toBe(8);
  });
  test('the zoom in words', () => {
    expect(zoomText(8)).toBe('8 bars');
    expect(zoomText(5.66)).toBe('5,7 bars');
    expect(zoomText(32)).toBe('32 bars');
  });
});

describe('pinch', () => {
  test('the start zoom divided by the gesture scale, clamped; a bad scale keeps the start', () => {
    expect(zoomByPinch(8, 2)).toBe(4);
    expect(zoomByPinch(8, 0.5)).toBe(16);
    expect(zoomByPinch(3, 100)).toBe(2);
    expect(zoomByPinch(8, 0)).toBe(8);
    expect(zoomByPinch(8, NaN)).toBe(8);
  });
});

describe('stand-in tiles', () => {
  const now = { density: 128, height: 260, dpr: 2 };
  test('the settled level stands in only when it differs from the present one', () => {
    expect(standInLevel(null, now)).toBeNull();
    expect(standInLevel({ ...now }, now)).toBeNull();
    for (const other of [{ ...now, density: 64 }, { ...now, height: 130 }, { ...now, dpr: 1 }]) expect(standInLevel(other, now)).toBe(other);
  });

  for (const cx of [1280, Math.round(2560 / 3)]) {
    describe(`with the playhead column at ${cx}`, () => {
      const position = 61.3, px = 210.7, duration = 400;
      test('a stand-in level twice as wide covers two neighbouring missing tiles with one tile', () => {
        const tileSec = 10;
        const plan = standInPlan([4, 5], tileSec, 2 * tileSec, position, cx, px, duration);
        expect(plan.tiles.map(t => t.index)).toEqual([2]);
        expect(plan.clip).toEqual([tileDest(4, tileSec, position, cx, px), tileDest(5, tileSec, position, cx, px)]);
        expect(plan.clip[0].x + plan.clip[0].w).toBe(plan.clip[1].x);
      });
      test('a stand-in level four times narrower takes four tiles a missing one, each where its time is drawn', () => {
        const tileSec = 8, fb = tileSec / 4;
        const plan = standInPlan([7], tileSec, fb, position, cx, px, duration);
        expect(plan.tiles.map(t => t.index)).toEqual([28, 29, 30, 31]);
        for (const t of plan.tiles) {
          expect(t.x).toBe(timeColumn(t.index * fb, position, cx, px));
          expect(t.w).toBe(timeColumn((t.index + 1) * fb, position, cx, px) - t.x);
        }
      });
      test('indexes clamped at the track end; a ratio over 64 or no duration gives nothing', () => {
        const plan = standInPlan([39], 10, 4, position, cx, px, 395);
        expect(Math.max(...plan.tiles.map(t => t.index))).toBe(Math.ceil(395 / 4) - 1);
        expect(standInPlan([3], 100, 1, position, cx, px, 10000)).toEqual({ clip: [], tiles: [] });
        expect(standInPlan([3], 10, 5, position, cx, px, 0)).toEqual({ clip: [], tiles: [] });
        expect(standInPlan([3], 10, 0, position, cx, px, duration)).toEqual({ clip: [], tiles: [] });
      });
    });
  }
});

describe('the wiring', () => {
  const src = read('../src/components/DeckScrollWaveform.tsx');
  test('WebKit pinch: three gesture listeners, each removed again', () => {
    for (const name of ['gesturestart', 'gesturechange', 'gestureend']) {
      expect(src).toContain(`addEventListener("${name}"`);
      expect(src).toContain(`removeEventListener("${name}"`);
    }
    expect(src).toContain('pinchStart ??=');
  });
  test('the stand-ins are drawn in drawTiles and never kept from eviction', () => {
    expect(src).toContain('standInPlan(');
    expect(src).toContain('settled.current =');
    const body = src.slice(src.indexOf('function drawTiles('), src.indexOf('function drawBeats('));
    expect(body.split('keepKeys.add(').length - 1).toBe(1);
    expect(body).toContain('covered ? null : "loading"');
  });
  test('the popover has the zoom row', () => {
    const menu = read('../src/components/WaveViewMenu.tsx');
    for (const text of ['Ζουμ', 'Ζουμ κυματομορφών', 'Επαναφορά', 'Και με τη ροδέλα ή με τσίμπημα στο trackpad, πάνω στις κυματομορφές. Ισχύει και για τα δύο decks.', 'zoomToSlider(', 'sliderToZoom(']) expect(menu).toContain(text);
  });
});
