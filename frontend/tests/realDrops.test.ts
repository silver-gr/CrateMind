// The real-drop rule (the owner, 2026-12-12): the bass coming back is «Drop» only after 8 bars or more without bass, or
// after a build-up; a shorter stop is the groove going on («Groove»). The first bass is a drop only after a build-up.
// Measured against djay Pro 6 on 57 tracks: .omc/research/structure-v5-vs-djay-2026-12-12/.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { nextRealDrop } from "../src/lib/jumpPads";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import {
  REAL_DROP_GAP_BEATS, dropGapBeatsFrom, getDropGapBeats, mixPoints, realDrops, sectionNames, sectionParts, setDropGapBeats,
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
  expect(main).toContain("subscribePrefs(prefs => setDropGapBeats(dropGapBeatsFrom(prefs.dropGapBars)));");
});
