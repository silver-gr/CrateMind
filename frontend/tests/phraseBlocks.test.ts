// The phrase blocks (lib/phraseBlocks.ts): parts on bar lines, cut into blocks of mostly 16 bars; their labels, the spot
// a time stands at, and the lanes' bar numbers. Hand-built structures on a straight 145 BPM grid, one list grid with a
// tempo change, and the 193 BPM fixture.
import { describe, expect, test } from "bun:test";
import { beatPosition, timeAtBeat, type BeatGrid } from "../src/lib/beatGrid";
import {
  BLOCK_BARS, BLOCK_CHAR_PX, BLOCK_PAD_PX, MAX_MAIN_PIECE, MIN_BLOCK_BARS, PART_SHORT, blockBarLabel, blockIndexAt, blockLabels,
  blockSpot, blocksMissing, partSpans, phraseBlocks, spotText, type PhraseBlocks,
} from "../src/lib/phraseBlocks";
import { DROP_LABEL, type StructureSection, type TrackStructure } from "../src/lib/trackStructure";
import { BLOCKS_193, DURATION_193, GRID_193, STRUCTURE_193 } from "./phraseFixture193";

const P = 60 / 145, BAR = 4 * P;
const G: BeatGrid = { kind: "straight", anchor: 0, period: P, estimated: false, overridden: false, source: "cratemind" };
const sec = (bar: number, bars: number, bass: boolean, kind?: string): StructureSection =>
  ({ start_s: bar * BAR, beats: bars * 4, bass, level: bass ? 0.8 : 0.3, ...(kind ? { kind } : {}) });
/** The phrase lines as the backend counts them (track_structure.py): back from the first anchor to 0, then every 8 bars from each anchor. */
function linesOf(anchorBars: number[], totalBars: number): number[] {
  const n = totalBars * 4, anchors = anchorBars.map(b => b * 4), lines: number[] = [];
  if (anchors.length === 0) return [];
  for (let k = anchors[0]; k >= 0; k -= 32) lines.unshift(k);
  anchors.forEach((a, i) => {
    const next = i + 1 < anchors.length ? anchors[i + 1] : n + 8;
    for (let k = a + 32; k < next; k += 32) if (next - k >= 8 && k < n) lines.push(k);
    if (next < n) lines.push(next);
  });
  return lines.map(k => k * P);
}
/** A structure from sections laid end to end (bars), anchors in bars, the phrase lines counted from them. */
function track(parts: [number, boolean, string?][], anchorBars: number[], quality = 0.9, phrases?: number[]): { structure: TrackStructure; duration: number } {
  let bar = 0;
  const sections = parts.map(([bars, bass, kind]) => { const s = sec(bar, bars, bass, kind); bar += bars; return s; });
  return { structure: { track_id: 1, version: 4, quality, sections, anchors: anchorBars.map(b => b * BAR), phrases: phrases ?? linesOf(anchorBars, bar) }, duration: bar * BAR };
}
const pbOf = (t: { structure: TrackStructure; duration: number }, grid: BeatGrid = G) => phraseBlocks(t.structure, grid, t.duration)!;
/** Each part's blocks' bars: [[16], [16, 16], …]. */
const bars = (pb: PhraseBlocks) => pb.parts.map(p => pb.blocks.filter(b => b.part === p.index).map(b => b.bars));
/** Every invariant: blocks tile from the first part's start to the last part's end, `first` on each part's first block, no 0-bar block. */
function tiles(pb: PhraseBlocks) {
  const { parts, blocks } = pb;
  expect(blocks[0].startBar).toBe(parts[0].startBar);
  for (let i = 1; i < blocks.length; i++) expect(blocks[i].startBar).toBe(blocks[i - 1].startBar + blocks[i - 1].bars);
  const last = blocks[blocks.length - 1];
  expect(last.startBar + last.bars).toBe(parts[parts.length - 1].endBar);
  expect(blocks.reduce((n, b) => n + b.bars, 0)).toBe(parts[parts.length - 1].endBar - parts[0].startBar);
  for (const b of blocks) {
    expect(b.bars).toBeGreaterThan(0);
    expect(b.first).toBe(b.startBar === parts[b.part].startBar);
    expect(b.start_s).toBeCloseTo(timeAtBeat(pb.grid, 4 * b.startBar), 9);
    expect(b.end_s).toBeCloseTo(timeAtBeat(pb.grid, 4 * (b.startBar + b.bars)), 9);
  }
  for (let i = 1; i < parts.length; i++) expect(parts[i].startBar).toBe(parts[i - 1].endBar);
}

describe("the constants", () => {
  test("16-bar blocks, 2-bar pieces at least, main pieces cut past 32 bars", () => {
    expect([BLOCK_BARS, MIN_BLOCK_BARS, MAX_MAIN_PIECE, BLOCK_CHAR_PX, BLOCK_PAD_PX]).toEqual([16, 2, 32, 6, 6]);
    expect(PART_SHORT).toEqual({ intro: "Εισ.", buildup: "Build", main: "Κύριο", break: "Break", outro: "Κλείσ.", drop: "Drop", groove: "Groove", breakdown: "Breakdn" });
  });
});

describe("cutting the parts", () => {
  test("a 32-bar main is 16 + 16; the anchor on its own start gives no 0-bar piece", () => {
    const pb = pbOf(track([[16, false], [32, true], [16, false]], [16]));
    expect(bars(pb)).toEqual([[16], [16, 16], [16]]);
    tiles(pb);
  });
  test("a 20-bar intro is 4 + 16, its last block ending on the first bass", () => {
    const pb = pbOf(track([[20, false], [32, true], [16, false]], [20]));
    expect(bars(pb)[0]).toEqual([4, 16]);
    expect(pb.blocks[1].startBar + pb.blocks[1].bars).toBe(pb.parts[1].startBar);
    tiles(pb);
  });
  test("a 16-bar break that starts on an odd phrase line is one block ending on the drop", () => {
    const t = track([[16, false], [24, true], [16, false], [32, true], [16, false]], [16, 56]);
    // The break starts on the third line after the first bass (k = 3).
    expect(t.structure.phrases.some(x => Math.abs(x - 40 * BAR) < 1e-9)).toBe(true);
    const pb = pbOf(t);
    expect(bars(pb)).toEqual([[16], [16, 8], [16], [16, 16], [16]]);
    tiles(pb);
  });
  test("a 14-bar build-up is one block, and the drop after it is named «Drop»", () => {
    const pb = pbOf(track([[16, false], [14, true, "buildup"], [32, true], [16, false]], [30]));
    expect(bars(pb)).toEqual([[16], [14], [16, 16], [16]]);
    expect(pb.parts.map(p => p.name)).toEqual(["Εισαγωγή", "Build-up", DROP_LABEL, "Κλείσιμο"]);
    expect(pb.parts.map(p => p.short)).toEqual(["Εισ.", "Build", "Drop", "Κλείσ."]);
    tiles(pb);
  });
  test("a 48-bar outro is 16 × 3, forward from its start", () => {
    const pb = pbOf(track([[16, false], [32, true], [48, false]], [16]));
    expect(bars(pb)[2]).toEqual([16, 16, 16]);
    tiles(pb);
  });
  test("an inner anchor restarts the count", () => {
    // Bass from bar 16 to 80 with a phrase restart at bar 38 (beat 152).
    const pb = pbOf(track([[16, false], [64, true], [16, false]], [16, 38]));
    expect(bars(pb)[1]).toEqual([16, 6, 16, 16, 10]);
    expect(pb.blocks.filter(b => b.part === 1).map(b => b.startBar)).toEqual([16, 32, 38, 54, 70]);
    tiles(pb);
  });
  test("a 1-bar piece joins its neighbour: the part's first piece the next one, any other the one before", () => {
    const pb = pbOf(track([[17, false], [32, true], [17, false]], [17]));
    expect(bars(pb)).toEqual([[17], [16, 16], [17]]);
    // A one-bar part is one block.
    const one = pbOf(track([[16, false], [32, true], [1, false], [32, true], [16, false]], [16, 49]));
    expect(bars(one)[2]).toEqual([1]);
    tiles(one);
  });
  test("a main with no phrase line is cut every 16 bars; a piece over 32 bars is cut", () => {
    const none = pbOf(track([[16, false], [40, true], [16, false]], [], 0.9, []));
    expect(bars(none)[1]).toEqual([16, 16, 8]);
    // Anchors but no phrase line inside the part: the 40-bar piece is cut every 16 from its start.
    const noLines = pbOf(track([[16, false], [40, true], [16, false]], [16], 0.9, [16 * BAR]));
    expect(bars(noLines)[1]).toEqual([16, 16, 8]);
    tiles(noLines);
  });
  test("a section that snaps onto its neighbour is dropped, and so is a last section that rounds to the end (no 0-bar part)", () => {
    const t = track([[16, false], [32, true], [16, false]], [16]);
    // A one-beat stop right after the bass came in: it lands on bar 16 too and joins the part before it.
    const s = t.structure.sections;
    const stop: StructureSection = { start_s: 65 * P, beats: 1, bass: false, level: 0.2 };
    const snapped = { ...t.structure, sections: [s[0], { ...s[1], beats: 1 }, stop, { ...s[1], start_s: 66 * P, beats: 126 }, s[2]] };
    const pb = phraseBlocks(snapped, G, t.duration)!;
    expect(pb.parts.map(p => p.startBar)).toEqual([0, 16, 48]);
    tiles(pb);
    // A closing section a beat before the end rounds to the last bar line: it is dropped.
    const late = { ...t.structure, sections: [...s, { start_s: 255 * P, beats: 1, bass: false, level: 0.2 }] };
    const lpb = phraseBlocks(late, G, 64 * BAR)!;
    expect(lpb.parts.at(-1)!.endBar).toBe(64);
    expect(lpb.parts.length).toBe(3);
    tiles(lpb);
  });
  test("bars of all blocks add up to the bar lines between the first and the last; parts carry their kind, bass and times", () => {
    const pb = pbOf(track([[20, false], [36, true], [12, false], [52, true], [20, false]], [20, 68]));
    tiles(pb);
    expect(pb.parts.map(p => [p.kind, p.bass])).toEqual([["intro", false], ["main", true], ["break", false], ["drop", true], ["outro", false]]);
    expect(pb.parts.map(p => p.name)).toEqual(["Εισαγωγή", "Κύριο μέρος", "Break", "Drop", "Κλείσιμο"]);
    expect(pb.parts[1].start_s).toBeCloseTo(20 * BAR, 9);
  });
});

describe("the first and the last bar", () => {
  test("never before 0:00 or the first section", () => {
    const g: BeatGrid = { ...G, anchor: 3 };   // bar 0 at 3 s, bar −1 at 1.34 s, bar −2 before 0:00
    const t = track([[16, false], [32, true], [16, false]], [16]);
    const pb = phraseBlocks(t.structure, g, t.duration)!;
    expect(pb.parts[0].startBar).toBe(-1);
    expect(pb.blocks[0].start_s).toBeGreaterThanOrEqual(0);
    const later = { ...t.structure, sections: [{ ...t.structure.sections[0], start_s: 10 }, ...t.structure.sections.slice(1)] };
    expect(phraseBlocks(later, g, t.duration)!.parts[0].startBar).toBe(Math.round(beatPosition(g, 10) / 4));
    // The last bar line at or before the duration.
    const end = phraseBlocks(t.structure, G, 63.5 * BAR)!;
    expect(end.parts.at(-1)!.endBar).toBe(63);
  });
  test("on a list grid with a tempo change: never before its first beat or after its last; blocks on its real bar lines", () => {
    // 5 s of nothing, 96 beats at 145 BPM, then 104 beats at 150 BPM; the track runs on 20 s past the last beat.
    const slow = 60 / 145, fast = 60 / 150;
    const times = [...Array.from({ length: 96 }, (_, i) => 5 + i * slow), ...Array.from({ length: 104 }, (_, i) => 5 + 96 * slow + i * fast)];
    const grid: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false, source: "cratemind" };
    const at = (bar: number) => timeAtBeat(grid, 4 * bar);
    const sections: StructureSection[] = [
      { start_s: 0, beats: 64, bass: false, level: 0.3 }, { start_s: at(16), beats: 96, bass: true, level: 0.8 }, { start_s: at(40), beats: 40, bass: false, level: 0.3 },
    ];
    const structure: TrackStructure = { track_id: 2, version: 4, quality: 0.9, sections, anchors: [at(16)], phrases: [0, 8, 16, 24, 32, 40, 48].map(at) };
    const pb = phraseBlocks(structure, grid, times[199] + 20)!;
    expect(pb.parts[0].startBar).toBe(0);                 // the first beat, not the section's 0:00
    expect(pb.parts.at(-1)!.endBar).toBe(49);             // beat 196 is the last bar line on the list (beats 0 to 199)
    expect(bars(pb)).toEqual([[16], [16, 8], [9]]);
    tiles(pb);
    expect(pb.blocks[2].start_s).toBeCloseTo(at(32), 9);
  });
});

describe("no blocks", () => {
  const t = track([[16, false], [32, true], [16, false]], [16]);
  test("no structure, no section, no grid, an estimate without downbeat: null, and blocksMissing says why (structure first)", () => {
    expect(phraseBlocks(null, G, t.duration)).toBeNull();
    expect(phraseBlocks({ ...t.structure, sections: [] }, G, t.duration)).toBeNull();
    expect(phraseBlocks(t.structure, null, t.duration)).toBeNull();
    const estimate: BeatGrid = { ...G, estimated: true };
    expect(phraseBlocks(t.structure, estimate, t.duration)).toBeNull();
    expect(phraseBlocks(t.structure, { ...estimate, overridden: true }, t.duration)).not.toBeNull();
    expect(blocksMissing(null, null)).toBe("structure");
    expect(blocksMissing({ ...t.structure, sections: [] }, G)).toBe("structure");
    expect(blocksMissing(t.structure, null)).toBe("grid");
    expect(blocksMissing(t.structure, estimate)).toBe("grid");
    expect(blocksMissing(t.structure, { ...estimate, overridden: true })).toBeNull();
    expect(blocksMissing(t.structure, G)).toBeNull();
  });
  test("a zero duration falls back to the structure's own; with none, or under one bar, null", () => {
    expect(phraseBlocks(t.structure, G, 0)!.parts.at(-1)!.endBar).toBe(64);
    expect(phraseBlocks({ ...t.structure, sections: [{ start_s: 0, beats: 0, bass: false, level: 0 }] }, G, 0)).toBeNull();
    expect(phraseBlocks(t.structure, G, 0.5 * BAR)).toBeNull();
  });
  test("an uncertain structure still gives blocks, marked unsure", () => {
    expect(pbOf(t).unsure).toBe(false);
    expect(pbOf(track([[16, false], [32, true], [16, false]], [16], 0.5)).unsure).toBe(true);
  });
});

describe("the snap to a phrase line (a part under 4 beats from one starts on it)", () => {
  test("a break 3 beats before a phrase line ends the part before it on the line: 16 + 8", () => {
    const t = track([[16, false], [24, true], [16, false], [32, true], [16, false]], [16, 56]);
    const s = t.structure.sections;
    const early = { ...t.structure, sections: [s[0], { ...s[1], beats: 93 }, { ...s[2], start_s: 157 * P, beats: 67 }, s[3], s[4]] };
    expect(bars(phraseBlocks(early, G, t.duration)!).slice(1, 3)).toEqual([[16, 8], [16]]);
  });
  test("6 beats before, it keeps its own bar: 16 + 7", () => {
    const t = track([[16, false], [24, true], [16, false], [32, true], [16, false]], [16, 56]);
    const s = t.structure.sections;
    const early = { ...t.structure, sections: [s[0], { ...s[1], beats: 90 }, { ...s[2], start_s: 154 * P, beats: 70 }, s[3], s[4]] };
    expect(bars(phraseBlocks(early, G, t.duration)!).slice(1, 3)).toEqual([[16, 7], [17]]);   // the break's first bar joins its block
  });
  test("a drop 2 bars off the 8-bar grid of the anchor before its break: the break's blocks end on the drop, its lines count from the anchor", () => {
    // Bass from bar 16, a break of 18 bars from bar 48, the drop at bar 66 (2 bars past the line at 64).
    const t = track([[16, false], [32, true], [18, false], [32, true], [16, false]], [16, 66]);
    const pb = pbOf(t);
    const breakBlocks = pb.blocks.filter(b => b.part === 2).map(b => b.startBar);
    const lines = t.structure.phrases.map(x => Math.round(beatPosition(G, x) / 4)).filter(b => b >= 48 && b < 66);
    expect(breakBlocks).toEqual([48, 50]);     // 2 + 16: the last block ends on the drop
    expect(lines).toEqual([48, 56, 64]);      // the lane's heavy lines: 8 bars from the anchor at 16
    // The block's «1» at bar 50 stands 2 bars after the line at 48 and 6 before the next.
    expect(Math.min(...lines.map(l => Math.abs(l - 50)))).toBe(2);
  });
});

describe("the 193 BPM fixture", () => {
  test("blocks as djay would cut them, the 4:37.6 break taking the phrase line at beat 896", () => {
    const pb = phraseBlocks(STRUCTURE_193, GRID_193, DURATION_193)!;
    const text = pb.parts.map(p => [p.short, ...pb.blocks.filter(b => b.part === p.index).map(b => b.bars)].join(" ")).join(" | ");
    expect(text).toBe(BLOCKS_193);
    expect(pb.parts[6].startBar).toBe(224);
    expect(pb.unsure).toBe(false);
    tiles(pb);
  });
});

describe("partSpans", () => {
  test("from 0:00 to the duration, the changes on the parts' bar lines", () => {
    const t = track([[20, false], [32, true], [16, false]], [20]);
    const pb = pbOf(t);
    const spans = partSpans(pb, t.duration + 1);
    expect(spans[0].start_s).toBe(0);
    expect(spans.at(-1)!.end_s).toBe(t.duration + 1);
    for (let i = 1; i < spans.length; i++) {
      expect(spans[i].start_s).toBe(spans[i - 1].end_s);
      expect(spans[i].start_s).toBeCloseTo(pb.parts[i].start_s, 9);
    }
    expect(spans.map(s => [s.kind, s.name, s.bass])).toEqual(pb.parts.map(p => [p.kind, p.name, p.bass]));
  });
});

describe("blockLabels", () => {
  // Intro 32 bars (two 16-bar blocks), bass 32 bars (two blocks).
  const t = track([[32, false], [32, true]], [32]);
  const pb = pbOf(t);
  const block = 16 * BAR;
  const width = (px: number) => (px / block) * t.duration;   // the row width that gives each 16-bar block `px`
  test("a part's first block: «Εισαγωγή 16» at 120 px, «Εισ.» at 40 px", () => {
    expect(blockLabels(pb, width(120), t.duration)[0]).toEqual({ text: "Εισαγωγή 16", span: 1 });
    expect(blockLabels(pb, width(120), t.duration)[1]).toEqual({ text: "16", span: 1 });
    expect(blockLabels(pb, width(40), t.duration)[0]).toEqual({ text: "Εισ.", span: 1 });
  });
  test("25 px blocks: «Εισ.» runs over the part's two blocks; 8 px: nothing", () => {
    const labels = blockLabels(pb, width(25), t.duration);
    expect(labels[0]).toEqual({ text: "Εισ.", span: 2 });
    expect(labels[1]).toEqual({ text: "", span: 0 });
    // The bass part's name does not run into it: «Κύριο» needs 36 px of its own two blocks.
    expect(labels[2]).toEqual({ text: "Κύριο", span: 2 });
    expect(blockLabels(pb, width(8), t.duration).every(l => l.text === "")).toBe(true);
  });
  test("a part too narrow even for its short name: its bars when they fit, else nothing", () => {
    const small = pbOf(track([[4, false], [32, true]], [4]));
    const four = 4 * BAR;
    const w = (px: number) => (px / four) * small.blocks.at(-1)!.end_s;
    expect(blockLabels(small, w(20), small.blocks.at(-1)!.end_s)[0]).toEqual({ text: "4", span: 1 });
    expect(blockLabels(small, w(10), small.blocks.at(-1)!.end_s)[0]).toEqual({ text: "", span: 1 });
  });
  test("no width or no duration: nothing", () => {
    expect(blockLabels(pb, 0, t.duration).every(l => l.text === "" && l.span === 1)).toBe(true);
    expect(blockLabels(pb, 500, 0).every(l => l.text === "")).toBe(true);
  });
});

describe("where a time stands", () => {
  const t = track([[16, false], [32, true], [16, false]], [16]);
  const g: BeatGrid = { ...G, anchor: 3 * BAR };   // three bars of lead-in before bar 0
  const later = (x: number) => x + 3 * BAR;
  const shifted: TrackStructure = { ...t.structure, sections: t.structure.sections.map(s => ({ ...s, start_s: later(s.start_s) })), anchors: t.structure.anchors.map(later), phrases: t.structure.phrases.map(later) };
  const pb = phraseBlocks(shifted, g, later(t.duration))!;
  const time = (bar: number) => timeAtBeat(g, 4 * bar);
  test("before the first block: «−3», the first part's name", () => {
    const spot = blockSpot(pb, time(-3) + 0.01);
    expect(spot).toMatchObject({ at: "before", bar: -3 });
    expect(spotText(spot)).toEqual({ num: "−3", den: "", name: "Εισαγωγή", kind: "intro", soon: false });
    expect(spotText(blockSpot(pb, time(-1) + 0.01))!.num).toBe("−1");
    expect(blockIndexAt(pb, time(-1))).toBe(-1);
  });
  test("in a block: its bar of its bars, the bars to the part's end, the next part; amber at 8 bars, not 9", () => {
    const spot = blockSpot(pb, time(29) + 0.05);
    if (spot.at !== "in") throw new Error("not in a block");
    expect([spot.index, spot.bar, spot.bars, spot.barsToPartEnd, spot.part.name, spot.next?.name]).toEqual([1, 14, 16, 19, "Κύριο μέρος", "Κλείσιμο"]);
    expect(spotText(spot)).toEqual({ num: "14", den: "/16", name: "Κύριο μέρος", kind: "main", soon: false });
    expect(spotText(blockSpot(pb, time(39)))!.soon).toBe(false);   // 9 bars to the part's end
    expect(spotText(blockSpot(pb, time(40)))!.soon).toBe(true);    // 8
  });
  test("after the last block, and a non-finite time", () => {
    expect(blockSpot(pb, time(64) + 0.01)).toEqual({ at: "after" });
    expect(spotText({ at: "after" })).toBeNull();
    expect(blockSpot(pb, NaN)).toEqual({ at: "after" });
    expect(blockIndexAt(pb, Infinity)).toBe(pb.blocks.length);
    expect(blockIndexAt(pb, time(64) + 0.01)).toBe(pb.blocks.length);
  });
  test("blockIndexAt and blockSpot agree 1 µs on either side of every block's start", () => {
    for (const b of pb.blocks) for (const dt of [-1e-6, 1e-6]) {
      const at = b.start_s + dt;
      const index = blockIndexAt(pb, at);
      const spot = blockSpot(pb, at);
      expect(spot.at === "in" ? spot.index : spot.at === "before" ? -1 : pb.blocks.length).toBe(index);
    }
    expect(blockIndexAt(pb, pb.blocks[1].start_s)).toBe(1);
  });
});

describe("the lanes' bar numbers", () => {
  const pb = pbOf(track([[20, false], [32, true], [16, false]], [20]));
  test("by phrase: 1 at each block's start, negative before the first block, the last block counting on past the end", () => {
    expect(blockBarLabel(pb, 0, "phrase")).toEqual({ n: 1, part: pb.parts[0] });
    expect(blockBarLabel(pb, 4, "phrase").n).toBe(1);             // the intro's second block (4 + 16)
    expect(blockBarLabel(pb, 19, "phrase").n).toBe(16);
    expect(blockBarLabel(pb, 20, "phrase")).toEqual({ n: 1, part: pb.parts[1] });
    expect(blockBarLabel(pb, 21, "phrase")).toEqual({ n: 2, part: null });
    expect(blockBarLabel(pb, -1, "phrase").n).toBe(-1);
    expect(blockBarLabel(pb, -3, "phrase").n).toBe(-3);
    expect(blockBarLabel(pb, 68, "phrase").n).toBe(17);           // past the last block (52..68)
  });
  test("continuous: bar index + 1, none before bar 1; the part on its start bar in both modes", () => {
    expect(blockBarLabel(pb, 0, "continuous")).toEqual({ n: 1, part: pb.parts[0] });
    expect(blockBarLabel(pb, 20, "continuous")).toEqual({ n: 21, part: pb.parts[1] });
    expect(blockBarLabel(pb, 64, "continuous")).toEqual({ n: 65, part: null });
    expect(blockBarLabel(pb, -2, "continuous")).toEqual({ n: null, part: null });
  });
});
