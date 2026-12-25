import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { eqDb, filterParams } from "../src/lib/mixer";
import { PRESET_LABELS } from "../src/lib/transitions/copy";
import { eqAt, filterAt, ringLeadBars, volumeAt } from "../src/lib/transitions/curves";
import { HAND_PRESETS, HAND_RECIPES, PRESETS } from "../src/lib/transitions/presets";
import { BARS_MAX, type VolumeCurve } from "../src/lib/transitions/types";

// What the `set-health-check` skill believes each type takes away on purpose, worked out again from the curves the decks play.
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
type Line = [number, number][];
type Pause = { when: Record<string, string>; unit: "db" | "amplitude"; bass?: boolean; out: Line; in: Line; span?: { beats?: number; window?: [number, number]; bars?: number; tails?: Line } };
const { names, pauses, volumes } = JSON.parse(read("../../.claude/skills/set-health-check/scripts/designed_pauses.json")) as { names: Record<string, string>; pauses: Pause[]; volumes: Record<string, { out: Line; in: Line }> };
const TYPES = Object.entries({ ...PRESETS, ...HAND_PRESETS, ...HAND_RECIPES }).filter(([, spec]) => spec.bars > 0);
const pausesOf = (spec: object) => pauses.filter(p => Object.entries(p.when).every(([k, v]) => (spec as Record<string, unknown>)[k] === v));
const pause = (when: Record<string, string>) => pauses.find(p => JSON.stringify(p.when) === JSON.stringify(when))!;

const at = (line: Line, u: number) => {
  const i = Math.max(1, line.findIndex(([x]) => x >= u)), [a, av] = line[i - 1], [b, bv] = line[i];
  return av + ((bv - av) * (u - a)) / (b - a);
};
const N = 4000;
const steps = Array.from({ length: N }, (_, i) => (i + 0.5) / N);
const SIDES = ["out", "in"] as const, BANDS = ["lo", "mid", "hi"] as const;
/** What a 12 dB/octave high-pass leaves of F1, about the lowest bass there is, as power. */
const highPass = (knob: number) => { const { hpHz } = filterParams(knob, 44100), r = (43.65 / hpHz) ** 4; return hpHz > 0 ? r / (1 + r) : 1; };
const DOWN = 10 ** -0.6; // 6 dB, the check's DIP_DB

/** Where in the window the whole sound (every band) and where the bass is 6 dB or more down, for two equally loud tracks. */
function down(spec: (typeof TYPES)[number][1]) {
  const beat = 1 / (4 * spec.bars), whole: number[] = [], bass: number[] = [];
  for (const u of steps) {
    const v = volumeAt(spec.volume_curve, u, beat, spec.bars), eq = eqAt(spec.eq_curve, u, beat, spec.bars), f = filterAt(spec.filter_curve, u, beat, spec.bars);
    const left = (band: (typeof BANDS)[number]) => SIDES.map(side => v[side] ** 2 * 10 ** (eqDb(eq[side][band]) / 10));
    if (Math.max(...BANDS.map(band => left(band)[0] + left(band)[1])) <= DOWN) whole.push(u);
    const low = left("lo");
    if (low[0] * highPass(f.out) + low[1] * highPass(f.in) <= DOWN) bass.push(u);
  }
  return { whole, bass };
}

describe("the pauses the set health check calls designed", () => {
  test("it names every type as the app does", () => expect(names).toEqual(PRESET_LABELS));

  test("a pause belongs to at least one type the app has", () => {
    for (const p of pauses) expect(TYPES.some(([, spec]) => pausesOf(spec).includes(p))).toBe(true);
  });

  for (const [type, spec] of TYPES) {
    test(`${type}: what is designed is in the table, and nothing else is`, () => {
      const { whole, bass } = down(spec), mine = pausesOf(spec), beats = 4 * spec.bars;
      const sweep = mine.find(p => p.bass), level = mine.find(p => !p.bass && !p.span?.bars);
      expect(whole.length > 0).toBe(level != null);
      // Two bars without bass is a bass swap; more is a stretch a listener hears as thin.
      if (!level && !sweep) expect((bass.length / N) * beats).toBeLessThanOrEqual(8);
      if (sweep) {
        const [from, to] = sweep.span!.window!;
        expect(Math.abs(bass[0] - from)).toBeLessThan(0.005);
        expect(Math.abs(bass[bass.length - 1] - to)).toBeLessThan(0.005);
      }
    });
  }

  test("«enter_end»: both decks are silent for the last beat, and only then", () => {
    expect(pause({ volume_curve: "enter_end" }).span).toEqual({ beats: 1 });
    for (const bars of [2, 4, 7]) for (const u of steps) {
      const v = volumeAt("enter_end", u, 1 / (4 * bars), bars);
      expect(v.out + v.in === 0).toBe(u >= 1 - 1 / (4 * bars));
    }
  });

  test("«three_band»: the two lines are the EQ's, in every band", () => {
    const p = pause({ eq_curve: "three_band" });
    for (const u of steps) for (const side of SIDES) for (const band of BANDS) expect(Math.abs(at(p[side], u) - eqDb(eqAt("three_band", u, 1 / 32)[side][band]))).toBeLessThan(1e-9);
  });

  test("the volumes under an EQ pause are the app's", () => {
    for (const [curve, lines] of Object.entries(volumes)) for (const u of steps) for (const side of SIDES) {
      expect(Math.abs(at(lines[side], u) - volumeAt(curve as VolumeCurve, u)[side])).toBeLessThan(0.006);
    }
  });

  test("«lull_drop»: the two lines are the volume's", () => {
    const p = pause({ volume_curve: "lull_drop" });
    for (const u of steps) for (const side of SIDES) expect(Math.abs(at(p[side], u) - volumeAt("lull_drop", u)[side])).toBeLessThan(1e-9);
  });

  test("«ring»: after the change the next track is open, and its bass comes at most the longest breath later", () => {
    const { span, in: next } = pause({ volume_curve: "ring" });
    const breaths = [.../const BREATHS = (\[\[.*?\]\])/.exec(read("../src/lib/transitions/recipePlacement.ts"))![1].matchAll(/\[(\d+), \d+\]/g)].map(m => Number(m[1]));
    expect(span!.bars).toBe(Math.max(...breaths));
    expect(next).toEqual([[0, 1], [1, 1]]);
    for (let bars = 2; bars <= BARS_MAX; bars++) {
      const tail = span!.tails!.find(([from]) => bars >= from)?.[1] ?? Math.floor(bars / 2), change = (bars - tail) / bars;
      expect(bars - ringLeadBars(bars)).toBe(tail);
      for (const u of steps.filter(x => x >= change)) {
        expect(volumeAt("ring", u, 1 / (4 * bars), bars).in).toBeCloseTo(1, 9);
        expect(Math.abs(eqAt("bass_swap_ring", u, 1 / (4 * bars), bars).in.lo)).toBeLessThan(1e-9);
      }
    }
  });

  test("the bass-only pauses go as deep as the LOW knob, the others say their own depth", () => {
    for (const p of pauses.filter(q => q.bass)) for (const side of SIDES) expect(p[side]).toEqual([[0, eqDb(-1)], [1, eqDb(-1)]]);
  });
});
