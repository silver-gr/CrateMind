// Transition vocabulary shared with the backend (`backend/app/services/set_transitions.py`): same literals.

export const PRESET_KEYS = ["auto", "custom", "fade", "rise", "blend", "wave", "melt", "slam", "dissolve", "surge", "afterglow", "echo_out", "long_blend", "lull_drop", "band_by_band",
  "bass_swap", "journey", "borrowed_drop", "top_first", "cut_on_one", "echo_tail", "short_lull", "none"] as const;
export const VOLUME_CURVES = ["smooth", "overlap", "fade_fade", "cut_fade", "fade_cut", "center_cut", "linear", "fade_fast", "echo_out", "lull_drop", "carry", "ring", "enter_end", "enter_build", "echo_line"] as const;
export const EQ_CURVES = ["bass_swap_center", "bass_swap_end", "bass_swap_start", "three_band", "bass_cut_quick", "bass_cut_long", "fade_out_start", "bass_fade_out", "bass_swap_staged", "band_by_band", "bass_swap_beat", "bass_swap_ring", "top_first", "bass_out_last", "none"] as const;
export const FILTER_CURVES = ["lpf_out", "lpf_in", "lpf_in_lpf_out", "lpf_in_hpf_out", "hpf_out", "hpf_in", "hpf_in_hpf_out", "hpf_in_lpf_out", "hpf_half_out", "lpf_tail", "none"] as const;
export const LOOP_BEATS = [1, 2, 4, 8, 16] as const;
export const BARS_MIN = 1;
export const BARS_MAX = 64;
/** Backend resolver reasons, then the frontend planner's own (no_grid … intro_skipped). */
export const REASON_CODES = [
  "same_key", "adjacent_key", "relative_key", "key_clash", "key_unknown", "texture_pair", "bpm_close", "bpm_far", "bpm_out_of_range", "bpm_unknown",
  "profile_cut", "no_grid", "no_room", "exit_cue", "entry_cue", "grid_estimated",
  "structure_out", "structure_in", "structure_intro", "intro_skipped", "no_drop", "no_intro",
] as const;

export type Preset = (typeof PRESET_KEYS)[number];
/** Chosen by hand in the editor only: Auto never resolves to these, and the backend's preset table does not hold them. */
export type HandPreset = "echo_out" | "long_blend" | "lull_drop" | "band_by_band";
/** The recipes (2026-12-22): made for this music, each with its own place and a length by tempo. The picker offers them; every
 *  older type keeps its name and curves, so a saved transition plays as it was saved. */
export const RECIPES = ["bass_swap", "journey", "borrowed_drop", "top_first", "cut_on_one", "echo_tail", "short_lull"] as const;
export type Recipe = (typeof RECIPES)[number];
export const isRecipe = (p: Preset): p is Recipe => (RECIPES as readonly Preset[]).includes(p);
/** The recipes «Αυτόματο» picks from (mirrored in the backend's table). */
export type AutoRecipe = "bass_swap" | "cut_on_one" | "echo_tail";
/** The presets of the mirrored table: the Appendix B ones and the recipes Auto resolves to. */
export type NamedPreset = Exclude<Preset, "auto" | "custom" | HandPreset | Exclude<Recipe, AutoRecipe>>;
export type VolumeCurve = (typeof VOLUME_CURVES)[number];
export type EqCurve = (typeof EQ_CURVES)[number];
export type FilterCurve = (typeof FILTER_CURVES)[number];
export type LoopBeats = (typeof LOOP_BEATS)[number];
export type ReasonCode = (typeof REASON_CODES)[number];

export const FAMILY_KEY = { volume: "volume", eq: "eq_lo", filter: "filter" } as const;
export type CurvePointKey = (typeof FAMILY_KEY)[keyof typeof FAMILY_KEY];
export type CurvePoint = readonly [u: number, v: number];
export type CurveLine = readonly CurvePoint[];
export type CurveShape = Partial<Record<"out" | "in", CurveLine>>;
export type CurvePoints = Partial<Record<CurvePointKey, CurveShape>>;

export interface TransitionParams {
  preset: Preset;
  bars: number;
  volume_curve: VolumeCurve;
  eq_curve: EqCurve;
  filter_curve: FilterCurve;
  loop_beats: LoopBeats | null;
  out_anchor_s: number | null;
  in_anchor_s: number | null;
  tempo_match: boolean;
  curve_points?: CurvePoints | null;
}

export interface SetTransition extends TransitionParams {
  id: number | null;
  set_id: number;
  from_track_id: number;
  to_track_id: number;
  persisted: boolean;
  resolved_preset: NamedPreset | null;
  reasons: string[];
  updated_at: string | null;
}

export const pairKey = (from: number, to: number) => `${from}-${to}`;
