// A saved transition plays as it was saved: every type and curve from before the recipes plans sample for sample as it did
// on 2026-12-22. RECORDED was printed by this file (RECORD_LEGACY=1) running on commit 51b435f6, before the recipes.
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { BeatGrid } from "../src/lib/beatGrid";
import type { Lane } from "../src/lib/transitions/curves";
import { planTransition, resolveAnchors, type LaneInput } from "../src/lib/transitions/planner";
import { HAND_PRESETS, PRESETS } from "../src/lib/transitions/presets";
import type { TransitionParams } from "../src/lib/transitions/types";
import type { TrackCue } from "../src/lib/types";

const sections = (...parts: [number, boolean][]) => ({ quality: 1, sections: parts.map(([start_s, bass]) => ({ start_s, beats: 64, bass, level: bass ? 1 : 0 })) });
const straight = (bpm: number, offBeats = 0): BeatGrid => ({ kind: "straight", anchor: 0.3, period: 60 / bpm, estimated: false, overridden: false,
  phrases: Array.from({ length: 40 }, (_, i) => 0.3 + ((32 * i + offBeats) * 60) / bpm) });
/** A beat list with a slower stretch from beat 500 on, as a track with a tempo change has. */
const times = Array.from({ length: 900 }, (_, i) => 0.2 + i * 0.5 + Math.max(0, i - 500) * 0.01);
const list: BeatGrid = { kind: "list", times, downIndex: 2, estimated: false, overridden: false, phrases: Array.from({ length: 28 }, (_, i) => times[2 + 32 * i]) };
const lane = (grid: BeatGrid, duration: number, structure: LaneInput["structure"], o: Partial<LaneInput> = {}): LaneInput =>
  ({ trackId: 1, grid, duration, cues: [], rate: 1, onEngine: true, structure, ...o });
const PAIRS: Record<string, [LaneInput, LaneInput]> = {
  steady: [lane(straight(140), 420, sections([0, false], [55, true], [343.3, false])), lane(straight(145), 400, sections([0, false], [53.2, true], [330, false]))],
  list: [lane(list, 455, sections([0, false], [40, true], [times[770], false]), { rate: 1.03 }), lane(list, 455, sections([0, false], [times[98], true]))],
  "folded, phrases inside the bars": [lane(straight(75, 2), 500, sections([0, false], [52, true], [411.5, false])), lane(straight(150, 2), 300, sections([0, false], [39.5, true]))],
};
const cue = (kind: TrackCue["kind"], s: number) => ({ id: 1, track_id: 1, kind, position_ms: s * 1000, label: null, created_at: "", updated_at: "" }) as TrackCue;

const NAMES = ["fade", "rise", "blend", "wave", "melt", "slam", "dissolve", "surge", "afterglow", "none", "echo_out", "long_blend", "lull_drop", "band_by_band"] as const;
const VOLUMES = ["smooth", "overlap", "fade_fade", "cut_fade", "fade_cut", "center_cut", "linear", "fade_fast", "echo_out", "lull_drop"] as const;
const EQS = ["bass_swap_center", "bass_swap_end", "bass_swap_start", "three_band", "bass_cut_quick", "bass_cut_long", "fade_out_start", "bass_fade_out", "bass_swap_staged", "band_by_band", "none"] as const;
const FILTERS = ["lpf_out", "lpf_in", "lpf_in_lpf_out", "lpf_in_hpf_out", "hpf_out", "hpf_in", "hpf_in_hpf_out", "hpf_in_lpf_out", "hpf_half_out", "none"] as const;
type Shape = Pick<TransitionParams, "preset" | "bars" | "volume_curve" | "eq_curve" | "filter_curve" | "loop_beats" | "curve_points">;
const SPECS = { ...PRESETS, ...HAND_PRESETS };
const SHAPES: Record<string, Shape[]> = {
  // The type itself and «Αυτόματο» resolved to it, at its own length and at the longest one of that day.
  ...Object.fromEntries(NAMES.map(name => [name, ([name, "auto"] as const).flatMap(preset => [SPECS[name].bars, 32].map(bars => ({ ...SPECS[name], preset, bars })))])),
  custom: [
    ...EQS.map((eq_curve, i): Shape => ({ preset: "custom", bars: [3, 8, 12, 32][i % 4], volume_curve: VOLUMES[i % VOLUMES.length], eq_curve, filter_curve: FILTERS[i % FILTERS.length], loop_beats: null })),
    { ...PRESETS.blend, preset: "custom", curve_points: { volume: { out: [[0, 1], [0.5, 0.4], [1, 0]] }, eq_lo: { in: [[0, -1], [0.5, -1], [0.5, 0], [1, 0]] } } },
  ],
};
const ANCHORS = [[null, null], [300, 21.5], [300, null], [null, 21.5]] as const;

function digest(shapes: Shape[], [out, inn]: [LaneInput, LaneInput]): string {
  const hash = createHash("sha1");
  const add = (o: LaneInput, i: LaneInput, p: TransitionParams) => {
    const { curves, ...plan } = planTransition(o, i, p);
    hash.update(JSON.stringify([plan, resolveAnchors(o, i, p)]));
    if (curves) for (const side of [curves.out, curves.in]) for (const k of ["volume", "eqLo", "eqMid", "eqHi", "filter"] as (keyof Lane)[]) hash.update(new Uint8Array(side[k].buffer));
  };
  for (const shape of shapes) for (const [out_anchor_s, in_anchor_s] of ANCHORS) {
    const p: TransitionParams = { ...shape, out_anchor_s, in_anchor_s, tempo_match: true };
    for (const introBars of [undefined, 16, 32] as const) {
      add(out, { ...inn, introBars }, p);
      add({ ...out, structure: null }, { ...inn, structure: null, introBars }, p);
    }
    add({ ...out, notBeforeS: 335 }, inn, p);
    add({ ...out, soundEndS: 380 }, inn, { ...p, tempo_match: false });
    add({ ...out, cues: [cue("exit", 350)] }, { ...inn, cues: [cue("entry", 13)] }, p);
  }
  return hash.digest("hex").slice(0, 12);
}

const RECORDED: Record<string, Record<string, string>> = {
  fade: { steady: "c3ce19c0c3b3", list: "cbd1241b914b", "folded, phrases inside the bars": "0dde138c0178" },
  rise: { steady: "2ebaab428e59", list: "f7dd0b029c8c", "folded, phrases inside the bars": "d9d81687e973" },
  blend: { steady: "e279a2b1b558", list: "e69043a08670", "folded, phrases inside the bars": "d14aa40d9f14" },
  wave: { steady: "61078ac4e744", list: "129855879e1a", "folded, phrases inside the bars": "d70311c86bb4" },
  melt: { steady: "bb7efc5dda9d", list: "96849d142454", "folded, phrases inside the bars": "d681008f3f6b" },
  slam: { steady: "0be736435cc2", list: "1658c5cf612f", "folded, phrases inside the bars": "208f2a88981b" },
  dissolve: { steady: "eb086165ceb5", list: "3d53489b89c7", "folded, phrases inside the bars": "c0d0f6c0fcd9" },
  surge: { steady: "bfcf53a9e0b3", list: "438fd947af62", "folded, phrases inside the bars": "b9dd08da8f74" },
  afterglow: { steady: "996375c25c31", list: "54c2b009c33b", "folded, phrases inside the bars": "f4763fc37361" },
  none: { steady: "95166c9b0b95", list: "24349365a107", "folded, phrases inside the bars": "44c3644e21bd" },
  echo_out: { steady: "85be69f149c3", list: "5b9dbec83199", "folded, phrases inside the bars": "abcc55b58ea3" },
  long_blend: { steady: "22077f05100f", list: "e95dfe34eb6d", "folded, phrases inside the bars": "51c59a3796d5" },
  lull_drop: { steady: "b4ac9e36c944", list: "fa25b2985027", "folded, phrases inside the bars": "28c517ae5842" },
  band_by_band: { steady: "7367d9c8c73f", list: "d68e22728afb", "folded, phrases inside the bars": "aa997f6a6622" },
  custom: { steady: "0ed6be40b68d", list: "6a19396b5f1c", "folded, phrases inside the bars": "007985cc6645" },
};

test("every older type and curve plans as it did, with and without anchors, structure, cues and an intro choice", () => {
  const now = Object.fromEntries(Object.entries(SHAPES).map(([name, shapes]) =>
    [name, Object.fromEntries(Object.entries(PAIRS).map(([pair, lanes]) => [pair, digest(shapes, lanes)]))]));
  if (process.env.RECORD_LEGACY) console.log(JSON.stringify(now));
  expect(now).toEqual(RECORDED);
});
