import { describe, expect, test } from "bun:test";
import { BAR_LINE_GUESS_HINT } from "../src/lib/beatGrid";
import {
  BREAK_HINT, BREAK_NONE_HINT, BREAK_UNSURE_HINT, GATE_HINT, MIX_READY_HINT, UNKNOWN_HINT, breakFact, breakLines, longestBreak, measuredRailRows,
  mixReadiness, readinessLines, type MeasuredInputs,
} from "../src/lib/measuredFacts";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";
import type { BeatGridDto } from "../src/lib/types";

// Hand-made vectors: no track of anyone's library is behind them.
const sec = (start_s: number, beats: number, bass: boolean, kind?: string): StructureSection => ({ start_s, beats, bass, level: bass ? 1 : 0.2, ...(kind ? { kind } : {}) });
const structure = (quality: number, sections: StructureSection[]): TrackStructure => ({ track_id: 1, version: 4, quality, sections, anchors: [], phrases: [] });
const plain = [sec(0, 64, false), sec(26, 256, true), sec(132, 48, false), sec(152, 256, true), sec(258, 32, false), sec(271, 128, true), sec(324, 64, false)];
const sure = structure(0.9, plain);

const own = (downbeat_confidence: number | null, bpm = 145): BeatGridDto => ({ bpm, straight: true, anchor_s: 0.2, first_downbeat_index: null, beats: null, source: "cratemind", downbeat_confidence });
const djay: BeatGridDto = { bpm: 145, straight: true, anchor_s: 0.2, first_downbeat_index: null, beats: null, source: "djay", downbeat_confidence: null };
const noDownbeat = { value: null, ready: true, failed: false };
const userDownbeat = { value: 1.0, ready: true, failed: false };
const inputs = (patch: Partial<MeasuredInputs> = {}): MeasuredInputs => ({ measured: true, dto: own(0.9), downbeat: noDownbeat, structure: sure, bpm: 145, ...patch });

describe("longestBreak", () => {
  test("the longest no-bass part between two bass parts; the intro and the outro are not breaks", () => {
    expect(longestBreak(plain)).toBe(plain[2]);
  });
  test("of equal breaks the first wins", () => {
    const equal = [sec(0, 32, true), sec(13, 32, false), sec(26, 32, true), sec(40, 32, false), sec(53, 32, true)];
    expect(longestBreak(equal)).toBe(equal[1]);
  });
  test("a build-up, and a stop inside one, is not a break", () => {
    // The backend gives a build-up one section (kind "buildup", bass true) with its stop inside it.
    const built = [sec(0, 64, true), sec(26, 96, true, "buildup"), sec(66, 128, true)];
    expect(longestBreak(built)).toBeNull();
  });
  test("no break: null", () => {
    expect(longestBreak([sec(0, 64, false), sec(26, 512, true), sec(238, 32, false)])).toBeNull();
    expect(longestBreak([])).toBeNull();
  });
});

describe("breakFact", () => {
  test("a track never analysed, a failed read, and loading", () => {
    expect(breakFact(false, null)).toEqual({ state: "unknown", reason: "unmeasured" });
    expect(breakFact(false, undefined)).toEqual({ state: "unknown", reason: "unmeasured" });
    expect(breakFact(null, null)).toEqual({ state: "unknown", reason: "failed" });
    expect(breakFact(undefined, null)).toEqual({ state: "loading" });
    expect(breakFact(true, undefined)).toEqual({ state: "loading" });
  });
  test("the structure must be sure: 0.79 is not, 0.8 is", () => {
    expect(breakFact(true, structure(0.79, plain))).toEqual({ state: "unknown", reason: "unsure" });
    expect(breakFact(true, null)).toEqual({ state: "unknown", reason: "unsure" });
    expect(breakFact(true, structure(0.8, plain))).toEqual({ state: "bars", bars: 12, start_s: 132 });
  });
  test("whole bars, and it does not wait for the measured flag once a sure structure is there", () => {
    const odd = structure(0.9, [sec(0, 64, true), sec(26, 50, false), sec(47, 64, true)]);
    expect(breakFact(undefined, odd)).toEqual({ state: "bars", bars: 13, start_s: 26 });
    expect(breakLines(breakFact(true, odd))).toEqual([{ text: "≈ 13 bars", hint: BREAK_HINT, tone: "ok", mono: true }]);
  });
  test("a sure structure with no break says «κανένα», without «≈»", () => {
    const none = breakFact(true, structure(0.9, [sec(0, 64, false), sec(26, 512, true)]));
    expect(none).toEqual({ state: "none" });
    expect(breakLines(none)).toEqual([{ text: "κανένα", hint: BREAK_NONE_HINT, tone: "ok" }]);
  });
  test("unknown says «άγνωστο» with its reason; loading shows nothing", () => {
    expect(breakLines({ state: "unknown", reason: "unsure" })).toEqual([{ text: "άγνωστο", hint: BREAK_UNSURE_HINT, tone: "unknown" }]);
    expect(breakLines({ state: "unknown", reason: "unmeasured" })).toEqual([{ text: "άγνωστο", hint: UNKNOWN_HINT.unmeasured, tone: "unknown" }]);
    expect(breakLines({ state: "loading" })).toBeNull();
  });
});

describe("malformed structure measurements", () => {
  test.each([
    ["old synthetic sections", [{ start: 0, end: 64, bass: true }, { start: 64, end: 128, bass: false }, { start: 128, end: 192, bass: true }]],
    ["missing sections", undefined],
    ["empty sections", []],
    ["null entry", [null, ...plain]],
    ["missing beats outside a break", [{ start_s: 0, bass: false, level: 0.2 }, ...plain.slice(1)]],
    ["zero beats", [sec(0, 0, true), ...plain.slice(1)]],
    ["negative beats", [sec(0, -4, true), ...plain.slice(1)]],
    ["nonfinite beats", [sec(0, Infinity, true), ...plain.slice(1)]],
    ["negative start", [sec(-1, 64, true), ...plain.slice(1)]],
    ["nonfinite start", [sec(NaN, 64, true), ...plain.slice(1)]],
  ] as const)("%s makes both facts unknown", (_name, sections) => {
    const invalid = { ...sure, sections } as unknown as TrackStructure;
    const mix = mixReadiness(inputs({ structure: invalid }));
    const longest = breakFact(true, invalid);
    expect(mix).toEqual({ state: "unknown", reason: "failed" });
    expect(longest).toEqual({ state: "unknown", reason: "failed" });
    expect(measuredRailRows(mix, longest).map(row => row.value)).toEqual(["άγνωστο", "άγνωστο"]);
  });

  test("an older measured structure without build-up metadata still works", () => {
    const old = { ...sure, version: 3 };
    expect(mixReadiness(inputs({ structure: old }))).toEqual({ state: "ready" });
    expect(breakFact(true, old)).toEqual({ state: "bars", bars: 12, start_s: 132 });
  });
});

describe("mixReadiness", () => {
  test("ready: a confident own grid with a sure bar line and a sure structure", () => {
    expect(mixReadiness(inputs())).toEqual({ state: "ready" });
    expect(mixReadiness(inputs({ dto: own(0.5) }))).toEqual({ state: "ready" });
  });
  test("a guessed bar line needs a downbeat; the user's downbeat settles it", () => {
    expect(mixReadiness(inputs({ dto: own(0.3) }))).toEqual({ state: "missing", gates: ["downbeat"] });
    expect(mixReadiness(inputs({ dto: own(0.4999) }))).toEqual({ state: "missing", gates: ["downbeat"] });
    expect(mixReadiness(inputs({ dto: own(0.3), downbeat: userDownbeat }))).toEqual({ state: "ready" });
  });
  test("a grid with no bar-line score is unknown, never ready, unless the user set the downbeat", () => {
    expect(mixReadiness(inputs({ dto: own(null) }))).toEqual({ state: "unknown", reason: "unscored" });
    expect(mixReadiness(inputs({ dto: own(null), downbeat: userDownbeat }))).toEqual({ state: "ready" });
  });
  test("a djay grid has no bar vote to doubt", () => {
    expect(mixReadiness(inputs({ dto: djay }))).toEqual({ state: "ready" });
  });
  test("no grid, no downbeat, no structure: both lines, in order", () => {
    expect(mixReadiness(inputs({ dto: null, structure: null }))).toEqual({ state: "missing", gates: ["grid", "structure"] });
    expect(mixReadiness(inputs({ dto: null, structure: null, bpm: null }))).toEqual({ state: "missing", gates: ["grid", "structure"] });
  });
  test("an estimate with the user's downbeat is a grid Sync trusts", () => {
    expect(mixReadiness(inputs({ dto: null, downbeat: userDownbeat, structure: null }))).toEqual({ state: "missing", gates: ["structure"] });
  });
  test("a grid that contradicts the track's BPM is not trusted", () => {
    expect(mixReadiness(inputs({ dto: own(0.3), bpm: 120 }))).toEqual({ state: "missing", gates: ["downbeat", "grid"] });
    // A manual ×½ is the same tempo an octave away: still trusted.
    expect(mixReadiness(inputs({ bpm: 72.5 }))).toEqual({ state: "ready" });
  });
  test("an unsure structure", () => {
    expect(mixReadiness(inputs({ structure: structure(0.75, plain) }))).toEqual({ state: "missing", gates: ["structure"] });
    expect(mixReadiness(inputs({ dto: own(null), structure: structure(0.75, plain) }))).toEqual({ state: "missing", gates: ["structure"] });
  });
  test("never analysed: unknown, even while the other reads are on their way", () => {
    expect(mixReadiness(inputs({ measured: false }))).toEqual({ state: "unknown", reason: "unmeasured" });
    expect(mixReadiness(inputs({ measured: false, dto: undefined, structure: undefined, downbeat: { value: null, ready: false, failed: false } })))
      .toEqual({ state: "unknown", reason: "unmeasured" });
  });
  test("a failed read is unknown", () => {
    expect(mixReadiness(inputs({ measured: null }))).toEqual({ state: "unknown", reason: "failed" });
    expect(mixReadiness(inputs({ downbeat: { value: null, ready: false, failed: true } }))).toEqual({ state: "unknown", reason: "failed" });
  });
  test("loading until every read has landed", () => {
    for (const patch of [{ measured: undefined }, { dto: undefined }, { structure: undefined }, { downbeat: { value: null, ready: false, failed: false } }] as Partial<MeasuredInputs>[]) {
      expect(mixReadiness(inputs(patch))).toEqual({ state: "loading" });
    }
  });
});

describe("the texts", () => {
  test("ready, each missing line with its own hint, unknown, loading", () => {
    expect(readinessLines({ state: "ready" })).toEqual([{ text: "Έτοιμο για mix", hint: MIX_READY_HINT, tone: "ok", good: true }]);
    expect(readinessLines({ state: "missing", gates: ["downbeat", "grid", "structure"] })).toEqual([
      { text: "Χρειάζεται downbeat", hint: BAR_LINE_GUESS_HINT, tone: "missing" },
      { text: "Αβέβαιο grid", hint: GATE_HINT.grid, tone: "missing" },
      { text: "Αβέβαιη δομή", hint: GATE_HINT.structure, tone: "missing" },
    ]);
    for (const reason of ["unmeasured", "unscored", "failed"] as const) {
      expect(readinessLines({ state: "unknown", reason })).toEqual([{ text: "άγνωστο", hint: UNKNOWN_HINT[reason], tone: "unknown" }]);
    }
    expect(readinessLines({ state: "loading" })).toBeNull();
    expect(new Set(Object.values(UNKNOWN_HINT)).size).toBe(3);
    // The only-new run fills a missing bar-line score (audio_analysis._unscored_grid): the hint names that run.
    expect(UNKNOWN_HINT.unscored).toContain("«Ανάλυση · μόνο νέα»");
    expect(UNKNOWN_HINT.unscored).not.toContain("Επανανάλυση");
  });
  test("the rows of «Στοιχεία κομματιού»: one per line, the label on the first", () => {
    expect(measuredRailRows({ state: "missing", gates: ["downbeat", "structure"] }, { state: "bars", bars: 32, start_s: 100 })).toEqual([
      { key: "mix-0", label: "Mix", value: "Χρειάζεται downbeat", tone: "amber", hint: BAR_LINE_GUESS_HINT },
      { key: "mix-1", label: "", value: "Αβέβαιη δομή", tone: "amber", hint: GATE_HINT.structure },
      { key: "break-0", label: "Μεγαλύτερο break", value: "≈ 32 bars", tone: "cyan", hint: BREAK_HINT },
    ]);
    expect(measuredRailRows({ state: "loading" }, { state: "unknown", reason: "unsure" })).toEqual([
      { key: "mix-0", label: "Mix", value: "", tone: "muted", busy: true },
      { key: "break-0", label: "Μεγαλύτερο break", value: "άγνωστο", tone: "muted", hint: BREAK_UNSURE_HINT },
    ]);
  });
});
