import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { loopBand, timeColumn, viewPxPerSec, LOOP_BAND_EDGE, LOOP_BAND_FILL } from '../src/lib/deckScroll';
import { positionAt } from '../src/lib/audio/stretchDeck';

// The lane the owner uses most: 1,600 CSS px at 2x, 8 bars of a 185 BPM track.
const BPM = 185, BEAT = 60 / BPM;
const lane = (widthCss = 1600, bars = 8, dpr = 2, bpm = BPM) => {
  const pps = viewPxPerSec(widthCss, bars, bpm) * dpr;
  return { pps, cx: Math.round(widthCss / 2 * dpr), width: Math.round(widthCss * dpr) };
};
const band = (loop: { start: number; end: number }, position: number, v = lane()) => loopBand(loop, position, v.cx, v.pps, v.width);

describe('where the loop band falls on the lane', () => {
  test('a 16-beat loop that starts under the playhead: from the centre column to four bars on', () => {
    const v = lane();
    // 8 bars span the lane, so 4 bars are half of it: 1,600 device px right of the centre.
    expect(band({ start: 30, end: 30 + 16 * BEAT }, 30, v)).toEqual({ x: v.cx, w: 1600, startEdge: true, endEdge: true });
  });
  test('its edges are the columns a beat line or cue at those times is drawn in', () => {
    const v = lane(1437, 6.5, 2), loop = { start: 61.237, end: 61.237 + 4 * BEAT };
    for (const position of [60.9, 61.237, 61.9, 62.5]) {
      const b = band(loop, position, v)!;
      expect(b.x).toBe(timeColumn(loop.start, position, v.cx, v.pps));
      expect(b.x + b.w).toBe(timeColumn(loop.end, position, v.cx, v.pps));
    }
  });
  test('one beat and half a beat at every zoom and pixel ratio: beats x the lane share', () => {
    for (const dpr of [1, 2, 3]) for (const bars of [2, 8, 32]) for (const beats of [0.5, 1, 16]) {
      const v = lane(1600, bars, dpr);
      const b = loopBand({ start: 100, end: 100 + beats * BEAT }, 100 + beats * BEAT / 2, 1e6, v.pps, 1e9)!; // an endless lane: no clipping
      expect(Math.abs(b.w - v.width * beats / (bars * 4))).toBeLessThanOrEqual(1);
    }
  });
  test('the pitch plays no part: the scale has no rate in it, so the band is as wide on a pitched deck', () => {
    // A synced pair (185 BPM at rate 1, 180 BPM at 185/180): a one-beat loop is the same width on both lanes.
    const a = lane(1600, 8, 2, 185), b = lane(1600, 8, 2, 180);
    expect(band({ start: 10, end: 10 + 60 / 185 }, 10, a)!.w).toBe(band({ start: 10, end: 10 + 60 / 180 }, 10, b)!.w);
  });
  test('it scrolls with the waveform: later in the loop the band sits further left, same width', () => {
    const loop = { start: 30, end: 30 + 4 * BEAT }, v = lane();
    const first = band(loop, 30, v)!, later = band(loop, 30 + 2 * BEAT, v)!;
    expect(later.w).toBe(first.w);
    expect(later.x).toBe(first.x - 200); // two beats = 1/16 of the 3,200 px lane
  });
});

describe('clipping to the lane', () => {
  const v = lane(); // 3,200 device px, 400 px a bar
  test('a loop that runs off the right end is cut there and gets no end line', () => {
    const b = band({ start: 30, end: 30 + 32 * BEAT }, 30, v)!;
    expect(b).toEqual({ x: v.cx, w: v.width - v.cx, startEdge: true, endEdge: false });
  });
  test('a loop whose start scrolled off the left end is cut there and gets no start line', () => {
    const b = band({ start: 30, end: 30 + 32 * BEAT }, 30 + 30 * BEAT, v)!;
    expect(b.x).toBe(0);
    expect(b.startEdge).toBe(false);
    expect(b.endEdge).toBe(true);
    expect(b.x + b.w).toBe(v.cx + 200);
  });
  test('a loop wider than the whole lane fills it, with no lines', () => {
    const wide = lane(1600, 2, 2);
    expect(band({ start: 30, end: 30 + 32 * BEAT }, 30 + 16 * BEAT, wide)).toEqual({ x: 0, w: wide.width, startEdge: false, endEdge: false });
  });
  test('a loop wholly off the lane (the deck was scrubbed away from it, paused outside it) draws nothing', () => {
    expect(band({ start: 30, end: 31 }, 60, v)).toBeNull();
    expect(band({ start: 30, end: 31 }, 5, v)).toBeNull();
    // Its end exactly on the left edge, or its start exactly on the right edge: nothing either.
    expect(loopBand({ start: 0, end: 1 }, 5, 400, 100, 800)).toBeNull();
    expect(loopBand({ start: 9, end: 10 }, 5, 400, 100, 800)).toBeNull();
  });
  test('a loop shorter than a pixel still shows as one column', () => {
    // 1/8 beat at 32 bars on a 400 px lane at 1x: under half a pixel.
    const narrow = lane(400, 32, 1);
    expect((BEAT / 8) * narrow.pps).toBeLessThan(0.5);
    const b = band({ start: 30, end: 30 + BEAT / 8 }, 30, narrow)!;
    expect(b).toEqual({ x: narrow.cx, w: 1, startEdge: true, endEdge: true });
    // The last column of the lane still holds it; one past it does not.
    expect(loopBand({ start: 7.99, end: 7.991 }, 4, 400, 100, 800)).toEqual({ x: 799, w: 1, startEdge: true, endEdge: true });
    expect(loopBand({ start: 8, end: 8.001 }, 4, 400, 100, 800)).toBeNull();
  });
  test('a broken loop or scale draws nothing rather than a bad rectangle', () => {
    expect(loopBand({ start: NaN, end: 4 }, 2, 400, 100, 800)).toBeNull();
    expect(loopBand({ start: 1, end: 4 }, 2, 400, NaN, 800)).toBeNull();
  });
});

describe('the wrap: at the loop\'s end the band\'s start is under the playhead again, in one frame', () => {
  const v = lane();
  for (const beats of [0.5, 1, 16]) {
    test(`${beats} beats at 185 BPM, frame by frame at 60 Hz and at +8% pitch`, () => {
      const loop = { start: 30, end: 30 + beats * BEAT }, rate = 1.08;
      const anchor = { input: 30, output: 0, rate, active: true };
      let last = 30, wraps = 0;
      for (let frame = 1; frame <= 600; frame++) {
        const position = positionAt(anchor, frame / 60, 400, loop);
        // No frame shows audio past the loop's end, and the playhead is always inside the band.
        expect(position).toBeLessThan(loop.end);
        expect(position).toBeGreaterThanOrEqual(loop.start);
        const b = band(loop, position, v)!;
        expect(b.x).toBeLessThanOrEqual(v.cx);
        expect(b.x + b.w).toBeGreaterThanOrEqual(v.cx);
        if (position < last) {
          // The frame after the end: the picture is back within one frame's travel of the loop's start (no slide back over several frames).
          wraps++;
          expect(position - loop.start).toBeLessThan(rate / 60 + 1e-9);
          expect(v.cx - b.x).toBeLessThanOrEqual(Math.ceil(rate / 60 * v.pps));
        } else expect(position - last).toBeCloseTo(rate / 60, 6);
        last = position;
      }
      expect(wraps).toBe(Math.floor(10 * rate / (beats * BEAT)));
    });
  }
});

describe('the lane draws the band per frame, outside its tiles', () => {
  const wave = readFileSync(new URL('../src/components/DeckScrollWaveform.tsx', import.meta.url), 'utf8');
  const scroll = readFileSync(new URL('../src/lib/deckScroll.ts', import.meta.url), 'utf8');
  test('without a loop the frame does one check and nothing else', () => {
    expect(wave).toContain('const band = play.loop ? loopBand(play.loop, play.position, cx, pxView * dpr, el.width) : null;');
    expect(wave.match(/loopBand\(/g)).toHaveLength(1);
    expect(wave.match(/play\.loop/g)).toHaveLength(2);
  });
  test('order: tiles, fill, beat lines, edges, cues, playhead', () => {
    const at = (text: string) => { const i = wave.indexOf(text); expect(i).toBeGreaterThan(-1); return i; };
    const order = [
      at('if (L.detail) drawTiles('), at('ctx.globalAlpha = LOOP_BAND_FILL;'), at('if (L.grid) drawBeats('), at('ctx.globalAlpha = LOOP_BAND_EDGE;'),
      at('for (const cue of L.cues)'), at('ctx.fillStyle = color(onBeat ? PLAYHEAD_ON_BEAT : PLAYHEAD);'),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  test('the loop is no part of a tile, of its key or of its recolouring, and adds no frame loop or state', () => {
    for (const line of scroll.split('\n').filter(l => /^export const tileKey/.test(l))) expect(line).not.toMatch(/loop/i);
    const tiles = wave.slice(wave.indexOf('function drawTiles('), wave.indexOf('function drawBeats('));
    expect(tiles).not.toMatch(/loopBand|play\.loop|\bband\b/);
    // The lane still has exactly one requestAnimationFrame of its own (the EQ catch-up frame of a paused deck).
    expect(wave.match(/requestAnimationFrame\(/g)).toHaveLength(1);
    expect(wave).not.toMatch(/useState[^\n]*loop/i);
  });
  test('the colour is the playhead\'s cyan token; the fill is light and the edges stronger, with no glow or animation', () => {
    expect(LOOP_BAND_FILL).toBeGreaterThanOrEqual(0.15);
    expect(LOOP_BAND_FILL).toBeLessThanOrEqual(0.3);
    expect(LOOP_BAND_EDGE).toBeGreaterThan(LOOP_BAND_FILL * 2);
    const part = wave.slice(wave.indexOf('const band = play.loop'), wave.indexOf('for (const cue of L.cues)'));
    expect(part.match(/color\(PLAYHEAD\)/g)).toHaveLength(2);
    expect(part).not.toMatch(/shadow|gradient|performance\.now|Math\.sin/i);
  });
});

describe('the deck hands its lane the loop its engine runs', () => {
  const player = readFileSync(new URL('../src/components/MiniPlayer.tsx', import.meta.url), 'utf8');
  test('through getPlayback, read from the engine each frame: no state, no effect', () => {
    expect(player).toContain('return { position, rate, playing: !a.paused, cueing: a.paused || jogRef.current != null, loop: (a === engineRef.current && engineRef.current.loop) || null };');
  });
  test('a loop command draws the lane once, so a loop moved on a paused deck shows', () => {
    const command = player.slice(player.indexOf('function loopCommand('), player.indexOf('function pitchEngineReady('));
    expect(command).toContain('deckDrawRef.current?.();');
  });
});
