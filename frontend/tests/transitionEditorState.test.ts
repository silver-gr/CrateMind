import { describe, expect, test } from "bun:test";
import { barSeconds, timeAfterBars, type BeatGrid } from "../src/lib/beatGrid";
import { snapWindow } from "../src/lib/transitions/dualWaveform";
import {
  draftTransition, editorReducer, initEditor, isDirty, resizeWindow, savePayload, setBuilderModal, type EditorState,
} from "../src/lib/transitions/editorState";
import { planTransition, resolveAnchors, type LaneInput } from "../src/lib/transitions/planner";
import { HAND_PRESETS, PRESETS, applyPreset } from "../src/lib/transitions/presets";
import { swapBar } from "../src/lib/transitions/structurePlacement";
import { BARS_MAX, RECIPES, type HandPreset, type NamedPreset, type SetTransition, type TransitionParams } from "../src/lib/transitions/types";

/** An unsaved Auto row the resolver turned into «Ανάμειξη». */
const autoRow = (over: Partial<SetTransition> = {}): SetTransition => ({
  id: null, set_id: 7, from_track_id: 11, to_track_id: 12, persisted: false,
  preset: "auto", resolved_preset: "blend", reasons: ["same_key", "bpm_close"], updated_at: null,
  ...PRESETS.blend, out_anchor_s: null, in_anchor_s: null, tempo_match: true,
  ...over,
});

const savedRow = (over: Partial<SetTransition> = {}): SetTransition => autoRow({
  id: 3, persisted: true, preset: "melt", resolved_preset: null, reasons: [], updated_at: "2026-11-05T20:00:00",
  ...PRESETS.melt, out_anchor_s: 180, in_anchor_s: 8, ...over,
});

const run = (s: EditorState, ...actions: Parameters<typeof editorReducer>[1][]) => actions.reduce(editorReducer, s);

describe("editorReducer: dirty tracking", () => {
  test("a freshly loaded row is clean; any parameter change makes it dirty; reverting makes it clean again", () => {
    const s = initEditor(savedRow());
    expect(isDirty(s)).toBe(false);
    const changed = run(s, { type: "tempoMatch", on: false });
    expect(isDirty(changed)).toBe(true);
    expect(isDirty(run(changed, { type: "tempoMatch", on: true }))).toBe(false);
  });

  test("choosing the preset that is already active changes nothing", () => {
    const s = initEditor(savedRow());
    expect(run(s, { type: "preset", preset: "melt" })).toBe(s);
  });

  test("a save makes the saved row the new clean baseline", () => {
    const s = run(initEditor(savedRow()), { type: "preset", preset: "blend" });
    const saved = run(s, { type: "saved", row: savedRow({ preset: "blend", ...PRESETS.blend }), sent: savePayload(s) });
    expect(isDirty(saved)).toBe(false);
    expect(saved.draft.preset).toBe("blend");
    expect(saved.row.preset).toBe("blend");
  });

  test("an edit made while the save was on its way survives it and stays unsaved", () => {
    const s = run(initEditor(savedRow()), { type: "tempoMatch", on: false });
    const sent = savePayload(s);
    const moved = run(s, { type: "window", outStartS: 184, bars: s.draft.bars });
    const saved = run(moved, { type: "saved", row: savedRow({ tempo_match: false }), sent });
    expect(saved.draft.out_anchor_s).toBe(184);
    expect(saved.clean.out_anchor_s).toBe(180);
    expect(saved.row.tempo_match).toBe(false);
    expect(isDirty(saved)).toBe(true);
  });
});

describe("editorReducer: presets and parameters", () => {
  test("a named preset sets its curves, bars and loop and keeps the anchors and tempo match", () => {
    const s = run(initEditor(savedRow({ tempo_match: false })), { type: "preset", preset: "surge" });
    expect(s.draft).toEqual({ ...PRESETS.surge, preset: "surge", out_anchor_s: 180, in_anchor_s: 8, tempo_match: false, curve_points: null });
  });

  test("«Χωρίς μετάβαση» is a cut: 0 bars", () => {
    const s = run(initEditor(savedRow()), { type: "preset", preset: "none" });
    expect(s.draft.preset).toBe("none");
    expect(s.draft.bars).toBe(0);
  });

  test("Auto restores the resolved parameters of an Auto row and keeps the anchors", () => {
    const s = run(initEditor(autoRow()), { type: "setAnchors", outStartS: 200, inStartS: 4 },
      { type: "preset", preset: "slam" }, { type: "preset", preset: "auto" });
    expect(s.draft).toEqual({ ...PRESETS.blend, preset: "auto", out_anchor_s: 200, in_anchor_s: 4, tempo_match: true, curve_points: null });
    expect(isDirty(s)).toBe(false);
  });

  test("Auto on a saved non-Auto row changes nothing (its parameters are known only after «Επαναφορά σε Αυτόματο»)", () => {
    const s = initEditor(savedRow());
    expect(run(s, { type: "preset", preset: "auto" })).toBe(s);
  });

  test("a curve change that matches no named preset becomes «Προσαρμογή»", () => {
    const s = run(initEditor(autoRow()), { type: "params", patch: { volume_curve: "linear" } });
    expect(s.draft.preset).toBe("custom");
    expect(s.draft.volume_curve).toBe("linear");
    expect(isDirty(s)).toBe(true);
  });

  test("a curve change that lands on a named preset takes that preset's name", () => {
    const s = run(initEditor(autoRow()), { type: "params", patch: { eq_curve: "bass_swap_center", filter_curve: "lpf_in_lpf_out" } });
    expect(s.draft.preset).toBe("wave");
  });

  test("a loop change counts as a parameter change", () => {
    const s = run(initEditor(savedRow({ preset: "blend", ...PRESETS.blend })), { type: "params", patch: { loop_beats: 2 } });
    expect(s.draft.preset).toBe("custom");
    expect(s.draft.loop_beats).toBe(2);
  });
});

describe("editorReducer: length and window", () => {
  test("a bars change keeps the preset and the anchors", () => {
    const s = run(initEditor(savedRow()), { type: "bars", bars: 16 });
    expect(s.draft).toMatchObject({ preset: "melt", bars: 16, out_anchor_s: 180, in_anchor_s: 8 });
    expect(isDirty(s)).toBe(true);
  });

  test("bars are clamped to 1..64 and a loop longer than the window shrinks to fit (4 beats per bar)", () => {
    const surge = run(initEditor(savedRow()), { type: "preset", preset: "surge" }, { type: "params", patch: { loop_beats: 16 } });
    expect(run(surge, { type: "bars", bars: 99 }).draft.bars).toBe(64);
    const one = run(surge, { type: "bars", bars: 0 });
    expect(one.draft.bars).toBe(1);
    expect(one.draft.loop_beats).toBe(4);
  });

  test("a cut has no length: bars changes are ignored for «Χωρίς μετάβαση»", () => {
    const s = run(initEditor(savedRow()), { type: "preset", preset: "none" });
    expect(run(s, { type: "bars", bars: 4 })).toBe(s);
  });

  test("on an Auto row a length or tempo-match edit leaves Auto for the resolved preset, so the save keeps it", () => {
    const auto = run(initEditor(autoRow()), { type: "setAnchors", outStartS: 200, inStartS: 4 });
    expect(run(auto, { type: "bars", bars: 4 }).draft).toMatchObject({ preset: "blend", bars: 4 });
    expect(run(auto, { type: "window", outStartS: 196, bars: 16, inStartS: 4 }).draft).toMatchObject({ preset: "blend", bars: 16, out_anchor_s: 196 });
    expect(run(auto, { type: "tempoMatch", on: false }).draft).toMatchObject({ preset: "blend", tempo_match: false });
  });

  test("on an Auto row a window move that keeps the length stays Auto (only the anchors are the user's)", () => {
    const auto = run(initEditor(autoRow()), { type: "setAnchors", outStartS: 200, inStartS: 4 });
    expect(run(auto, { type: "window", outStartS: 196, bars: 8, inStartS: 6 }).draft)
      .toMatchObject({ preset: "auto", bars: 8, out_anchor_s: 196, in_anchor_s: 6 });
  });

  test("a window change moves both anchors and sets the bars, keeping the preset", () => {
    const s = run(initEditor(savedRow()), { type: "window", outStartS: 170.5, bars: 4, inStartS: 12 });
    expect(s.draft).toMatchObject({ preset: "melt", bars: 4, out_anchor_s: 170.5, in_anchor_s: 12 });
    const outOnly = run(initEditor(savedRow()), { type: "window", outStartS: 160, bars: 8 });
    expect(outOnly.draft).toMatchObject({ out_anchor_s: 160, in_anchor_s: 8 });
  });
});

describe("editorReducer: anchors and reset", () => {
  const grid = { kind: "straight" as const, anchor: 0, period: 0.5, estimated: false, overridden: false };
  const lane = (over: Partial<LaneInput>): LaneInput => ({ trackId: 1, grid, duration: 300, cues: [], rate: 1, onEngine: true, ...over });

  test("setAnchors fills null anchors from resolveAnchors without making the editor dirty", () => {
    const s = initEditor(autoRow());
    const r = resolveAnchors(lane({}), lane({ trackId: 2 }), s.draft);
    const next = run(s, { type: "setAnchors", outStartS: r.outStartS, inStartS: r.inStartS });
    expect(next.draft.out_anchor_s).toBe(r.outStartS);
    expect(next.draft.in_anchor_s).toBe(r.inStartS);
    expect(isDirty(next)).toBe(false);
  });

  test("setAnchors never overrides anchors that are already set", () => {
    const s = initEditor(savedRow());
    expect(run(s, { type: "setAnchors", outStartS: 1, inStartS: 2 })).toBe(s);
  });

  test("reset loads the Auto row with null anchors and a clean state", () => {
    const dirty = run(initEditor(savedRow()), { type: "bars", bars: 2 });
    const s = run(dirty, { type: "reset", row: autoRow({ out_anchor_s: 99, in_anchor_s: 1 }) });
    expect(s.draft).toEqual({ ...PRESETS.blend, preset: "auto", out_anchor_s: null, in_anchor_s: null, tempo_match: true, curve_points: null });
    expect(s.row.persisted).toBe(false);
    expect(isDirty(s)).toBe(false);
    expect(s.auto).toEqual(s.draft);
  });
});

describe("save payload and preview row", () => {
  test("the payload is the draft's parameters plus the pair, nothing else", () => {
    const s = run(initEditor(autoRow()), { type: "setAnchors", outStartS: 200, inStartS: 4 }, { type: "window", outStartS: 196, bars: 8 });
    const body = savePayload(s);
    expect(Object.keys(body).sort()).toEqual([
      "bars", "eq_curve", "filter_curve", "from_track_id", "in_anchor_s", "loop_beats", "out_anchor_s", "preset",
      "tempo_match", "to_track_id", "volume_curve",
    ]);
    expect(body).toEqual({ ...PRESETS.blend, preset: "auto", bars: 8, out_anchor_s: 196, in_anchor_s: 4, tempo_match: true, from_track_id: 11, to_track_id: 12 });
  });

  test("the payload never sends preset auto with a length or tempo match the DJ chose: those are not Auto's", () => {
    const base = run(initEditor(autoRow()), { type: "setAnchors", outStartS: 200, inStartS: 4 });
    const edits: Parameters<typeof editorReducer>[1][] = [
      { type: "bars", bars: 4 }, { type: "bars", bars: 32 }, { type: "tempoMatch", on: false },
      { type: "window", outStartS: 190, bars: 12, inStartS: 4 }, { type: "window", outStartS: 190, bars: 8, inStartS: 8 },
      { type: "params", patch: { loop_beats: 2 } }, { type: "preset", preset: "slam" }, { type: "preset", preset: "auto" },
    ];
    for (const first of edits) {
      for (const second of edits) {
        const body = savePayload(run(base, first, second));
        if (body.preset === "auto") expect({ bars: body.bars, tempo_match: body.tempo_match }).toEqual({ bars: 8, tempo_match: true });
      }
    }
  });

  test("the preview plays the unsaved draft for the same pair", () => {
    const s = run(initEditor(savedRow()), { type: "preset", preset: "slam" });
    expect(draftTransition(s)).toMatchObject({ from_track_id: 11, to_track_id: 12, set_id: 7, preset: "slam", bars: 1 });
  });
});

describe("editorReducer: hand-shaped lines", () => {
  const out = [[0, 0.75], [0.5, 0.5], [1, 0]] as const;
  const inn = [[0, 0], [1, 1]] as const;
  const filter = [[0, 0], [1, -1]] as const;
  const bass = [[0, 0], [1, -1]] as const;

  test("a shape leaves Auto for custom and saves the shape and both frozen anchors", () => {
    const auto = run(initEditor(autoRow()), { type: "setAnchors", outStartS: 200, inStartS: 4 });
    const edited = run(auto, { type: "curvePoints", family: "volume", side: "out", line: out });
    expect(isDirty(edited)).toBe(true);
    expect(edited.draft.preset).toBe("custom");
    const body = savePayload(edited);
    expect(body).toMatchObject({ preset: "custom", out_anchor_s: 200, in_anchor_s: 4, curve_points: { volume: { out } } });
    const reread = savedRow({ ...body, curve_points: JSON.parse(JSON.stringify(body.curve_points)) });
    const saved = run(edited, { type: "saved", row: reread, sent: body });
    expect(isDirty(saved)).toBe(false);
    expect(draftTransition(saved).curve_points).toEqual({ volume: { out } });
    expect(run(edited, { type: "preset", preset: "auto" }).draft).toEqual(auto.draft);
  });

  test("a family selection clears its own lines even when selecting the base name, while a preset clears every line", () => {
    const volume = { out, in: inn }, eq_lo = { out: bass }, tone = { out: filter };
    const shape = { volume, eq_lo, filter: tone };
    const s = initEditor(savedRow({ preset: "custom", curve_points: shape }));
    for (const [family, patch, remaining] of [
      ["volume", { volume_curve: s.draft.volume_curve }, { eq_lo, filter: tone }],
      ["eq_lo", { eq_curve: s.draft.eq_curve }, { volume, filter: tone }],
      ["filter", { filter_curve: s.draft.filter_curve }, { volume, eq_lo }],
    ] as const) {
      const changed = run(s, { type: "params", patch });
      expect(changed.draft.preset).toBe("custom");
      expect(changed.draft.curve_points).toEqual(remaining);
      expect(changed.draft.curve_points).not.toHaveProperty(family);
    }
    expect(run(s, { type: "params", patch: { loop_beats: 2 } }).draft.curve_points).toEqual(shape);
    expect(run(s, { type: "bars", bars: 4 }).draft.curve_points).toEqual(shape);
    expect(run(s, { type: "preset", preset: "melt" }).draft.curve_points).toBeNull();
    expect(run(s, { type: "reset", row: autoRow() }).draft.curve_points).toBeNull();
    expect(s.draft.curve_points).toEqual(shape);
  });

  test("clearing a shape in the draft masks the saved points and omits the key in the payload", () => {
    const before = savedRow({ preset: "custom", curve_points: { volume: { out } } });
    const edited = run(initEditor(before), { type: "params", patch: { volume_curve: before.volume_curve } });
    expect(edited.draft.preset).toBe("melt");
    expect(draftTransition(edited).curve_points).toBeNull();
    const sent = savePayload(edited);
    expect(sent).not.toHaveProperty("curve_points");
    const saved = run(edited, { type: "saved", row: savedRow(sent), sent });
    expect(isDirty(saved)).toBe(false);
    expect(saved.draft.curve_points).toBeNull();
  });
});

describe("editorReducer: intro windows", () => {
  const grid = { kind: "straight" as const, anchor: 0, period: 0.5, estimated: false, overridden: false, phrases: [0, 48, 96] };
  const out: LaneInput = { trackId: 11, grid, duration: 300, cues: [], rate: 1, onEngine: true };
  const inn: LaneInput = {
    ...out, trackId: 12, introBars: 16,
    structure: { quality: 1, sections: [
      { start_s: 0, beats: 96, bass: false, level: 0.3 },
      { start_s: 48, beats: 96, bass: true, level: 1 },
    ] },
  };
  const opened = initEditor(autoRow({ out_anchor_s: 212 }));
  const freezeIntro = (s: EditorState) => run(s, { type: "setAnchors", ...resolveAnchors(out, inn, s.draft) });

  test("setAnchors freezes the resolved length and fills the missing anchor as a clean baseline", () => {
    const frozen = freezeIntro(opened);
    expect(frozen.draft).toMatchObject({ preset: "auto", bars: 32, out_anchor_s: 212, in_anchor_s: 16 });
    expect(frozen.clean).toEqual(frozen.draft);
    expect(isDirty(frozen)).toBe(false);
  });

  test("an entry nudge of a fitted window stays Auto and saves the full window", () => {
    const moved = run(freezeIntro(opened), { type: "window", outStartS: 212, inStartS: 14, bars: 32 });
    expect(moved.draft.preset).toBe("auto");
    const body = savePayload(moved);
    expect(body).toMatchObject({ preset: "auto", bars: 32, out_anchor_s: 212, in_anchor_s: 14 });
    const reloaded = run(moved, { type: "saved", row: savedRow({ ...body, resolved_preset: "blend" }), sent: moved.draft });
    expect(isDirty(reloaded)).toBe(false);
    expect(resolveAnchors(out, inn, reloaded.draft)).toMatchObject({ outStartS: 212, inStartS: 14, bars: 32, reasons: [] });
  });

  test("a curve-only change saves the visible intro without requiring a window edit", () => {
    const changed = run(opened, { type: "params", patch: { volume_curve: "linear" } });
    expect(changed.draft).toMatchObject({ bars: 8, in_anchor_s: null });
    const visible = resolveAnchors(out, inn, changed.draft);
    expect(visible.intro).toBe(16);
    const body = savePayload(changed, visible);
    expect(body).toMatchObject({ preset: "custom", bars: 32, out_anchor_s: 212, in_anchor_s: 16, volume_curve: "linear" });
    const reloaded = run(changed, { type: "saved", row: savedRow(body), sent: changed.draft });
    expect(isDirty(reloaded)).toBe(false);
    expect(resolveAnchors(out, inn, reloaded.draft)).toMatchObject({ outStartS: 212, inStartS: 16, bars: 32, reasons: [] });
  });

  test("a tempo-only change also saves the displayed intro window", () => {
    const changed = run(opened, { type: "tempoMatch", on: false });
    const visible = resolveAnchors(out, inn, changed.draft);
    expect(visible.intro).toBe(16);
    expect(savePayload(changed, visible)).toMatchObject({ preset: "blend", bars: 32, out_anchor_s: 212, in_anchor_s: 16, tempo_match: false });
  });

  test("a duration change keeps the intro's anchors even at the original Auto length", () => {
    const shortened = run(freezeIntro(opened), { type: "window", outStartS: 212, inStartS: 16, bars: 8 });
    expect(shortened.draft).toMatchObject({ preset: "blend", bars: 8, out_anchor_s: 212, in_anchor_s: 16 });
    expect(resolveAnchors(out, inn, shortened.draft)).toMatchObject({ outStartS: 212, inStartS: 16, bars: 8, reasons: [] });
    // Auto again is the window it opened with, whole.
    expect(run(shortened, { type: "preset", preset: "auto" }).draft).toEqual(freezeIntro(opened).draft);
  });

  test("returning to Auto after moving an intro and changing a curve is the clean window: nothing left to save", () => {
    const s = run(freezeIntro(opened), { type: "window", outStartS: 212, inStartS: 14, bars: 32 },
      { type: "params", patch: { volume_curve: "linear" } }, { type: "preset", preset: "auto" });
    expect(s.draft).toEqual(freezeIntro(opened).draft);
    expect(isDirty(s)).toBe(false);
  });
});

describe("editorReducer: recipes", () => {
  const place = { outStartS: 288, inStartS: 16, bars: 24 };
  /** Auto asks 48 bars of «Αλλαγή μπάσου»; the pair's intro holds 24. */
  const opened = initEditor(autoRow({ resolved_preset: "bass_swap", ...PRESETS.bass_swap, bars: 48 }));
  const frozen = run(opened, { type: "setAnchors", outStartS: 200, inStartS: 0, bars: 24 });

  test("a recipe comes with its place: real anchors and bars, and they are what is saved", () => {
    const s = run(frozen, { type: "preset", preset: "top_first", outBpm: 138, place });
    expect(s.draft).toMatchObject({ preset: "top_first", volume_curve: "overlap", eq_curve: "top_first", bars: 24, out_anchor_s: 288, in_anchor_s: 16, tempo_match: true });
    const body = savePayload(s, { outStartS: 1, inStartS: 2, bars: 3 });
    expect(body).toMatchObject({ preset: "top_first", bars: 24, out_anchor_s: 288, in_anchor_s: 16 });
    expect(isDirty(run(s, { type: "saved", row: savedRow({ ...body, resolved_preset: null }), sent: s.draft }))).toBe(false);
  });
  test("without a place it has its length by tempo and no anchors, and the save freezes the window on screen", () => {
    const s = run(initEditor(savedRow()), { type: "preset", preset: "bass_swap", outBpm: 138 });
    expect(s.draft).toMatchObject({ preset: "bass_swap", bars: 48, out_anchor_s: null, in_anchor_s: null });
    expect(savePayload(s, place)).toMatchObject({ preset: "bass_swap", bars: 24, out_anchor_s: 288, in_anchor_s: 16 });
    expect(run(initEditor(savedRow()), { type: "preset", preset: "bass_swap" }).draft.bars).toBe(PRESETS.bass_swap.bars);
  });
  test("Auto again after a recipe is the clean Auto, never the recipe's place", () => {
    for (const preset of ["journey", "echo_tail", "fade"] as const) {
      const s = run(frozen, { type: "preset", preset, outBpm: 138, place }, { type: "preset", preset: "auto" });
      expect(s.draft).toEqual(frozen.draft);
      expect(isDirty(s)).toBe(false);
    }
  });
  test("a moved Auto window of a fitted length is saved as Auto with that length, as the editor shows it; another length is the DJ's", () => {
    const moved = { type: "window", outStartS: 202, inStartS: 0, bars: 24 } as const;
    expect(savePayload(run(frozen, moved))).toMatchObject({ preset: "auto", bars: 24, out_anchor_s: 202, in_anchor_s: 0 });
    // Not frozen yet: the save fits the window on screen and is still Auto's.
    expect(savePayload(opened, { outStartS: 200, inStartS: 0, bars: 24 })).toMatchObject({ preset: "auto", bars: 24, out_anchor_s: 200 });
    expect(savePayload(run(frozen, { ...moved, bars: 23 }))).toMatchObject({ preset: "bass_swap", bars: 23 });
    // Another type's window says nothing about Auto's length.
    expect(run(opened, { type: "preset", preset: "fade" }, { type: "setAnchors", outStartS: 200, inStartS: 0, bars: 4 }).auto?.bars).toBe(48);
  });
  test("a type picked after «Έξοδος με echo» matches the tempo again", () => {
    const echo = run(frozen, { type: "preset", preset: "echo_tail", place });
    expect(echo.draft.tempo_match).toBe(false);
    expect(run(echo, { type: "preset", preset: "afterglow" }).draft.tempo_match).toBe(true);
  });
  test("a loop longer than the fitted window shrinks with it", () => {
    const s = run(initEditor(autoRow({ ...PRESETS.surge, bars: 4, loop_beats: 16, resolved_preset: null })), { type: "setAnchors", outStartS: 9, inStartS: 0, bars: 1 });
    expect(s.draft).toMatchObject({ bars: 1, loop_beats: 4 });
  });
});

describe("resizeWindow: a recipe's change stays on its line", () => {
  const BPM = 138, BAR = 240 / BPM;
  const straight: BeatGrid = { kind: "straight", anchor: 0, period: 60 / BPM, estimated: false, overridden: false };
  /** Every beat stored, and slower towards the end: 138 to 126 BPM over 400 bars. */
  const slowing: BeatGrid = { kind: "list", downIndex: 0, estimated: false, overridden: false, times: Array.from({ length: 1600 }, (_, i) => (60 / BPM) * i * (1 + i * 3e-5)) };
  const lane = (trackId: number, grid: BeatGrid): LaneInput => ({ trackId, grid, duration: 380 * BAR, cues: [], rate: 1, onEngine: true });
  const base: TransitionParams = { preset: "custom", bars: 8, volume_curve: "linear", eq_curve: "none", filter_curve: "none", loop_beats: null, out_anchor_s: null, in_anchor_s: null, tempo_match: true };
  const lead = (p: TransitionParams, bars: number) => swapBar(p.eq_curve, "none", bars, p.volume_curve);
  /** Where the change falls in each track, as the planner plays the window. */
  const change = (p: TransitionParams, w: { outStartS: number; bars: number; inStartS: number }, out: BeatGrid, inn: BeatGrid) => {
    const plan = planTransition(lane(1, out), lane(2, inn), { ...p, out_anchor_s: w.outStartS, in_anchor_s: w.inStartS, bars: w.bars });
    expect(plan.bars).toBe(w.bars);
    const outS = timeAfterBars(out, plan.outStartS, lead(p, w.bars));
    return [outS, plan.inStartS + (outS - plan.outStartS) * (plan.rateIn ?? 1)];
  };

  test("at every length, for every recipe and on uneven beats, the change is where it was in both tracks", () => {
    for (const [out, inn] of [[straight, straight], [slowing, straight], [straight, slowing]] as const) for (const preset of RECIPES) {
      const p = applyPreset(preset, base, BPM), first = { outStartS: timeAfterBars(out, 0, 200), bars: p.bars, inStartS: timeAfterBars(inn, 0, 80) };
      const [outS, inS] = change(p, first, out, inn);
      for (let bars = 1; bars <= BARS_MAX; bars++) {
        const at = change(p, resizeWindow(p, first, bars, out, inn)!, out, inn);
        // The planner reads the rate from the bar at the start, so on uneven beats it is a few ms off, as for a placed window.
        expect([preset, bars, Math.abs(at[0] - outS) < 1e-6, Math.abs(at[1] - inS) < 0.02]).toEqual([preset, bars, true, true]);
      }
      expect(resizeWindow(p, first, first.bars, out, inn)).toEqual(first);
      expect(resizeWindow(p, first, 200, out, inn)!.bars).toBe(BARS_MAX);
    }
  });

  test("the finding's case: 48 to 47 bars moves both starts 8 bars later, 24 to 25 none", () => {
    const p = applyPreset("bass_swap", base, BPM), first = { outStartS: 128 * BAR, bars: 48, inStartS: 0 };
    const next = resizeWindow(p, first, 47, straight, straight)!;
    expect([next.outStartS / BAR, next.inStartS / BAR, next.bars].map(x => Math.round(x * 1e6) / 1e6)).toEqual([136, 8, 47]);
    expect(resizeWindow(p, { ...first, bars: 24 }, 25, straight, straight)).toEqual({ ...first, bars: 25 });
  });

  test("with a knob turned the swap is still the recipe's; an older type and a bass line drawn by hand keep their starts", () => {
    const first = { outStartS: 128 * BAR, bars: 48, inStartS: 0 }, swap = applyPreset("bass_swap", base, BPM);
    for (const filter_curve of ["hpf_half_out", "hpf_in"] as const)
      expect(resizeWindow({ ...swap, preset: "custom", filter_curve }, first, 47, straight, straight)!.outStartS / BAR).toBeCloseTo(136, 6);
    expect(resizeWindow({ ...swap, preset: "custom", curve_points: { eq_lo: { out: [[0, 0], [0.6, 0], [1, -1]] } } }, first, 47, straight, straight)).toBeNull();
    for (const preset of [...Object.keys(PRESETS), ...Object.keys(HAND_PRESETS)] as (NamedPreset | HandPreset)[]) {
      if ((RECIPES as readonly string[]).includes(preset)) continue;
      expect([preset, resizeWindow(applyPreset(preset, base), first, 47, straight, straight)]).toEqual([preset, null]);
    }
  });

  test("a start with no room is put at its track's beginning, never before it", () => {
    const p = applyPreset("bass_swap", base, BPM), next = resizeWindow(p, { outStartS: 128 * BAR, bars: 48, inStartS: 0 }, 64, straight, straight)!;
    expect(next.inStartS).toBeLessThan(0);
    const w = snapWindow(next, { grid: straight, duration: 380 * BAR, rate: 1 }, { grid: straight, duration: 380 * BAR, rate: 1 }, "beat");
    expect([Math.round(w.outStartS / barSeconds(straight)), w.inStartS, w.bars]).toEqual([120, 0, 64]);
  });
});

describe("Set Builder modal", () => {
  test("exactly one modal: the form dialog for a new set, the editor for a transition", () => {
    expect(setBuilderModal(null)).toBe(null);
    expect(setBuilderModal({ kind: "new" })).toBe("form");
    expect(setBuilderModal({ kind: "transition" })).toBe("transition");
  });
});
