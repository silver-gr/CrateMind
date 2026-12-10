// The deck lanes' parts: drawn per frame, never in a tile. Moved from tests/sectionStrip.test.tsx (Part L owns this file).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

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
});
