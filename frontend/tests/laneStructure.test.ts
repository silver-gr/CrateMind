// The lanes' bar numbers and part tags (laneBarLabel in lib/deckScroll.ts): by phrase or continuous, negative before the
// first block, tags at part starts, today's labels kept in «Συνεχής». Hand-built structures on a straight 145 BPM grid
// whose bar 1 lies 4 s in, so the lead-in has bars before it.
import { describe, expect, test } from "bun:test";
import { beatsInRange, type BeatGrid } from "../src/lib/beatGrid";
import {
  LANE_LINE_PX, LANE_TAG_ALPHA, LANE_TAG_PAD_PX, LANE_TAG_UNSURE_ALPHA, LANE_TINT_ALPHA, LANE_TINT_UNSURE_ALPHA,
  SECTION_STRIP_ALPHA, SECTION_STRIP_UNSURE_ALPHA, isPhraseDownbeat, laneBarLabel,
} from "../src/lib/deckScroll";
import { phraseBlocks, type PhraseBlocks } from "../src/lib/phraseBlocks";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";

const P = 60 / 145, BAR = 4 * P, LEAD = 4;
const at = (bar: number) => LEAD + bar * BAR;
const sec = (bar: number, bars: number, bass: boolean): StructureSection => ({ start_s: at(bar), beats: bars * 4, bass, level: bass ? 0.8 : 0.3 });
/** Sections laid end to end from `from` (bars), anchors at each bass start, phrase lines every 8 bars from them (and back to bar 0). */
function track(parts: [number, boolean][], from = 0): { structure: TrackStructure; duration: number; lines: number[] } {
  let bar = from;
  const sections = parts.map(([bars, bass]) => { const s = sec(bar, bars, bass); bar += bars; return s; });
  const anchorBars = sections.filter(s => s.bass).map(s => Math.round((s.start_s - LEAD) / BAR));
  const lines = new Set<number>();
  for (let k = anchorBars[0]; k >= 0; k -= 8) lines.add(k);
  anchorBars.forEach((a, i) => { const next = anchorBars[i + 1] ?? bar; for (let k = a; k < next; k += 8) lines.add(k); });
  const phrases = [...lines].sort((a, b) => a - b).map(at);
  return { structure: { track_id: 1, version: 4, quality: 0.9, sections, anchors: anchorBars.map(at), phrases }, duration: at(bar), lines: phrases };
}
const gridOf = (phrases?: number[]): BeatGrid => ({ kind: "straight", anchor: LEAD, period: P, estimated: false, overridden: false, source: "cratemind", phrases });
/** Intro 16, main 32, break 16, drop 16, outro 16: blocks 16 | 16 16 | 16 | 16 | 16. */
const T = track([[16, false], [32, true], [16, false], [16, true], [16, false]]);
const G = gridOf(T.lines);
const PB = phraseBlocks(T.structure, G, T.duration)!;
const beat = (bar: number) => ({ time: at(bar), downbeat: true, bar: bar >= 0 ? bar + 1 : null });
type Opts = Partial<Parameters<typeof laneBarLabel>[1]>;
const label = (bar: number, o: Opts = {}) => laneBarLabel(beat(bar), { grid: G, pb: PB, mode: "phrase", every: 1, trusted: true, guess: "", tags: true, ...o });
/** Today's rule, before the phrase blocks: bar 1, every `every` bars, measured phrase lines; «N» and the guess mark. */
function today(b: { time: number; downbeat: boolean; bar: number | null }, grid: BeatGrid, every: number, trusted: boolean, guess: string): string | null {
  if (b.bar == null || !((b.bar - 1) % every === 0 || (trusted && grid.phrases != null && isPhraseDownbeat(grid.phrases, b.time, b.bar)))) return null;
  return `${b.bar}${guess}`;
}

describe("the blocks the lane counts in", () => {
  test("the hand-built track: 16 | 16 16 | 16 | 16 | 16, the first block at bar 1 (4 s in)", () => {
    expect(PB.blocks.map(b => [b.startBar, b.bars])).toEqual([[0, 16], [16, 16], [32, 16], [48, 16], [64, 16], [80, 16]]);
    expect(PB.parts.map(p => p.name)).toEqual(["Εισαγωγή", "Κύριο μέρος", "Break", "Drop", "Κλείσιμο"]);
  });
});

describe("«Ανά φράση»", () => {
  test("1 at each block's start, counting on inside it, the part's tag at its start only", () => {
    expect(label(0)).toEqual({ text: "1", tag: { text: "Εισαγωγή", kind: "intro" } });
    expect(label(5)).toEqual({ text: "6", tag: null });
    expect(label(16)).toEqual({ text: "1", tag: { text: "Κύριο μέρος", kind: "main" } });
    expect(label(32)).toEqual({ text: "1", tag: null });
    expect(label(47)).toEqual({ text: "16", tag: null });
    expect(label(48)).toEqual({ text: "1", tag: { text: "Break", kind: "break" } });
    expect(label(64)).toEqual({ text: "1", tag: { text: "Drop", kind: "main" } });
    expect(label(80)).toEqual({ text: "1", tag: { text: "Κλείσιμο", kind: "outro" } });
  });
  test("negative before the first block (U+2212), nothing left of 0:00", () => {
    expect(label(-1)).toEqual({ text: "−1", tag: null });
    expect(label(-2)).toEqual({ text: "−2", tag: null });
    expect(at(-3)).toBeLessThan(0);
    expect(label(-3)).toBeNull();
  });
  test("every = 4: 1, 5, 9, 13 of each block, −4, −8 before it, part starts and measured phrase lines always", () => {
    const shown = (from: number, to: number, o: Opts = {}) => Array.from({ length: to - from }, (_, i) => from + i).filter(b => label(b, { every: 4, ...o }) != null);
    expect(shown(0, 48)).toEqual([0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44]);
    expect(label(-1, { every: 4 })).toBeNull();
    expect(label(-2, { every: 4 })).toBeNull();
    // A measured phrase line on bar 7 of the intro (n = 7) is numbered too.
    const lines = [...T.lines, at(6)].sort((a, b) => a - b);
    expect(label(6, { every: 4, grid: gridOf(lines) })).toEqual({ text: "7", tag: null });
    expect(label(6, { every: 4, grid: gridOf(lines), trusted: false })).toBeNull();
  });
  test("the guess mark follows the number, negatives too", () => {
    expect(label(3, { guess: "?" })!.text).toBe("4?");
    expect(label(-1, { guess: "?" })!.text).toBe("−1?");
  });
  test("tags off: the same numbers with no tag", () => {
    expect(label(16, { tags: false })).toEqual({ text: "1", tag: null });
    expect(label(64, { tags: false, every: 4 })).toEqual({ text: "1", tag: null });
  });
  test("only downbeats are labelled", () => {
    expect(laneBarLabel({ time: at(2) + P, downbeat: false, bar: null }, { grid: G, pb: PB, mode: "phrase", every: 1, trusted: true, guess: "", tags: true })).toBeNull();
  });
});

describe("«Συνεχής», and no blocks", () => {
  const everyDownbeat = (grid: BeatGrid) => beatsInRange(grid, -3, T.duration + 2).filter(b => b.downbeat);
  test("without tags, exactly today's labels, at every = 1 and 4, with and without the guess mark", () => {
    for (const every of [1, 4]) for (const guess of ["", "?"]) for (const b of everyDownbeat(G)) {
      const want = today(b, G, every, true, guess);
      const got = laneBarLabel(b, { grid: G, pb: PB, mode: "continuous", every, trusted: true, guess, tags: false });
      expect(got ? got.text : null).toBe(want);
      if (got) expect(got.tag).toBeNull();
    }
  });
  test("no blocks: today's labels in either mode, no tag", () => {
    for (const mode of ["phrase", "continuous"] as const) for (const b of everyDownbeat(G)) {
      const got = laneBarLabel(b, { grid: G, pb: null, mode, every: 4, trusted: true, guess: "", tags: true });
      expect(got ? got.text : null).toBe(today(b, G, 4, true, ""));
      if (got) expect(got.tag).toBeNull();
    }
  });
  test("with tags, a part start is numbered even where every would skip it", () => {
    const t = track([[18, false], [30, true], [16, false]]);
    // The grid without its phrase lines, so the anchor at bar 19 is not numbered as a phrase line.
    const g = gridOf();
    const pb = phraseBlocks(t.structure, g, t.duration)!;
    expect(pb.parts[1].startBar).toBe(18);
    expect(laneBarLabel(beat(18), { grid: g, pb, mode: "continuous", every: 4, trusted: true, guess: "", tags: true })).toEqual({ text: "19", tag: { text: "Κύριο μέρος", kind: "main" } });
    expect(laneBarLabel(beat(18), { grid: g, pb, mode: "continuous", every: 4, trusted: true, guess: "", tags: false })).toBeNull();
    expect(laneBarLabel(beat(17), { grid: g, pb, mode: "continuous", every: 4, trusted: true, guess: "", tags: true })).toBeNull();
  });
  test("a part start before bar 1 gets its tag alone in «Συνεχής», and 1 by phrase", () => {
    const t = track([[18, false], [32, true], [16, false]], -2);
    const g = gridOf(t.lines);
    const pb: PhraseBlocks = phraseBlocks(t.structure, g, t.duration)!;
    expect(pb.parts[0].startBar).toBe(-2);
    expect(laneBarLabel(beat(-2), { grid: g, pb, mode: "continuous", every: 4, trusted: true, guess: "", tags: true })).toEqual({ text: "", tag: { text: "Εισαγωγή", kind: "intro" } });
    expect(laneBarLabel(beat(-2), { grid: g, pb, mode: "continuous", every: 4, trusted: true, guess: "", tags: false })).toBeNull();
    expect(laneBarLabel(beat(-2), { grid: g, pb, mode: "phrase", every: 4, trusted: true, guess: "", tags: true })).toEqual({ text: "1", tag: { text: "Εισαγωγή", kind: "intro" } });
  });
});

describe("the constants", () => {
  test("a soft tint, fainter when unsure; a 2 px line where the bass plays; tags as strong as the old strip", () => {
    expect([LANE_TINT_ALPHA, LANE_TINT_UNSURE_ALPHA, LANE_LINE_PX, LANE_TAG_PAD_PX]).toEqual([0.16, 0.08, 2, 2]);
    expect([LANE_TAG_ALPHA, LANE_TAG_UNSURE_ALPHA]).toEqual([SECTION_STRIP_ALPHA, SECTION_STRIP_UNSURE_ALPHA]);
  });
});
