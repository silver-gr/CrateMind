import { describe, expect, test } from "bun:test";
import type { BeatGrid } from "../src/lib/beatGrid";
import { readFileSync } from "node:fs";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import { CUE_POINT_IDS, cueRulesFrom, DEFAULT_CUE_RULES, cueSuggestions, formatBars, ghostPads, isPhraseTime, mapBlocks, mixPoints, padMixPoints, sectionKinds, sectionMarks, sectionNames, structureDuration, structureSummary, suggestionTitle, type StructureSection } from "../src/lib/trackStructure";

const sec = (start_s: number, beats: number, bass: boolean, level = 0.5): StructureSection => ({ start_s, beats, bass, level });
// Intro 32 bars, bass, a break, bass, outro 16 bars (0.4 s per beat).
const track = [sec(0.2, 128, false, 0.3), sec(51.4, 256, true, 1), sec(153.8, 64, false, 0.4), sec(179.4, 256, true, 0.95), sec(281.8, 64, false, 0.2)];

describe("track structure helpers", () => {
  test("sections are named by where they sit", () => {
    expect(sectionKinds(track)).toEqual(["intro", "main", "break", "main", "outro"]);
    expect(sectionKinds([sec(0, 64, true), sec(26, 32, false)])).toEqual(["main", "outro"]);
    expect(sectionKinds([sec(0, 64, false)])).toEqual(["intro"]);
  });
  test("lengths read in bars", () => {
    expect(formatBars(128)).toBe("32 bars");
    expect(formatBars(122)).toBe("30.5 bars");
  });
  test("the summary line names intro, first bass, breaks and outro", () => {
    expect(structureSummary(track)).toBe("Εισαγωγή 32 bars · πρώτο μπάσο 0:51 · 1 break · κλείσιμο 16 bars");
    expect(structureSummary([sec(0, 256, true), sec(102, 32, false), sec(115, 64, true)])).toBe("Πρώτο μπάσο 0:00 · 1 break");
    expect(structureSummary([sec(0, 64, false), sec(26, 256, true)])).toBe("Εισαγωγή 16 bars · πρώτο μπάσο 0:26 · 0 breaks");
  });
  test("mix points: first bass, each break and return, the end of the bass", () => {
    expect(mixPoints(track).map(p => [p.kind, p.time_s])).toEqual([["first-bass", 51.4], ["break", 153.8], ["return", 179.4], ["last-out", 281.8]]);
    expect(mixPoints(track).map(p => p.label)).toEqual(["Πρώτο μπάσο", "Break", "Επιστροφή μπάσου", "Τέλος μπάσου"]);
    expect(mixPoints(track).map(p => p.detail)).toEqual(["μετά από 32 bars εισαγωγής", "κρατάει 16 bars", "παίζει 64 bars", "κλείσιμο 16 bars"]);
    expect(mixPoints([sec(0, 64, true), sec(26, 32, false)])[0].detail).toBe("από την αρχή");
    expect(structureDuration(track)).toBeCloseTo(281.8 + 64 * 0.4, 1);
    expect(structureDuration([])).toBe(0);
  });
  test("section marks name each part and its length for the scrolling waveform", () => {
    expect(sectionMarks(track).map(m => [m.time_s, m.text, m.bass])).toEqual([
      [0.2, "Εισαγωγή · 32 bars", false], [51.4, "Μπάσο · 64 bars", true], [153.8, "Break · 16 bars", false],
      [179.4, "Μπάσο · 64 bars", true], [281.8, "Κλείσιμο · 16 bars", false]]);
  });
  test("map blocks cover the whole track once", () => {
    const blocks = mapBlocks(track, 310);
    expect(blocks[0].left).toBe(0);
    expect(blocks.reduce((sum, b) => sum + b.width, 0)).toBeCloseTo(1, 6);
    expect(blocks.map(b => b.kind)).toEqual(["intro", "main", "break", "main", "outro"]);
    expect(blocks[1].left).toBeCloseTo(51.4 / 310, 6);
    expect(mapBlocks(track, 0)).toEqual([]);
    expect(mapBlocks(track, 200).every(b => b.left >= 0 && b.left + b.width <= 1 + 1e-9)).toBe(true);   // a duration shorter than the last section
  });
  test("a time is a phrase line within the tolerance", () => {
    const phrases = [0.2, 13.0, 25.8, 38.6, 51.4];
    expect(isPhraseTime(phrases, 25.82, 0.05)).toBe(true);
    expect(isPhraseTime(phrases, 25.9, 0.05)).toBe(false);
    expect(isPhraseTime(phrases, 51.4, 0.05)).toBe(true);
    expect(isPhraseTime([], 1, 0.05)).toBe(false);
  });
});

describe("build-ups and drops (method version 4)", () => {
  const build = (start_s: number, beats: number): StructureSection => ({ start_s, beats, bass: true, level: 0.6, kind: "buildup" });
  // Intro 16 bars, build-up 16 bars, the drop, a break, a build-up of 8 bars, the drop, outro (0.4 s per beat).
  const built = [sec(0.2, 64, false, 0.3), build(25.8, 64), sec(51.4, 256, true, 1), sec(153.8, 64, false, 0.4), build(179.4, 32), sec(192.2, 224, true, 0.95), sec(281.8, 64, false, 0.2)];
  test("a build-up is its own kind, and the main part after it is the «Drop»", () => {
    expect(sectionKinds(built)).toEqual(["intro", "buildup", "main", "break", "buildup", "main", "outro"]);
    expect(sectionNames(built)).toEqual(["Εισαγωγή", "Build-up", "Drop", "Break", "Build-up", "Drop", "Κλείσιμο"]);
    expect(sectionNames(track)).toEqual(["Εισαγωγή", "Κύριο μέρος", "Break", "Κύριο μέρος", "Κλείσιμο"]);       // a row without kinds reads as before
    expect(sectionMarks(built).map(m => m.text)).toEqual(["Εισαγωγή · 16 bars", "Build-up · 16 bars", "Drop · 64 bars", "Break · 16 bars", "Build-up · 8 bars", "Drop · 56 bars", "Κλείσιμο · 16 bars"]);
    expect(mapBlocks(built, 310).map(b => [b.kind, b.bass])).toEqual([["intro", false], ["buildup", true], ["main", true], ["break", false], ["buildup", true], ["main", true], ["outro", false]]);
  });
  test("the first bass is the first drop, not the build-up before it", () => {
    expect(structureSummary(built)).toBe("Εισαγωγή 16 bars · πρώτο μπάσο 0:51 · 1 break · 2 build-ups · κλείσιμο 16 bars");
    expect(mixPoints(built).map(p => [p.kind, p.label, p.time_s])).toEqual([
      ["build-up", "Build-up", 25.8], ["first-bass", "Πρώτο μπάσο", 51.4], ["break", "Break", 153.8],
      ["build-up", "Build-up", 179.4], ["return", "Drop", 192.2], ["last-out", "Τέλος μπάσου", 281.8]]);
    expect(mixPoints(built).map(p => p.detail).slice(0, 2)).toEqual(["κρατάει 16 bars ως το drop", "drop μετά από 16 bars build-up"]);
    // A build-up from the first beat: the drop is still the first bass.
    expect(mixPoints([build(0.2, 64), sec(25.8, 128, true)]).map(p => p.kind)).toEqual(["build-up", "first-bass"]);
  });
  test("preset cues: «Πρώτο μπάσο» on the first drop, «Πριν το drop» 8 bars before the drop that ends the build-up", () => {
    const grid: BeatGrid = { kind: "straight", anchor: 0.2, period: 0.4, estimated: false, overridden: false, source: "cratemind" };
    const cues = cueSuggestions({ quality: 0.9, sections: built, anchors: [51.4, 192.2] }, grid, 307.4).map(c => [c.slot + 1, c.label, +c.time_s.toFixed(3)]);
    expect(cues).toEqual([[5, "Πρώτο μπάσο", 51.4], [6, "Break", 153.8], [7, "Πριν το drop", 179.4], [8, "Τέλος μπάσου", 281.8]]);
  });
});

describe("preset cues from structure", () => {
  // The track above on its own grid: 150 BPM, bar 1 at 0.2 s, every section start on a bar line.
  const grid: BeatGrid = { kind: "straight", anchor: 0.2, period: 0.4, estimated: false, overridden: false, source: "cratemind" };
  const common = { quality: 0.9, sections: track, anchors: [51.4, 179.4] };
  const points = (s: Parameters<typeof cueSuggestions>[0], g: BeatGrid | null = grid, duration = 307.4) =>
    cueSuggestions(s, g, duration).map(c => [c.slot + 1, c.label, +c.time_s.toFixed(3)]);
  const withSections = (sections: StructureSection[], anchors = common.anchors) => ({ ...common, sections, anchors });

  test("a common track gets pads 5 to 8, the third 8 bars before the bass returns", () => {
    expect(points(common)).toEqual([[5, "Πρώτο μπάσο", 51.4], [6, "Break", 153.8], [7, "Πριν το drop", 166.6], [8, "Τέλος μπάσου", 281.8]]);
    expect(cueSuggestions(common, grid, 0).length).toBe(4); // no catalog length: the structure's own
    expect(cueSuggestions(common, grid, 307.4)[0].beat_s).toBeCloseTo(0.4, 9);
  });
  test("a short pause is not a break: an old row with 2-bar pauses reads like a new one", () => {
    const paused = [sec(0.2, 128, false), sec(51.4, 120, true), sec(99.4, 8, false), sec(102.6, 128, true), ...track.slice(2)];
    expect(points(withSections(paused, [51.4, 102.6, 179.4]))).toEqual(points(common));
    // No break of 8 bars or more: the first and the last only.
    const flat = [sec(0.2, 128, false), sec(51.4, 280, true), sec(163.4, 16, false), sec(169.8, 280, true), sec(281.8, 64, false)];
    expect(points(withSections(flat, [51.4, 169.8]))).toEqual([[5, "Πρώτο μπάσο", 51.4], [8, "Τέλος μπάσου", 281.8]]);
  });
  test("the longest break is the one that counts, and a break of exactly 8 bars has no pad 7", () => {
    const two = [sec(0.2, 128, false), sec(51.4, 128, true), sec(102.6, 32, false), sec(115.4, 96, true), ...track.slice(2)];
    expect(points(withSections(two, [51.4, 115.4, 179.4]))).toEqual(points(common));
    const eight = [sec(0.2, 128, false), sec(51.4, 256, true), sec(153.8, 32, false), sec(166.6, 288, true), sec(281.8, 64, false)];
    expect(points(withSections(eight, [51.4, 166.6]))).toEqual([[5, "Πρώτο μπάσο", 51.4], [6, "Break", 153.8], [8, "Τέλος μπάσου", 281.8]]);
  });
  test("a point one beat off the bar line is moved onto it; two beats off, the track gets nothing", () => {
    const late = track.map((s, i) => (i === 2 ? { ...s, start_s: 154.2 } : s));
    expect(points(withSections(late))).toEqual(points(common));
    expect(points(withSections(track.map((s, i) => (i === 2 ? { ...s, start_s: 154.6 } : s))))).toEqual([]);
  });
  test("any other track gets none", () => {
    expect(points({ ...common, quality: 0.79 })).toEqual([]);
    expect(points(common, null)).toEqual([]);
    expect(points(common, { ...grid, estimated: true })).toEqual([]);
    expect(points({ ...common, anchors: [179.4] })).toEqual([]); // the first bass fades in
    expect(points({ ...common, anchors: [51.4] })).toEqual([]); // the bass fades back in after the break
    expect(points(withSections([sec(0.2, 16, false), sec(6.6, 368, true), ...track.slice(2)], [6.6, 179.4]))).toEqual([]); // 4-bar lead-in
    expect(points(withSections(track.slice(1)))).toEqual([]); // bass from the start
    expect(points(withSections(track.slice(0, 4)))).toEqual([]); // ends with bass
    expect(points(withSections([...track.slice(0, 4), sec(281.8, 8, false)]))).toEqual([]); // 2-bar closing
    expect(points(common, grid, 900)).toEqual([]); // the bass ends in the first half
    expect(points(common, grid, 90)).toEqual([]); // the first bass is in the second half
    const many = [sec(0.2, 128, false), ...[0, 1, 2, 3].flatMap(i => [sec(51.4 + i * 51.2, 96, true), sec(89.8 + i * 51.2, 32, false)]), sec(256.2, 64, true), sec(281.8, 64, false)];
    expect(points(withSections(many, [51.4, 102.6, 153.8, 205, 256.2]))).toEqual([]); // four long breaks
  });
  test("a ghost shows only on an empty pad with no saved cue within a beat of it", () => {
    const all = cueSuggestions(common, grid, 307.4);
    const empty = Array(8).fill(null);
    expect(ghostPads(all, empty, []).map(g => g?.label ?? null)).toEqual([null, null, null, null, "Πρώτο μπάσο", "Break", "Πριν το drop", "Τέλος μπάσου"]);
    expect(ghostPads([], empty, [])).toEqual(empty);
    // Pad 6 holds a cue; a cue elsewhere sits 0.3 s (under a beat) from the first bass; one 0.5 s from the last point is its own.
    const cues = [{ id: 1, position_ms: 9000 }, { id: 2, position_ms: 51_700 }, { id: 3, position_ms: 282_300 }];
    expect(ghostPads(all, [2, null, null, null, null, 1, null, null], cues).map(g => g?.slot ?? null)).toEqual([null, null, null, null, null, null, 6, 7]);
    // A pad that still names a deleted cue is empty.
    expect(ghostPads(all, [null, null, null, null, 99, null, null, null], [])[4]?.label).toBe("Πρώτο μπάσο");
    expect(suggestionTitle(all[2])).toBe("Πρόταση: Πριν το drop 2:47 · πάτησε για να πας εκεί");
  });
  test("the Phrase Finder list carries the pad numbers and the extra point", () => {
    const rows = padMixPoints(mixPoints(track), cueSuggestions(common, grid, 307.4));
    expect(rows.map(r => [r.label, r.pad])).toEqual([["Πρώτο μπάσο", 5], ["Break", 6], ["Πριν το drop", 7], ["Επιστροφή μπάσου", null], ["Τέλος μπάσου", 8]]);
    expect(rows[2].detail).toBe("8 bars πριν επιστρέψει το μπάσο");
    expect(padMixPoints(mixPoints(track), [])).toEqual(mixPoints(track).map(p => ({ ...p, pad: null })));
  });
});

describe("cue placement rules («Σημεία που προτείνονται», «Cue πριν το drop»)", () => {
  const grid: BeatGrid = { kind: "straight", anchor: 0.2, period: 0.4, estimated: false, overridden: false, source: "cratemind" };
  const common = { quality: 0.9, sections: track, anchors: [51.4, 179.4] };
  const build = (start_s: number, beats: number): StructureSection => ({ start_s, beats, bass: true, level: 0.6, kind: "buildup" });
  const built = { quality: 0.9, sections: [sec(0.2, 64, false, 0.3), build(25.8, 64), sec(51.4, 256, true, 1), sec(153.8, 64, false, 0.4), build(179.4, 32), sec(192.2, 224, true, 0.95), sec(281.8, 64, false, 0.2)], anchors: [51.4, 192.2] };
  const rules = (preDropBars: 0 | 4 | 8 | 16, off: string[] = []) => ({ off: new Set(off as never[]), preDropBars });
  const pad7 = (s: Parameters<typeof cueSuggestions>[0], r: ReturnType<typeof rules>) => cueSuggestions(s, grid, 307.4, r).find(c => c.slot === 6) ?? null;

  test("the default rules give exactly the suggestions from before", () => {
    for (const s of [common, built]) expect(cueSuggestions(s, grid, 307.4)).toEqual(cueSuggestions(s, grid, 307.4, DEFAULT_CUE_RULES));
    expect(DEFAULT_CUE_RULES.preDropBars).toBe(8);
    expect(DEFAULT_CUE_RULES.off.size).toBe(0);
  });
  test("each point switched off removes exactly its own pad, and the slots never move", () => {
    const all = cueSuggestions(common, grid, 307.4);
    CUE_POINT_IDS.forEach((id, i) => {
      expect(cueSuggestions(common, grid, 307.4, rules(8, [id]))).toEqual(all.filter(s => s.slot !== i + 4));
    });
    expect(cueSuggestions(common, grid, 307.4, rules(8, [...CUE_POINT_IDS]))).toEqual([]);
  });
  test("a rule never makes a track pass: a gate-failing track gets nothing under every rule set", () => {
    for (const bars of [0, 4, 8, 16] as const) for (const off of [[], ["break"], [...CUE_POINT_IDS]]) {
      expect(cueSuggestions({ ...common, quality: 0.79 }, grid, 307.4, rules(bars, off))).toEqual([]);
      expect(cueSuggestions(common, null, 307.4, rules(bars, off))).toEqual([]);
      expect(cueSuggestions({ ...common, anchors: [51.4] }, grid, 307.4, rules(bars, off))).toEqual([]);
    }
  });
  test("pad 7 moves with the bars before the drop", () => {
    const four = pad7(common, rules(4));
    expect([four?.label, +(four?.time_s ?? 0).toFixed(3)]).toEqual(["Πριν το drop", 173]);
    expect(pad7(common, rules(16))).toBeNull(); // a 16-bar break: 16 bars before the return is the break itself
    const zero = pad7(common, rules(0));
    expect([zero?.label, +(zero?.time_s ?? 0).toFixed(3), zero?.source_s]).toEqual(["Επιστροφή μπάσου", 179.4, 179.4]);
    const drop = pad7(built, rules(0));
    expect([drop?.label, +(drop?.time_s ?? 0).toFixed(3)]).toEqual(["Drop", 192.2]);
    const long = pad7(built, rules(16));
    expect([long?.label, +(long?.time_s ?? 0).toFixed(3)]).toEqual(["Πριν το drop", 166.6]);
  });
  test("a break with no main part after it gives nothing (it used to throw)", () => {
    const tail = { quality: 0.9, sections: [sec(0.2, 128, false), sec(51.4, 256, true), sec(153.8, 64, false), build(179.4, 32), sec(192.2, 64, false)], anchors: [51.4] };
    expect(cueSuggestions(tail, grid, 230, DEFAULT_CUE_RULES)).toEqual([]);
  });
  test("the rules from the preferences: anything unknown is the default", () => {
    expect(cueRulesFrom({})).toEqual(DEFAULT_CUE_RULES);
    expect(cueRulesFrom({ cuePreDrop: 7, cuePointsOff: "x" })).toEqual(DEFAULT_CUE_RULES);
    expect(cueRulesFrom(DEFAULT_PREFS)).toEqual(DEFAULT_CUE_RULES);
    expect(cueRulesFrom({ cuePreDrop: "0" }).preDropBars).toBe(0);
    expect(cueRulesFrom({ cuePreDrop: "4" }).preDropBars).toBe(4);
    expect(cueRulesFrom({ cuePreDrop: "16" }).preDropBars).toBe(16);
    expect(cueRulesFrom({ cuePreDrop: 16 }).preDropBars).toBe(8);
    expect([...cueRulesFrom({ cuePointsOff: ["break", "nope", 3, "last-bass"] }).off]).toEqual(["break", "last-bass"]);
  });
  test("the Phrase Finder list with the drop itself on pad 7 adds no extra row", () => {
    const rows = padMixPoints(mixPoints(track), cueSuggestions(common, grid, 307.4, { off: new Set(), preDropBars: 0 }), 0);
    expect(rows.map(r => [r.label, r.pad])).toEqual([["Πρώτο μπάσο", 5], ["Break", 6], ["Επιστροφή μπάσου", 7], ["Τέλος μπάσου", 8]]);
    expect(rows.some(r => r.kind === "pre-drop")).toBe(false);
    expect(padMixPoints(mixPoints(track), cueSuggestions(common, grid, 307.4, rules(4)), 4).find(r => r.kind === "pre-drop")?.detail).toBe("4 bars πριν επιστρέψει το μπάσο");
  });
  test("the preference types are the four point ids, in pad order", () => {
    const prefs = readFileSync(new URL("../src/lib/prefs.ts", import.meta.url), "utf8");
    expect(prefs).toContain(`cuePointsOff: ("first-bass" | "break" | "pre-drop" | "last-bass")[]`);
    expect(prefs).toContain(`cuePreDrop: "0" | "4" | "8" | "16"`);
    expect([...CUE_POINT_IDS]).toEqual(["first-bass", "break", "pre-drop", "last-bass"]);
  });
});
