// The deck lanes' parts: drawn per frame, never in a tile. Moved from tests/sectionStrip.test.tsx (Part L owns this file).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the wiring', () => {
  const src = read('../src/components/DeckScrollWaveform.tsx');
  const at = (text: string) => { const i = src.indexOf(text); expect(i).toBeGreaterThan(-1); return i; };
  const draw = src.slice(src.indexOf('  function draw() {'), src.indexOf('  live.current = {'));

  test('part colours, the tint, the loop fill and the outer-edge line are drawn per frame, between the tiles and the grid', () => {
    const order = [
      at('if (L.detail) drawTiles('),
      at('ctx.globalCompositeOperation = "source-atop";'),
      at('ctx.globalCompositeOperation = "destination-over";'),
      at('ctx.globalAlpha = LOOP_BAND_FILL;'),
      at('ctx.fillRect(b.x, line.top, b.w, line.height)'),
      at('if (L.grid) drawBeats('),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const text of ['source-atop', 'destination-over', 'LANE_TINT_ALPHA', 'geometry.bassLine', 'geometry.softLine', 'sectionBands(']) expect(draw).toContain(text);
    expect(draw).toContain('ctx.fillRect(b.x, geometry.tintTop, b.w, geometry.tintHeight)');
    // Each composite operation is put back to the default right after its fills.
    expect(draw.split('ctx.globalCompositeOperation = "source-over";').length - 1).toBe(2);
  });

  test('none of it is in a tile, its key or its recolouring', () => {
    const body = src.slice(src.indexOf('function drawTiles('), src.indexOf('function drawBeats('));
    expect(body).not.toMatch(/sectionBands|SECTION_|LANE_|\.spans|partFill|partColour|globalCompositeOperation/);
    const keyLine = read('../src/lib/deckScroll.ts').split('\n').find(line => line.startsWith('export const tileKey'))!;
    expect(keyLine).not.toMatch(/section|span|part/i);
    expect(src.split('requestAnimationFrame(').length - 1).toBe(1);
  });

  test('every part fill keeps the guard for an engine without oklch()', () => {
    expect(src).toContain('ctx.fillStyle = "#000";\n  ctx.fillStyle = partColour(kind, theme);\n  return ctx.fillStyle !== "#000000";');
    expect(draw.match(/partFill\(/g)!.length).toBe(3);
    expect(src).not.toContain('getComputedStyle(document.documentElement)');
  });

  test('«Μέρη» stops the EQ recolour at the source', () => {
    expect(src).toContain('const [followEqPref] = usePref("waveformFollowEq");');
    expect(src).toContain('const followEq = followEqPref && laneColor !== "sections";');
    expect(src).toContain('useEffect(() => { tiles.current.clear(); densityQueue.current?.reset(); }, [followEq]);');
    expect(src).toContain('painted.set(newPrefix + key.slice(oldPrefix.length), tile)');
    expect(src.split('eqDeck: followEq ? eqDeck : undefined').length - 1).toBe(2);
  });

  test('the inputs: the deck structure, the blocks in a memo, and the three switches', () => {
    expect(src).toContain('useDeckStructure(trackId) ?? null');
    expect(src).not.toContain('useTrackStructure(');
    expect(src).toContain('const pb = useMemo(() => phraseBlocks(structure, grid, duration), [structure, grid, duration]);');
    for (const key of ['"waveformSections"', '"laneColor"', '"laneBarNumbers"']) expect(src).toContain(`usePref(${key})`);
    expect(src).toContain('const partColours = laneColor === "sections";');
    expect(src).toContain('const barMode = laneBarNumbers === "continuous" ? "continuous" : "phrase";');
    expect(src).toContain('tags: sectionsOn && pb != null');
  });

  test('the marks («Break · 16 bars») only while the parts are not tagged; their colour bars only with «Επισήμανση μερών» on', () => {
    expect(src).toContain('if (L.marks.length && !L.tags && y != null) {');
    expect(src).toContain('const barW = L.sectionsOn && L.spans.length === L.marks.length ? Math.round(3 * dpr) : 0;');
    expect(src).toContain('barW + ctx.measureText(mark.text).width + 2 * pad');
  });

  test('bar labels come from laneBarLabel, the number and its tag checked together', () => {
    const beats = src.slice(src.indexOf('function drawBeats('), src.indexOf('  useEffect(() => {\n    const el = wrap.current;\n    const c = canvas.current;'));
    expect(beats).toContain('laneBarLabel(b, { grid: g, pb: L.pb, mode: L.barMode, every, trusted, guess, tags: L.tags })');
    expect(beats.split('barLabelVisible(').length - 1).toBe(1);
    expect(beats).toContain('barLabelVisible(span.left / dpr, (span.right - span.left) / dpr');
    expect(beats).toContain('ctx.fillStyle = ink.halo;\n      ctx.fill();\n      if (!partFill(ctx, label.tag.kind, L.theme))');
  });
});
