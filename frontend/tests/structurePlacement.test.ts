import { describe, expect, test } from "bun:test";
import type { BeatGrid } from "../src/lib/beatGrid";
import { eqAt, leadBars, ringLeadBars } from "../src/lib/transitions/curves";
import { barsForIntro, bassEntryS, bassStopS, entrance, firstBarLine, phraseBars, structureInStart, structureLine, structureOutStart, swapBar, type LaneStructure } from "../src/lib/transitions/structurePlacement";
import { EQ_CURVES, FILTER_CURVES, type EqCurve } from "../src/lib/transitions/types";

/** 120 BPM: 2 s bars, 16 s phrases. */
const grid = (phrases?: number[]): BeatGrid => ({ kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false, phrases });
/** Sections from [start_s, bass] pairs. */
const structure = (...parts: [number, boolean][]): LaneStructure => ({
  sections: parts.map(([start_s, bass]) => ({ start_s, beats: 64, bass, level: bass ? 1 : 0 })),
});
const every16 = (from: number, to: number) => Array.from({ length: Math.floor((to - from) / 16) + 1 }, (_, i) => from + i * 16);

describe("swapBar", () => {
  const HALF: EqCurve[] = ["bass_swap_center", "bass_swap_staged", "three_band"], START: EqCurve[] = ["bass_swap_start", "fade_out_start"];
  test("every EQ curve at 8, 4, 2 and 1 bars", () => {
    for (const bars of [8, 4, 2, 1]) for (const eq of EQ_CURVES) {
      const recipe = eq === "bass_swap_beat" ? leadBars(bars) : eq === "bass_swap_ring" ? ringLeadBars(bars) : null;
      expect(swapBar(eq, "none", bars)).toBe(recipe ?? (START.includes(eq) ? 0 : HALF.includes(eq) ? Math.floor(bars / 2) : bars));
    }
    expect(swapBar("bass_swap_center", "lpf_in_lpf_out", 8)).toBe(4);
    expect(swapBar("bass_swap_center", "none", 1)).toBe(0);
    // An echo cut at the middle has no EQ to read it from; the older one keeps the window end it was placed by.
    expect(swapBar("none", "none", 8, "echo_line")).toBe(4);
    expect(swapBar("none", "none", 8, "echo_out")).toBe(8);
  });
  test("an incoming high-pass puts the bass at the window end, whatever the EQ", () => {
    for (const filter of ["hpf_in", "hpf_in_hpf_out", "hpf_in_lpf_out"] as const) for (const eq of EQ_CURVES) {
      expect(swapBar(eq, filter, 8)).toBe(8);
    }
  });
  test("the swap curves agree with eqAt: the incoming lows pass the outgoing's near k / bars", () => {
    for (const eq of ["bass_swap_start", "fade_out_start", "bass_swap_center", "bass_swap_staged", "three_band", "bass_swap_end", "bass_swap_beat", "bass_swap_ring", "top_first"] as const) {
      let cross = 1;
      for (let i = 0; i <= 1000; i++) {
        const e = eqAt(eq, i / 1000, 1 / 32);
        if (e.in.lo >= e.out.lo) { cross = i / 1000; break; }
      }
      expect(Math.abs(cross - swapBar(eq, "none", 8) / 8)).toBeLessThanOrEqual(0.1);
    }
  });
});

describe("barsForIntro", () => {
  test("every EQ/filter family: end swaps take k, centre swaps 2k, start swaps cannot hold an intro", () => {
    for (const eq of EQ_CURVES) for (const filter of FILTER_CURVES) for (const k of [1, 4, 8, 16, 17, 32, 33]) {
      const end = ["hpf_in", "hpf_in_hpf_out", "hpf_in_lpf_out"].includes(filter);
      const start = ["bass_swap_start", "fade_out_start"].includes(eq);
      const centre = ["bass_swap_center", "bass_swap_staged", "three_band"].includes(eq);
      if (!end && (eq === "bass_swap_beat" || eq === "bass_swap_ring")) continue;   // the recipes place themselves (recipePlacement)
      const bars = end ? k : start ? null : centre ? 2 * k : k;
      expect(barsForIntro(k, eq, filter)).toBe(bars != null && bars <= 32 ? bars : null);
    }
  });
  test("zero, negative, fractional and nonfinite leads cannot hold an intro", () => {
    for (const k of [0, -1, 1.5, NaN, Infinity]) expect(barsForIntro(k, "bass_swap_center", "none")).toBeNull();
  });
});

describe("bass entry and stop", () => {
  test("the first bass after an intro, on its bar", () => {
    expect(bassEntryS(structure([0, false], [32.4, true], [150, false]), grid(), 200)).toBe(32);
  });
  test("after a build-up the entry is the drop", () => {
    const built: LaneStructure = { sections: [{ start_s: 0, beats: 64, bass: false, level: 0 }, { start_s: 32, beats: 32, bass: true, level: 0.6, kind: "buildup" },
      { start_s: 48, beats: 200, bass: true, level: 1 }, { start_s: 150, beats: 64, bass: false, level: 0 }] };
    expect(bassEntryS(built, grid(), 200)).toBe(48);
    expect(bassStopS(built)).toBe(150);
  });
  test("a first bass two beats inside a bar keeps its beat", () => {
    expect(bassEntryS(structure([0, false], [33, true], [150, false]), grid(), 200)).toBe(33);
    expect(bassEntryS(structure([0, false], [33.5, true], [150, false]), grid(), 200)).toBe(34);
  });
  test("where the count starts two beats from the section (the analysis moved it), the entry is that phrase line", () => {
    const late = structure([0, false], [33, true], [150, false]);
    expect(bassEntryS(late, grid(every16(2, 192)), 200)).toBe(34);
    expect(bassEntryS(late, grid(every16(0, 192)), 200)).toBe(32);
    expect(bassEntryS(late, grid(every16(1, 192)), 200)).toBe(33);
    expect(bassEntryS(late, grid([16, 31, 47]), 200)).toBe(33);   // four beats away is another phrase
    expect(structureInStart(grid(every16(2, 192)), 200, late, 16, 0)).toBe(18);
  });
  test("bass from the first beat, or past the track's half: none", () => {
    expect(bassEntryS(structure([0, true], [150, false]), grid(), 200)).toBeNull();
    expect(bassEntryS(structure([0, false], [102, true]), grid(), 200)).toBeNull();
    expect(bassEntryS(structure([0, false]), grid(), 200)).toBeNull();
  });
  test("a short first bass before a pause and a real drop is a teaser: the drop is the entrance", () => {
    // The owner's pair of 2026-12-23, in bars of 2 s: 4 of intro, 4 with bass, a 12-bar pause, then the drop.
    const part = (start_s: number, bars: number, bass: boolean) => ({ start_s, beats: 4 * bars, bass, level: bass ? 1 : 0 });
    const teaser: LaneStructure = { sections: [part(0, 4, false), part(8, 4, true), part(16, 12, false), part(40, 64, true), part(168, 16, false)] };
    expect(entrance(teaser, grid(), 400)).toEqual({ atS: 40, index: 3, teaser: true });
    expect(bassEntryS(teaser, grid(), 400)).toBe(40);
    // Two parts with bass in a row are one stay: 8 + 7 bars is still a teaser, 8 + 8 is not.
    expect(entrance({ sections: [part(0, 4, false), part(8, 8, true), part(24, 7, true), part(38, 12, false), part(62, 64, true)] }, grid(), 400))
      .toEqual({ atS: 62, index: 4, teaser: true });
    expect(entrance({ sections: [part(0, 4, false), part(8, 8, true), part(24, 8, true), part(40, 12, false), part(64, 64, true)] }, grid(), 400))
      .toEqual({ atS: 8, index: 1, teaser: false });
    // A teaser from the first bar gives way to its drop too.
    expect(entrance({ sections: [part(0, 4, true), part(8, 12, false), part(32, 64, true)] }, grid(), 400)).toEqual({ atS: 32, index: 2, teaser: true });
  });
  test("the first bass stays the entrance when it stays 16 bars, the pause is short, the next part is no drop or the drop is late", () => {
    const part = (start_s: number, bars: number, bass: boolean, extra = {}) => ({ start_s, beats: 4 * bars, bass, level: bass ? 1 : 0, ...extra });
    const first = { atS: 8, index: 1, teaser: false };
    expect(entrance({ sections: [part(0, 4, false), part(8, 16, true), part(40, 12, false), part(64, 64, true)] }, grid(), 400)).toEqual(first);
    expect(entrance({ sections: [part(0, 4, false), part(8, 4, true), part(16, 3, false), part(22, 64, true)] }, grid(), 400)).toEqual(first);
    // The owner's own answer on the next part («δεν είναι drop») keeps the first bass.
    expect(entrance({ sections: [part(0, 4, false), part(8, 4, true), part(16, 12, false), part(40, 64, true, { drop_verdict: false })] }, grid(), 400)).toEqual(first);
    expect(entrance({ sections: [part(0, 4, false), part(8, 4, true), part(16, 12, false), part(40, 64, true)] }, grid(), 70)).toEqual(first);
    expect(entrance({ sections: [part(0, 4, false), part(8, 4, true), part(16, 12, false)] }, grid(), 400)).toEqual(first);
  });
  test("the bass stop is the outro's start; none when the track ends with bass", () => {
    expect(bassStopS(structure([0, false], [32, true], [64, false], [96, true], [160.5, false]))).toBe(160.5);
    expect(bassStopS(structure([0, false], [32, true]))).toBeNull();
  });
});

describe("firstBarLine", () => {
  const from = (anchor: number): BeatGrid => ({ kind: "straight", anchor, period: 0.5, estimated: false, overridden: false });
  test("a bar line a few milliseconds before 0:00 is the track's first, as the detector stores it", () => {
    // 2,462 of the owner's 4,717 grids start 0 to 30 ms before 0:00 (median 2 ms): taking the next bar line cost them a bar of intro.
    expect(firstBarLine(from(-0.004))).toBeCloseTo(-0.004, 9);
    expect(firstBarLine(from(-0.03))).toBeCloseTo(-0.03, 9);
    expect(firstBarLine(from(0))).toBe(0);
  });
  test("a bar line further before 0:00 is not: the first one after it", () => {
    expect(firstBarLine(from(-0.3))).toBeCloseTo(1.7, 9);
    expect(firstBarLine(from(0.65))).toBeCloseTo(0.65, 9);
    expect(firstBarLine(from(-0.031))).toBeCloseTo(1.969, 9);
  });
});

describe("structureLine", () => {
  test("a beat or less off the bar line goes to the bar line; two beats off keeps its nearest beat", () => {
    for (const [t, at] of [[32, 32], [32.2, 32], [32.5, 32], [32.7, 32], [32.8, 33], [33, 33], [33.2, 33], [33.3, 34], [33.5, 34], [33.9, 34], [-1, -1], [-0.5, 0]]) {
      expect(structureLine(grid(), t)).toBeCloseTo(at, 12);
    }
  });
  test("a list grid keeps its own beat", () => {
    const times = Array.from({ length: 80 }, (_, i) => i * 0.5 + (i % 3 === 0 ? 0.02 : 0));
    const list: BeatGrid = { kind: "list", times, downIndex: 2, estimated: false, overridden: false };
    expect(structureLine(list, times[44] + 0.1)).toBe(times[44]);
    expect(structureLine(list, times[43])).toBe(times[42]);
    expect(structureLine(list, times[45])).toBe(times[46]);
  });
});

describe("phraseBars", () => {
  test("each line on its nearest bar, or on its own beat two beats off it, duplicates dropped", () => {
    expect(phraseBars(grid([16, 32.5, 33, 47, 48.4, 63.9]))).toEqual([16, 32, 33, 47, 48, 64]);
    expect(phraseBars(grid())).toEqual([]);
  });
});

describe("structureOutStart", () => {
  const s = structure([0, false], [32, true], [160, false]);
  test("the swap sits on the phrase line where the bass stops", () => {
    expect(structureOutStart(grid(every16(0, 192)), 200, s, 8, 8)).toBe(144);
    expect(structureOutStart(grid(every16(0, 192)), 200, s, 8, 4)).toBe(152);
    expect(structureOutStart(grid(every16(0, 192)), 200, s, 4, 0)).toBe(160);
  });
  test("a bass stop one beat after a bar line counts as that bar", () => {
    expect(structureOutStart(grid(every16(0, 192)), 200, structure([0, false], [32, true], [160.5, false]), 8, 8)).toBe(144);
    expect(structureOutStart(grid(every16(0, 192)), 200, structure([0, false], [32, true], [159.5, false]), 8, 8)).toBe(144);
  });
  test("an off-bar phrase line moves to its bar", () => {
    expect(structureOutStart(grid([128.5, 144.5, 160.5]), 200, s, 8, 8)).toBe(144);
  });
  test("phrase lines two beats inside the bars: the swap keeps their beat, wherever within half a bar the bass stops", () => {
    const lines = every16(0, 192).map(t => t + 1);
    for (const stop of [160, 160.5, 161, 161.5, 162]) {
      expect(structureOutStart(grid(lines), 200, structure([0, false], [33, true], [stop, false]), 8, 8)).toBe(145);
    }
    expect(structureOutStart(grid(lines), 200, structure([0, false], [33, true], [161, false]), 8, 4)).toBe(153);
  });
  test("a bass that stops two beats before a phrase line still ends on that line, not a phrase earlier", () => {
    expect(structureOutStart(grid(every16(0, 192)), 200, structure([0, false], [32, true], [159, false]), 8, 8)).toBe(144);
    expect(structureOutStart(grid(every16(0, 192)), 200, structure([0, false], [32, true], [158, false]), 8, 8)).toBe(128);
  });
  test("bass that never stops: the latest line whose window fits", () => {
    // Swap at the end: 192 + 0 ≤ 200. Swap at the start of 8 bars: 192 + 16 > 200, so 176.
    expect(structureOutStart(grid(every16(0, 192)), 200, structure([0, false], [32, true]), 8, 8)).toBe(176);
    expect(structureOutStart(grid(every16(0, 192)), 200, structure([0, false], [32, true]), 8, 0)).toBe(176);
  });
  test("no line fits, or only lines in the first half: none", () => {
    expect(structureOutStart(grid(), 200, s, 8, 8)).toBeNull();
    expect(structureOutStart(grid(every16(0, 96)), 200, s, 8, 8)).toBeNull();
    expect(structureOutStart(grid(every16(0, 192)), 200, structure([0, false], [32, true], [90, false]), 8, 8)).toBeNull();
    // Half is 100: the line at 112 is the first that counts.
    expect(structureOutStart(grid(every16(0, 192)), 200, structure([0, false], [32, true], [112, false]), 8, 8)).toBe(96);
  });
  test("the window never starts before the first bar line or `notBeforeS`", () => {
    expect(structureOutStart(grid([8]), 12, structure([0, true], [8, false]), 8, 8)).toBeNull();
    expect(structureOutStart(grid(every16(0, 192)), 200, s, 8, 8, 144)).toBe(144);
    expect(structureOutStart(grid(every16(0, 192)), 200, s, 8, 8, 144.5)).toBeNull();
    // Bass never stops: a later line is still ahead of the playhead.
    expect(structureOutStart(grid(every16(0, 192)), 200, structure([0, false], [32, true]), 8, 8, 150)).toBe(176);
  });
});

describe("structureInStart", () => {
  const s = structure([0, false], [32, true]);
  test("the lead before the first bass, on a bar line", () => {
    expect(structureInStart(grid(), 200, s, 16, 0)).toBe(16);
    expect(structureInStart(grid(), 200, s, 8.7, 0)).toBe(24);
    expect(structureInStart(grid(), 200, s, 0, 0)).toBe(32);
  });
  test("a bass two beats inside a bar: whole bars before it, so it lands on the swap", () => {
    const half = structure([0, false], [33, true]);
    expect(structureInStart(grid(), 200, half, 16, 0)).toBe(17);
    expect(structureInStart(grid(), 200, half, 8.7, 0)).toBe(25);
    expect(structureInStart(grid(), 200, half, 0, 0)).toBe(33);
    expect(structureInStart(grid(), 200, half, 34, 0)).toBeNull();
  });
  test("none when the bass is closer than the lead, or there is no entry", () => {
    expect(structureInStart(grid(), 200, s, 40, 0)).toBeNull();
    expect(structureInStart(grid(), 200, s, 16, 18)).toBeNull();
    expect(structureInStart(grid(), 200, structure([0, true]), 16, 0)).toBeNull();
  });
});
