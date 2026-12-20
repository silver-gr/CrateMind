import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { BeatGrid } from "../src/lib/beatGrid";
import { nextRealDrop, partJumps } from "../src/lib/jumpPads";
import { incomingDrop } from "../src/lib/mixPoint";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import {
  DEFAULT_CUE_RULES, REAL_DROP_GAP_BEATS, cueSuggestions, deckCueCandidates, dropGapBeatsFrom, getDropGapBeats, ghostPads, mapBlocks,
  mixPoints, realDrops, sectionKinds, sectionMarks, sectionNames, sectionParts, setDropGapBeats, structureDuration,
  type StructureSection,
} from "../src/lib/trackStructure";

const BEAT = 0.5;
/** Sections laid end to end from bar lengths: [bars, bass, kind?, extra?]. */
function lay(layout: [number, boolean, string?, Partial<StructureSection>?][]): StructureSection[] {
  let beat = 0;
  return layout.map(([bars, bass, kind, extra]) => {
    const s: StructureSection = { start_s: beat * BEAT, beats: bars * 4, bass, level: bass ? 0.8 : 0.3, ...(kind ? { kind } : {}), ...extra };
    beat += bars * 4;
    return s;
  });
}

describe("which returns are drops", () => {
  test("a 3-bar and a 7-bar stop are grooves, an 8-bar break is a drop", () => {
    const sections = lay([[16, false], [32, true], [3, false], [16, true], [7, false], [16, true], [8, false], [16, true], [16, false]]);
    expect(realDrops(sections)).toEqual([false, false, false, false, false, false, false, true, false]);
    expect(sectionNames(sections)).toEqual(["Εισαγωγή", "Κύριο μέρος", "Break", "Groove", "Break", "Groove", "Break", "Drop", "Κλείσιμο"]);
  });
  test("a build-up before the bass makes a drop whatever the stop, the first bass included", () => {
    const sections = lay([[8, false], [8, true, "buildup"], [32, true], [2, false], [8, true, "buildup"], [32, true], [16, false]]);
    expect(realDrops(sections)).toEqual([false, false, true, false, false, true, false]);
    expect(sectionNames(sections)).toEqual(["Εισαγωγή", "Build-up", "Drop", "Break", "Build-up", "Drop", "Κλείσιμο"]);
  });
  test("the first bass after an intro is no drop, however long the intro", () => {
    const sections = lay([[64, false], [32, true], [16, false]]);
    expect(realDrops(sections)).toEqual([false, false, false]);
    expect(sectionNames(sections)[1]).toBe("Κύριο μέρος");
  });
  test("only the sections since the last bass count, and a build-up anywhere in that stretch makes a drop", () => {
    // 4 + 4 bars without bass in two sections make 8: a drop.
    expect(realDrops(lay([[16, false], [32, true], [4, false], [4, false], [16, true]]))).toEqual([false, false, false, false, true]);
    // A build-up, then a 2-bar pause: the drop still comes after a build-up.
    expect(realDrops(lay([[16, false], [32, true], [16, false], [8, true, "buildup"], [2, false], [16, true]]))).toEqual([false, false, false, false, false, true]);
    // A 3-bar stop shown as «Build-up» (a v5 role, or a rising change inside it) makes a drop too.
    expect(realDrops(lay([[16, false], [32, true], [3, false, undefined, { role: "buildup" }], [16, true]]))).toEqual([false, false, false, true]);
    expect(realDrops(lay([[16, false], [32, true], [3, false, undefined, { changes: [{ start_s: 0, offset_beats: 4, kind: "high_up", role: "buildup" }] }], [16, true]])))
      .toEqual([false, false, false, true]);
    // The flag ends at the bass: a later short stop with no build-up is a groove again.
    expect(realDrops(lay([[16, false], [8, true, "buildup"], [32, true], [3, false], [16, true]]))).toEqual([false, false, true, false, false]);
  });
  test("«Drop μετά από παύση μπάσου» 4 bars: a 4-bar stop is a drop, a 3-bar one is not", () => {
    const sections = lay([[16, false], [32, true], [4, false], [16, true], [3, false], [16, true], [16, false]]);
    expect(realDrops(sections)).toEqual([false, false, false, false, false, false, false]);
    expect(realDrops(sections, 16)).toEqual([false, false, false, true, false, false, false]);
    setDropGapBeats(dropGapBeatsFrom("4"));
    expect(getDropGapBeats()).toBe(16);
    expect(sectionNames(sections)[3]).toBe("Drop");
    setDropGapBeats(dropGapBeatsFrom("8"));
    expect(sectionNames(sections)[3]).toBe("Groove");
    expect([dropGapBeatsFrom("4"), dropGapBeatsFrom("8"), dropGapBeatsFrom("16"), dropGapBeatsFrom(undefined)]).toEqual([16, 32, 32, 32]);
    setDropGapBeats(7);
    expect(getDropGapBeats()).toBe(REAL_DROP_GAP_BEATS);
    expect(DEFAULT_PREFS.dropGapBars).toBe("8");
  });
});

describe("which starts are eligible for detection against the legacy 8-bar rule", () => {
  type EntranceVector = { name: string; sections: StructureSection[]; candidates: number[] };
  const vectors: EntranceVector[] = JSON.parse(readFileSync(new URL("../../backend/tests/fixtures/twins/entrance_candidates.json", import.meta.url), "utf8"));
  test("there are shared vectors", () => expect(vectors.length).toBeGreaterThan(0));
  for (const { name, sections, candidates } of vectors) {
    test(name, () => {
      const drops = realDrops(sections, 32);
      expect(sectionKinds(sections).flatMap((kind, i) => kind === "main" && !drops[i] ? [i] : [])).toEqual(candidates);
    });
  }
});

describe("measured drop entrances", () => {
  test("a marked first bass and a marked 3-bar return count with either gap preference", () => {
    const marked = { entrance_drop: true };
    const sections = lay([
      [8, false], [32, true, undefined, marked], [3, false], [16, true, undefined, marked],
      [4, false], [16, true], [8, false], [16, true],
    ]);
    expect(realDrops(sections, 16)).toEqual([false, true, false, true, false, true, false, true]);
    expect(realDrops(sections, 32)).toEqual([false, true, false, true, false, false, false, true]);
  });

  test("only a literal true on a main part can add a drop", () => {
    const marked = { entrance_drop: true };
    const sections = lay([[8, false, undefined, marked], [8, true, "buildup", marked], [32, true],
      [3, false, undefined, marked], [16, true, undefined, { role: "drop", entrance_drop: false }], [8, false, undefined, marked]]);
    expect(realDrops(sections)).toEqual([false, false, true, false, false, false]);
    for (const invalid of ["true", 1, null]) {
      const mainWithInvalidMark = { ...sections[4], entrance_drop: invalid as unknown as boolean };
      expect(realDrops([...sections.slice(0, 4), mainWithInvalidMark, sections[5]])).toEqual([false, false, true, false, false, false]);
    }
  });

  const legacy = lay([[8, false], [32, true, undefined, { role: "groove" }], [3, false], [16, true, undefined, { role: "drop" }], [8, false]]);
  const marked = legacy.map((s, i) => i === 1 || i === 3 ? { ...s, entrance_drop: true } : s);
  const [first, later] = [legacy[1].start_s, legacy[3].start_s];
  const duration = structureDuration(legacy);
  const grid: BeatGrid = { kind: "straight", anchor: 0, period: BEAT, estimated: false, overridden: false, source: "cratemind" };
  const structure = { quality: 0.9, sections: marked, anchors: [first, later], phrases: [first, later] };

  test("the map, mix points and deck jumps use the mark at the existing start", () => {
    expect(sectionNames(marked)).toEqual(["Εισαγωγή", "Drop", "Break", "Drop", "Κλείσιμο"]);
    const shown = mapBlocks(marked, duration);
    expect(shown.map(b => b.kind)).toEqual(["intro", "drop", "break", "drop", "outro"]);
    const positions = (sections: StructureSection[]) => mapBlocks(sections, duration).map(b => [b.start_s, b.beats, b.left, b.width]);
    expect(positions(marked)).toEqual(positions(legacy));
    expect(sectionMarks(marked).filter(m => m.text.startsWith("Drop ·")).map(m => m.time_s)).toEqual([first, later]);
    const focalPoints = mixPoints(marked);
    expect(focalPoints.map(p => p.time_s)).toEqual(mixPoints(legacy).map(p => p.time_s));
    expect(focalPoints.find(p => p.time_s === later)?.label).toBe("Drop");
    expect(nextRealDrop(marked, 0, duration)).toBe(first);
    expect(nextRealDrop(marked, first + 1, duration)).toBe(later);
    expect(incomingDrop(structure, grid, first + 1)).toEqual({ time: later, kind: "drop" });
    expect(partJumps(marked, grid, 120, first + 1, duration)).toEqual(partJumps(legacy, grid, 120, first + 1, duration));
  });

  test("a short stop cannot fit the 8-bar pre-drop cue, and an on-drop suggestion respects a saved pad", () => {
    expect(cueSuggestions(structure, grid, duration)).toEqual(cueSuggestions({ ...structure, sections: legacy }, grid, duration));
    expect(deckCueCandidates(structure, grid, duration, DEFAULT_CUE_RULES)?.entries).toEqual([]);
    const suggestions = deckCueCandidates(structure, grid, duration, { ...DEFAULT_CUE_RULES, preDropBars: 0 })!.entries;
    expect(suggestions.map(s => s.time_s)).toEqual([first, later]);
    const slots = Object.freeze([null, null, null, null, null, null, 73, null]);
    const saved = Object.freeze({ id: 73, position_ms: first * 1000 });
    expect(ghostPads(suggestions, slots, [saved], true)).toEqual([{ ...suggestions[1], slot: 0 }, null, null, null, null, null, null, null]);
  });
});

describe("explicit drop answers", () => {
  const sections = lay([
    [8, false], [32, true], [2, false], [16, true], [12, false], [16, true], [8, false],
  ]);
  const answered = sections.map((s, i) => i === 3 ? { ...s, drop_verdict: true } : i === 5 ? { ...s, drop_verdict: false } : s);
  const [shortReturn, longReturn] = [sections[3].start_s, sections[5].start_s];
  const duration = structureDuration(sections);
  const grid: BeatGrid = { kind: "straight", anchor: 0, period: BEAT, estimated: false, overridden: false, source: "cratemind" };
  const structure = { quality: 0.9, sections, anchors: [sections[1].start_s, shortReturn, longReturn], phrases: [] };
  const updated = { ...structure, sections: answered };

  for (const gap of [16, 32]) {
    test(`answers take precedence at the same entrances with a ${gap}-beat gap rule`, () => {
      setDropGapBeats(gap);
      expect(sectionNames(sections).slice(3, 6)).toEqual(["Groove", "Break", "Drop"]);
      expect(sectionNames(answered).slice(3, 6)).toEqual(["Drop", "Break", "Groove"]);
      expect(sectionParts(answered).slice(3, 6).map(p => p.name)).toEqual(["Drop", "Break", "Groove"]);
      expect(nextRealDrop(sections, sections[2].start_s, duration)).toBe(longReturn);
      expect(nextRealDrop(answered, sections[2].start_s, duration)).toBe(shortReturn);
      expect(nextRealDrop(answered, shortReturn, duration)).toBeNull();
      expect(incomingDrop(structure, grid, sections[2].start_s)).toEqual({ time: longReturn, kind: "drop" });
      expect(incomingDrop(updated, grid, sections[2].start_s)).toEqual({ time: shortReturn, kind: "drop" });
      for (const preDropBars of [0, 8]) {
        const rules = { ...DEFAULT_CUE_RULES, preDropBars };
        expect(cueSuggestions(updated, grid, duration, rules)).toEqual(cueSuggestions(structure, grid, duration, rules));
        expect(deckCueCandidates(updated, grid, duration, rules)?.entries.map(c => [c.slot, c.time_s]))
          .toEqual(preDropBars === 0 ? [[6, shortReturn]] : []);
      }
    });
  }

  test("a negative answer consumes the build-up, and answers on non-mains do not rename them", () => {
    const yes = { drop_verdict: true };
    const sections = lay([
      [8, false, undefined, yes], [8, true, "buildup", yes], [16, true, undefined, { drop_verdict: false, entrance_drop: true }],
      [2, false, undefined, yes], [16, true],
    ]);
    expect(realDrops(sections)).toEqual([false, false, false, false, false]);
  });
});

describe("the names on the parts, the mix points and «Επόμενο drop»", () => {
  // Intro, groove (v5 role), a 2-bar stop, the bass back (stored as a drop), a 16-bar break, a drop with an inner v5 drop.
  const sections = lay([
    [16, false], [32, true, undefined, { role: "groove" }], [2, false], [16, true, undefined, { role: "drop" }], [16, false],
    [32, true, undefined, { role: "drop", changes: [{ start_s: 0, offset_beats: 64, kind: "high_up", role: "drop" }] }], [16, false],
  ]);
  sections[5].changes![0].start_s = sections[5].start_s + 64 * BEAT;
  test("a stored drop gives way to the rule, an inner v5 drop reads «Groove»", () => {
    const parts = sectionParts(sections);
    expect(parts.map(p => [p.kind, p.name])).toEqual([
      ["intro", "Εισαγωγή"], ["groove", "Groove"], ["break", "Break"], ["groove", "Groove"], ["break", "Break"],
      ["drop", "Drop"], ["groove", "Groove"], ["outro", "Κλείσιμο"],
    ]);
    expect(parts[6].detail).toBe("Πρίμα ↑");
  });
  test("the first main part keeps what it had: «Groove» with a v5 role, «Κύριο μέρος» without", () => {
    const plain = sections.map(({ role: _role, changes: _changes, ...s }) => s);
    expect(sectionParts(plain)[1].name).toBe("Κύριο μέρος");
    expect(sectionParts(plain)[3].name).toBe("Groove");
  });
  test("every return stays a mix point, named by the rule", () => {
    expect(mixPoints(sections).map(p => [p.kind, p.label])).toEqual([
      ["first-bass", "Πρώτο μπάσο"], ["break", "Break"], ["return", "Groove"], ["break", "Break"], ["return", "Drop"], ["last-out", "Τέλος μπάσου"],
    ]);
  });
  test("«Επόμενο drop» aims at the next real drop and skips the grooves", () => {
    const duration = 200;
    expect(nextRealDrop(sections, 0, duration)).toBe(sections[5].start_s);
    expect(nextRealDrop(sections, sections[5].start_s - 0.4, duration)).toBeNull();   // standing on it: none further ahead
    expect(nextRealDrop(sections, sections[5].start_s + 1, duration)).toBeNull();
    expect(nextRealDrop(null, 0, duration)).toBeNull();
    expect(nextRealDrop(sections, 0, 0)).toBeNull();
  });
});

test("the Settings row and the preference: 4 or 8 bars, read when names are computed", () => {
  const settings = readFileSync(new URL("../src/components/CueRulesSettings.tsx", import.meta.url), "utf8");
  expect(settings).toContain('label="Drop μετά από παύση μπάσου"');
  expect(settings).toContain('options={[{ value: "4", label: "4 bars" }, { value: "8", label: "8 bars" }]}');
  const main = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
  expect(main).toContain('setDropGapBeats(dropGapBeatsFrom(getPref("dropGapBars")));');
  expect(main).toMatch(/subscribePrefs\(prefs => \{\s*setDropGapBeats\(dropGapBeatsFrom\(prefs\.dropGapBars\)\);/);
});
