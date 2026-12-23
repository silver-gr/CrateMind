import table from "./presets.json";
import { hasPoints } from "./curvePoints";
import { isRecipe, type AutoRecipe, type EqCurve, type FilterCurve, type HandPreset, type LoopBeats, type NamedPreset, type Preset, type Recipe, type TransitionParams, type VolumeCurve } from "./types";

export interface PresetSpec { volume_curve: VolumeCurve; eq_curve: EqCurve; filter_curve: FilterCurve; bars: number; loop_beats: LoopBeats | null }

/** Appendix B table; mirrored by the backend's `PRESETS`. `none` has bars 0 (a cut); its curves are placeholders. */
export const PRESETS = table as Record<NamedPreset, PresetSpec>;

/**
 * The presets a DJ picks by hand (Auto never does, so the mirrored table above does not hold them).
 * «Έξοδος με echo»: the outgoing deck plays alone for the first half with its Echo rising at the end, the cut is at the
 * middle and the tail rings over the second half. «Μακριά ανάμειξη»: 32 bars with the staged EQ swap.
 * «Ηρεμία και drop»: the outgoing deck thins out under a rising high-pass and falls to a one-bar lull; the incoming deck
 * comes in at full weight on the window's end. «Μία ζώνη τη φορά»: highs, then mids, then the lows on the window's end.
 */
export const HAND_PRESETS: Record<HandPreset, PresetSpec> = {
  echo_out: { volume_curve: "echo_out", eq_curve: "none", filter_curve: "none", bars: 16, loop_beats: null },
  long_blend: { volume_curve: "fade_cut", eq_curve: "bass_swap_staged", filter_curve: "none", bars: 32, loop_beats: null },
  lull_drop: { volume_curve: "lull_drop", eq_curve: "none", filter_curve: "hpf_out", bars: 16, loop_beats: null },
  band_by_band: { volume_curve: "overlap", eq_curve: "band_by_band", filter_curve: "none", bars: 16, loop_beats: null },
};

/** The recipes only a DJ picks (Auto's three are in the mirrored table). */
export const HAND_RECIPES: Record<Exclude<Recipe, AutoRecipe>, PresetSpec> = {
  journey: { volume_curve: "ring", eq_curve: "bass_swap_ring", filter_curve: "lpf_tail", bars: 32, loop_beats: null },
  borrowed_drop: { volume_curve: "enter_build", eq_curve: "none", filter_curve: "none", bars: 8, loop_beats: null },
  top_first: { volume_curve: "overlap", eq_curve: "top_first", filter_curve: "none", bars: 16, loop_beats: null },
  short_lull: { volume_curve: "enter_end", eq_curve: "none", filter_curve: "hpf_half_out", bars: 4, loop_beats: null },
};

/** «Αλλαγή μπάσου» by the outgoing tempo: progressive has long intros, hi-tech short ones (measured on the owner's library).
 *  Under 125 BPM bars are long in seconds. Mirrored by the backend's `swap_bars`. */
export function swapBars(bpm: number | null | undefined): number {
  if (bpm == null || !(bpm > 0)) return PRESETS.bass_swap.bars;
  return bpm < 125 ? 16 : bpm < 143 ? 48 : bpm < 173 ? 24 : 16;
}

const SPECS: Record<NamedPreset | HandPreset | Recipe, PresetSpec> = { ...PRESETS, ...HAND_PRESETS, ...HAND_RECIPES };
const NAMED = Object.keys(SPECS) as (NamedPreset | HandPreset | Recipe)[];

const RECIPE_VOLUMES: readonly VolumeCurve[] = ["carry", "ring", "enter_end", "enter_build", "echo_line"];
const RECIPE_EQS: readonly EqCurve[] = ["bass_swap_beat", "bass_swap_ring", "top_first", "bass_out_last"];
/** Whether the draft moves as a recipe does, by a curve only the recipes have: also as «Προσαρμογή», after a knob was turned on one. */
export const recipeMotion = (p: Pick<TransitionParams, "volume_curve" | "eq_curve">): boolean =>
  RECIPE_VOLUMES.includes(p.volume_curve) || RECIPE_EQS.includes(p.eq_curve);

/** The named preset whose curves + loop match (bars are free), `none` for zero bars, else `custom`. Never `auto`. */
export function presetFor(params: TransitionParams): Preset {
  if (hasPoints(params.curve_points)) return "custom";
  if (params.bars === 0) return "none";
  return NAMED.find(name => {
    if (name === "none") return false;
    const spec = SPECS[name];
    return spec.volume_curve === params.volume_curve && spec.eq_curve === params.eq_curve
      && spec.filter_curve === params.filter_curve && spec.loop_beats === params.loop_beats;
  }) ?? "custom";
}

/** A named preset sets its curves, bars and loop and keeps anchors + tempo match. Auto and named presets clear hand
 *  shapes. Auto's resolved parameters come from the server row. A recipe also brings its own place (no anchors: the planner
 *  finds it), its length for `outBpm` and its tempo match: after an echo the next track starts at its own tempo. */
export function applyPreset(preset: Preset, current: TransitionParams, outBpm?: number | null): TransitionParams {
  if (preset === "custom") return { ...current, preset };
  if (isRecipe(preset)) {
    const bars = preset === "bass_swap" ? swapBars(outBpm) : SPECS[preset].bars;
    return { ...current, ...SPECS[preset], bars, preset, curve_points: null, out_anchor_s: null, in_anchor_s: null, tempo_match: preset !== "echo_tail" };
  }
  const spec = preset === "auto" ? {} : SPECS[preset];
  return { ...current, ...spec, preset, curve_points: null };
}
