import { describe, expect, test } from "bun:test";
import type { BeatGrid } from "../src/lib/beatGrid";
import { entryTimingFits } from "../src/lib/entryTiming";
import type { MixDeck, CuePlacement } from "../src/lib/mixPoint";
import { planNextUpEntry } from "../src/lib/nextUpEntry";

const straight: BeatGrid = { kind: "straight", anchor: 0, period: 0.375, estimated: false, overridden: false };
const deck = (grid: BeatGrid, bpm = 160): MixDeck => ({ grid, bpm, position: 0, duration: 300, structure: null });
const placement = (drop = 96, pressAt = 120): CuePlacement => ({
  cue: 72, drop: { time: drop, kind: "drop" }, placed: true, leadBars: (144 - pressAt) / 1.5,
  target: { time: 144, kind: "outro" }, pressAt,
});
function changing(startBeat: number, period: number, length = 640): BeatGrid {
  const times = Array.from({ length }, (_, n) =>
    0.375 * Math.min(n, startBeat) + period * Math.max(0, n - startBeat));
  return { kind: "list", times, downIndex: 0, estimated: false, overridden: false };
}

describe("Next Up timing throughout the lead-in", () => {
  test("the card cannot promise an unreachable saved entrance on a changing grid", () => {
    const section = (start_s: number, beats: number, bass: boolean) => ({ start_s, beats, bass, level: bass ? 1 : 0 });
    const structure = { quality: 0.94, anchors: [], phrases: [] };
    const a = { ...deck(straight), position: 108, duration: 168, exitCue: 144,
      structure: { ...structure, sections: [section(0, 384, true), section(144, 64, false)] } };
    const b = { ...deck(changing(192, 0.45)), entryCue: 72,
      structure: { ...structure, sections: [section(0, 192, true), section(72, 64, false), section(100.8, 256, true)] } };
    const opts = { fold: 1, exit: "outro", preDropBars: 16 } as const;
    expect(planNextUpEntry(a, b, opts)).toBe("no-target");
    const steady = { ...b, grid: straight, structure: {
      ...structure, sections: [section(0, 192, true), section(72, 64, false), section(96, 256, true)],
    } };
    expect(planNextUpEntry(a, steady, opts)).toMatchObject({ placement: { cue: 72, pressAt: 120 } });
  });

  test("a correct starting phase cannot rescue a 20% tempo change", () => {
    expect(entryTimingFits(deck(straight), deck(changing(192, 0.45)), placement(100.8), 1)).toBe(false);
    // Both endpoints have a normal tempo. An interior jump is still unsafe.
    const times = Array.from({ length: 640 }, (_, n) => 0.375 * n + 0.075 * Math.max(0, Math.min(20, n - 210)));
    const grid: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false };
    expect(entryTimingFits(deck(straight), deck(grid), placement(97.5), 1)).toBe(false);
    expect(entryTimingFits(deck(changing(320, 0.45)), deck(straight), {
      ...placement(), target: { kind: "outro", time: 148.8 },
    }, 1)).toBe(false);
  });

  test("a small, trackable change or a change well after the target is harmless", () => {
    expect(entryTimingFits(deck(straight), deck(changing(192, 0.384)), placement(96.576), 1)).toBe(true);
    expect(entryTimingFits(deck(straight), deck(changing(300, 0.45)), placement(), 1)).toBe(true);
  });

  test("checks the intended beat ratio with either octave fold and a zero lead", () => {
    const fast = deck({ ...straight, period: 0.1875 }, 320);
    const slow = deck({ ...straight, period: 0.75 }, 80);
    expect(entryTimingFits(deck(straight), fast, placement(), 0.5)).toBe(true);
    expect(entryTimingFits(deck(straight), slow, placement(), 2)).toBe(true);
    expect(entryTimingFits(deck(straight), deck(straight), placement(72, 144), 1)).toBe(true);
  });

  test("uncertain endpoints and a miscounted lead do not produce a launch", () => {
    expect(entryTimingFits(deck(straight), deck(changing(300, 0.375, 245)), placement(), 1)).toBe(false);
    expect(entryTimingFits(deck(straight), deck(straight), placement(94.5), 1)).toBe(false);
    expect(entryTimingFits(deck(straight), deck(straight, NaN), placement(), 1)).toBe(false);
  });
});
