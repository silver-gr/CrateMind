import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StructureMap } from "../src/components/StructureMap";
import { laneBarLabel, sectionBands } from "../src/lib/deckScroll";
import { oscSection } from "../src/lib/oscOut";
import { partCueSuggestions } from "../src/lib/partCues";
import { blockLabels, partSpans, phraseBlocks } from "../src/lib/phraseBlocks";
import { phraseMap } from "../src/lib/phraseSync";
import { nextBoundary } from "../src/lib/preTrigger";
import { sectionLoop } from "../src/lib/sectionLoop";
import { SECTION_COLOR, mixPointSection, sectionSpans } from "../src/lib/sectionSpans";
import { CHANGE_LABELS, cueSuggestions, mapBlocks, mixPoints, sectionKinds, sectionMarks, sectionNames, sectionParts, type StructureChangeKind, type TrackStructure } from "../src/lib/trackStructure";
import { partAt, partColumns } from "../src/lib/waveStrip";
import { DURATION_193, GRID_193, STRUCTURE_193 } from "./phraseFixture193";

// Synthetic structures only: one change in each measured part, including a drop and a break.
const changed: TrackStructure = { ...STRUCTURE_193, version: 5, sections: STRUCTURE_193.sections.map((s, i) => ({ ...s,
  changes: [{ start_s: s.start_s + 8 * GRID_193.period, offset_beats: 8, kind: (Object.keys(CHANGE_LABELS) as StructureChangeKind[])[i % 5] }],
})) };
const plain = phraseBlocks(STRUCTURE_193, GRID_193, DURATION_193)!;
const pb = phraseBlocks(changed, GRID_193, DURATION_193)!;

function continuous(spans: readonly { start_s: number; end_s: number }[]) {
  expect(spans[0].start_s).toBe(0);
  for (let i = 1; i < spans.length; i++) expect(spans[i].start_s).toBeCloseTo(spans[i - 1].end_s, 10);
  expect(spans.at(-1)!.end_s).toBe(DURATION_193);
}

describe("sound subdivisions (method version 5)", () => {
  test("the old structure keeps one display part per section; new parts retain their parent's colour and bass", () => {
    expect(sectionParts(STRUCTURE_193.sections).map(p => p.start_s)).toEqual(STRUCTURE_193.sections.map(s => s.start_s));
    const parts = sectionParts(changed.sections);
    expect(parts.length).toBe(changed.sections.length * 2);
    for (const part of parts) {
      const parent = changed.sections[part.section];
      expect(part.bass).toBe(parent.bass);
      if (part.change) expect(part.name).toBe(CHANGE_LABELS[part.change]);
      expect(SECTION_COLOR[part.kind]).toBe(SECTION_COLOR[parts.find(p => p.section === part.section)!.kind]);
    }
    expect(parts.filter(p => p.change).every(p => p.name !== "Drop")).toBe(true);
    expect(sectionMarks(changed.sections).map(m => m.time_s)).toEqual(parts.map(p => p.start_s));
    expect(sectionMarks(changed.sections).some(m => m.text.startsWith("Αλλαγή μοτίβου ·"))).toBe(true);
  });

  test("spans, map blocks, strip hover and lane indexes all describe the same contiguous subparts", () => {
    const spans = sectionSpans(changed.sections, DURATION_193), blocks = mapBlocks(changed.sections, DURATION_193);
    continuous(spans);
    expect(blocks).toHaveLength(spans.length);
    expect(blocks.reduce((sum, b) => sum + b.width, 0)).toBeCloseTo(1, 10);
    blocks.forEach((b, i) => {
      expect(b.name).toBe(spans[i].name);
      expect(b.left * DURATION_193).toBeCloseTo(spans[i].start_s, 10);
      expect(b.section).toBe(Math.floor(i / 2));
      expect(partAt(spans, (spans[i].start_s + spans[i].end_s) / 2)).toBe(spans[i]);
    });
    for (const band of sectionBands(spans, 100, 100, 10, 1000)) expect(band.w).toBeGreaterThan(0);
    for (const column of partColumns(spans, DURATION_193, 500)) expect(SECTION_COLOR[column.kind]).toBeDefined();
    const html = renderToStaticMarkup(<StructureMap sections={changed.sections} duration={DURATION_193} />);
    expect(html.match(/title="/g)).toHaveLength(spans.length);
    expect(html).toContain("Πρίμα ↑");
    expect(html).toContain("Αλλαγή μοτίβου");
    const tipped = renderToStaticMarkup(<StructureMap sections={changed.sections} duration={DURATION_193} tips />);
    expect(tipped.match(/data-tip="/g)).toHaveLength(spans.length);
  });

  test("phrase blocks tile the grid, name and shorten changes, and keep measured parent starts", () => {
    expect(pb.parts.filter(p => !p.change).map(p => p.startBar)).toEqual(plain.parts.map(p => p.startBar));
    expect(pb.parts.filter(p => p.change).map(p => p.short)).toContain("Μοτίβο");
    expect(blockLabels(pb, 20000, DURATION_193).map(l => l.text).some(t => t.startsWith("Πρίμα ↑"))).toBe(true);
    for (let i = 1; i < pb.blocks.length; i++) expect(pb.blocks[i].startBar).toBe(pb.blocks[i - 1].startBar + pb.blocks[i - 1].bars);
    expect(pb.blocks.reduce((sum, b) => sum + b.bars, 0)).toBe(plain.blocks.reduce((sum, b) => sum + b.bars, 0));
    continuous(partSpans(pb, DURATION_193));
    const part = pb.parts.find(p => p.change)!;
    expect(laneBarLabel({ time: part.start_s, downbeat: true, bar: part.startBar + 1 }, {
      grid: GRID_193, pb, mode: "phrase", every: 4, trusted: true, guess: "", tags: true,
    })).toEqual({ text: "1", tag: { text: part.name, kind: part.kind } });
  });

  test("mix points, both cue modes, pretriggers, section loops, phrase sync and OSC keep measured boundaries", () => {
    expect(mixPoints(changed.sections)).toEqual(mixPoints(STRUCTURE_193.sections));
    expect(cueSuggestions(changed, GRID_193, DURATION_193)).toEqual(cueSuggestions(STRUCTURE_193, GRID_193, DURATION_193));
    for (const slots of [Array(8).fill(null), [1, 2, null], [null]]) {
      expect(partCueSuggestions(pb, slots, [{ id: 1, position_ms: 0 }])).toEqual(partCueSuggestions(plain, slots, [{ id: 1, position_ms: 0 }]));
    }
    for (const p of pb.parts) {
      const position = p.start_s + 0.1;
      expect(nextBoundary(GRID_193, 193, changed.sections, position, DURATION_193)).toEqual(nextBoundary(GRID_193, 193, STRUCTURE_193.sections, position, DURATION_193));
      expect(sectionLoop(changed.sections, GRID_193, position, DURATION_193)).toEqual(sectionLoop(STRUCTURE_193.sections, GRID_193, position, DURATION_193));
      expect(oscSection(changed, position)).toBe(oscSection(STRUCTURE_193, position));
    }
    const deck = { grid: GRID_193, bpm: 193, position: 100, duration: DURATION_193 };
    expect(phraseMap({ ...deck, structure: changed })).toEqual(phraseMap({ ...deck, structure: STRUCTURE_193 }));
  });

  test("changes that round to an existing bar or the section end make no empty block", () => {
    const structure = { ...changed, sections: changed.sections.map(s => ({ ...s, changes: [
      { start_s: s.start_s + GRID_193.period, offset_beats: 1, kind: "high_up" as const },
      { start_s: s.start_s + (s.beats - 1) * GRID_193.period, offset_beats: s.beats - 1, kind: "mid_down" as const },
    ] })) };
    const result = phraseBlocks(structure, GRID_193, DURATION_193)!;
    expect(result.blocks.every(b => b.bars > 0)).toBe(true);
    for (let i = 1; i < result.parts.length; i++) expect(result.parts[i].startBar).toBe(result.parts[i - 1].endBar);
  });
});


describe("display roles leave the measured structure in charge of playback", () => {
  const grid = { kind: "straight" as const, anchor: 0, period: 0.5, estimated: false, overridden: false, source: "cratemind" as const };
  const starts = [0, 64, 192, 256, 384, 448];
  const structure: TrackStructure = { track_id: 1, version: 4, quality: 0.9, anchors: [32, 128], phrases: [],
    sections: starts.slice(0, -1).map((beat, i) => ({ start_s: beat / 2, beats: starts[i + 1] - beat, bass: i === 1 || i === 3, level: 0.7 })),
  };
  const roles: TrackStructure = { ...structure, version: 5, sections: structure.sections.map((s, i) => ({ ...s,
    ...(i === 1 || i === 3 ? { role: "drop" as const, changes: [
      { start_s: s.start_s + 16, offset_beats: 32, kind: "high_down" as const, role: "groove" as const },
    ] } : i === 2 ? { role: "breakdown" as const } : {}),
  })) };

  test("role names and colours reach the parts, marks, map and cues, with the underlying change kept in the detail", () => {
    const parts = sectionParts(roles.sections);
    // The first main part is no drop whatever its stored role (no build-up before it); the return after 16 bars is one.
    expect(parts.map(p => p.kind)).toEqual(["intro", "groove", "groove", "breakdown", "drop", "groove", "outro"]);
    expect(parts.map(p => p.name)).toEqual(["Εισαγωγή", "Groove", "Groove", "Breakdown", "Drop", "Groove", "Κλείσιμο"]);
    expect(parts[2].detail).toBe("Πρίμα ↓");
    const blocks = phraseBlocks(roles, grid, 224)!;
    expect(blocks.parts.map(p => p.name)).toEqual(parts.map(p => p.name));
    expect(blocks.blocks.find(b => b.name === "Groove" && b.detail)?.detail).toBe("Πρίμα ↓");
    expect(sectionMarks(roles.sections).map(p => p.text)).toContain("Groove · 24 bars");
    const html = renderToStaticMarkup(<StructureMap sections={roles.sections} duration={224} tips />);
    expect(html).toContain("Groove · Πρίμα ↓");
    expect(html).toContain("@[3.75rem]/part:block");
    const suggestions = partCueSuggestions(blocks, Array(8).fill(null), []).filter(s => s != null);
    expect(suggestions.map(s => s.label)).toEqual(["Εισαγωγή", "Groove", "Breakdown", "Drop", "Κλείσιμο"]);
    expect(suggestions.map(s => s.kind)).toEqual(["intro", "groove", "breakdown", "drop", "outro"]);
    expect(mixPoints(roles.sections).map(p => mixPointSection(p, roles.sections))).toEqual(["groove", "breakdown", "drop", "outro"]);
  });

  test("nonempty mix cues and all automation boundaries stay the same even when the roles change", () => {
    expect(cueSuggestions(structure, grid, 224)).toHaveLength(4);
    expect(cueSuggestions(roles, grid, 224)).toEqual(cueSuggestions(structure, grid, 224));
    expect(sectionKinds(roles.sections)).toEqual(sectionKinds(structure.sections));
    expect(sectionNames(roles.sections)).toEqual(sectionNames(structure.sections));
    const plainBlocks = phraseBlocks(structure, grid, 224)!;
    const displayBlocks = phraseBlocks(roles, grid, 224)!;
    expect(partCueSuggestions(displayBlocks, Array(8).fill(null), []).map(s => s?.time_s)).toEqual(partCueSuggestions(plainBlocks, Array(8).fill(null), []).map(s => s?.time_s));
    const deck = { grid, bpm: 120, position: 50, duration: 224 };
    expect(phraseMap({ ...deck, structure: roles })).toEqual(phraseMap({ ...deck, structure }));
    expect(nextBoundary(grid, 120, roles.sections, 50, 224)).toEqual({ time: 96, to: "Break", raw: 96 });
    expect(sectionLoop(roles.sections, grid, 50, 224)).toEqual(sectionLoop(structure.sections, grid, 50, 224));
    expect(oscSection(roles, 50)).toBe("main");
  });

  test("on a list grid a subchange follows its measured time rather than the offset from a rounded parent", () => {
    const times = Array.from({ length: 129 }, (_, beat) => beat < 64 ? beat * 0.5 : 32 + (beat - 64) * 0.6);
    const list = { kind: "list" as const, times, downIndex: 0, period: 0.5, estimated: false, overridden: false, source: "djay" as const };
    const t: TrackStructure = { track_id: 2, version: 5, quality: 1, anchors: [0], phrases: [], sections: [
      { start_s: 0, beats: 128, bass: true, level: 1, changes: [{ start_s: times[64], offset_beats: 62, kind: "pattern" }] },
    ] };
    const blocks = phraseBlocks(t, list, times.at(-1)!)!;
    expect(blocks.parts[1].startBar).toBe(16);
    expect(blocks.parts[1].start_s).toBe(times[64]);
    expect(blocks.parts[0].endBar).toBe(blocks.parts[1].startBar);
  });
});
