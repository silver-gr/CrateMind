// The guidance for a pair of tracks: what is measured, what each transition type says about it, which one is suggested and
// where the change sits. Made-up structures on straight grids.
import { describe, expect, test } from "bun:test";
import type { BeatGrid } from "../src/lib/beatGrid";
import type { KeySources } from "../src/lib/camelot";
import { GUIDE_COPY } from "../src/lib/transitions/copy";
import { GUIDED, guideFor, isOldType, pairFacts, pairVerdicts, suggestedPreset, swapOffsetBars, type GuideLane, type GuidedPreset, type PairFacts } from "../src/lib/transitions/presetGuide";
import { PRESET_GRID } from "../src/lib/transitions/presetGroups";
import { ringLeadBars, leadBars } from "../src/lib/transitions/curves";
import type { StructureSection } from "../src/lib/trackStructure";
import { PRESET_KEYS } from "../src/lib/transitions/types";

type Part = [bars: number, kind: "bass" | "quiet" | "buildup", extra?: Partial<StructureSection>];
/** A track of whole-bar parts from 0:00, with a phrase line every 8 bars. */
function lane(bpm: number, parts: Part[], over: Partial<GuideLane> & { quality?: number; track?: KeySources } = {}): GuideLane {
  const period = 60 / bpm, bar = 4 * period;
  let at = 0;
  const sections = parts.map(([bars, kind, extra]) => {
    const s: StructureSection = { start_s: at * bar, beats: bars * 4, bass: kind !== "quiet", level: 1, ...(kind === "buildup" && { kind: "buildup" }), ...extra };
    at += bars;
    return s;
  });
  const grid: BeatGrid = { kind: "straight", anchor: 0, period, estimated: false, overridden: false, phrases: Array.from({ length: Math.ceil(at / 8) }, (_, i) => i * 8 * bar) };
  return { track: over.track ?? { key_text: "8A" }, bpm, grid, duration: at * bar, structure: { quality: over.quality ?? 0.9, sections }, ...over };
}
const OUT = (bpm = 138) => lane(bpm, [[32, "quiet"], [64, "bass"], [16, "quiet"], [64, "bass"], [24, "quiet"]]);
const IN = (bpm = 138, intro = 32) => lane(bpm, [[intro, "quiet"], [64, "bass"], [16, "quiet"], [64, "bass"], [24, "quiet"]]);
const verdictsOf = (f: PairFacts) => Object.fromEntries(Object.entries(pairVerdicts(f, null)).map(([k, v]) => [k, v.verdict])) as Record<GuidedPreset, string>;
const pick = (out: GuideLane, inn: GuideLane) => { const f = pairFacts(out, inn); return suggestedPreset(f, pairVerdicts(f, null)); };

describe("the facts of a pair", () => {
  test("intro, outro, the last real drop, tempos and keys are read from the structures and the grids", () => {
    const f = pairFacts(OUT(), IN());
    expect(f).toMatchObject({ outBpm: 138, inBpm: 138, gap: 0, key: "fits", keys: "8A → 8A", introBars: 32, introEnd: "bass", tailBars: 24, unknown: null });
    // The bass comes back after 16 bars without it: a real drop, at bar 112 in the second half.
    expect(f.lateDropS).toBeCloseTo(112 * 4 * (60 / 138));
    expect(f.bassStopS).toBeCloseTo(176 * 4 * (60 / 138));
  });
  test("a build-up before the first bass: the intro runs to the drop, and the opening is a drop", () => {
    const f = pairFacts(OUT(), lane(138, [[24, "quiet"], [8, "buildup"], [64, "bass"], [64, "bass"], [16, "quiet"]]));
    expect(f).toMatchObject({ introBars: 32, introEnd: "drop", opensWithDrop: true });
  });
  test("a short first bass before a break and a real drop is a teaser: the intro runs to the drop", () => {
    // The owner's pair of 2026-12-23: 4 bars of intro, 4 with bass, a 12-bar break, then the drop at bar 20.
    const f = pairFacts(OUT(), lane(215, [[4, "quiet"], [4, "bass"], [12, "quiet"], [64, "bass"], [16, "quiet"], [64, "bass"], [24, "quiet"]]));
    expect(f).toMatchObject({ introBars: 20, introEnd: "drop", opensWithDrop: false, unknown: null });
    expect(f.bassEntryS).toBeCloseTo(20 * 4 * (60 / 215));
    const v = pairVerdicts(f, null);
    expect(v.bass_swap).toEqual({ verdict: "good", why: GUIDE_COPY.why.swapGood(20, "drop") });
    expect(v.top_first.why).toBe(GUIDE_COPY.why.topGood(20, "drop", "8A → 8A"));
    // A build-up inside that break makes the opening a drop after a build-up, as the sentence of «Ηρεμία και drop» says.
    expect(pairFacts(OUT(), lane(215, [[4, "quiet"], [4, "bass"], [8, "quiet"], [4, "buildup"], [64, "bass"], [64, "bass"], [24, "quiet"]])))
      .toMatchObject({ introBars: 20, introEnd: "drop", opensWithDrop: true });
    // A teaser from the first bar is no «μπάσο από το πρώτο bar».
    expect(pairFacts(OUT(), lane(215, [[4, "bass"], [12, "quiet"], [64, "bass"], [64, "bass"], [24, "quiet"]]))).toMatchObject({ introBars: 16, introEnd: "drop" });
    // A first bass that stays two phrases is the entrance itself, and so is one with only a short pause after it.
    expect(pairFacts(OUT(), lane(215, [[4, "quiet"], [16, "bass"], [12, "quiet"], [64, "bass"], [64, "bass"], [24, "quiet"]]))).toMatchObject({ introBars: 4, introEnd: "bass" });
    expect(pairFacts(OUT(), lane(215, [[4, "quiet"], [4, "bass"], [2, "quiet"], [64, "bass"], [64, "bass"], [24, "quiet"]]))).toMatchObject({ introBars: 4, introEnd: "bass" });
  });
  test("a first bar line a few milliseconds before 0:00 does not cost the intro a bar", () => {
    const inn = IN(138, 16), early = -0.004;
    const grid = { ...inn.grid, anchor: early, phrases: inn.grid.phrases!.map(t => t + early) };
    const f = pairFacts(OUT(), { ...inn, grid });
    expect(f.introBars).toBe(16);
    expect(pairVerdicts(f, null).journey.verdict).toBe("good");
  });
  test("bass from the first bar is a fact, not missing data", () => {
    expect(pairFacts(OUT(), lane(138, [[96, "bass"], [16, "quiet"], [64, "bass"]]))).toMatchObject({ introBars: 0, unknown: null });
    expect(pairFacts(OUT(), lane(138, [[1, "quiet"], [96, "bass"], [16, "quiet"], [64, "bass"]])).introBars).toBe(0);
  });
  test("a missing, an unsure and an uncounted structure are named with their side", () => {
    expect(pairFacts(OUT(), { ...IN(), structure: null }).unknown).toEqual({ why: "missing", side: "in" });
    expect(pairFacts({ ...OUT(), structure: null }, IN()).unknown).toEqual({ why: "missing", side: "out" });
    expect(pairFacts({ ...OUT(), structure: null }, { ...IN(), structure: null }).unknown).toEqual({ why: "missing", side: "both" });
    expect(pairFacts(OUT(), lane(138, [[32, "quiet"], [64, "bass"]], { quality: 0.6 })).unknown).toEqual({ why: "unsure", side: "in" });
    const bare = IN();
    expect(pairFacts(OUT(), { ...bare, grid: { ...bare.grid, phrases: undefined } }).unknown).toEqual({ why: "lines", side: "in" });
  });
  test("keys: a clash, a guess and two tracks without a melody", () => {
    const key = (a: KeySources, b: KeySources) => pairFacts({ ...OUT(), track: a }, { ...IN(), track: b });
    expect(key({ key_text: "8A" }, { key_text: "3B" })).toMatchObject({ key: "clash", keys: "8A → 3B" });
    expect(key({ key_text: "8A" }, { key_text: "9A" }).key).toBe("fits");
    expect(key({ key_text: "8A" }, {})).toMatchObject({ key: "unknown", keys: null });
    expect(key({ key_text: "8A" }, { key_text: "~3B" }).key).toBe("unknown");
    expect(key({ key_text: "8A", melody: 1 }, { key_text: "3B", melody: 1 }).key).toBe("texture");
  });
});

describe("the verdicts", () => {
  const at = (bpm: number, intro: number) => verdictsOf(pairFacts(OUT(bpm), IN(bpm, intro)));
  test("«Αλλαγή μπάσου»: good from 8 bars of intro, ok from 4, avoid under it and with bass from the start", () => {
    expect([32, 8, 7, 4, 3].map(n => at(138, n).bass_swap)).toEqual(["good", "good", "ok", "ok", "avoid"]);
    expect(verdictsOf(pairFacts(OUT(), lane(138, [[96, "bass"], [16, "quiet"]]))).bass_swap).toBe("avoid");
  });
  test("«Ταξίδι»: 16 bars of intro and 4 of outro, ok from 9, else avoid", () => {
    expect([32, 16, 15, 9, 8].map(n => at(138, n).journey)).toEqual(["good", "good", "ok", "ok", "avoid"]);
    const noOutro = lane(138, [[32, "quiet"], [128, "bass"], [3, "quiet"]]);
    expect(verdictsOf(pairFacts(noOutro, IN())).journey).toBe("avoid");
  });
  test("«Ξένο drop»: only with a real drop in the outgoing second half", () => {
    expect(at(138, 32).borrowed_drop).toBe("good");
    expect(verdictsOf(pairFacts(lane(138, [[32, "quiet"], [128, "bass"], [24, "quiet"]]), IN())).borrowed_drop).toBe("avoid");
  });
  test("«Πρίμα πρώτα»: 16 bars of intro and keys that fit; never with a clash, ok when a key is not sure", () => {
    expect([32, 16, 15, 4, 3].map(n => at(138, n).top_first)).toEqual(["good", "good", "ok", "ok", "avoid"]);
    const keyed = (key: KeySources) => verdictsOf(pairFacts(OUT(), { ...IN(), track: key })).top_first;
    expect([keyed({ key_text: "3B" }), keyed({})]).toEqual(["avoid", "ok"]);
  });
  test("«Κοφτό στο «1»»: by the outgoing tempo as the card shows it", () => {
    expect([138, 142.4, 142.6, 144.4, 144.6, 180].map(bpm => at(bpm, 32).cut_on_one)).toEqual(["avoid", "avoid", "ok", "ok", "good", "good"]);
  });
  test("«Έξοδος με echo»: good with far tempos or clashing keys, else ok", () => {
    expect(at(138, 32).echo_tail).toBe("ok");
    expect(verdictsOf(pairFacts(OUT(138), IN(152))).echo_tail).toBe("good");
    expect(verdictsOf(pairFacts(OUT(), { ...IN(), track: { key_text: "3B" } })).echo_tail).toBe("good");
  });
  test("«Ηρεμία και drop»: good when the next track opens with a drop after a build-up; «Απόηχος» always ok", () => {
    expect([at(138, 32).short_lull, at(138, 32).afterglow]).toEqual(["ok", "ok"]);
    expect(verdictsOf(pairFacts(OUT(), lane(138, [[24, "quiet"], [8, "buildup"], [64, "bass"], [64, "bass"]]))).short_lull).toBe("good");
  });
  test("«Ξεθώριασμα»: good only where neither track has bass in its window, avoid where both do", () => {
    const f = pairFacts(OUT(), IN()), bar = 4 * (60 / 138);
    const fade = (outBar: number, inBar: number) => pairVerdicts(f, { outStartS: outBar * bar, inStartS: inBar * bar, bars: 4, rateIn: 1 }).fade.verdict;
    expect([fade(180, 0), fade(120, 0), fade(120, 40), fade(172, 28)]).toEqual(["good", "ok", "avoid", "ok"]);
    expect(pairVerdicts(f, null).fade.verdict).toBe("unknown");
  });
  test("without a measured structure nothing that needs it is judged; tempo and keys still are", () => {
    const f = pairFacts(OUT(138), { ...IN(138), structure: null });
    expect(verdictsOf(f)).toEqual({
      bass_swap: "unknown", journey: "unknown", top_first: "unknown", borrowed_drop: "unknown", cut_on_one: "avoid", short_lull: "unknown",
      echo_tail: "ok", fade: "unknown", afterglow: "ok",
    });
    expect(pairVerdicts(f, null).bass_swap.why).toContain("«Ανάλυση · μόνο νέα»");
    expect(verdictsOf(pairFacts(OUT(150), { ...IN(150), structure: null })).cut_on_one).toBe("unknown");
    const unsure = pairVerdicts(pairFacts(OUT(), lane(138, [[32, "quiet"], [64, "bass"]], { quality: 0.6 })), null).bass_swap;
    expect(unsure.verdict).toBe("unknown");
    expect(unsure.why).toContain("δεν είναι σίγουρη");
  });
});

describe("the suggested type", () => {
  test("far tempos: the echo; otherwise the first good one for the outgoing tempo", () => {
    expect(pick(OUT(138), IN(152))).toBe("echo_tail");
    expect(pick(OUT(138), IN(170))).toBe("echo_tail");
    expect(pick(OUT(138), IN(138))).toBe("bass_swap");
    expect(pick(OUT(138), IN(138, 4))).toBe("borrowed_drop"); // short intro: a late drop is left
    const noDrop = (bpm: number) => lane(bpm, [[32, "quiet"], [128, "bass"], [24, "quiet"]]);
    const bassFirst = (bpm: number) => lane(bpm, [[96, "bass"], [16, "quiet"], [64, "bass"]]);
    expect(pick(noDrop(150), bassFirst(150))).toBe("cut_on_one");
    expect(pick(noDrop(180), bassFirst(180))).toBe("cut_on_one");
  });
  test("nothing good: the first ok in the tempo's order, then the lull and «Απόηχος», never an echo that is not needed", () => {
    const noDrop = lane(138, [[32, "quiet"], [128, "bass"], [2, "quiet"]]);
    expect(pick(noDrop, IN(138, 5))).toBe("bass_swap");
    expect(pick(noDrop, lane(138, [[96, "bass"], [16, "quiet"], [64, "bass"]]))).toBe("short_lull");
    expect(pick(noDrop, { ...IN(), structure: null })).toBe("afterglow");
  });
  test("a clash alone does not call for the echo while a short bass swap fits", () => {
    expect(pick(OUT(), { ...IN(), track: { key_text: "3B" } })).toBe("bass_swap");
  });
  test("there is always exactly one, and it is a type the picker offers", () => {
    for (const bpm of [120, 138, 143, 150, 172, 173, 190]) for (const intro of [0, 3, 8, 16, 32]) for (const gap of [1, 1.05, 1.1, 1.3]) {
      const inn = intro ? IN(bpm * gap, intro) : lane(bpm * gap, [[96, "bass"], [16, "quiet"]]);
      expect(PRESET_GRID.flat()).toContain(pick(OUT(bpm), inn));
    }
  });
});

describe("the card", () => {
  const f = pairFacts(OUT(), IN());
  const bar = 4 * (60 / 138);
  const on = (preset: Parameters<typeof guideFor>[0], outBar: number, bars: number, inBar = 0) =>
    guideFor(preset, f, pairVerdicts(f, null), "bass_swap", { outStartS: outBar * bar, inStartS: inBar * bar, bars, rateIn: 1 });
  const where = (c: ReturnType<typeof guideFor>) => c.rows.find(r => r.label === GUIDE_COPY.where)?.text ?? "";

  test("the change's place in the window follows each type's curves", () => {
    expect(swapOffsetBars("bass_swap", 48)).toBe(leadBars(48));
    expect(swapOffsetBars("journey", 32)).toBe(ringLeadBars(32));
    expect(swapOffsetBars("cut_on_one", 2)).toBe(2);
    expect(swapOffsetBars("echo_tail", 8)).toBe(4);
    expect(swapOffsetBars("fade", 4)).toBeNull();
  });
  test("where: the change's time on the outgoing track, and how it stands to the end of its bass", () => {
    // Bar 176 is where the bass stops: 5:06.
    expect(where(on("bass_swap", 144, 48))).toBe("Τα μπάσα αλλάζουν στο 5:06, εκεί που σταματά το μπάσο αυτού που φεύγει.");
    expect(where(on("bass_swap", 136, 48))).toContain("στο 4:52, 8 bars πριν σταματήσει");
    expect(where(on("bass_swap", 152, 48))).toContain("στο 5:20, 8 bars αφού σταμάτησε");
    expect(where(on("bass_swap", 60, 48))).toBe("Τα μπάσα αλλάζουν στο 2:40.");
  });
  test("«Ταξίδι» says how long there is no bass, from the window on screen", () => {
    // Swap 16 bars in, on the stop; the incoming bass, 32 bars from its start, comes 16 bars after it.
    expect(where(on("journey", 160, 32))).toContain("5:06");
    expect(where(on("journey", 160, 32))).toContain("16 bars");
    expect(where(on("journey", 160, 32, 16))).not.toContain("bars μετά");
  });
  test("«Ξένο drop» names the outgoing drop only when it lands on it", () => {
    expect(where(on("borrowed_drop", 104, 8))).toContain("στη θέση του drop");
    expect(where(on("borrowed_drop", 96, 8))).not.toContain("στη θέση του drop");
  });
  test("every guided type has a verdict, a sentence that ends, and what to listen for and when not", () => {
    for (const preset of GUIDED) {
      const card = on(preset, 120, 16);
      expect(card.verdict).not.toBeNull();
      expect(card.why).toMatch(/[.»]$/);
      expect(card.rows.map(r => r.label)).toEqual([GUIDE_COPY.where, GUIDE_COPY.listen, GUIDE_COPY.notWhen]);
      expect(card.suggested).toBe(preset === "bass_swap");
    }
  });
  test("an older type, a hand-made one and «Χωρίς μετάβαση» say what they are and name the suggested type", () => {
    for (const preset of ["blend", "custom", "none"] as const) {
      const card = on(preset, 120, 8);
      expect(card.verdict).toBeNull();
      expect(card.rows).toEqual([{ label: GUIDE_COPY.suggestion, text: `Αλλαγή μπάσου. ${pairVerdicts(f, null).bass_swap.why}` }]);
    }
    expect(on("blend", 120, 8).why).toContain("παλιός τύπος");
  });
  test("without a pair to read the card says why, and offers nothing", () => {
    expect(guideFor("bass_swap", null, null, null, null)).toMatchObject({ verdict: null, suggested: false, why: GUIDE_COPY.noPair, rows: [] });
  });
  test("an older type is one the picker does not offer", () => {
    expect(PRESET_KEYS.filter(isOldType)).toEqual(["rise", "blend", "wave", "melt", "slam", "dissolve", "surge", "echo_out", "long_blend", "lull_drop", "band_by_band"]);
  });
});
