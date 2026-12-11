// «Sync φράσης»: the parts of a deck in its grid's beats, where it stands among them, and the move that puts its part change
// on the other deck's. Hand-built grids and structures only.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { beatPosition, timeAtBeat, type BeatGrid } from "../src/lib/beatGrid";
import { lockStep } from "../src/lib/deckSync";
import type { MixDeck } from "../src/lib/mixPoint";
import {
  END_NAME, PHRASE_BEATS, PHRASE_FALLBACK_BARS, PHRASE_MENU_REASONS, PHRASE_NAME, PHRASE_WHYS, moveBars, phraseAlign, phraseAligned,
  phraseMap, phraseSpot, phraseWhyText, type PhraseMap, type PhraseMove,
} from "../src/lib/phraseSync";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";
import { simulateLock } from "./syncLockSim";

const steady = (period: number, anchor = 0): BeatGrid => ({ kind: "straight", anchor, period, estimated: false, overridden: false });
const G = steady(0.4);   // 150 BPM: a bar is 1.6 s
const BAR = 1.6;
const sec = (start_s: number, bars: number, bass: boolean, kind?: string): StructureSection =>
  ({ start_s, beats: bars * 4, bass, level: bass ? 0.8 : 0.3, ...(kind ? { kind } : {}) });
const structure = (sections: StructureSection[], quality = 0.9, phrases: number[] = []): TrackStructure =>
  ({ track_id: 1, version: 4, quality, sections, anchors: [], phrases });

/** Eight 16-bar parts (bass on every second): bounds every 64 beats, closing at bar 128. */
const PARTS16 = structure(Array.from({ length: 8 }, (_, i) => sec(i * 16 * BAR, 16, i % 2 === 1)));
/** Intro 32 bars, build-up 8, drop at bar 40 (64 bars), closing 16. */
const BUILD = structure([sec(0, 32, false), sec(32 * BAR, 8, true, "buildup"), sec(40 * BAR, 64, true), sec(104 * BAR, 16, false)]);
/** One 32-bar part then four 16-bar ones. */
const LONG = structure([sec(0, 32, false), ...Array.from({ length: 4 }, (_, i) => sec((32 + 16 * i) * BAR, 16, i % 2 === 0))]);

const DUR = 128 * BAR + 1;
const deck = (beat: number, s: TrackStructure | null | undefined, over: Partial<MixDeck> = {}): MixDeck =>
  ({ grid: G, bpm: 150, position: timeAtBeat(over.grid ?? G, beat), duration: DUR, structure: s, ...over });
const map = (d: MixDeck): PhraseMap => { const m = phraseMap(d); if (typeof m === "string") throw new Error(`no map: ${m}`); return m; };
const moved = (a: ReturnType<typeof phraseAlign>): PhraseMove => { if (!a.ok) throw new Error(`refused: ${a.why}`); return a.move; };
function expectMove(a: ReturnType<typeof phraseAlign>, beats: number, rest: Partial<PhraseMove>) {
  const m = moved(a);
  expect(m.moveBeats).toBeCloseTo(beats, 9);
  expect(m).toMatchObject(rest);
}

describe("constants", () => {
  test("phrases of 8 bars, as the backend's phrase lines; never the lanes' drawing block", () => {
    expect(PHRASE_FALLBACK_BARS).toBe(8);
    expect(PHRASE_BEATS).toBe(32);
    expect(readFileSync(new URL("../src/lib/phraseSync.ts", import.meta.url), "utf8")).not.toContain("./gridStyle");
  });
  test("PHRASE_BEATS is the backend's", () => {
    const python = readFileSync(new URL("../../backend/app/services/track_structure.py", import.meta.url), "utf8");
    const found = python.match(/^PHRASE_BEATS = (\d+)/m);
    if (!found) throw new Error("UNKNOWN: PHRASE_BEATS was not found in track_structure.py, so the two values were not compared");
    expect(Number(found[1])).toBe(PHRASE_BEATS);
  });
});

describe("phraseMap", () => {
  test("a build-up's start is no bound, the drop after it is; each bound carries its section's name; the closing one «Τέλος»", () => {
    const m = map(deck(0, BUILD));
    expect(m.level).toBe("sections");
    expect(m.bounds).toEqual([0, 160, 416, 480]);
    expect(m.names).toEqual(["Εισαγωγή", "Drop", "Κλείσιμο", END_NAME]);
    expect(m.parts.map(p => p.name)).toEqual(["Εισαγωγή", "Build-up", "Drop", "Κλείσιμο"]);
  });
  test("two starts under 4 beats apart give one bound and one name", () => {
    const s = structure([sec(0, 16, false), sec(64 * 0.4, 0.5, true), sec(66 * 0.4, 15.5, false), sec(128 * 0.4, 16, true)]);
    const m = map(deck(0, s));
    expect(m.bounds).toEqual([0, 64, 128, 192]);
    expect(m.names).toEqual(["Εισαγωγή", "Κύριο μέρος", "Drop", END_NAME]);   // the bass after the short stop returns: «Drop»
  });
  test("an unsure or missing structure counts phrases from the grid's phrase lines, extended in 8-bar steps", () => {
    const lined: BeatGrid = { ...G, phrases: [0, 32 * 0.4, 64 * 0.4] };
    for (const s of [structure(BUILD.sections, 0.79), null]) {
      const m = map(deck(0, s, { grid: lined, duration: 50 }));
      expect(m.level).toBe("phrases");
      expect(m.bounds).toEqual([0, 32, 64, 96]);
      expect(m.names.every(n => n === PHRASE_NAME)).toBe(true);
      expect(m.parts).toEqual([]);
    }
  });
  test("without lines: multiples of 32 beats inside the track", () => {
    expect(map(deck(0, null, { duration: 50 })).bounds).toEqual([0, 32, 64, 96]);
    // A grid whose first beat comes late: the multiple of 32 before it is still inside the track.
    expect(map(deck(0, null, { grid: steady(0.4, 13.3), duration: 50 })).bounds).toEqual([-32, 0, 32, 64]);
  });
  test("loading while the structure loads; «grid» on an estimated grid", () => {
    expect(phraseMap(deck(0, undefined))).toBe("loading");
    expect(phraseMap(deck(0, BUILD, { grid: { ...G, estimated: true } }))).toBe("grid");
  });
});

describe("phraseSpot", () => {
  test("bar 9 of a 16-bar part", () => {
    const spot = phraseSpot(map(deck(0, PARTS16)), 8 * BAR);
    if (spot === "end") throw new Error("end");
    expect(spot).toMatchObject({ bar: 9, bars: 16, prev: 0, next: 64, before: null });
    expect(spot.progress).toBeCloseTo(0.5, 9);
  });
  test("a hair before the drop is already the drop, bar 1; inside a build-up the name is «Build-up» and next the drop", () => {
    const m = map(deck(0, BUILD));
    const drop = phraseSpot(m, timeAtBeat(G, 160 - 0.02));
    expect(drop).toMatchObject({ name: "Drop", bar: 1, prev: 160 });
    expect(phraseSpot(m, timeAtBeat(G, 140))).toMatchObject({ name: "Build-up", next: 160, nextName: "Drop" });
  });
  test("past the closing bound: the end", () => {
    expect(phraseSpot(map(deck(0, BUILD)), timeAtBeat(G, 490))).toBe("end");
  });
});

describe("phraseAlign", () => {
  test("reference in bar 9 of 16, own in bar 5 of 16: 16 beats forward; own in bar 9 already: none", () => {
    const ref = deck(96, PARTS16);
    expectMove(phraseAlign(deck(80, PARTS16), ref, 1), 16, { via: "next", refBars: 8, ownBars: 16 });
    expect(moved(phraseAlign(deck(96, PARTS16), ref, 1)).moveBeats).toBeCloseTo(0, 9);
  });
  test("own 2 bars past its part change, reference 2 bars before its own: back 16 beats", () => {
    expectMove(phraseAlign(deck(72, PARTS16), deck(120, PARTS16), 1), -16, { via: "prev" });
  });
  test("own on its drop after a 32-bar intro, reference 8 bars from its change: back 32 beats", () => {
    expectMove(phraseAlign(deck(160, BUILD), deck(96, PARTS16), 1), -32, { via: "prev", ownPart: "Drop", refBars: 8 });
  });
  test("own at the start of a 16-bar intro, reference 24 bars from its change: no room, with both numbers", () => {
    expect(phraseAlign(deck(0, PARTS16), deck(32, LONG), 1)).toEqual({ ok: false, why: "no-room", refBars: 24, ownBars: 16 });
  });
  test("a folded pair: own beats are reference beats / fold, and the move is the same real bars", () => {
    const ref = deck(96, PARTS16);
    const plain = moved(phraseAlign({ ...deck(0, PARTS16), position: 32 }, ref, 1));
    for (const [fold, period] of [[2, 0.8], [0.5, 0.2]] as const) {
      const g = steady(period);
      const own: MixDeck = { grid: g, bpm: 60 / period, position: 32, duration: DUR, structure: PARTS16 };
      const m = moved(phraseAlign(own, ref, fold));
      expect(m.moveBeats).toBeCloseTo(plain.moveBeats / fold, 9);
      expect(m.target).toBeCloseTo(plain.target, 9);
      expect(moveBars(m, fold)).toBe(moveBars(plain, 1));
    }
    expect(plain.target).toBeCloseTo(38.4, 9);
    expect(moveBars(plain, 1)).toBe(4);
  });
  test("on a beat list with a tempo change between the playhead and the target, the target is on the list's beats", () => {
    const times = Array.from({ length: 600 }, (_, i) => (i <= 150 ? i * 0.4 : 150 * 0.4 + (i - 150) * 0.375));
    const list: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false };
    const s = structure([0, 64, 128, 192, 256].map((b, i) => sec(timeAtBeat(list, b), 16, i % 2 === 1)));
    const own: MixDeck = { grid: list, bpm: 150, position: timeAtBeat(list, 130), duration: 300, structure: s };
    const m = moved(phraseAlign(own, deck(96, PARTS16), 1));
    expect(m.via).toBe("next");
    expect(m.moveBeats).toBeCloseTo(30, 9);
    expect(m.target).toBeCloseTo(150 * 0.4 + 10 * 0.375, 9);
    expect(beatPosition(list, m.target)).toBeCloseTo(160, 9);
  });
  test("idempotent: from every target there is nothing left to move, and the decks read as aligned", () => {
    let checked = 0;
    for (let i = 0; i < 200; i++) {
      for (let j = 0; j < 20; j++) {
        const own: MixDeck = { ...deck(0, BUILD), position: (i / 200) * (DUR - 1) };
        const ref: MixDeck = { ...deck(0, PARTS16), position: (j / 20) * (DUR - 1) + 0.37 };
        const a = phraseAlign(own, ref, 1);
        if (!a.ok) continue;
        checked++;
        const there = { ...own, position: a.move.target };
        const again = phraseAlign(there, ref, 1);
        if (!again.ok) throw new Error(`refused from its own target: ${again.why} (${i}, ${j})`);
        expect(Math.abs(again.move.moveBeats)).toBeLessThan(1e-6);
        expect(phraseAligned(there, ref, 1)).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe("phraseAligned", () => {
  test("one beat apart is not aligned; 0.4 beat is", () => {
    expect(phraseAligned(deck(80, PARTS16), deck(81, PARTS16), 1)).toBe(false);
    expect(phraseAligned(deck(80, PARTS16), deck(80.4, PARTS16), 1)).toBe(true);
  });
  test("one deck just past its change, the other just before its own: aligned", () => {
    expect(phraseAligned(deck(64.3, PARTS16), deck(127.9, PARTS16), 1)).toBe(true);
  });
  test("no grid: unknown", () => {
    expect(phraseAligned(deck(80, PARTS16, { grid: null }), deck(80, PARTS16), 1)).toBeNull();
  });
});

describe("the Sync lock after a phrase move", () => {
  test("the jump to the target needs at most one snap, and the beats stay together within 2 ms after it", () => {
    const own0 = 20 * BAR + 0.13, ref0 = 24 * BAR + 0.13;
    const move = moved(phraseAlign({ ...deck(0, PARTS16), position: own0 + 2 }, { ...deck(0, PARTS16), position: ref0 + 2 }, 1));
    expect(Math.abs(move.moveBeats)).toBeGreaterThan(1);
    const sim = simulateLock({ step: lockStep, own: { grid: G, position: own0 }, ref: { grid: G, position: ref0 }, seconds: 10, seek: { at: 2, to: move.target } });
    expect(sim.snaps).toBeLessThanOrEqual(1);
    const after = sim.errors.slice(20);
    expect(after.length).toBeGreaterThan(50);
    for (const e of after) expect(Math.abs(e)).toBeLessThan(0.002);
  });
});

describe("words", () => {
  test("every reason has a sentence and a short menu reason, with no reason code in either", () => {
    for (const why of PHRASE_WHYS) {
      const text = phraseWhyText(why, "A", "B", { refBars: 24, ownBars: 16 });
      expect(text.length).toBeGreaterThan(5);
      expect(PHRASE_MENU_REASONS[why].length).toBeGreaterThan(2);
      expect(text).not.toMatch(/[a-z]+-[a-z]+/);
      expect(PHRASE_MENU_REASONS[why]).not.toMatch(/[a-z]+-[a-z]+/);
    }
    const noRoom = phraseWhyText("no-room", "A", "B", { refBars: 24, ownBars: 16 });
    expect(noRoom).toContain("24");
    expect(noRoom).toContain("16");
    expect(phraseWhyText("no-room", "A", "B")).not.toMatch(/\d/);
  });
});
