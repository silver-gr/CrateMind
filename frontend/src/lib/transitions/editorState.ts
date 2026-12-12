// The transition editor's state (pure): the row as loaded or saved, the clean baseline, the draft being edited, and
// Auto's resolved parameters when the row is an Auto row. <TransitionEditorDialog/> drives it with `useReducer`.
import { applyPreset, presetFor } from "./presets";
import { BARS_MAX, BARS_MIN, LOOP_BEATS, type LoopBeats, type Preset, type SetTransition, type TransitionParams } from "./types";

export interface EditorState {
  row: SetTransition;
  /** The baseline the draft is compared with: the row's parameters plus anchors filled in at open. */
  clean: TransitionParams;
  draft: TransitionParams;
  /** What «Αυτόματο» means for this pair (the resolver's choice); null when the row is not an Auto row. */
  auto: TransitionParams | null;
}

export type EditorAction =
  | { type: "load"; row: SetTransition }
  /** «Επαναφορά σε Αυτόματο»: the server's Auto row after the delete; anchors are re-resolved. */
  | { type: "reset"; row: SetTransition }
  /** The server's row after a save; `sent` is the draft used for the request, so edits made during the save stay. */
  | { type: "saved"; row: SetTransition; sent: TransitionParams }
  | { type: "preset"; preset: Preset }
  /** A curve or loop change from the parameter rows; the preset follows (`presetFor`). */
  | { type: "params"; patch: Partial<TransitionParams> }
  | { type: "bars"; bars: number }
  | { type: "window"; outStartS: number; bars: number; inStartS?: number }
  | { type: "tempoMatch"; on: boolean }
  /** The planner's anchors and intro length, filled in as part of the baseline. */
  | { type: "setAnchors"; outStartS: number; inStartS: number; bars?: number };

const KEYS = ["preset", "bars", "volume_curve", "eq_curve", "filter_curve", "loop_beats", "out_anchor_s", "in_anchor_s", "tempo_match"] as const;

export const paramsOf = (t: TransitionParams): TransitionParams =>
  Object.fromEntries(KEYS.map(k => [k, t[k]])) as unknown as TransitionParams;

const same = (a: TransitionParams, b: TransitionParams) => KEYS.every(k => a[k] === b[k]);
export const isDirty = (s: EditorState) => !same(s.clean, s.draft);

export function initEditor(row: SetTransition): EditorState {
  const p = paramsOf(row);
  return { row, clean: p, draft: p, auto: row.preset === "auto" ? p : null };
}

const clampBars = (bars: number) => Math.min(BARS_MAX, Math.max(BARS_MIN, Math.round(bars)));
/** A loop may not outlast the window (4 beats per bar; the backend rejects it): shrink it to the longest that fits. */
function fitLoop(p: TransitionParams): TransitionParams {
  if (p.loop_beats == null || p.loop_beats <= 4 * p.bars) return p;
  const fits = LOOP_BEATS.filter(b => b <= 4 * p.bars);
  return { ...p, loop_beats: (fits[fits.length - 1] ?? null) as LoopBeats | null };
}
const withDraft = (s: EditorState, draft: TransitionParams): EditorState => (same(draft, s.draft) ? s : { ...s, draft });
/** Under Auto only the anchors are the user's: the server re-resolves bars, curves, loop and tempo match on every read.
 *  A length or tempo-match edit therefore leaves Auto for the preset its curves match (the resolver's choice;
 *  «Προσαρμογή» if they match none), so the save keeps it. */
const leaveAuto = (s: EditorState, next: TransitionParams): TransitionParams =>
  s.draft.preset === "auto" && (next.bars !== s.draft.bars || next.tempo_match !== s.draft.tempo_match)
    ? { ...next, preset: presetFor(next) }
    : next;

export function editorReducer(s: EditorState, a: EditorAction): EditorState {
  switch (a.type) {
    case "load":
      return initEditor(a.row);
    case "saved": {
      const next = initEditor(a.row);
      return same(s.draft, a.sent) ? next : { ...next, draft: s.draft };
    }
    case "reset":
      return initEditor({ ...a.row, out_anchor_s: null, in_anchor_s: null });
    case "preset": {
      if (a.preset === s.draft.preset || a.preset === "custom") return s;
      if (a.preset === "auto") {
        // A saved non-Auto row does not know what Auto resolves to: «Επαναφορά σε Αυτόματο» loads it from the server.
        if (!s.auto) return s;
        // A frozen intro belongs to its longer window. Let Auto place it again from the preference.
        if (s.clean.bars !== s.auto.bars) return withDraft(s, { ...s.auto, out_anchor_s: null, in_anchor_s: null });
        return withDraft(s, { ...s.auto, out_anchor_s: s.draft.out_anchor_s, in_anchor_s: s.draft.in_anchor_s });
      }
      return withDraft(s, applyPreset(a.preset, s.draft));
    }
    case "params": {
      const next = fitLoop({ ...s.draft, ...a.patch });
      return withDraft(s, { ...next, preset: presetFor(next) });
    }
    case "bars":
      if (s.draft.preset === "none") return s;
      return withDraft(s, leaveAuto(s, fitLoop({ ...s.draft, bars: clampBars(a.bars) })));
    case "window":
      return withDraft(s, leaveAuto(s, fitLoop({
        ...s.draft, bars: s.draft.preset === "none" ? 0 : clampBars(a.bars),
        out_anchor_s: a.outStartS, in_anchor_s: a.inStartS ?? s.draft.in_anchor_s,
      })));
    case "tempoMatch":
      return withDraft(s, leaveAuto(s, { ...s.draft, tempo_match: a.on }));
    case "setAnchors": {
      if (s.draft.out_anchor_s != null && s.draft.in_anchor_s != null) return s;
      const fill = (p: TransitionParams): TransitionParams =>
        ({ ...p, out_anchor_s: p.out_anchor_s ?? a.outStartS, in_anchor_s: p.in_anchor_s ?? a.inStartS, bars: a.bars ?? p.bars });
      return { ...s, clean: fill(s.clean), draft: fill(s.draft) };
    }
  }
}

/** Freeze a visible intro for the request even when the edit only touched curves or tempo. */
export function savePayload(s: EditorState, intro?: { outStartS: number; inStartS: number; bars: number }):
  TransitionParams & { from_track_id: number; to_track_id: number } {
  const draft = intro ? editorReducer(s, { type: "setAnchors", ...intro }).draft : s.draft;
  const preset = draft.preset === "auto" && draft.bars !== s.auto?.bars ? presetFor(draft) : draft.preset;
  return { ...paramsOf(draft), preset, from_track_id: s.row.from_track_id, to_track_id: s.row.to_track_id };
}

/** The row the preview plays: the unsaved draft for the same pair. */
export const draftTransition = (s: EditorState): SetTransition => ({ ...s.row, ...paramsOf(s.draft) });

/** Which Set Builder modal is open: the form dialog (a new set) or the transition editor, never both. A pair note has no
 *  dialog: it is edited on the pair's row. */
export function setBuilderModal(dialog: { kind: "new" | "transition" } | null): "form" | "transition" | null {
  if (!dialog) return null;
  return dialog.kind === "transition" ? "transition" : "form";
}
