// Where each recipe's window goes: the plan's own cases with the windows worked out by hand, and what must hold in all of them.
import { describe, expect, test } from "bun:test";
import { timeAfterBars, type BeatGrid } from "../src/lib/beatGrid";
import { leadBars, type Lane } from "../src/lib/transitions/curves";
import { planTransition, resolveAnchors, type LaneInput } from "../src/lib/transitions/planner";
import { transitionFlags, type FlagLane } from "../src/lib/transitions/flags";
import { applyPreset, HAND_PRESETS } from "../src/lib/transitions/presets";
import { recipeWindow } from "../src/lib/transitions/recipePlacement";
import { bassEntryS, bassStopS, phraseBars, structureLine } from "../src/lib/transitions/structurePlacement";
import type { Recipe, TransitionParams } from "../src/lib/transitions/types";
import type { TrackCue } from "../src/lib/types";

const barOf = (bpm: number) => 240 / bpm;
/** A steady grid with a phrase line every 8 bars, `offBeats` into the bar. */
const steady = (bpm = 120, offBeats = 0): BeatGrid => ({ kind: "straight", anchor: 0, period: 60 / bpm, estimated: false, overridden: false,
  phrases: Array.from({ length: 60 }, (_, i) => ((32 * i + offBeats) * 60) / bpm) });
const sections = (...parts: [number, boolean][]) => ({ quality: 1, sections: parts.map(([start_s, bass], i) => ({
  start_s, bass, level: bass ? 1 : 0, beats: Math.round(((parts[i + 1]?.[0] ?? start_s + 32) - start_s) * 2) })) });
const lane = (o: Partial<LaneInput>): LaneInput => ({ trackId: 1, grid: steady(), duration: 400, cues: [], rate: 1, onEngine: true, ...o });
const cue = (kind: TrackCue["kind"], s: number) => ({ id: 1, track_id: 1, kind, position_ms: s * 1000, label: null, created_at: "", updated_at: "" }) as TrackCue;
const of = (recipe: Recipe, o: Partial<TransitionParams> = {}, bpm = 130): TransitionParams => ({
  ...applyPreset(recipe, { preset: "fade", bars: 4, volume_curve: "smooth", eq_curve: "none", filter_curve: "none", loop_beats: null, out_anchor_s: null, in_anchor_s: null, tempo_match: true }, bpm), ...o });

/** 120 BPM on both sides, so a bar is 2 s. The outgoing bass stops on the line at bar 160 and `tail` bars follow it. */
const STOP = 160;
const leaving = (tail: number, o: Partial<LaneInput> = {}) => lane({ duration: 2 * (STOP + tail), structure: sections([0, false], [32, true], ...(tail ? [[2 * STOP, false] as [number, boolean]] : [])), ...o });
/** The incoming bass comes in after `intro` bars; the phrases are counted from it, as the analysis counts them. */
const entering = (intro: number, o: Partial<LaneInput> = {}) => {
  const first = 2 * (intro % 8);
  return lane({ grid: { ...steady(), phrases: Array.from({ length: 24 }, (_, i) => first + 16 * i) }, structure: sections(...(intro ? [[0, false] as [number, boolean]] : []), [2 * intro, true], [360, false]), ...o });
};

/** What must hold for every window a recipe gets. `breath`: bars without bass by design; `held`: the incoming bass sounds from the start and the EQ holds it. */
function checked(out: LaneInput, inn: LaneInput, p: TransitionParams, { breath = 0, held = false, pauseS = 0 } = {}) {
  const at = resolveAnchors(out, inn, p), plan = planTransition(out, inn, p);
  expect(plan.kind).toBe("mix");
  expect({ outStartS: plan.outStartS, inStartS: plan.inStartS, bars: plan.bars }).toEqual({ outStartS: at.outStartS, inStartS: at.inStartS, bars: at.bars });
  expect(plan.outStartS).toBeGreaterThanOrEqual(out.notBeforeS ?? 0);
  expect(plan.inStartS).toBeGreaterThanOrEqual(0);
  expect(plan.outEndS).toBeLessThanOrEqual(out.duration + 1e-6);
  expect(plan.inEndS).toBeLessThanOrEqual(inn.duration + 1e-6);
  const line = timeAfterBars(out.grid!, plan.outStartS, at.swapBar!);
  expect(Math.min(...phraseBars(out.grid!).map(t => Math.abs(t - line)))).toBeLessThan(1e-6);
  const s = inn.structure!, bassS = bassEntryS(s, inn.grid!, inn.duration) ?? structureLine(inn.grid!, s.sections[0].start_s);
  const rateIn = plan.rateIn ?? 1;
  if (!held) {
    const swapAudioS = (timeAfterBars(out.grid!, plan.outStartS, at.swapBar! + breath) - plan.outStartS) / out.rate;
    const landed = (bassS - plan.inStartS) / rateIn - swapAudioS;
    // The bass itself, or (moved on) a later line of its own 8-bar count.
    const phraseS = (timeAfterBars(inn.grid!, bassS, 8) - bassS) / rateIn;
    expect(Math.abs(landed - Math.round(landed / phraseS) * phraseS)).toBeLessThan(0.01);
    expect(landed).toBeLessThan(0.01);
  }
  // The basses as heard: each track's own, through its volume and its low EQ.
  const n = plan.curves!.n, stopS = bassStopS(out.structure!) ?? Infinity;
  const heard = (c: Lane, i: number) => c.volume[i] >= 0.5 && c.eqLo[i] > -0.5;
  let bothS = 0, noneS = 0;
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * plan.windowAudioS;
    const a = heard(plan.curves!.out, i) && plan.outStartS + t * out.rate < structureLine(out.grid!, stopS) - 1e-6;
    const b = heard(plan.curves!.in, i) && plan.inStartS + t * rateIn >= bassS - 0.02;
    if (a && b) bothS += plan.windowAudioS / n;
    if (!a && !b) noneS += plan.windowAudioS / n;
  }
  const beatAudioS = (timeAfterBars(out.grid!, line, 0.25) - line) / out.rate;
  expect(bothS).toBeLessThanOrEqual(beatAudioS + 0.05);
  if (!breath) expect(noneS).toBeLessThanOrEqual(pauseS + 0.3);   // the swap itself crosses over inside one beat
  return { ...at, line: Math.round((line / barOf(120)) * 100) / 100 };
}

const TAILS = [0, 3, 5, 9, 16, 28];
/** Bars, how many phrase lines before the stop's own the swap is, and the incoming start in bars. */
type Window = [bars: number, back: 0 | 1, inStart: number, breath?: number];

describe("bass_swap: intros against file tails, 48 bars asked", () => {
  const long = (intro: number): Window[] => [[24, 1, intro - 16], [24, 1, intro - 16], [24, 1, intro - 16], [48, 1, intro - 32], [48, 0, intro - 32], [48, 0, intro - 32]];
  const middle = (intro: number): Window[] => [[24, 1, intro - 16], [24, 1, intro - 16], [24, 1, intro - 16], [32, 1, intro - 16], [32, 0, intro - 16], [32, 0, intro - 16]];
  const TABLE: Record<number, Window[]> = {
    // Bass from the first beat: at most 24 bars, from the first bar line.
    0: [[24, 1, 0], [24, 1, 0], [24, 1, 0], [24, 0, 0], [24, 0, 0], [24, 0, 0]],
    6: [[4, 1, 4], [4, 0, 4], [8, 0, 2], [8, 0, 2], [8, 0, 2], [8, 0, 2]],
    9: [[16, 1, 1], [16, 1, 1], [16, 1, 1], [16, 0, 1], [16, 0, 1], [16, 0, 1]],
    16: middle(16), 17: middle(17), 24.5: middle(24.5), 32: long(32), 36: long(36), 52: long(52), 90: long(90),
  };
  const LEAD: Record<number, number> = { 48: 32, 32: 16, 24: 16, 16: 8, 8: 4, 4: 2 };
  for (const [intro, row] of Object.entries(TABLE)) test(`${intro} bars of intro`, () => {
    row.forEach(([bars, back, inStart], i) => {
      const got = checked(leaving(TAILS[i]), entering(Number(intro)), of("bass_swap"), { held: intro === "0" });
      expect([TAILS[i], got.bars, got.line, got.inStartS / 2, got.swapBar]).toEqual([TAILS[i], bars, STOP - 8 * back, inStart, LEAD[bars]]);
      expect(got.reasons).toEqual(intro === "0" ? ["structure_out"] : ["structure_out", "structure_in"]);
    });
  });
});

describe("bass_swap from a next track with bass from its start, asked 8 or 4 bars (keys that clash or are unknown)", () => {
  /** The swap in the next track's own bars, counted from its bass, and what the editor's own flags say. */
  const swapAt = (out: LaneInput, inn: LaneInput, bars: number, inBpm = 120) => {
    const p = of("bass_swap", { bars }), plan = planTransition(out, inn, p), k = resolveAnchors(out, inn, p).swapBar!;
    const swapS = plan.inStartS + ((timeAfterBars(out.grid!, plan.outStartS, k) - plan.outStartS) / out.rate) * (plan.rateIn ?? 1);
    const flags = transitionFlags(out as FlagLane, inn as FlagLane, {}, {}, p, { outStartS: plan.outStartS, inStartS: plan.inStartS, bars: plan.bars, rateIn: plan.rateIn });
    return { bars: plan.bars, startBar: Math.round((plan.inStartS / barOf(inBpm)) * 1e6) / 1e6, swapBar: Math.round((swapS / barOf(inBpm)) * 1e6) / 1e6, offPhrase: flags.offPhrase, eq: plan.curves!.in.eqLo[Math.floor(((k - 0.5) / plan.bars) * (plan.curves!.n - 1))] };
  };
  test("the swap falls on its own 8-bar phrase, so «Αυτόματο» never flags its own window; the bass is held until then", () => {
    for (const [asked, startBar] of [[8, 4], [4, 6]]) {
      expect(checked(leaving(16), entering(0), of("bass_swap", { bars: asked })).line).toBe(STOP);
      expect(swapAt(leaving(16), entering(0), asked)).toEqual({ bars: asked, startBar, swapBar: 8, offPhrase: false, eq: -1 });
    }
    // Longer ones start with the track, as before: their swap is on a phrase already.
    for (const [asked, swapBar] of [[24, 16], [16, 8]]) expect(swapAt(leaving(16), entering(0), asked)).toEqual({ bars: asked, startBar: 0, swapBar, offPhrase: false, eq: -1 });
  });
  test("at half or double the tempo the phrase is the next track's own", () => {
    const slow = lane({ grid: steady(90), duration: 176 * barOf(90), structure: sections([0, false], [40 * barOf(90), true], [160 * barOf(90), false]) });
    const fast = lane({ grid: steady(180), duration: 352 * barOf(180), structure: sections([0, false], [80 * barOf(180), true], [320 * barOf(180), false]) });
    const from = (bpm: number) => lane({ grid: steady(bpm), structure: sections([0, true]) });
    // 4 bars at 90 are 8 at 180, and 8 bars at 180 are 4 at 90.
    expect(swapAt(slow, from(180), 8, 180)).toMatchObject({ bars: 8, startBar: 0, swapBar: 8, offPhrase: false });
    expect(swapAt(fast, from(90), 16, 90)).toMatchObject({ bars: 16, startBar: 4, swapBar: 8, offPhrase: false });
  });
});

describe("journey: intros against file tails", () => {
  const TABLE: Record<number, Window[]> = {
    0: [[16, 1, 0], [16, 1, 0], [16, 1, 0], [16, 0, 0], [16, 0, 0], [16, 0, 0]],
    6: [[4, 1, 4], [4, 0, 4], [8, 0, 2], [8, 0, 2], [8, 0, 2], [8, 0, 2]],
    9: [[5, 1, 0, 8], [5, 1, 0, 8], [5, 0, 0, 8], [5, 0, 0, 8], [5, 0, 0, 8], [5, 0, 0, 8]],
    16: [[16, 1, 0, 8], [16, 1, 0, 8], [11, 0, 1, 8], [16, 0, 0, 8], [24, 0, 0, 8], [24, 0, 0, 8]],
    17: [[5, 1, 0, 16], [5, 1, 0, 16], [5, 0, 0, 16], [5, 0, 0, 16], [25, 0, 0, 8], [25, 0, 0, 8]],
    24.5: [[16, 1, 0.5, 16], [16, 1, 0.5, 16], [11, 0, 1.5, 16], [16, 0, 0.5, 16], [24, 0, 0.5, 16], [24, 0, 0.5, 16]],
    32: [[23, 1, 1, 16], [23, 1, 1, 16], [11, 0, 1, 24], [23, 0, 1, 16], [32, 0, 0, 16], [32, 0, 0, 16]],
    // With 8 bars of outro: at 33 a breath of 24 from the track's beginning costs as much as 16 with 2 bars skipped, and less skipped wins;
    // at 41 a breath of 24 with 2 bars skipped costs less than one of 32.
    33: [[17, 1, 0, 24], [17, 1, 0, 24], [11, 0, 2, 24], [17, 0, 0, 24], [33, 0, 0, 16], [33, 0, 0, 16]],
    41: [[23, 1, 2, 24], [23, 1, 2, 24], [11, 0, 2, 32], [23, 0, 2, 24], [41, 0, 0, 16], [41, 0, 0, 16]],
    36: [[20, 1, 0, 24], [20, 1, 0, 24], [8, 0, 0, 32], [20, 0, 0, 24], [36, 0, 0, 16], [36, 0, 0, 16]],
    52: [[23, 1, 5, 32], [23, 1, 5, 32], [11, 0, 13, 32], [23, 0, 5, 32], [52, 0, 0, 16], [52, 0, 0, 16]],
    90: [[23, 1, 43, 32], [23, 1, 43, 32], [11, 0, 51, 32], [23, 0, 43, 32], [64, 0, 10, 32], [64, 0, 10, 32]],
  };
  for (const [intro, row] of Object.entries(TABLE)) test(`${intro} bars of intro`, () => {
    row.forEach(([bars, back, inStart, breath = 0], i) => {
      const got = checked(leaving(TAILS[i]), entering(Number(intro)), of("journey"), { breath, held: intro === "0" });
      expect([TAILS[i], got.bars, got.line, got.inStartS / 2]).toEqual([TAILS[i], bars, STOP - 8 * back, inStart]);
      expect(got.reasons.includes("no_intro")).toBe(Number(intro) < 9);
      if (breath) expect(got.swapBar! + breath + got.inStartS / 2).toBeCloseTo(Number(intro), 9);
    });
  });
});

describe("journey: only the outro that is heard rings out", () => {
  const at = (out: LaneInput) => { const w = recipeWindow(out, entering(32), "journey", 24, of("journey"))!; return [w.bars, w.swapBar, w.outStartS / 2 + w.swapBar, w.inStartS / 2]; };
  test("a file's silent end is no outro: the window of the same file without it", () => {
    for (const silence of [4, 8, 24]) expect(at(leaving(silence, { soundEndS: 2 * STOP }))).toEqual(at(leaving(0)));
    expect(at(leaving(0))).toEqual([23, 15, STOP - 8, 1]);
  });
  test("a heard outro rings as long as it lasts, and its last hit may die away inside its last bar", () => {
    expect(at(leaving(24, { soundEndS: 2 * (STOP + 6) }))).toEqual(at(leaving(6)));   // 6 heard bars of 24: 4 ring
    expect(at(leaving(16, { soundEndS: 2 * (STOP + 16) - 0.8 }))).toEqual(at(leaving(16)));
    expect(at(leaving(16))).toEqual([32, 16, STOP, 0]);
    // From an exit cue at bar 144 the outro is counted from the change the cue gives, not from the cue.
    const cued = (soundBar: number) => at(leaving(24, { cues: [cue("exit", 288)], soundEndS: 2 * soundBar }));
    expect(cued(STOP + 24)).toEqual([32, 16, STOP, 0]);
    const short = cued(STOP + 6);
    expect(short[2] + (short[0] - short[1])).toBeLessThanOrEqual(STOP + 7);
  });
});

describe("the other recipes", () => {
  const at = (recipe: Recipe, intro: number, tail: number, o = {}) => {
    const got = checked(leaving(tail), entering(intro), of(recipe), o);
    return [got.bars, got.line, got.inStartS / 2, got.swapBar];
  };
  test("top_first: the whole length inside the intro, the bass on the window's end", () => {
    expect(at("top_first", 32, 0)).toEqual([16, STOP, 16, 16]);
    expect(at("top_first", 9, 5)).toEqual([8, STOP, 1, 8]);
    expect(at("top_first", 6, 5)).toEqual([4, STOP, 2, 4]);
    expect(at("top_first", 0, 5, { held: true })).toEqual([8, STOP, 0, 8]);
    expect(at("top_first", 3, 5, { held: true })).toEqual([8, STOP, 3, 8]);   // too short for 4 bars: from its bass, held
  });
  test("the silent types end on the line, and a bass with no room before it moves on by whole phrases", () => {
    expect(at("cut_on_one", 16, 0, { pauseS: 1 })).toEqual([2, STOP, 14, 2]);
    expect(at("cut_on_one", 0, 9, { pauseS: 1 })).toEqual([2, STOP, 6, 2]);
    expect(at("short_lull", 16, 3, { pauseS: 0.5 })).toEqual([4, STOP, 12, 4]);
    expect(at("short_lull", 2, 3, { pauseS: 0.5 })).toEqual([4, STOP, 6, 4]);
  });
  test("borrowed_drop: of three real drops, the last one; one in the first half is none", () => {
    // Drops at bars 48, 96 and 128 of 176 (the middle is 88), each after 16 bars without bass.
    const drops = (...bars: number[]) => sections([0, false], [32, true], ...bars.flatMap((b): [number, boolean][] => [[2 * b - 32, false], [2 * b, true]]), [320, false]);
    const got = checked(leaving(16, { structure: drops(48, 96, 128) }), entering(16), of("borrowed_drop"));
    expect([got.bars, got.line, got.reasons.includes("no_drop")]).toEqual([8, 128, false]);
    const early = checked(leaving(16, { structure: drops(48) }), entering(16), of("borrowed_drop"));
    expect([early.bars, early.line, early.reasons.includes("no_drop")]).toEqual([8, STOP, true]);
  });
  test("borrowed_drop: in place of the outgoing track's last real drop of its second half", () => {
    // A 16-bar break before the bass returns at bar 112; a short stop before bar 136 makes no drop.
    const parts = sections([0, false], [32, true], [192, false], [224, true], [268, false], [272, true], [320, false]);
    const got = checked(leaving(16, { structure: parts }), entering(16), of("borrowed_drop"));
    expect([got.bars, got.line, got.inStartS / 2, got.swapBar]).toEqual([8, 112, 8, 8]);
    expect(got.reasons).toEqual(["structure_out", "structure_in"]);
    // Its window behind the playhead, or no drop at all: the usual line, and the reason says so.
    for (const out of [leaving(16, { structure: parts, notBeforeS: 210 }), leaving(16)]) {
      const usual = checked(out, entering(16), of("borrowed_drop"));
      expect([usual.bars, usual.line, usual.inStartS / 2]).toEqual([8, STOP, 8]);
      expect(usual.reasons).toContain("no_drop");
    }
  });
  test("echo_tail: the line and the bass at the window's middle, at the track's own tempo, with the echo on", () => {
    const bar = barOf(126);
    const inn = lane({ grid: steady(126), structure: sections([0, false], [16 * bar, true], [360, false]) });
    for (const [tail, bars, line] of [[9, 8, STOP], [3, 4, STOP], [0, 8, STOP - 8]]) {
      const got = checked(leaving(tail), inn, of("echo_tail"));
      expect([got.bars, got.line, got.swapBar]).toEqual([bars, line, bars / 2]);
      expect(got.inStartS).toBeCloseTo(16 * bar - bars, 9);
      const plan = planTransition(leaving(tail), inn, of("echo_tail"));
      expect(plan.rateIn).toBeNull();
      expect(plan.echo).toEqual({ fromU: bars === 8 ? 0.25 : 0, toU: 0.5 });
    }
    expect(checked(leaving(9), entering(0), of("echo_tail")).inStartS / 2).toBe(4);
  });
  test("echo_tail with an odd length set by hand: the cut and the echo's rise end on a bar line, and the card's bar is that one", () => {
    const [out, inn] = [leaving(9), entering(16)], placed = planTransition(out, inn, of("echo_tail"));
    for (const [bars, cut] of [[7, 3], [9, 4], [3, 1]]) {
      const p = of("echo_tail", { bars, out_anchor_s: placed.outStartS, in_anchor_s: placed.inStartS }), plan = planTransition(out, inn, p);
      expect(plan.echo).toEqual({ fromU: Math.max(0, (cut - 2) / bars), toU: cut / bars });
      expect(resolveAnchors(out, inn, p).swapBar).toBe(cut);
      const { n, out: a, in: b } = plan.curves!, at = Math.ceil((cut / bars) * (n - 1) - 1e-9);
      expect([a.volume[at - 1], b.volume[at - 1], a.volume[at], b.volume[at]]).toEqual([1, 0, 0, 1]);
    }
    // The older echo keeps its cut at the middle.
    expect(planTransition(out, inn, { ...of("echo_tail"), preset: "echo_out", volume_curve: "echo_out", bars: 7, out_anchor_s: 300, in_anchor_s: 0 }).echo?.toU).toBe(0.5);
  });
});

describe("a teaser before the drop (the owner's pair of 2026-12-23)", () => {
  // 4 bars of intro, then bass for `stay` bars, a 12-bar pause and the drop; a phrase line on each of them.
  const opening = (stay: number) => lane({ grid: { ...steady(), phrases: Array.from({ length: 24 }, (_, i) => 8 + 16 * i) },
    structure: sections([0, false], [8, true], [8 + 2 * stay, false], [32 + 2 * stay, true], [360, false]) });
  const at = (recipe: Recipe, stay: number) => {
    const w = recipeWindow(leaving(16), opening(stay), recipe, 16, of(recipe))!;
    return [w.bars, w.inStartS / 2, w.swapBar];
  };
  test("a first bass of 4 bars is passed over: every type times itself on the drop at bar 20", () => {
    expect(at("top_first", 4)).toEqual([16, 4, 16]);
    expect(at("bass_swap", 4)).toEqual([16, 20 - leadBars(16), leadBars(16)]);
    expect(at("cut_on_one", 4)).toEqual([2, 18, 2]);
    // The planner's own window is the same one, so the lanes, the preview and a set mix agree with the card.
    const plan = planTransition(leaving(16), opening(4), of("top_first"));
    expect([plan.bars, plan.inStartS / 2]).toEqual([16, 4]);
  });
  test("a first bass that stays 16 bars is the entrance, as before", () => {
    expect(at("top_first", 16)).toEqual([4, 0, 4]);
    expect(at("cut_on_one", 16)).toEqual([2, 2, 2]);
  });
});

describe("a first bar line a few milliseconds before 0:00", () => {
  // The next track as the detector stores it for half the owner's library: bar 1 at -4 ms, the bass after 16 bars of intro.
  const early = -0.004;
  const entering16 = lane({ grid: { ...steady(), anchor: early, phrases: Array.from({ length: 24 }, (_, i) => early + 16 * i) },
    structure: sections([0, false], [32 + early, true], [360, false]) });
  test("the intro keeps its 16 bars: a 24-bar bass swap from the track's start, not 16 bars from its bar 9", () => {
    const w = recipeWindow(leaving(16), entering16, "bass_swap", 24, of("bass_swap", { bars: 24 }))!;
    expect([w.bars, w.swapBar]).toEqual([24, 16]);
    // The track cannot start before 0:00, so it starts there and the window as much later: the beats stay together.
    expect(w.inStartS).toBe(0);
    expect(w.outStartS).toBeCloseTo(2 * (STOP - 16) - early, 9);
    const plan = planTransition(leaving(16), entering16, of("bass_swap", { bars: 24 }));
    expect([plan.bars, plan.inStartS]).toEqual([24, 0]);
  });
  test("«Πρίμα πρώτα» takes its 16 bars too", () => {
    const w = recipeWindow(leaving(16), entering16, "top_first", 16, of("top_first"))!;
    expect([w.bars, w.inStartS]).toEqual([16, 0]);
  });
});

describe("other grids, limits and cues", () => {
  test("a folded 90 / 180 pair counts the intro in outgoing bars", () => {
    const out = lane({ grid: steady(90), duration: 176 * barOf(90), structure: sections([0, false], [40 * barOf(90), true], [160 * barOf(90), false]) });
    const inn = lane({ grid: steady(180), structure: sections([0, false], [32 * barOf(180), true]) });
    const got = checked(out, inn, of("bass_swap"));
    expect([got.bars, got.swapBar]).toEqual([32, 16]);
    expect(got.inStartS).toBeCloseTo(0, 9);
    expect(planTransition(out, inn, of("bass_swap")).rateIn).toBe(1);
  });
  test("a beat list with a tempo change before the window, at another deck rate", () => {
    const times = Array.from({ length: 900 }, (_, i) => 0.2 + i * 0.5 + Math.max(0, i - 400) * 0.01);
    const grid: BeatGrid = { kind: "list", times, downIndex: 2, estimated: false, overridden: false, phrases: Array.from({ length: 28 }, (_, i) => times[2 + 32 * i]) };
    const out = lane({ grid, duration: 455, rate: 1.03, structure: sections([0, false], [times[66], true], [times[770], false]) });
    const inn = lane({ grid: steady(126), structure: sections([0, false], [32 * barOf(126), true]) });
    const got = checked(out, inn, of("bass_swap"));
    expect(got.bars).toBe(48);
    expect(got.inStartS).toBeCloseTo(0, 3);
    for (const recipe of ["cut_on_one", "echo_tail"] as const) checked(out, inn, of(recipe), { pauseS: 1 });
  });
  test("phrase lines two beats inside the bars keep their beat on both sides", () => {
    const out = leaving(16, { grid: steady(120, 2), structure: sections([0, false], [33, true], [2 * STOP + 1, false]) });
    const inn = lane({ grid: steady(120, 2), structure: sections([0, false], [33, true]) });
    const got = checked(out, inn, of("bass_swap", { bars: 24 }));
    expect([got.bars, got.line, got.inStartS]).toEqual([24, STOP + 0.5, 1]);
  });
  test("2 bars before the bass are an intro, less is bass from the start", () => {
    const at = (intro: number, held: boolean) => { const w = checked(leaving(16), entering(intro), of("bass_swap"), { held }); return [w.bars, w.inStartS / 2]; };
    expect([at(2, false), at(3, false), at(1.5, true)]).toEqual([[4, 0], [4, 1], [24, 1.5]]);
  });
  test("a shorter length asked (a key clash) is the most a bass swap takes", () => {
    const got = checked(leaving(16), entering(32), of("bass_swap", { bars: 8 }));
    expect([got.bars, got.line, got.inStartS / 2]).toEqual([8, STOP, 28]);
    expect(recipeWindow(leaving(16), entering(32), "bass_swap", 8, of("bass_swap"))).toMatchObject({ bars: 8, swapBar: 4 });
  });
  test("a playhead near the window: a shorter one that is still ahead, never one behind", () => {
    for (const [bar, bars, line] of [[128, 48, STOP], [129, 32, STOP], [145, 16, STOP], [153, 8, STOP], [157, 4, STOP]]) {
      const got = checked(leaving(16, { notBeforeS: 2 * bar }), entering(32), of("bass_swap"));
      expect([bar, got.bars, got.line]).toEqual([bar, bars, line]);
    }
    expect(recipeWindow(leaving(16, { notBeforeS: 2 * 159 }), entering(32), "bass_swap", 48, of("bass_swap"))).toBeNull();
    // Past the last line the default window halves until it starts ahead of the playhead, so there is a mix and no cut.
    const late = planTransition(leaving(16, { notBeforeS: 2 * 165 }), entering(32), of("bass_swap"));
    expect(late).toMatchObject({ kind: "mix", bars: 6 });
    expect(late.outStartS).toBeGreaterThanOrEqual(330);
  });
  test("an outgoing track that ends with bass, then silence: the line before the silence", () => {
    const out = leaving(0, { duration: 2 * STOP + 60, soundEndS: 2 * STOP - 4 });
    expect(checked(out, entering(32), of("bass_swap")).line).toBe(STOP - 8);
  });
  test("without a structure on either side the window is the default one", () => {
    for (const [out, inn] of [[leaving(16, { structure: null }), entering(32)], [leaving(16), entering(32, { structure: null })], [leaving(16, { grid: { ...steady(), phrases: undefined } }), entering(32)]]) {
      for (const recipe of ["bass_swap", "journey", "echo_tail"] as const) expect(recipeWindow(out, inn, recipe, 24, of(recipe))).toBeNull();
    }
    const plan = planTransition(leaving(16, { structure: null }), entering(32, { structure: null }), of("bass_swap"));
    expect(plan).toMatchObject({ kind: "mix", bars: 48, outStartS: 2 * (STOP + 16 - 49), inStartS: 0 });
    expect(resolveAnchors(leaving(16, { structure: null }), entering(32, { structure: null }), of("bass_swap")).swapBar).toBe(32);
    expect(recipeWindow(lane({ grid: null }), entering(32), "bass_swap", 24, of("bass_swap"))).toBeNull();
  });
  test("an exit cue is the window's start and the length still fits the intro", () => {
    const got = resolveAnchors(leaving(28, { cues: [cue("exit", 300)] }), entering(16), of("bass_swap"));
    expect(got).toMatchObject({ outStartS: 300, inStartS: 0, bars: 32, swapBar: 16, reasons: ["exit_cue", "structure_in"] });
  });
  test("an entry cue is the incoming start: a length whose swap is on the bass, else the window as before", () => {
    const fits = resolveAnchors(leaving(28), entering(32, { cues: [cue("entry", 32)] }), of("bass_swap"));
    expect(fits).toMatchObject({ outStartS: 2 * (STOP - 16), inStartS: 32, bars: 32, reasons: ["entry_cue", "structure_out"] });
    const odd = resolveAnchors(leaving(28), entering(32, { cues: [cue("entry", 44)] }), of("bass_swap"));
    expect(odd).toMatchObject({ outStartS: 2 * (STOP - 32), inStartS: 44, bars: 48, reasons: ["entry_cue", "structure_out"] });
  });
  test("Auto takes the recipe its curves name; saved anchors, a cue choice and «Εισαγωγή» never move a saved one", () => {
    const auto = of("bass_swap", { preset: "auto" });
    expect(planTransition(leaving(16), entering(16), auto)).toEqual(planTransition(leaving(16), entering(16), of("bass_swap")));
    const saved = { ...auto, bars: 24, out_anchor_s: 250, in_anchor_s: 3 };
    expect(planTransition(leaving(16), entering(16), saved)).toMatchObject({ outStartS: 250, inStartS: 3, bars: 24 });
    expect(planTransition(leaving(16), entering(32, { introBars: 16 }), auto)).toEqual(planTransition(leaving(16), entering(32), auto));
  });
  test("Auto between tempos the playing pitch took out of reach: 8 bars, not 24 of two tempos running side by side", () => {
    const bar = barOf(145), out = (rate: number, o: Partial<LaneInput> = {}) => lane({ grid: steady(145), duration: 176 * bar, rate, structure: sections([0, false], [40 * bar, true], [160 * bar, false]), ...o });
    const inn = (o: Partial<LaneInput> = {}) => lane({ grid: steady(128), structure: sections([0, false], [32 * barOf(128), true]), ...o });
    const auto = of("bass_swap", { preset: "auto", bars: 24 }), plain = { structure: null };
    // 145 to 128 is 13.3% by the files and matched; at +3% it is 16.7% and is not.
    expect(planTransition(out(1), inn(), auto)).toMatchObject({ bars: 24, rateIn: 145 / 128 });
    for (const o of [{}, plain]) {
      const plan = planTransition(out(1.03, o), inn(o), auto);
      expect(plan).toMatchObject({ kind: "mix", bars: 8, rateIn: null });
      expect(plan.reasons).toContain("bpm_out_of_range");
    }
    // The other way the pitch brings a pair closer: the full length.
    expect(planTransition(out(0.97), inn(), auto)).toMatchObject({ bars: 24 });
    // A saved window, a length picked by hand and a mix that asks for no match stay as they are.
    expect(planTransition(out(1.03), inn(), { ...auto, out_anchor_s: 200, in_anchor_s: 3 })).toMatchObject({ outStartS: 200, inStartS: 3, bars: 24, rateIn: null });
    expect(planTransition(out(1.03), inn(), of("bass_swap", { bars: 24 }))).toMatchObject({ bars: 24, rateIn: null });
    expect(planTransition(out(1.03), inn(), { ...auto, tempo_match: false })).toMatchObject({ bars: 24, rateIn: null });
  });
  test("one anchor is enough to keep a recipe where it is: a «Παράλειψη» holds the outgoing side, a saved entry the incoming one", () => {
    const own = planTransition(leaving(16), entering(32), of("bass_swap", { bars: 8 }));
    expect([own.outStartS, own.inStartS]).toEqual([2 * (STOP - 4), 2 * 28]);
    // 8 bars from 62 s on, the bass still on the swap; not the recipe's own place, 250 s later.
    expect(planTransition(leaving(16), entering(32), of("bass_swap", { bars: 8, out_anchor_s: 62 }))).toMatchObject({ outStartS: 62, inStartS: 2 * 28, bars: 8 });
    // The entry stays on 10 s, and the length on what was asked.
    expect(planTransition(leaving(16), entering(32), of("bass_swap", { bars: 24, in_anchor_s: 10 }))).toMatchObject({ inStartS: 10, bars: 24 });
  });
  test("only a recipe halves a default window that starts behind the playhead; an older type keeps its bars, and the mix cuts it", () => {
    const late = { structure: null, notBeforeS: 2 * 160 }, older = { ...of("bass_swap"), ...HAND_PRESETS.long_blend, preset: "long_blend" as const };
    const at = (p: TransitionParams) => planTransition(leaving(16, late), entering(32, { structure: null }), p);
    expect(at(older)).toMatchObject({ kind: "mix", bars: 32, outStartS: 2 * (STOP + 16 - 33) });
    expect(at(of("bass_swap"))).toMatchObject({ kind: "mix", bars: 12, outStartS: 2 * (STOP + 16 - 13) });
  });
  test("the window saved as it is plays the same again", () => {
    for (const recipe of ["bass_swap", "journey", "borrowed_drop", "top_first", "cut_on_one", "echo_tail", "short_lull"] as const) {
      const p = of(recipe), first = planTransition(leaving(16), entering(24.5), p);
      const again = planTransition(leaving(16), entering(24.5), { ...p, bars: first.bars, out_anchor_s: first.outStartS, in_anchor_s: first.inStartS });
      expect({ ...again, reasons: first.reasons }).toEqual(first);
    }
  });
});
