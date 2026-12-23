// The transition editor's state (pure): the row as loaded or saved, the clean baseline, the draft being edited, and
// Auto's resolved parameters when the row is an Auto row. <TransitionEditorDialog/> drives it with `useReducer`.
import { barSeconds, timeAfterBars, type BeatGrid } from "../beatGrid";
import { lineError, normalisePoints, samePoints } from "./curvePoints";
import type { WindowState } from "./dualWaveform";
import { tempoMatchRate } from "./planner";
import { applyPreset, presetFor, recipeMotion } from "./presets";
import { recipeOf } from "./recipePlacement";
import { swapBar } from "./structurePlacement";
import { BARS_MAX, BARS_MIN, LOOP_BEATS, type CurveLine, type CurvePointKey, type LoopBeats, type Preset, type SetTransition, type TransitionParams } from "./types";

export interface EditorState {
  row: SetTransition;
  /** The baseline the draft is compared with: the row's parameters plus anchors filled in at open. */
  clean: TransitionParams;
  draft: TransitionParams;
  /** What «Αυτόματο» means for this pair (the resolver's choice, at the length the planner fitted once its window is
   *  frozen); null when the row is not an Auto row. */
  auto: TransitionParams | null;
}

export type EditorAction =
  | { type: "load"; row: SetTransition }
  /** «Επαναφορά σε Αυτόματο»: the server's Auto row after the delete; anchors are re-resolved. */
  | { type: "reset"; row: SetTransition }
  /** The server's row after a save; `sent` is the draft used for the request, so edits made during the save stay. */
  | { type: "saved"; row: SetTransition; sent: TransitionParams }
  /** `outBpm` sets a recipe's length; `place` is the window it was found (the draft then holds real anchors and bars). */
  | { type: "preset"; preset: Preset; outBpm?: number | null; place?: { outStartS: number; inStartS: number; bars: number } | null }
  /** A curve or loop change from the parameter rows; the preset follows (`presetFor`). */
  | { type: "params"; patch: Partial<Omit<TransitionParams, "curve_points">> }
  | { type: "curvePoints"; family: CurvePointKey; side: "out" | "in"; line: CurveLine; foldKey?: string }
  | { type: "bars"; bars: number }
  | { type: "window"; outStartS: number; bars: number; inStartS?: number }
  | { type: "tempoMatch"; on: boolean }
  /** The planner's anchors and length, filled in as part of the baseline when that holds the same type. */
  | { type: "setAnchors"; outStartS: number; inStartS: number; bars?: number };

const KEYS = ["preset", "bars", "volume_curve", "eq_curve", "filter_curve", "loop_beats", "out_anchor_s", "in_anchor_s", "tempo_match"] as const;

const baseParamsOf = (t: TransitionParams): Omit<TransitionParams, "curve_points"> =>
  Object.fromEntries(KEYS.map(k => [k, t[k]])) as unknown as Omit<TransitionParams, "curve_points">;
export const paramsOf = (t: TransitionParams): TransitionParams => ({ ...baseParamsOf(t), curve_points: t.curve_points ?? null });

const same = (a: TransitionParams, b: TransitionParams) =>
  KEYS.every(k => a[k] === b[k]) && samePoints(a.curve_points, b.curve_points);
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
/** Under Auto only the anchors are the user's. A length or tempo-match edit leaves Auto for the preset its curves match
 *  (the resolver's choice; «Προσαρμογή» if they match none). */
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
        // An Auto row goes back to the window it opened with: the draft's own may be another type's place.
        return s.auto ? withDraft(s, s.clean) : s;
      }
      // «Έξοδος με echo» turned the tempo match off for itself; the next type mixes in time again.
      const from = s.draft.preset === "echo_tail" ? { ...s.draft, tempo_match: true } : s.draft;
      const next = applyPreset(a.preset, from, a.outBpm);
      return withDraft(s, a.place ? { ...next, out_anchor_s: a.place.outStartS, in_anchor_s: a.place.inStartS, bars: a.place.bars } : next);
    }
    case "params": {
      const points = s.draft.curve_points;
      const curve_points = points ? normalisePoints({
        ...points,
        ...(a.patch.volume_curve !== undefined && { volume: undefined }),
        ...(a.patch.eq_curve !== undefined && { eq_lo: undefined }),
        ...(a.patch.filter_curve !== undefined && { filter: undefined }),
      }) : null;
      const next = fitLoop({ ...s.draft, ...a.patch, curve_points });
      return withDraft(s, { ...next, preset: presetFor(next) });
    }
    case "curvePoints": {
      if (s.draft.bars === 0 || lineError(a.line, a.family, a.side)) return s;
      const points = s.draft.curve_points;
      const curve_points = { ...points, [a.family]: { ...points?.[a.family], [a.side]: a.line } };
      return withDraft(s, { ...s.draft, preset: "custom", curve_points });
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
        fitLoop({ ...p, out_anchor_s: p.out_anchor_s ?? a.outStartS, in_anchor_s: p.in_anchor_s ?? a.inStartS, bars: a.bars ?? p.bars });
      // Another type's window is not the baseline's: that one stays without anchors and finds its own again.
      const draft = fill(s.draft);
      // The fitted length is Auto's own, not an edit: the window can then move and still be saved as «Αυτόματο».
      const auto = s.auto && s.draft.preset === "auto" ? { ...s.auto, bars: draft.bars } : s.auto;
      return { ...s, clean: s.clean.preset === s.draft.preset ? fill(s.clean) : s.clean, draft, auto };
    }
  }
}

/**
 * The window `first` at `bars` bars, for a draft that moves as a recipe does: its bars before the change go by whole phrases
 * (48 bars: 32, 47 bars: 24), so both starts move with them and the change keeps its line in both tracks. Null for the older
 * types, which keep their starts, and for a bass line drawn by hand, which stretches with the window. It can pass a track's
 * end: `snapWindow` brings that side back, and the next bass still comes in on the change, or is held until it.
 */
export function resizeWindow(p: TransitionParams, first: WindowState, bars: number, outGrid: BeatGrid, inGrid: BeatGrid): WindowState | null {
  if (!recipeMotion(p) || p.curve_points?.eq_lo) return null;
  const lead = (n: number) => swapBar(p.eq_curve, "none", n, p.volume_curve), next = { ...first, bars: clampBars(bars) };
  if (lead(next.bars) === lead(first.bars)) return next;
  const rateAt = (outS: number, inS: number) => (p.tempo_match ? tempoMatchRate(240 / barSeconds(outGrid, outS), 1, 240 / barSeconds(inGrid, inS)) : null) ?? 1;
  const lineS = timeAfterBars(outGrid, first.outStartS, lead(first.bars));
  const heardS = first.inStartS + (lineS - first.outStartS) * rateAt(first.outStartS, first.inStartS);
  next.outStartS = timeAfterBars(outGrid, lineS, -lead(next.bars));
  // The planner reads the rate at the start itself: settle on that one, as `recipeWindow` does.
  for (let i = 0; i < 3; i++) next.inStartS = heardS - (lineS - next.outStartS) * rateAt(next.outStartS, next.inStartS);
  return next;
}

// ---- undo and redo --------------------------------------------------------------------------------------------
/** The editor's state with the drafts before and after it. Undo and redo move the draft only: the saved row and the
 *  clean baseline stay, so undoing past a save leaves an unsaved change, as it should. */
export interface EditorHistory {
  state: EditorState;
  past: TransitionParams[];
  future: TransitionParams[];
  /** The last edit, to fold a run of the same kind (a scrubbed length, held arrow keys) into one step. */
  last: { type: EditorAction["type"]; at: number; foldKey?: string } | null;
  /** The window before the length edits in a row that led here. `resizeWindow` counts each from it, so a length tried and
   *  taken back is the same window, also where a track had no room for one in between. */
  lengthFrom: WindowState | null;
}
/** `at` is the event's time in ms (from the caller: the reducer stays pure). */
export type HistoryAction = ((EditorAction | { type: "undo" } | { type: "redo" }) & { at?: number });
export const HISTORY_MAX = 50;
export const HISTORY_FOLD_MS = 500;
const EDITS: ReadonlySet<EditorAction["type"]> = new Set(["preset", "params", "bars", "window", "tempoMatch", "curvePoints"]);

export const initHistory = (row: SetTransition): EditorHistory => ({ state: initEditor(row), past: [], future: [], last: null, lengthFrom: null });
export const canUndo = (h: EditorHistory) => h.past.length > 0;
export const canRedo = (h: EditorHistory) => h.future.length > 0;

export function historyReducer(h: EditorHistory, a: HistoryAction): EditorHistory {
  if (a.type === "undo") {
    const draft = h.past[h.past.length - 1];
    if (!draft) return h;
    return { state: { ...h.state, draft }, past: h.past.slice(0, -1), future: [h.state.draft, ...h.future], last: null, lengthFrom: null };
  }
  if (a.type === "redo") {
    const [draft, ...future] = h.future;
    if (!draft) return h;
    return { state: { ...h.state, draft }, past: [...h.past, h.state.draft], future, last: null, lengthFrom: null };
  }
  const state = editorReducer(h.state, a);
  if (state === h.state) return h;
  // Another row, or the server's Auto row: nothing before it can be gone back to.
  if (a.type === "reset") return { state, past: [], future: [], last: null, lengthFrom: null };
  if (a.type === "load") {
    // The dialog reloads a clean row whenever its prop changes, and that happens right after a save, when the list
    // re-reads the pair. That echo of our own save keeps the steps; another pair or other values start over.
    const r = h.state.row;
    const echo = a.row.set_id === r.set_id && a.row.from_track_id === r.from_track_id && a.row.to_track_id === r.to_track_id
      && same(paramsOf(a.row), h.state.draft);
    return echo ? { ...h, state, last: null } : { state, past: [], future: [], last: null, lengthFrom: null };
  }
  if (a.type === "saved") return { ...h, state, last: null };
  if (a.type === "setAnchors") {
    // The baseline gained its anchors: the earlier drafts of the same type gain the same ones, or undoing to them would read as a change.
    const fill = (draft: TransitionParams) => draft.preset === h.state.draft.preset ? editorReducer({ ...h.state, clean: draft, draft }, a).draft : draft;
    return { ...h, state, past: h.past.map(fill), future: h.future.map(fill) };
  }
  if (!EDITS.has(a.type)) return { ...h, state };
  const at = a.at ?? 0, was = h.state.draft;
  const before = was.out_anchor_s == null || was.in_anchor_s == null ? null : { outStartS: was.out_anchor_s, bars: was.bars, inStartS: was.in_anchor_s };
  const foldKey = a.type === "curvePoints" ? a.foldKey : undefined;
  const folded = h.last != null && h.last.type === a.type && at - h.last.at < HISTORY_FOLD_MS && h.past.length > 0
    && (a.type !== "curvePoints" || (foldKey !== undefined && foldKey === h.last.foldKey));
  return {
    state,
    past: folded ? h.past : [...h.past, h.state.draft].slice(-HISTORY_MAX),
    future: [],
    last: { type: a.type, at, ...(foldKey !== undefined && { foldKey }) },
    lengthFrom: a.type === "window" && state.draft.bars !== was.bars ? h.lengthFrom ?? before : null,
  };
}

/** Whether the draft stands on a recipe's place, which a simple type does not keep: the last named type says so, since
 *  «Προσαρμογή» and «Χωρίς μετάβαση» keep the window they found. A row opened as one of them has only its curves to tell. */
export function onRecipePlace(h: EditorHistory): boolean {
  const drafts = [h.state.draft, ...[...h.past].reverse()].filter(d => d.preset !== "none");
  const named = drafts.find(d => d.preset !== "custom");
  return named ? recipeOf(named) != null : !drafts.length || recipeMotion(drafts[0]);
}

/** Freeze the window on screen for the request even when the edit only touched curves or tempo. */
export function savePayload(s: EditorState, window?: { outStartS: number; inStartS: number; bars: number }):
  TransitionParams & { from_track_id: number; to_track_id: number } {
  const { draft, auto } = window ? editorReducer(s, { type: "setAnchors", ...window }) : s;
  const preset = draft.preset === "auto" && draft.bars !== auto?.bars ? presetFor(draft) : draft.preset;
  const curve_points = normalisePoints(draft.curve_points);
  return { ...baseParamsOf(draft), ...(curve_points && { curve_points }), preset, from_track_id: s.row.from_track_id, to_track_id: s.row.to_track_id };
}

/** The row the preview plays: the unsaved draft for the same pair. */
export const draftTransition = (s: EditorState): SetTransition => ({ ...s.row, ...paramsOf(s.draft) });

/** Which Set Builder modal is open: the form dialog (a new set) or the transition editor, never both. A pair note has no
 *  dialog: it is edited on the pair's row. */
export function setBuilderModal(dialog: { kind: "new" | "transition" } | null): "form" | "transition" | null {
  if (!dialog) return null;
  return dialog.kind === "transition" ? "transition" : "form";
}
