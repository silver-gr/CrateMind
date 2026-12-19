import { describe, expect, test } from "bun:test";
import { buildBeatGrid, type BeatGrid } from "../src/lib/beatGrid";
import { mixPlan, type MixDeck } from "../src/lib/mixPoint";
import { planNextUpEntry, reachableNextUpEntry, sameNextUpEntry } from "../src/lib/nextUpEntry";
import type { StructureSection } from "../src/lib/trackStructure";

const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.375, estimated: false, overridden: false };
const section = (start_s: number, bars: number, bass: boolean): StructureSection => ({ start_s, beats: 4 * bars, bass, level: bass ? 0.8 : 0.2 });
const map = (sections: StructureSection[], quality = 0.9) => ({ quality, sections, anchors: [], phrases: [] });
const out: MixDeck = { grid, bpm: 160, position: 108, duration: 168, structure: map([section(0, 96, true), section(144, 16, false)]) };
const incoming: MixDeck = { grid, bpm: 160, position: 0, duration: 240, structure: map([
  section(0, 16, false), section(24, 32, true), section(72, 16, false), section(96, 32, true),
  { ...section(144, 32, true), changes: [{ start_s: 171, offset_beats: 72, kind: "pattern" }] },
  section(192, 8, false), section(204, 16, true), section(228, 8, false),
]) };
const plan = (from = out, to = incoming) => planNextUpEntry(from, to, { fold: 1, exit: "outro", preDropBars: 16 });

function available(choice: ReturnType<typeof plan>) {
  if (typeof choice === "string") throw new Error(choice);
  return choice;
}

describe("Next Up entry selection", () => {
  test("unconfirmed bar lines suppress timing on either deck, a manual downbeat restores it", () => {
    const entry = available(plan());
    for (const barConfidence of [0.35, NaN, undefined]) {
      const uncertain = { ...grid, source: "cratemind", barConfidence };
      expect(plan({ ...out, grid: uncertain })).toBe("grid-out");
      expect(plan(out, { ...incoming, grid: uncertain })).toBe("grid-in");
      expect(reachableNextUpEntry(out, { ...incoming, grid: uncertain }, entry, "outro")).toBeNull();
      expect(available(plan(out, { ...incoming, grid: { ...uncertain, overridden: true } })).placement.cue).toBe(72);
    }
  });

  test("decoded EOF rounding preserves a placement only when the advertised bar count survives", () => {
    const tail = (duration: number) => available(plan(out, { ...incoming, duration,
      structure: map(incoming.structure!.sections.slice(0, 5)) }));
    const entry = tail(192.0001);
    expect(entry.run.until).toBe("end");
    expect(sameNextUpEntry(entry, tail(192.0002))).toBe(true);
    expect(sameNextUpEntry(entry, tail(190.5))).toBe(false);
    expect(sameNextUpEntry(entry, available(plan()))).toBe(false);
  });

  test("chooses the sustained bass return from a 16-bar break, without counting its fill as a break", () => {
    const entry = available(plan());
    expect(entry.placement).toMatchObject({ cue: 72, pressAt: 120, leadBars: 16, drop: { time: 96 }, target: { kind: "outro", time: 144 } });
    expect(entry.beatsToPress / 4).toBe(8);
    expect(entry.run).toEqual({ bars: 64, until: "break", end: 192 });
    expect(reachableNextUpEntry({ ...out, position: 119 }, incoming, entry, "outro")).toBeTruthy();
    expect(reachableNextUpEntry({ ...out, position: 120.01 }, incoming, entry, "outro")).toBeNull();
  });

  test("rejects low quality, an expired exit and an out-of-file source", () => {
    expect(plan(out, { ...incoming, structure: { ...incoming.structure!, quality: 0.2 } })).toBe("structure-in");
    expect(plan({ ...out, position: 144.01 })).toBe("no-target");
    expect(plan(out, { ...incoming, duration: NaN })).toBe("no-target");
  });

  test("uses the saved cues only when their actual positions can align", () => {
    expect(available(plan({ ...out, exitCue: 141 }, { ...incoming, entryCue: 72 })).placement)
      .toMatchObject({ cue: 72, pressAt: 117, target: { kind: "cue", time: 141 } });
    expect(plan({ ...out, exitCue: 141.13 })).toBe("no-target");
    expect(plan(out, { ...incoming, entryCue: 72.16 })).toBe("no-target");
    expect(available(plan({ ...out, position: 132 }, { ...incoming, entryCue: 90 })).placement)
      .toMatchObject({ cue: 90, pressAt: 138, leadBars: 4, target: { kind: "outro", time: 144 } });
    expect(mixPlan(out, incoming, 1, null, "outro")).toMatchObject({ target: { kind: "outro", time: 144 } });
  });

  test("tries a later exit when the preferred break falls on the wrong side of an octave fold", () => {
    const from = { ...out, position: 90, duration: 204, structure: map([
      section(0, 96, true), section(144.375, 8, false), section(156.375, 16, true), section(180, 16, false),
    ]) };
    const to = { ...incoming, grid: { ...grid, period: 0.75 }, bpm: 80, duration: 216, structure: map([
      section(0, 8, false), section(24, 16, true), section(72, 16, false), section(120, 32, true),
    ]) };
    const evenBreak = { ...from, structure: map(from.structure.sections.map(s =>
      s.start_s === 144.375 ? { ...s, start_s: 144 } : s)) };
    const options = { fold: 2, exit: "break", preDropBars: 16 } as const;
    for (const candidate of [to, { ...to, entryCue: 72 }]) {
      expect(available(planNextUpEntry(evenBreak, candidate, options)).placement)
        .toMatchObject({ cue: 72, pressAt: 96, target: { kind: "break", time: 144 } });
      const entry = available(planNextUpEntry(from, candidate, options));
      expect(entry.placement).toMatchObject({ cue: 72, pressAt: 132, target: { kind: "outro", time: 180 } });
      expect(reachableNextUpEntry(from, candidate, entry, "break")).toBeTruthy();
      expect(planNextUpEntry({ ...from, exitCue: 144.375 }, candidate, options)).toBe("no-target");
      expect(available(planNextUpEntry({ ...from, exitCue: 179.25 }, candidate, options)).placement)
        .toMatchObject({ cue: 72, pressAt: 131.25, target: { kind: "cue", time: 179.25 } });
    }
  });

  test("counts full bars to EOF on the resolved grid after the incoming BPM was doubled by hand", () => {
    const doubled = buildBeatGrid({ bpm: 80, straight: true, anchor_s: 0, first_downbeat_index: null, beats: null }, 160, null);
    const to = { ...incoming, grid: doubled, duration: 216, structure: map([
      section(0, 8, false), section(24, 16, true), section(72, 16, false), section(120, 32, true),
    ]) };
    expect(available(plan(out, to)).run).toEqual({ bars: 64, until: "end", end: 216 });
  });

  test("refuses an EOF claim when the beat list has no coverage for the tail", () => {
    const times = Array.from({ length: 385 }, (_, i) => i * 0.375);
    const list: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false };
    const to = { ...incoming, grid: list, duration: 168, entryCue: 72, structure: map([
      section(0, 16, false), section(24, 32, true), section(72, 16, false), section(96, 48, true),
    ]) };
    expect(planNextUpEntry(out, to, { fold: 1, exit: "outro", preDropBars: 16 })).toBe("no-target");
    const shortTail = { ...to, duration: 144.1 };
    expect(available(planNextUpEntry(out, shortTail, { fold: 1, exit: "outro", preDropBars: 16 })).run)
      .toEqual({ bars: 32, until: "end", end: 144.1 });
  });

  test("measures a run to the file end with an irregular grid and applies an octave fold", () => {
    const times = Array.from({ length: 642 }, (_, i) => Math.min(i, 256) * 0.375 + Math.max(0, i - 256) * 0.384);
    const list: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: true };
    const to = { ...incoming, grid: list, duration: times[512], structure: map([
      section(0, 16, false), section(times[64], 32, true), section(times[192], 16, false), section(times[256], 64, true),
    ]) };
    const entry = available(planNextUpEntry(out, to, { fold: 0.5, exit: "outro", preDropBars: 16 }));
    expect(entry.placement).toMatchObject({ cue: 72, pressAt: 132, leadBars: 8, drop: { time: 96 } });
    expect(entry.run).toEqual({ bars: 64, until: "end", end: times[512] });
    expect(available(planNextUpEntry({ ...out, position: 90 }, to, { fold: 2, exit: "outro", preDropBars: 16 })).placement.pressAt).toBe(96);
  });
});
