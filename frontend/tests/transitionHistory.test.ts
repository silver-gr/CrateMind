import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  canRedo, canUndo, HISTORY_FOLD_MS, HISTORY_MAX, historyReducer, initHistory, isDirty, onRecipePlace, type EditorHistory, type HistoryAction,
} from "../src/lib/transitions/editorState";
import { HAND_RECIPES, PRESETS } from "../src/lib/transitions/presets";
import type { SetTransition } from "../src/lib/transitions/types";

const row = (over: Partial<SetTransition> = {}): SetTransition => ({
  id: 3, set_id: 7, from_track_id: 11, to_track_id: 12, persisted: true,
  preset: "melt", resolved_preset: null, reasons: [], updated_at: "2026-11-05T20:00:00",
  ...PRESETS.melt, out_anchor_s: 180, in_anchor_s: 8, tempo_match: true,
  ...over,
});
const run = (h: EditorHistory, ...actions: HistoryAction[]) => actions.reduce(historyReducer, h);

describe("the transition editor's undo and redo", () => {
  test("an edit can be undone and done again; the saved row and the baseline do not move", () => {
    const start = initHistory(row());
    expect(canUndo(start)).toBe(false);
    const edited = run(start, { type: "preset", preset: "blend", at: 0 }, { type: "window", outStartS: 200, bars: 8, at: 1000 });
    expect(edited.state.draft.preset).toBe("blend");
    expect(edited.state.draft.out_anchor_s).toBe(200);
    const one = run(edited, { type: "undo" });
    expect(one.state.draft.preset).toBe("blend");
    expect(one.state.draft.out_anchor_s).toBe(180);
    const two = run(one, { type: "undo" });
    expect(two.state.draft).toEqual(start.state.draft);
    expect(isDirty(two.state)).toBe(false);
    expect(two.state.row).toBe(start.state.row);
    expect(canUndo(two)).toBe(false);
    expect(run(two, { type: "undo" })).toBe(two);
    const again = run(two, { type: "redo" }, { type: "redo" });
    expect(again.state.draft).toEqual(edited.state.draft);
    expect(canRedo(again)).toBe(false);
    expect(run(again, { type: "redo" })).toBe(again);
  });

  test("a run of the same edit is one step; a pause or another kind of edit starts a new one", () => {
    const start = initHistory(row());
    const scrub = run(start,
      { type: "bars", bars: 9, at: 0 }, { type: "bars", bars: 10, at: 100 }, { type: "bars", bars: 12, at: 100 + HISTORY_FOLD_MS - 1 });
    expect(scrub.past).toHaveLength(1);
    expect(run(scrub, { type: "undo" }).state.draft.bars).toBe(start.state.draft.bars);
    const paused = run(scrub, { type: "bars", bars: 16, at: 5000 });
    expect(paused.past).toHaveLength(2);
    expect(run(paused, { type: "undo" }).state.draft.bars).toBe(12);
    const other = run(scrub, { type: "tempoMatch", on: false, at: 150 });
    expect(other.past).toHaveLength(2);
    // After an undo the next edit of the same kind is a step of its own, however soon it comes.
    const afterUndo = run(scrub, { type: "undo" }, { type: "bars", bars: 20, at: 160 });
    expect(afterUndo.past).toHaveLength(1);
    expect(run(afterUndo, { type: "undo" }).state.draft.bars).toBe(start.state.draft.bars);
  });

  test("a new edit drops what could be redone; an edit that changes nothing is no step", () => {
    const start = initHistory(row());
    const h = run(start, { type: "bars", bars: 12, at: 0 }, { type: "undo" });
    expect(canRedo(h)).toBe(true);
    expect(canRedo(run(h, { type: "tempoMatch", on: false, at: 9000 }))).toBe(false);
    expect(run(start, { type: "preset", preset: "melt", at: 0 })).toBe(start);
  });

  test("two fast pointer commits are separate steps and undo returns to the clean draft", () => {
    const start = initHistory(row());
    const first = { type: "curvePoints", family: "volume", side: "out", line: [[0, 1], [0.5, 0.7], [1, 0]], at: 10 } as const;
    const second = { ...first, line: [[0, 1], [0.5, 0.3], [1, 0]], at: 100 } as const;
    const edited = run(start, first, second);
    expect(edited.state.draft.preset).toBe("custom");
    expect(isDirty(edited.state)).toBe(true);
    expect(edited.past).toHaveLength(2);
    const once = run(edited, { type: "undo" });
    expect(once.state.draft.curve_points?.volume?.out).toEqual(first.line);
    const twice = run(once, { type: "undo" });
    expect(isDirty(twice.state)).toBe(false);
    expect(twice.state.draft.curve_points).toBeNull();
    expect(run(twice, { type: "redo" }, { type: "redo" }).state.draft).toEqual(edited.state.draft);
  });

  test("point nudges fold only within the time window and with the same fold key", () => {
    const start = initHistory(row());
    const first = { type: "curvePoints", family: "volume", side: "in", line: [[0, 0], [0.5, 0.4], [1, 1]], foldKey: "volume:in:1", at: 10 } as const;
    const second = { ...first, line: [[0, 0], [0.5, 0.5], [1, 1]], at: 100 } as const;
    const folded = run(start, first, second);
    expect(folded.past).toHaveLength(1);
    expect(isDirty(run(folded, { type: "undo" }).state)).toBe(false);
    expect(run(start, first, { ...second, foldKey: "volume:in:0" }).past).toHaveLength(2);
    expect(run(start, first, { ...second, foldKey: undefined }).past).toHaveLength(2);
    expect(run(start, first, { ...second, at: first.at + HISTORY_FOLD_MS }).past).toHaveLength(2);
  });

  test("the history is bounded, and another row or the server's Auto row empties it", () => {
    let h = initHistory(row());
    for (let i = 0; i < HISTORY_MAX + 20; i++) h = historyReducer(h, { type: "tempoMatch", on: i % 2 === 1, at: i * 10_000 });
    expect(h.past).toHaveLength(HISTORY_MAX);
    expect(canUndo(run(h, { type: "load", row: row({ id: 4, to_track_id: 13 }) }))).toBe(false);
    expect(canUndo(run(h, { type: "reset", row: row({ preset: "auto", persisted: false }) }))).toBe(false);
  });

  test("a save keeps the steps: undoing past it leaves an unsaved change", () => {
    const edited = run(initHistory(row()), { type: "bars", bars: 12, at: 0 });
    const sent = edited.state.draft;
    const saved = run(edited, { type: "saved", row: row({ bars: 12 }), sent });
    expect(isDirty(saved.state)).toBe(false);
    expect(canUndo(saved)).toBe(true);
    const back = run(saved, { type: "undo" });
    expect(back.state.draft.bars).toBe(PRESETS.melt.bars);
    expect(isDirty(back.state)).toBe(true);
  });

  test("the reload that follows a save keeps the steps; another pair or other values clear them", () => {
    const edited = run(initHistory(row()), { type: "bars", bars: 12, at: 0 });
    const saved = run(edited, { type: "saved", row: row({ bars: 12 }), sent: edited.state.draft });
    // The list re-reads the pair after the save and the dialog loads the same row again.
    const echoed = run(saved, { type: "load", row: row({ bars: 12, updated_at: "2026-12-14T17:00:00" }) });
    expect(canUndo(echoed)).toBe(true);
    expect(run(echoed, { type: "undo" }).state.draft.bars).toBe(PRESETS.melt.bars);
    expect(canUndo(run(saved, { type: "load", row: row({ bars: 12, to_track_id: 99 }) }))).toBe(false);
    expect(canUndo(run(saved, { type: "load", row: row({ bars: 16 }) }))).toBe(false);
  });

  test("anchors frozen into the baseline reach the earlier drafts of the same type only; undoing to the start reads as clean", () => {
    const auto = row({ id: null, persisted: false, preset: "auto", resolved_preset: "melt", out_anchor_s: null, in_anchor_s: null });
    // Edited first, frozen after: the window belongs to «Προσαρμογή», so Auto keeps finding its own.
    const h = run(initHistory(auto),
      { type: "params", patch: { volume_curve: "linear" }, at: 0 },
      { type: "params", patch: { volume_curve: "fade_fast" }, at: 1000 },
      { type: "setAnchors", outStartS: 150, inStartS: 4, at: 2000 },
      { type: "window", outStartS: 160, bars: 8, at: 2001 });
    expect(h.past.map(d => [d.preset, d.out_anchor_s, d.in_anchor_s])).toEqual([["auto", null, null], ["custom", 150, 4], ["custom", 150, 4]]);
    const start = run(h, { type: "undo" }, { type: "undo" }, { type: "undo" });
    expect(start.state.draft).toEqual(initHistory(auto).state.draft);
    expect(isDirty(start.state)).toBe(false);
    // Frozen under Auto, the baseline and the drafts before a later edit hold the same window.
    const frozen = run(initHistory(auto), { type: "setAnchors", outStartS: 150, inStartS: 4, bars: 8, at: 0 }, { type: "window", outStartS: 160, bars: 8, at: 1 }, { type: "undo" });
    expect(frozen.state.draft).toMatchObject({ preset: "auto", out_anchor_s: 150, in_anchor_s: 4 });
    expect(isDirty(frozen.state)).toBe(false);
  });

  test("picking a recipe is one step: undo brings the window from before it, redo the recipe's", () => {
    const auto = row({ id: null, persisted: false, preset: "auto", resolved_preset: "bass_swap", ...PRESETS.bass_swap, bars: 48, out_anchor_s: null, in_anchor_s: null });
    const place = { outStartS: 300, inStartS: 12, bars: 32 };
    const h = run(initHistory(auto), { type: "setAnchors", outStartS: 250, inStartS: 0, bars: 24, at: 0 }, { type: "preset", preset: "journey", outBpm: 138, place, at: 0 });
    expect(h.past).toHaveLength(1);
    expect(h.state.draft).toMatchObject({ preset: "journey", bars: 32, out_anchor_s: 300, in_anchor_s: 12 });
    const back = run(h, { type: "undo" });
    expect(back.state.draft).toMatchObject({ preset: "auto", bars: 24, out_anchor_s: 250, in_anchor_s: 0 });
    expect(isDirty(back.state)).toBe(false);
    expect(run(back, { type: "redo" }).state.draft).toEqual(h.state.draft);
  });

  test("length edits in a row are counted from the window before the first; anything else in between starts over", () => {
    const start = initHistory(row());
    const moved = { type: "window", outStartS: 200, bars: 12, inStartS: 9 } as const;
    const first = { outStartS: 180, bars: PRESETS.melt.bars, inStartS: 8 };
    const one = run(start, { ...moved, at: 0 });
    expect(start.lengthFrom).toBeNull();
    expect(one.lengthFrom).toEqual(first);
    const two = run(one, { ...moved, bars: 13, at: 5000 });
    expect(two.lengthFrom).toEqual(first);
    // The save and the list's echo of it are no edit.
    const saved = run(two, { type: "saved", row: row({ out_anchor_s: 200, in_anchor_s: 9, bars: 13 }), sent: two.state.draft });
    expect(saved.lengthFrom).toEqual(first);
    for (const other of [{ ...moved, bars: 13, outStartS: 210 }, { type: "params", patch: { loop_beats: 2 } }, { type: "preset", preset: "blend" }, { type: "undo" }, { type: "load", row: row({ to_track_id: 99 }) }] as HistoryAction[]) {
      expect([other.type, run(two, other).lengthFrom]).toEqual([other.type, null]);
    }
    expect(run(two, { type: "undo" }, { type: "redo" }).lengthFrom).toBeNull();
  });

  test("a draft stands on a recipe's place until another type brings its own, also as «Προσαρμογή» or «Χωρίς μετάβαση»", () => {
    const recipe = run(initHistory(row()), { type: "preset", preset: "journey", at: 0, place: { outStartS: 150, inStartS: 0, bars: 32 } });
    const knob = { type: "params", patch: { volume_curve: "linear", eq_curve: "none" }, at: 1000 } as const;
    const none = { type: "preset", preset: "none", at: 2000 } as const, fade = { type: "preset", preset: "fade", at: 3000 } as const;
    expect([recipe, run(recipe, knob), run(recipe, none), run(recipe, knob, none)].map(onRecipePlace)).toEqual([true, true, true, true]);
    expect([initHistory(row()), run(initHistory(row()), knob), run(initHistory(row()), none), run(recipe, fade), run(recipe, fade, knob)].map(onRecipePlace)).toEqual([false, false, false, false, false]);
    // A row opened as «Προσαρμογή» has only its curves to tell, and one opened as «Χωρίς μετάβαση» shows no window to keep.
    const opened = (over: Partial<SetTransition>) => onRecipePlace(initHistory(row(over)));
    expect(opened({ ...HAND_RECIPES.journey, filter_curve: "none", preset: "custom" })).toBe(true);
    expect(opened({ preset: "custom", volume_curve: "linear" })).toBe(false);
    expect(opened({ ...PRESETS.none, preset: "none" })).toBe(true);
    // Auto plays what it was resolved to.
    expect([opened({ preset: "auto", ...PRESETS.bass_swap }), opened({ preset: "auto", ...PRESETS.blend })]).toEqual([true, false]);
  });

  test("the dialog routes every edit through the history and leaves text fields their own undo", () => {
    const dialog = readFileSync(new URL("../src/components/transitions/TransitionEditorDialog.tsx", import.meta.url), "utf8");
    expect(dialog).toContain("useReducer(historyReducer, transition, initHistory)");
    expect(dialog).not.toMatch(/useReducer\(editorReducer/);
    expect(dialog).toContain('e.target.matches("input, textarea")');
    expect(dialog).toContain("aria-label={EDITOR_COPY.undo}");
    expect(dialog).toContain("aria-label={EDITOR_COPY.redo}");
  });
});
