import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { brightness, decodeStrip, hoverFraction, HUE_STEPS, pickSeconds, renderStripRGBA, SAT_STEPS, stepWavePoint, stripColour, stripTime, type WaveStrip } from "../src/lib/waveStrip";
import { api } from "../src/lib/api";
import { clearWaveStrips, forgetWaveStrips, knownWaveStrip, noteDetailWaveform, requestWaveStrips, showWaveStripCell, STRIP_BATCH, useWaveStrip } from "../src/lib/waveStripStore";
import { RENDERED_STRIPS, renderedStripCount, stripPixels } from "../src/components/WaveStripCell";
import { LIBRARY_COLUMNS, readTablePreferences } from "../src/lib/tablePreferences";

const backend = readFileSync(new URL("../../backend/app/services/waveform_strip.py", import.meta.url), "utf8");
const constant = (name: string) => Number(backend.match(new RegExp(`^${name} = (\\d+)$`, "m"))?.[1]);

function encode(pairs: [number, number][]): string {
  return btoa(String.fromCharCode(...pairs.flat()));
}
const strip = (pairs: [number, number][], duration = 120): WaveStrip => decodeStrip({ duration, strip: encode(pairs) })!;
const red = (7 & 7) | (0 << 3), green = 7 | (11 << 3);

test("the keyboard point moves in five-second steps and stops at the pointer's playable endpoints", () => {
  expect(stepWavePoint("ArrowRight", 0, 61)).toBe(5);
  expect(stepWavePoint("ArrowUp", 57, 61)).toBe(59);
  expect(stepWavePoint("ArrowLeft", 2, 61)).toBe(0);
  expect(stepWavePoint("ArrowDown", 10, 61)).toBe(5);
  expect(stepWavePoint("Home", 10, 61)).toBe(0);
  expect(stepWavePoint("End", 0, 61)).toBe(pickSeconds({ duration: 61 }, 1));
  expect(stepWavePoint("End", 0, 1)).toBe(0);
  expect(stepWavePoint("Tab", 10, 61)).toBeNull();
});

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
    expect(decodeStrip({ duration: Infinity, strip: encode([[1, 1]]) })).toBeNull();
    expect(decodeStrip({ duration: NaN, strip: encode([[1, 1]]) })).toBeNull();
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
    const middle = (x: number) => wide[((h / 2) * 30 + x) * 4 + 3];
    for (let x = 0; x < 10; x++) expect(middle(x)).toBe(255);   // the loud column over its ten pixels
    for (let x = 10; x < 20; x++) expect(middle(x)).toBe(0);    // the silent one
    for (let x = 20; x < 30; x++) expect(middle(x)).toBe(255);
    expect(wide[(0 * 30 + 5) * 4 + 3]).toBeGreaterThan(0);      // the loud column reaches the top row
    expect(wide[(0 * 30 + 25) * 4 + 3]).toBe(0);                // the quarter one does not
  });

  test("a canvas narrower than the strip shows the loudest column each pixel covers", () => {
    // 120 columns into 72 pixels: one loud column among silence would fall between pixels if they only sampled.
    for (const loud of [0, 1, 2, 37, 58, 119]) {
      const pairs = Array.from({ length: 120 }, (_, i): [number, number] => [i === loud ? 200 : 0, red]);
      const px = renderStripRGBA(strip(pairs), 72, 10, "frequency");
      const lit = Array.from({ length: 72 }, (_, x) => px[(5 * 72 + x) * 4 + 3] > 0).filter(Boolean).length;
      expect(lit).toBe(1);
    }
  });

  test("where the pointer is along the strip", () => {
    expect(hoverFraction(150, { left: 100, width: 200 })).toBe(.25);
    expect(hoverFraction(50, { left: 100, width: 200 })).toBe(0);
    expect(hoverFraction(400, { left: 100, width: 200 })).toBe(1);
    expect(hoverFraction(150, { left: 100, width: 0 })).toBeNull();
  });

  test("a click auditions from the time clicked, never inside the last 2 s", () => {
    expect(pickSeconds({ duration: 300 }, 0)).toBe(0);
    expect(pickSeconds({ duration: 300 }, 1)).toBe(298);
    expect(pickSeconds({ duration: 300 }, .5)).toBe(150);
    expect(pickSeconds({ duration: 1 }, .5)).toBe(0);
    expect(pickSeconds({ duration: 1 }, 1)).toBe(0);
    expect(pickSeconds({ duration: 300 }, -1)).toBe(0);
    expect(pickSeconds({ duration: 300 }, 2)).toBe(298);
  });

  test("the cell's click: a modifier stays the row's, no width does nothing, then it stops the row's click", () => {
    const cell = readFileSync(new URL("../src/components/WaveStripCell.tsx", import.meta.url), "utf8");
    const modifiers = cell.indexOf("if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;");
    const noWidth = cell.indexOf("if (fraction == null) return;");
    const stop = cell.indexOf("event.stopPropagation();");
    expect(modifiers).toBeGreaterThan(-1);
    expect(noWidth).toBeGreaterThan(modifiers);
    expect(stop).toBeGreaterThan(noWidth);
    expect(cell).toContain("onPick(pickSeconds({ duration }, fraction));");
  });

  test("rendered pixels are kept for the most recent strips only, and two sizes each", () => {
    const many = Array.from({ length: RENDERED_STRIPS + 50 }, () => strip([[100, red]]));
    many.forEach(s => stripPixels(s, 4, 2, "frequency"));
    expect(renderedStripCount()).toBe(RENDERED_STRIPS);
    const last = many[many.length - 1];
    const first = stripPixels(last, 4, 2, "frequency");
    expect(stripPixels(last, 4, 2, "frequency")).toBe(first);   // kept: the same buffer
    stripPixels(last, 8, 2, "frequency");
    stripPixels(last, 12, 2, "frequency");
    expect(stripPixels(last, 4, 2, "frequency")).not.toBe(first);   // a third size pushed the first out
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

  // A request whose answer waits until the test lets it go.
  function heldRoute(answer: (id: number) => { duration: number; strip: string } | null) {
    const asked: number[][] = [];
    const release: (() => void)[] = [];
    spy = spyOn(api, "getWaveformStrips").mockImplementation((ids: number[]) => {
      asked.push(ids);
      return new Promise(resolve => release.push(() => resolve(Object.fromEntries(ids.map(id => [String(id), answer(id)])))));
    });
    return { asked, release: async () => { release.shift()?.(); await tick(); } };
  }

  test("an answer made before a removal, a scan's end or a newly stored waveform is not kept; a shown cell asks again", async () => {
    const route = heldRoute(() => ({ duration: 30, strip: encode([[100, red]]) }));
    const hide = [5, 6, 7].map(id => showWaveStripCell(id));
    requestWaveStrips([5, 6, 7]);
    await tick();
    expect(route.asked).toEqual([[5, 6, 7]]);
    forgetWaveStrips([5]);        // removed while on its way
    noteDetailWaveform(6);        // a deck stored a waveform while on its way
    clearWaveStrips();            // a scan ended while on its way
    await route.release();
    expect(route.asked[1]).toEqual([5, 6, 7]);   // each asked again, since a cell still shows it
    await route.release();
    hide.forEach(h => h());
  });

  test("a scan's end keeps ids queued and not sent yet, so a shown cell is still asked for", async () => {
    const route = heldRoute(() => ({ duration: 30, strip: encode([[100, red]]) }));
    const hide = showWaveStripCell(42);
    requestWaveStrips([42]);
    clearWaveStrips();             // inside the 60 ms before the batch leaves
    await tick();
    expect(route.asked).toEqual([[42]]);
    await route.release();
    expect(knownWaveStrip(42)).not.toBeUndefined();
    hide();
  });

  test("a scan's end keeps a shown strip until its new answer lands, and forgets the others", async () => {
    let level = 100;
    const route = heldRoute(() => ({ duration: 30, strip: encode([[level, red]]) }));
    const hide = showWaveStripCell(43);
    requestWaveStrips([43, 44]);
    await tick();
    await route.release();
    const first = knownWaveStrip(43);
    expect(first).toBeTruthy();
    level = 50;
    clearWaveStrips();
    expect(knownWaveStrip(43)).toBe(first);       // still drawn: no blink
    expect(knownWaveStrip(44)).toBeUndefined();   // no cell shows it
    await tick();
    expect(route.asked[1]).toEqual([43]);
    await route.release();
    expect(knownWaveStrip(43)).not.toBe(first);
    hide();
  });

  test("a failed request leaves its tracks unknown, and a cell shown again asks again", async () => {
    const asked: number[][] = [];
    spy = spyOn(api, "getWaveformStrips").mockImplementation(async (ids: number[]) => { asked.push(ids); throw new Error("503"); });
    const hide = showWaveStripCell(45);
    requestWaveStrips([45]);
    await tick();
    await tick();
    expect(asked).toEqual([[45]]);              // asked once, not in a loop
    expect(knownWaveStrip(45)).toBeUndefined();
    hide();
    requestWaveStrips([45]);                    // the row scrolled back
    await tick();
    expect(asked).toHaveLength(2);
  });

  test("a stale answer for a track no cell shows is dropped and not asked again", async () => {
    const route = heldRoute(() => null);
    requestWaveStrips([8]);
    await tick();
    forgetWaveStrips([8]);
    await route.release();
    await tick();
    expect(route.asked).toEqual([[8]]);
  });

  test("one request at a time, rows scrolled away leave the queue, and an empty queue sends nothing", async () => {
    const route = heldRoute(() => null);
    const hide = Array.from({ length: 400 }, (_, i) => showWaveStripCell(1000 + i));
    requestWaveStrips(Array.from({ length: 400 }, (_, i) => 1000 + i));
    await tick();
    expect(route.asked).toHaveLength(1);           // the second batch waits for the first answer
    hide.slice(300).forEach(h => h());            // the last hundred scrolled away before they were asked for
    await route.release();
    expect(route.asked).toHaveLength(1);
    const close = [showWaveStripCell(9)];
    requestWaveStrips([9]);
    close.forEach(h => h());                      // shown and gone within the 60 ms
    await tick();
    expect(route.asked).toHaveLength(1);          // nothing was sent, not even an empty request
    hide.slice(0, 300).forEach(h => h());
  });

  test("only a shown cell asks, for its own track, and only while its strip is unknown", () => {
    const source = readFileSync(new URL("../src/lib/waveStripStore.ts", import.meta.url), "utf8");
    expect(source).toContain("useEffect(() => { if (strip === undefined) requestWaveStrips([trackId]); }, [strip, trackId]);");
    const table = readFileSync(new URL("../src/components/TrackTable.tsx", import.meta.url), "utf8");
    // The table never subscribes to the store: the cell is rendered only in the «Κυματομορφή» column's case.
    expect(table).not.toContain('from "../lib/waveStripStore"');
    // Nor to the structures: each cell reads its own track's (useStructureSummary), so a batch re-renders only the cells.
    expect(table).not.toContain('from "../lib/trackStructureStore"');
    expect(table).toMatch(/<WaveStripCell trackId=\{t.id\}[^\n]+duration=\{t.duration\}\s+tabIndex=\{isTabRow \? 0 : -1\} onPick=\{onPlayAt && !t.missing \? seconds => onPlayAt\(t, seconds\) : undefined\} \/>/);
    expect(typeof useWaveStrip).toBe("function");
  });

  test("joins the stores a removal empties", () => {
    const removed = readFileSync(new URL("../src/lib/removedTracks.ts", import.meta.url), "utf8");
    expect(removed).toContain("forgetWaveStrips(trackIds);");
  });
});

test("«Κυματομορφή» is in the column list, shown by default in both profiles", () => {
  const column = LIBRARY_COLUMNS.find(c => c.id === "wave");
  expect(column?.label).toBe("Κυματομορφή");
  expect(readTablePreferences(null, null, "dj").visibility.wave).toBe(true);
  expect(readTablePreferences(null, null, "therapy").visibility.wave).toBe(true);
});

describe("the twin vectors (backend/tests/fixtures/twins/wave_strip_vectors.json)", () => {
  const vectors = JSON.parse(readFileSync(new URL("../../backend/tests/fixtures/twins/wave_strip_vectors.json", import.meta.url), "utf8")) as {
    cases: { name: string; duration: number; strip: string; level: number[]; hue: number[]; sat: number[] }[];
    brightness: [number, number][];
  };

  test.each(vectors.cases.map(c => [c.name, c] as const))("decodes the backend's strip: %s", (_, c) => {
    const s = decodeStrip({ duration: c.duration, strip: c.strip })!;
    expect(s.duration).toBe(c.duration);
    expect([...s.level]).toEqual(c.level);
    expect([...s.colour].map(b => b >> 3)).toEqual(c.hue);
    expect([...s.colour].map(b => b & 7)).toEqual(c.sat);
  });

  test("the level's brightness is waveform_color.brightness", () => {
    expect(vectors.brightness.length).toBeGreaterThan(5);
    for (const [rms, expected] of vectors.brightness) expect(brightness(rms)).toBeCloseTo(expected, 9);
  });

  test("the grey taken back from quiet frames is the overview's", () => {
    const overview = readFileSync(new URL("../src/lib/overviewWaveform.ts", import.meta.url), "utf8");
    // overviewWaveform.ts: brightness (max - .2) / .8, known from .05 and a spread over 2/255, grey .2 * (1 - level).
    expect(overview).toContain("detailBrightness = clamp((maximum - .2) / .8)");
    expect(overview).toContain("detailBrightness >= .05 && maximum - Math.min(r, g, b) > 2 / 255");
    expect(overview).toContain("const gray = .2 * (1 - detailBrightness);");
    expect(backend).toContain("level = np.clip((maximum - .2) / .8, 0, 1)");
    expect(backend).toContain("known = (level >= .05) & (maximum - minimum > 2 / 255)");
    expect(backend).toContain("np.clip((c - .2 * (1 - level)) / safe, 0, 1)");
  });
});
