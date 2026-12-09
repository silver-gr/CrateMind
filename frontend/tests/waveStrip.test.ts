import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { decodeStrip, HUE_STEPS, renderStripRGBA, SAT_STEPS, stripColour, stripTime, type WaveStrip } from "../src/lib/waveStrip";
import { api } from "../src/lib/api";
import { clearWaveStrips, forgetWaveStrips, noteDetailWaveform, requestWaveStrips, STRIP_BATCH, useWaveStrip } from "../src/lib/waveStripStore";
import { LIBRARY_COLUMNS, readTablePreferences } from "../src/lib/tablePreferences";

const backend = readFileSync(new URL("../../backend/app/services/waveform_strip.py", import.meta.url), "utf8");
const constant = (name: string) => Number(backend.match(new RegExp(`^${name} = (\\d+)$`, "m"))?.[1]);

function encode(pairs: [number, number][]): string {
  return btoa(String.fromCharCode(...pairs.flat()));
}
const strip = (pairs: [number, number][], duration = 120): WaveStrip => decodeStrip({ duration, strip: encode(pairs) })!;
const red = (7 & 7) | (0 << 3), green = 7 | (11 << 3);

describe("the strip format", () => {
  test("is the backend's: hue and saturation steps, the column count and the id limit", () => {
    expect(constant("HUE_STEPS")).toBe(HUE_STEPS);
    expect(constant("SAT_STEPS")).toBe(SAT_STEPS);
    expect(constant("MAX_IDS")).toBe(STRIP_BATCH);
    // Two bytes a column: at most 240 bytes a track (the brief's 300).
    expect(2 * constant("COLUMNS")).toBeLessThanOrEqual(300);
  });

  test("decodes level and colour bytes and refuses what is not a strip", () => {
    const s = strip([[10, red], [200, green], [0, 0]], 61);
    expect([...s.level]).toEqual([10, 200, 0]);
    expect([...s.colour]).toEqual([red, green, 0]);
    expect(s.duration).toBe(61);
    expect(decodeStrip(null)).toBeNull();
    expect(decodeStrip({ duration: 0, strip: encode([[1, 1]]) })).toBeNull();
    expect(decodeStrip({ duration: 10, strip: btoa("abc") })).toBeNull();   // an odd byte count
    expect(decodeStrip({ duration: 10, strip: "%%%" })).toBeNull();
  });

  test("a column's colour: its hue in the djay colours, brighter for a louder level, grey for no saturation", () => {
    const [r, g, b] = stripColour(red, 255, "frequency");
    expect(r).toBeGreaterThan(100);
    expect(g).toBeLessThan(r / 3);
    expect(b).toBeLessThan(r / 3);
    const quiet = stripColour(red, 20, "frequency");
    expect(quiet[0]).toBeLessThan(r);
    const [gr, gg, gb] = stripColour(green, 255, "frequency");
    expect(gg).toBeGreaterThan(gr);
    expect(gg).toBeGreaterThan(gb);
    const grey = stripColour(0, 255, "frequency");
    expect(grey[0]).toBeCloseTo(grey[1], 5);
    expect(grey[1]).toBeCloseTo(grey[2], 5);
    // CrateMind's palette paints the same column differently (green stays green there, red lows become violet).
    const [vr, , vb] = stripColour(red, 255, "cratemind-dark");
    expect(vb).toBeGreaterThan(vr * .6);
  });

  test("renders mirrored bars, the loudest column at full height, silence left empty", () => {
    const s = strip([[255, red], [0, 0], [64, green]]);
    const w = 3, h = 20, px = renderStripRGBA(s, w, h, "frequency");
    const alpha = (x: number, y: number) => px[(y * w + x) * 4 + 3];
    expect(alpha(0, 0)).toBeGreaterThan(0);
    expect(alpha(0, h - 1)).toBeGreaterThan(0);
    for (let y = 0; y < h; y++) expect(alpha(1, y)).toBe(0);
    // A quarter of the loudest: about 5 rows round the middle, the same above and below it.
    const lit = Array.from({ length: h }, (_, y) => alpha(2, y) > 0);
    expect(lit.filter(Boolean).length).toBeGreaterThanOrEqual(4);
    expect(lit.filter(Boolean).length).toBeLessThanOrEqual(6);
    expect(lit).toEqual([...lit].reverse());
    // A wider canvas than the strip: each column stretched over its pixels.
    const wide = renderStripRGBA(s, 30, h, "frequency");
    expect(wide[(0 * 30 + 15) * 4 + 3]).toBe(0);
  });

  test("the time under the pointer", () => {
    const s = strip([[1, 1]], 125);
    expect(stripTime(s, 0)).toBe("0:00");
    expect(stripTime(s, .5)).toBe("1:03");
    expect(stripTime(s, 1)).toBe("2:05");
    expect(stripTime(s, 3)).toBe("2:05");
  });
});

describe("the store", () => {
  let spy: ReturnType<typeof spyOn> | undefined;
  afterEach(() => { spy?.mockRestore(); clearWaveStrips(); });
  const tick = () => new Promise(resolve => setTimeout(resolve, 120));

  test("asks once per burst, in batches the route takes, and remembers none", async () => {
    const asked: number[][] = [];
    spy = spyOn(api, "getWaveformStrips").mockImplementation(async (ids: number[]) => {
      asked.push(ids);
      return Object.fromEntries(ids.map(id => [String(id), id === 1 ? { duration: 30, strip: encode([[100, red]]) } : null]));
    });
    requestWaveStrips(Array.from({ length: 350 }, (_, i) => i + 1));
    requestWaveStrips([1, 2, 3]);
    await tick();
    expect(asked.map(ids => ids.length)).toEqual([STRIP_BATCH, 50]);
    requestWaveStrips([1, 2]);   // known: nothing new is asked
    await tick();
    expect(asked).toHaveLength(2);
    // A deck fetched track 2's detail waveform: its "none" is asked again; track 1's strip stays.
    noteDetailWaveform(2);
    noteDetailWaveform(1);
    requestWaveStrips([1, 2]);
    await tick();
    expect(asked[2]).toEqual([2]);
    forgetWaveStrips([1]);
    requestWaveStrips([1]);
    await tick();
    expect(asked[3]).toEqual([1]);
  });

  test("only a shown cell asks, for its own track, and only while its strip is unknown", () => {
    const source = readFileSync(new URL("../src/lib/waveStripStore.ts", import.meta.url), "utf8");
    expect(source).toContain("useEffect(() => { if (strip === undefined) requestWaveStrips([trackId]); }, [strip, trackId]);");
    const table = readFileSync(new URL("../src/components/TrackTable.tsx", import.meta.url), "utf8");
    // The table never subscribes to the store: the cell is rendered only in the «Κυματομορφή» column's case.
    expect(table).not.toContain('from "../lib/waveStripStore"');
    expect(table).toContain('<WaveStripCell trackId={t.id} width={waveWidth} palette={wavePalette} />');
    expect(typeof useWaveStrip).toBe("function");
  });

  test("joins the stores a removal empties", () => {
    const removed = readFileSync(new URL("../src/lib/removedTracks.ts", import.meta.url), "utf8");
    expect(removed).toContain("forgetWaveStrips(trackIds);");
  });
});

test("«Κυματομορφή» is in the column list, hidden by default in both profiles", () => {
  const column = LIBRARY_COLUMNS.find(c => c.id === "wave");
  expect(column?.label).toBe("Κυματομορφή");
  expect(readTablePreferences(null, null, "dj").visibility.wave).toBe(false);
  expect(readTablePreferences(null, null, "therapy").visibility.wave).toBe(false);
});
