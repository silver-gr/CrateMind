// «Ενέργειες στο τέλος του μέρους», the pure rules: the next boundary, where a late jump lands, the queue, the tick click
// and every text.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { BeatGrid } from "../src/lib/beatGrid";
import { barsBetween } from "../src/lib/barsFromPlayhead";
import { nextPart } from "../src/lib/deckFacts";
import { cueJump } from "../src/lib/quantize";
import {
  END_MARGIN_S, PAUSE_AIM_S, PAUSE_FIRE_S, QUEUE_MAX, REFUSAL_KEYS, SECTION_END_REASONS, chipText, chipTitle, enqueue, itemText, landing,
  nextBoundary, refusalText, tickClick, type Item,
} from "../src/lib/preTrigger";
import type { StructureSection } from "../src/lib/trackStructure";

const BAR = 1.6; // 150 BPM
const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.4, estimated: false, overridden: false };
const sec = (startBar: number, bars: number, bass: boolean, start_s = startBar * BAR): StructureSection => ({ start_s, beats: bars * 4, bass, level: bass ? 0.8 : 0.3 });
// Intro from 1.2 s, main at bar 16, break at 48, main at 64, closing at 96; the track ends at bar 112.
const sections = [sec(0, 16, false, 1.2), sec(16, 32, true), sec(48, 16, false), sec(64, 32, true), sec(96, 16, false)];
const DUR = 112 * BAR;

let id = 1;
const item = (kind: Item["kind"], over: Partial<Item> = {}): Item =>
  ({ id: id++, kind, label: "", target: null, source: null, pad: null, at: null, loopRef: null, near: false, otherTrackId: null, ...over });

describe("nextBoundary", () => {
  test("the bars and name nextPart counts to", () => {
    for (const t of [3, 20, 40.1, 80, 120, 150]) {
      const b = nextBoundary(grid, 150, sections, t, DUR)!;
      const part = nextPart(grid, sections, t, DUR)!;
      expect(barsBetween(grid, t, b.time)).toBe(part.bars);
      expect(b.to).toBe(part.to);
    }
  });
  test("never section 0", () => {
    expect(nextBoundary(grid, 150, sections, 0.2, DUR)).toEqual({ time: 16 * BAR, to: "Κύριο μέρος", raw: 16 * BAR });
  });
  test("a start within 0.5 s is skipped", () => {
    expect(nextBoundary(grid, 150, sections, 16 * BAR - 0.4, DUR)!.raw).toBe(48 * BAR);
    expect(nextBoundary(grid, 150, sections, 16 * BAR - 0.6, DUR)!.raw).toBe(16 * BAR);
  });
  test("null in the last part, on an estimated grid, with a BPM the grid does not fit", () => {
    expect(nextBoundary(grid, 150, sections, 100 * BAR, DUR)).toBeNull();
    expect(nextBoundary({ ...grid, estimated: true }, 150, sections, 3, DUR)).toBeNull();
    expect(nextBoundary(grid, 120, sections, 3, DUR)).toBeNull();
    expect(nextBoundary(null, 150, sections, 3, DUR)).toBeNull();
  });
  test("without sections, the next phrase line further than 0.5 s ahead", () => {
    const phrased: BeatGrid = { ...grid, phrases: [0, 8 * BAR, 16 * BAR, 24 * BAR] };
    expect(nextBoundary(phrased, 150, [], 3, DUR)).toEqual({ time: 8 * BAR, to: "Φράση", raw: null });
    expect(nextBoundary(phrased, 150, null, 8 * BAR - 0.3, DUR)!.time).toBe(16 * BAR);
    expect(nextBoundary(phrased, 150, null, 24 * BAR + 1, DUR)).toBeNull();
  });
});

describe("landing", () => {
  const X = 40 * BAR, B = 20 * BAR;
  test("as far after X as the fire was after B", () => {
    expect(landing(X, B, B + 0.13, grid, DUR, false)).toBeCloseTo(X + 0.13, 9);
    expect(landing(X, B, B - 0.01, grid, DUR, false)).toBeCloseTo(X - 0.01, 9);
  });
  test("0.55 beat late lands 0.55 beat after X, never a beat behind", () => {
    expect(landing(X, B, B + 0.55 * 0.4, grid, DUR, false)).toBeCloseTo(X + 0.22, 9);
  });
  test("kept inside the track", () => {
    expect(landing(0.1, B, B - 1, grid, DUR, false)).toBe(0);
    expect(landing(DUR - 0.01, B, B + 0.3, grid, DUR, false)).toBeCloseTo(DUR - END_MARGIN_S, 9);
  });
  test("viaCue lands as a cue jump does", () => {
    for (const pos of [B + 0.05, B + 0.17, B + 0.31]) expect(landing(X, B, pos, grid, DUR, true)).toBe(cueJump(grid, pos, X, DUR));
  });
  test("no grid: in seconds", () => {
    expect(landing(30, 10, 10.37, null, DUR, false)).toBeCloseTo(30.37, 9);
  });
});

describe("enqueue", () => {
  test("first in, first out, at most four", () => {
    let items: Item[] = [];
    for (let i = 0; i < QUEUE_MAX; i++) {
      const r = enqueue(items, item("jump", { target: 10 * i }));
      if (!("items" in r)) throw new Error("refused");
      items = r.items;
    }
    expect(items.map(i => i.target)).toEqual([0, 10, 20, 30]);
    expect(enqueue(items, item("jump", { target: 99 }))).toEqual({ refused: "full" });
  });
  test("each kind toggles off", () => {
    const j = item("jump", { target: 5 }), p = item("pause"), l = item("loop");
    expect(enqueue([j], item("jump", { target: 5.0005 }))).toEqual({ items: [] });
    expect(enqueue([l, p], item("pause"))).toEqual({ items: [l] });
    expect(enqueue([j, l], item("loop"))).toEqual({ items: [j] });
    expect("items" in enqueue([j], item("jump", { target: 5.01 }))).toBe(true);
  });
  test("a pause is always last", () => {
    const p = item("pause");
    expect(enqueue([p], item("jump", { target: 3 }))).toEqual({ refused: "after-pause" });
    expect(enqueue([p], item("loop"))).toEqual({ refused: "after-pause" });
  });
  test("a start is alone: toggled, replaced, and nothing goes onto it", () => {
    const s = item("start", { target: 12 });
    expect(enqueue([s], item("start", { target: 12.0004 }))).toEqual({ items: [] });
    const other = item("start", { target: 30 });
    expect(enqueue([s], other)).toEqual({ items: [other] });
    expect(enqueue([item("jump", { target: 1 })], other)).toEqual({ items: [other] });
    for (const kind of ["jump", "pause", "loop"] as const) expect(enqueue([s], item(kind, { target: 3 }))).toEqual({ refused: "paused" });
  });
});

describe("tickClick", () => {
  const e = (o: Partial<{ shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }> = {}) => ({ shiftKey: false, metaKey: false, ctrlKey: false, ...o });
  test("on a Mac", () => {
    expect(tickClick(e({ ctrlKey: true }), true, true)).toBe("menu");
    expect(tickClick(e({ ctrlKey: true }), true, false)).toBe("menu");
    expect(tickClick(e({ ctrlKey: true, shiftKey: true }), true, true)).toBe("menu");
    expect(tickClick(e({ shiftKey: true }), true, true)).toBe("queue");
    expect(tickClick(e({ metaKey: true }), true, true)).toBe("align");
    expect(tickClick(e({ shiftKey: true }), true, false)).toBe("seek");
    expect(tickClick(e({ metaKey: true }), true, false)).toBe("seek");
    expect(tickClick(e(), true, true)).toBe("seek");
  });
  test("elsewhere", () => {
    expect(tickClick(e({ ctrlKey: true }), false, true)).toBe("align");
    expect(tickClick(e({ ctrlKey: true }), false, false)).toBe("seek");
    expect(tickClick(e({ metaKey: true }), false, true)).toBe("seek");
    expect(tickClick(e({ shiftKey: true }), false, true)).toBe("queue");
    expect(tickClick(e(), false, true)).toBe("seek");
  });
});

describe("texts", () => {
  const ALLOWED = new Set(["beatgrid", "Sync", "deck", "Deck", "pad", "loop", "Loop", "tempo", "set", "play"]);
  // The deck's letter only after «Deck».
  const latin = (text: string) => [...text.replace(/Deck [AB]\b/g, "Deck").matchAll(/[A-Za-z]+/g)].map(m => m[0]).filter(w => !ALLOWED.has(w));
  test("every refusal is Greek, with and without a deck letter", () => {
    expect(REFUSAL_KEYS.length).toBe(23);
    for (const why of REFUSAL_KEYS) {
      for (const other of [undefined, "A", "B"] as const) {
        const text = refusalText(why, other);
        expect(text.length).toBeGreaterThan(10);
        expect(text).toMatch(/[α-ω]/);
        expect(text).not.toContain("{o}");
        expect(latin(text)).toEqual([]);
      }
    }
    expect(refusalText("start-other-loop", "B")).toBe("Ξεκίνα μαζί: το Deck B παίζει loop.");
    expect(refusalText("full")).toContain(String(QUEUE_MAX));
    expect(SECTION_END_REASONS.full).toContain(String(QUEUE_MAX));
    for (const reason of Object.values(SECTION_END_REASONS)) expect(latin(reason)).toEqual([]);
  });
  test("items, chip and tooltip", () => {
    const jump = item("jump", { label: "Drop 2:31", target: 151 });
    const pause = item("pause");
    expect(itemText(jump, "B")).toBe("→ Drop 2:31");
    expect(itemText(pause, "B")).toBe("→ παύση");
    expect(itemText(item("loop"), "B")).toBe("→ loop");
    expect(itemText(item("loop", { label: "Break" }), "B")).toBe("→ loop: Break");
    expect(chipText([jump], "B")).toBe("Στο τέλος → Drop 2:31");
    expect(chipText([jump, pause], "B")).toBe("Στο τέλος → Drop 2:31 +1");
    expect(chipTitle([jump, pause], "B")).toBe("1. Drop 2:31 · 2. παύση. Κλικ για ακύρωση");
    const start = item("start", { label: "Drop", target: 40 });
    expect(chipText([start], "A")).toBe("Ξεκινά με το επόμενο μέρος του Deck A · Drop");
    expect(chipText([item("start", { target: 40 })], "A")).toBe("Ξεκινά με το επόμενο μέρος του Deck A");
    expect(chipTitle([start], "A")).toContain("Με Sync τα beats κλειδώνουν");
    expect(chipTitle([start], "A")).toMatch(/Κλικ για ακύρωση$/);
  });
});

describe("the pause is aimed before the engine's stop is heard", () => {
  test("PAUSE_AIM_S covers the stop's hold and fade, read from the engine's source", () => {
    const src = readFileSync(new URL("../src/lib/audio/stretchDeck.ts", import.meta.url), "utf8");
    const stop = src.match(/const STOP_AFTER_S = ([\d.]+);/);
    const fade = src.match(/const FADE_S = ([\d.]+);/);
    if (!stop || !fade) throw new Error("STOP_AFTER_S or FADE_S could not be read from stretchDeck.ts");
    expect(PAUSE_AIM_S).toBeGreaterThanOrEqual(Number(stop[1]) + Number(fade[1]));
    expect(PAUSE_FIRE_S).toBeGreaterThan(PAUSE_AIM_S);
  });
});
