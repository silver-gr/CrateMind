// The guidance for a pair of tracks: what is measured, what each transition type says about it, which one is suggested and
// where the change sits. Made-up structures on straight grids.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { BeatGrid } from "../src/lib/beatGrid";
import type { KeySources } from "../src/lib/camelot";
import { GUIDE_COPY } from "../src/lib/transitions/copy";
import { CLASH_BARS, GUIDED, guideFor, isOldType, pairFacts, pairVerdicts, suggestedPreset, swapOffsetBars, type GuideLane, type GuidedPreset, type PairFacts } from "../src/lib/transitions/presetGuide";
import { PRESET_GRID } from "../src/lib/transitions/presetGroups";
import { ringLeadBars, leadBars } from "../src/lib/transitions/curves";
import type { StructureSection } from "../src/lib/trackStructure";
import { PRESET_KEYS } from "../src/lib/transitions/types";
import type { TrackCue } from "../src/lib/types";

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
/** No real drop in its second half, and the same outro. */
const NO_DROP = (bpm = 138) => lane(bpm, [[32, "quiet"], [128, "bass"], [24, "quiet"]]);
const cue = (kind: TrackCue["kind"], s: number): TrackCue => ({ id: 1, track_id: 1, kind, position_ms: s * 1000, label: null, created_at: "", updated_at: "" });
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
    const f = pairFacts(OUT(215), lane(215, [[4, "quiet"], [4, "bass"], [12, "quiet"], [64, "bass"], [16, "quiet"], [64, "bass"], [24, "quiet"]]));
    expect(f).toMatchObject({ introBars: 20, introEnd: "drop", opensWithDrop: false, unknown: null });
    expect(f.bassEntryS).toBeCloseTo(20 * 4 * (60 / 215));
    const v = pairVerdicts(f, null);
    expect(v.bass_swap).toEqual({ verdict: "good", why: "Το επόμενο έχει 20 bars ως το drop του: χωράει κάτω από το groove ως την αλλαγή." });
    expect(v.top_first.why).toBe("Το επόμενο έχει 20 bars ως το drop του και τα κλειδιά ταιριάζουν (8A → 8A).");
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
  test("the outro is counted up to where the sound ends, not to a silent end of the file", () => {
    const bar = 4 * (60 / 138), tail = (sound: number | null | undefined) => {
      const out = OUT();
      return pairFacts({ ...out, structure: { ...out.structure!, sound_end_s: sound } }, IN());
    };
    // The bass stops at bar 176 of 200. No measured end: the file's.
    expect([tail(undefined), tail(null), tail(200 * bar)].map(f => f.tailBars)).toEqual([24, 24, 24]);
    expect(tail(182 * bar).tailBars).toBe(6);
    // The last hit of a 4-bar outro dies away a little before its bar ends.
    expect(tail(179.8 * bar).tailBars).toBe(4);
    // Only silence after the bass: there is no outro to hear, whatever the file's length says.
    const silent = tail(176 * bar);
    expect(silent.tailBars).toBe(0);
    expect(pairVerdicts(silent, null).journey).toEqual({ verdict: "avoid", why: "Αυτό που φεύγει έχει μπάσο ως το τέλος του: δεν μένει κλείσιμο να σβήσει." });
  });
  test("half or double tempo: the intro is also counted in the outgoing track's bars", () => {
    expect(pairFacts(OUT(90), IN(180, 16))).toMatchObject({ gap: 0, octave: true, introBars: 16, introOutBars: 8 });
    expect(pairFacts(OUT(180), IN(90, 8))).toMatchObject({ gap: 0, octave: true, introBars: 8, introOutBars: 16 });
    expect(pairFacts(OUT(138), IN(141, 16))).toMatchObject({ octave: false, introBars: 16, introOutBars: 16 });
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
  test("«Ξένο drop»: a real drop in the first half is none, and of several the last one is named", () => {
    // 176 bars at 138 BPM, the middle at bar 88; every drop comes after 16 bars without bass.
    const early = lane(138, [[32, "quiet"], [16, "bass"], [16, "quiet"], [96, "bass"], [16, "quiet"]]);
    expect(pairFacts(early, IN()).lateDropS).toBeNull();
    const three = lane(138, [[32, "quiet"], [16, "bass"], [16, "quiet"], [32, "bass"], [16, "quiet"], [16, "bass"], [16, "quiet"], [16, "bass"], [16, "quiet"]]);
    expect(pairFacts(three, IN()).lateDropS).toBeCloseTo((144 * 240) / 138, 1);
  });
  test("«Πρίμα πρώτα»: 16 bars of intro and keys that fit; never with a clash, ok when a key is not sure", () => {
    expect([32, 16, 15, 4, 3].map(n => at(138, n).top_first)).toEqual(["good", "good", "ok", "ok", "avoid"]);
    const keyed = (key: KeySources) => verdictsOf(pairFacts(OUT(), { ...IN(), track: key })).top_first;
    expect([keyed({ key_text: "3B" }), keyed({})]).toEqual(["avoid", "ok"]);
  });
  test("a key clash: «Αλλαγή μπάσου» and «Ταξίδι» will do at most, and both name the two keys", () => {
    const v = (intro: number, parts?: Part[]) => pairVerdicts(pairFacts(OUT(), { ...(parts ? lane(138, parts) : IN(138, intro)), track: { key_text: "3B" } }), null);
    expect([32, 8, 4, 3].map(n => v(n).bass_swap.verdict)).toEqual(["ok", "ok", "ok", "avoid"]);
    expect(v(32).bass_swap.why).toBe("Τα κλειδιά συγκρούονται (8A → 3B): γι' αυτό μπαίνει με 8 bars, να μην μπλέξουν πολύ οι μελωδίες.");
    expect(v(0, [[96, "bass"], [16, "quiet"], [64, "bass"]]).bass_swap).toEqual({ verdict: "avoid", why: GUIDE_COPY.why.bassFirst });
    expect([32, 9, 8].map(n => v(n).journey.verdict)).toEqual(["ok", "ok", "avoid"]);
    for (const n of [32, 9]) expect(v(n).journey.why).toBe("Τα κλειδιά συγκρούονται (8A → 3B) και οι μελωδίες ακούγονται μαζί: άκου το πριν το κρατήσεις.");
    // Two tracks without a melody do not clash by ear.
    const texture = pairVerdicts(pairFacts({ ...OUT(), track: { key_text: "8A", melody: 1 } }, { ...IN(), track: { key_text: "3B", melody: 1 } }), null);
    expect([texture.bass_swap.verdict, texture.journey.verdict]).toEqual(["good", "good"]);
  });
  test("the short swap of a clash is as long as «Αυτόματο» makes it", () => {
    const python = readFileSync(fileURLToPath(new URL("../../backend/app/services/set_transitions.py", import.meta.url)), "utf8");
    expect(python.match(/^KEY_CLASH_BARS = (\d+)/m)?.[1]).toBe(String(CLASH_BARS));
  });
  test("tempos over 16% apart cannot be matched: no type that plays both rhythms together fits", () => {
    const v = pairVerdicts(pairFacts(OUT(138), IN(170)), null);
    for (const p of ["bass_swap", "journey", "top_first"] as const) {
      expect(v[p]).toEqual({ verdict: "avoid", why: "Τα tempo απέχουν 19% και δεν ταιριάζουν: θα ακούγονται δύο ρυθμοί μαζί." });
    }
    // The tempo is known without a structure, too; under the limit it is matched and the intro decides.
    expect(verdictsOf(pairFacts(OUT(138), { ...IN(170), structure: null })).journey).toBe("avoid");
    expect(verdictsOf(pairFacts(OUT(138), IN(152)))).toMatchObject({ bass_swap: "good", journey: "good", top_first: "good" });
  });
  test("half or double tempo: the verdicts read the outgoing track's bars, the sentence gives both", () => {
    const slow = pairVerdicts(pairFacts(OUT(90), IN(180, 16)), null);
    expect(slow.journey).toEqual({ verdict: "avoid", why: "Το επόμενο έχει μόνο 16 bars χωρίς μπάσο (όσο 8 του άλλου): το ταξίδι θέλει τουλάχιστον 9." });
    expect([slow.bass_swap.verdict, slow.top_first.verdict]).toEqual(["good", "ok"]);
    const fast = pairVerdicts(pairFacts(OUT(180), IN(90, 8)), null);
    expect(fast.journey).toEqual({ verdict: "good", why: "Το επόμενο έχει 8 bars χωρίς μπάσο (όσο 16 του άλλου): ακούγονται και τα δύο." });
    expect(slow.echo_tail.why).toBe("Δεν το χρειάζεσαι εδώ: το ένα tempo είναι διπλάσιο από το άλλο, άρα τα beats ταιριάζουν.");
    expect(pairVerdicts(pairFacts(OUT(90), IN(176)), null).echo_tail.why).toContain("περίπου διπλάσιο");
    expect(pairVerdicts(pairFacts(OUT(138), IN(138)), null).echo_tail.why).toContain("έχουν το ίδιο tempo");
  });
  test("an entry cue and a double tempo in one sentence: none is longer than the 116 characters the card was measured with", () => {
    let longest = "";
    for (const [from, to] of [[138, 138], [140, 70], [90, 180]]) for (const quiet of [2, 4, 7, 9, 16, 32]) for (const cued of [false, true]) for (const inKey of ["12A", "12B", "3B"]) for (const melody of [null, 1]) {
      const inn = lane(to, [[8, "quiet"], ...(cued ? [[8, "quiet"]] as Part[] : []), [quiet, "buildup"], [64, "bass"], [16, "quiet"], [64, "bass"]], { track: { key_text: inKey, melody } });
      const f = pairFacts({ ...OUT(from), track: { key_text: "11A", melody } }, { ...inn, cues: cued ? [cue("entry", 16 * 240_000 / to / 1000)] : [] });
      for (const v of Object.values(pairVerdicts(f, null))) if (v.why.length > longest.length) longest = v.why;
    }
    expect(longest).toBe("Από το entry cue το επόμενο έχει 16 bars ως το drop του (όσο 32 του άλλου): χωράει κάτω από το groove ως την αλλαγή.");
    expect(longest).toHaveLength(116);
    // Two tracks without a melody: «υφή» is explained in every one of their sentences, in fewer words when it is that long.
    const top = GUIDE_COPY.why.topTexture, i = { bars: 32, outBars: 32, end: "drop", cue: false } as const;
    expect(top(i)).toBe("Το επόμενο έχει 32 bars ως το drop του και τα δύο είναι «υφή», χωρίς μελωδίες να συγκρουστούν.");
    expect(top({ ...i, cue: true, outBars: 64 })).toBe("Από το entry cue το επόμενο έχει 32 bars ως το drop του (όσο 64 του άλλου) και τα δύο είναι «υφή», χωρίς μελωδίες.");
  });
  test("no bass in the next track's first half: nothing that enters on that bass is judged", () => {
    const late = (bpm: number) => lane(bpm, [[120, "quiet"], [64, "bass"], [16, "quiet"]]);
    const f = pairFacts(OUT(150), late(150));
    expect(f).toMatchObject({ introBars: null, unknown: null });
    const v = pairVerdicts(f, null);
    for (const p of ["bass_swap", "journey", "top_first", "borrowed_drop", "cut_on_one", "short_lull"] as const) {
      expect(v[p]).toEqual({ verdict: "unknown", why: GUIDE_COPY.unknown.noBass });
    }
    // What is known without it stays: no old drop to land on, and a tempo too slow for the cut.
    const known = verdictsOf(pairFacts(NO_DROP(138), late(138)));
    expect([known.borrowed_drop, known.cut_on_one]).toEqual(["avoid", "avoid"]);
    expect(pick(OUT(138), late(138))).toBe("afterglow");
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
    // Bass on one side will do, so «Όχι όταν» does not name that case.
    expect(GUIDE_COPY.avoidWhen.fade).toBe("παίζει μπάσο και στα δύο.");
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

describe("entry and exit cues", () => {
  const bar = 4 * (60 / 138);
  const entering = (at: number, bpm = 138) => ({ ...IN(bpm), cues: [cue("entry", at * 4 * (60 / bpm))] });
  const CUE = { verdict: "unknown", why: GUIDE_COPY.unknown.cue } as const;
  test("an entry cue: the intro is counted from it, and the sentence says so", () => {
    const f = pairFacts(OUT(), entering(16));
    expect(f).toMatchObject({ introBars: 16, unknown: null });
    const v = pairVerdicts(f, null);
    expect(v.bass_swap).toEqual({ verdict: "good", why: "Από το entry cue το επόμενο έχει 16 bars χωρίς μπάσο: χωράει κάτω από το groove ως την αλλαγή." });
    expect(v.journey).toEqual({ verdict: "good", why: "Από το entry cue το επόμενο έχει 16 bars χωρίς μπάσο: ακούγονται και τα δύο." });
    // On its first bar line it changes nothing.
    expect(pairVerdicts(pairFacts(OUT(), entering(0)), null).bass_swap).toEqual(pairVerdicts(pairFacts(OUT(), IN()), null).bass_swap);
  });
  test("an entry cue on the bass leaves no intro: no type promises one", () => {
    const v = pairVerdicts(pairFacts(OUT(), entering(32)), null);
    for (const p of ["bass_swap", "journey"] as const) {
      expect(v[p]).toEqual({ verdict: "avoid", why: "Το entry cue του επόμενου είναι πάνω στο μπάσο: δεν μένει intro για να μπει από κάτω." });
    }
    expect(v.top_first).toEqual(CUE);
    // «Ξένο drop» still finds a phrase of the next track for its place.
    expect(v.borrowed_drop.verdict).toBe("good");
  });
  test("an entry cue in a later break has quiet bars after it, but no type of ours starts there", () => {
    const v = pairVerdicts(pairFacts(OUT(), entering(96)), null);
    expect([v.bass_swap, v.journey]).toEqual([CUE, CUE]);
  });
  test("an entry cue no window of the type can start on: the card says to listen, with no number", () => {
    const v = pairVerdicts(pairFacts(OUT(150), entering(20, 150)), null);
    expect([v.bass_swap, v.cut_on_one, v.short_lull, v.borrowed_drop]).toEqual([CUE, CUE, CUE, CUE]);
    expect(GUIDE_COPY.unknown.cue).not.toMatch(/\d/);
    // «Ταξίδι» takes any whole number of bars.
    expect(v.journey).toEqual({ verdict: "ok", why: "Από το entry cue το επόμενο έχει μόνο 12 bars χωρίς μπάσο: το ταξίδι θα είναι σύντομο." });
    // In the outro there is no bass left to come, and the sentence does not say that none was found.
    expect(pairVerdicts(pairFacts(OUT(), entering(180)), null).bass_swap).toEqual(CUE);
  });
  test("an entry cue on a clash is asked of the 8 bars the swap then takes", () => {
    const swap = (at: number) => pairVerdicts(pairFacts(OUT(), { ...entering(at), track: { key_text: "3B" } }), null).bass_swap;
    expect(swap(28).why).toContain("8A → 3B");
    expect(swap(16)).toEqual(CUE);
  });
  test("«Ηρεμία και drop» names the opening drop only when the entry cue leads to it", () => {
    const opens = lane(138, [[24, "quiet"], [8, "buildup"], [64, "bass"], [16, "quiet"], [64, "bass"]]);
    const lull = (at: number) => pairVerdicts(pairFacts(OUT(), { ...opens, cues: [cue("entry", at * bar)] }), null).short_lull;
    expect(lull(28).verdict).toBe("good");
    expect(lull(36)).toEqual(CUE); // four bars before the phrase after the drop
  });
  test("an exit cue: «Ξένο drop» does not promise the old drop unless the window lands on it", () => {
    // The last drop is at bar 112; the window is 8 bars from the cue.
    const leaving = (at: number) => pairVerdicts(pairFacts({ ...OUT(), cues: [cue("exit", at * bar)] }, IN()), null);
    expect(leaving(160).borrowed_drop).toEqual(CUE);
    expect(leaving(104).borrowed_drop).toEqual({ verdict: "good", why: GUIDE_COPY.why.dropGood("3:15") });
    expect([leaving(160).bass_swap.verdict, leaving(160).echo_tail.verdict]).toEqual(["good", "ok"]);
    // Four bars before the file's end only a plain swap fits: that is no journey.
    expect([leaving(160).journey.verdict, leaving(196).journey]).toEqual(["good", CUE]);
    // An exit cue in the first half is not one the planner reads.
    expect(leaving(40).borrowed_drop.verdict).toBe("good");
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
  test("on a clash: a good type of the tempo's order, else the echo, never one that only will do", () => {
    const clash = (inn: GuideLane): GuideLane => ({ ...inn, track: { key_text: "3B" } });
    expect(pick(OUT(), clash(IN()))).toBe("borrowed_drop");
    expect(pick(NO_DROP(), clash(IN()))).toBe("echo_tail");
    // The next structure is not measured, or it has bass from its first bar: «Απόηχος» said that nothing fits better.
    expect(pick(OUT(), clash({ ...IN(), structure: null }))).toBe("echo_tail");
    expect(pick(NO_DROP(), clash(lane(138, [[96, "bass"], [16, "quiet"], [64, "bass"]])))).toBe("echo_tail");
  });
  test("a good «Ηρεμία και drop» comes before a type that only will do", () => {
    const opens = lane(138, [[2, "quiet"], [1, "buildup"], [64, "bass"], [16, "quiet"], [64, "bass"]]);
    expect(pick(NO_DROP(), opens)).toBe("short_lull");
  });
  test("«Απόηχος» is never suggested while another type reads «Ταιριάζει»", () => {
    const starts: Part[][] = [[[32, "quiet"]], [[8, "quiet"]], [[4, "quiet"]], [[3, "quiet"]], [], [[120, "quiet"]], [[2, "quiet"], [1, "buildup"]]];
    let seen = 0;
    for (const bpm of [120, 138, 150, 180]) for (const ratio of [1, 1.05, 1.3]) for (const key of ["8A", "3B", ""]) for (const out of [OUT(bpm), NO_DROP(bpm)])
      for (const start of starts) for (const quality of [0.9, 0.4]) {
        const inn = lane(bpm * ratio, [...start, [64, "bass"], [16, "quiet"]], { quality, track: { key_text: key } });
        const f = pairFacts(out, inn), barS = 240 / bpm;
        // The planner's own window for «Ξεθώριασμα»: the last 4 bars over the first 4.
        const v = pairVerdicts(f, { outStartS: out.duration - 4 * barS, inStartS: 0, bars: 4, rateIn: null }), suggested = suggestedPreset(f, v);
        expect(v[suggested].verdict).toMatch(/^(good|ok)$/);
        if (v.echo_tail.verdict === "good") expect(v[suggested].verdict).toBe("good");
        if (suggested === "afterglow") { seen++; expect(GUIDED.filter(p => v[p].verdict === "good")).toEqual([]); }
      }
    expect(seen).toBeGreaterThan(0);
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
    // «Έξοδος με echo» cuts on a bar line at an odd length too; «Απόηχος» changes at the true middle.
    expect([8, 7, 9].map(bars => swapOffsetBars("echo_tail", bars))).toEqual([4, 3, 4]);
    expect([8, 7].map(bars => swapOffsetBars("afterglow", bars))).toEqual([4, 3.5]);
    expect(swapOffsetBars("fade", 4)).toBeNull();
  });
  test("where: the change's time on the outgoing track, and how it stands to the end of its bass", () => {
    // Bar 176 is where the bass stops: 5:06.
    expect(where(on("bass_swap", 144, 48))).toBe("Τα μπάσα αλλάζουν στο 5:06, εκεί που σταματά το μπάσο αυτού που φεύγει.");
    expect(where(on("bass_swap", 136, 48))).toContain("στο 4:52, 8 bars πριν σταματήσει");
    expect(where(on("bass_swap", 152, 48))).toContain("στο 5:20, 8 bars αφού σταμάτησε");
    expect(where(on("bass_swap", 60, 48))).toBe("Τα μπάσα αλλάζουν στο 2:40.");
    expect(where(on("bass_swap", 143, 48))).toContain(", 1 bar πριν σταματήσει");
    expect(where(on("bass_swap", 145, 48))).toContain(", 1 bar αφού σταμάτησε");
  });
  test("«Ταξίδι» says how long there is no bass, from the window on screen", () => {
    // Swap 16 bars in, on the stop; the incoming bass, 32 bars from its start, comes 16 bars after it.
    expect(where(on("journey", 160, 32))).toContain("5:06");
    expect(where(on("journey", 160, 32))).toContain("16 bars");
    expect(where(on("journey", 160, 32, 16))).not.toContain("bars μετά");
  });
  test("a build-up brings its bass with it: that is no stretch without bass", () => {
    const row = (inn: GuideLane, outBar = 160, inBar = 0) => {
      const g = pairFacts(OUT(), inn);
      return where(guideFor("journey", g, pairVerdicts(g, null), "bass_swap", { outStartS: outBar * bar, inStartS: inBar * bar, bars: 32, rateIn: 1 }));
    };
    // 16 bars into the window the build-up starts; its drop is 16 bars later.
    expect(row(lane(138, [[16, "quiet"], [16, "buildup"], [64, "bass"], [16, "quiet"], [64, "bass"]]))).toBe("Το μπάσο κλείνει στο 5:06 και αμέσως μπαίνει το νέο.");
    // Eight quiet bars first, then the build-up: the gap is those eight.
    expect(row(lane(138, [[24, "quiet"], [8, "buildup"], [64, "bass"], [16, "quiet"], [64, "bass"]]))).toContain("το νέο έρχεται 8 bars μετά");
    // A window moved past the first bass counts to the next one: the break is at bar 96, its drop at 112.
    expect(row(IN(), 160, 88)).toContain("το νέο έρχεται 8 bars μετά");
    expect(row(lane(138, [[17, "quiet"], [64, "bass"], [16, "quiet"], [64, "bass"]]))).toContain("έρχεται 1 bar μετά");
  });
  test("without a sure structure «Πού» gives the time alone, and claims nothing about the bass or the drop", () => {
    const unsure = pairFacts(lane(138, [[32, "quiet"], [64, "bass"], [16, "quiet"], [64, "bass"], [24, "quiet"]], { quality: 0.4 }), lane(138, [[32, "quiet"], [64, "bass"], [40, "quiet"]], { quality: 0.4 }));
    const row = (preset: GuidedPreset, outBar: number, bars: number) =>
      where(guideFor(preset, unsure, pairVerdicts(unsure, null), "afterglow", { outStartS: outBar * bar, inStartS: 0, bars, rateIn: 1 }));
    expect(row("bass_swap", 144, 48)).toBe("Τα μπάσα αλλάζουν στο 5:06.");
    expect(row("bass_swap", 136, 48)).toBe("Τα μπάσα αλλάζουν στο 4:52.");
    expect(row("journey", 160, 32)).toBe("Τα μπάσα αλλάζουν στο 5:06.");
    expect(row("borrowed_drop", 104, 8)).toBe("Το επόμενο πέφτει στο 3:15.");
    // Sure structures, but no bass found in the next track's first half: no breath is promised either.
    const late = pairFacts(OUT(), lane(138, [[120, "quiet"], [64, "bass"], [16, "quiet"]]));
    expect(where(guideFor("journey", late, pairVerdicts(late, null), "afterglow", { outStartS: 160 * bar, inStartS: 0, bars: 32, rateIn: 1 }))).toBe("Τα μπάσα αλλάζουν στο 5:06.");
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
  test("on a key clash the card of «Αλλαγή μπάσου» names the bars on screen; the verdict's sentence is the pick's", () => {
    const g = pairFacts(OUT(), { ...IN(), track: { key_text: "3B" } }), v = pairVerdicts(g, null);
    const why = (bars: number, verdicts = v) => guideFor("bass_swap", g, verdicts, "borrowed_drop", { outStartS: 120 * bar, inStartS: 0, bars, rateIn: 1 }).why;
    expect(why(CLASH_BARS)).toBe(v.bass_swap.why);
    // Lengthened by hand, by one bar too, or saved that long.
    expect([9, 48].map(n => why(n))).toEqual([9, 48].map(n => `Τα κλειδιά συγκρούονται (8A → 3B): με ${n} bars οι μελωδίες μπλέκουν πιο πολύ απ' ό,τι με 8.`));
    // Shortened, or 4 bars left after an exit cue near the end.
    expect(why(4)).toBe("Τα κλειδιά συγκρούονται (8A → 3B): γι' αυτό μπαίνει με 4 bars, να μην μπλέξουν πολύ οι μελωδίες.");
    expect(why(1)).toContain("μπαίνει με 1 bar,");
    // Where the clash is not the reason given, and where no window fits, the verdict's sentence stays.
    const cued = pairVerdicts({ ...g, cued: [] }, null);
    expect(why(48, cued)).toBe(GUIDE_COPY.unknown.cue);
    expect(why(0)).toBe(v.bass_swap.why);
    expect(on("bass_swap", 120, 48).why).toBe(pairVerdicts(f, null).bass_swap.why);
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
