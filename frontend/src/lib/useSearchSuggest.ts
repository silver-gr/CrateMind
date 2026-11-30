// The search suggestions' two hooks: the list's state on an existing text field (focus never leaves the field), and
// the artist names it is built from. Matching, the key table and the pick rewrite are pure, in searchSuggest.ts.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { api } from "./api";
import { artistEntries, comboboxAttrs, optionId, suggestKey, type ArtistEntry, type Suggestion } from "./searchSuggest";

interface ListState { open: boolean; options: readonly Suggestion[]; active: number; byPointer: boolean }
const CLOSED: ListState = { open: false, options: [], active: -1, byPointer: false };

export interface SearchSuggestOptions {
  /** The list for the field's text and caret; called on every input event, so it must only scan what is in memory. */
  compute(value: string, caret: number): readonly Suggestion[];
  /** Applies a pick; may return where the caret goes once the field shows the new text. */
  onPick(pick: Suggestion): number | void;
  onFocus?(): void;
}

export function useSearchSuggest(options: SearchSuggestOptions) {
  const latest = useRef(options);
  latest.current = options;
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<ListState>(CLOSED);
  // Two keys can arrive between renders: the handlers read and write the state through this ref.
  const stateRef = useRef(state);
  const set = useCallback((next: ListState) => { stateRef.current = next; setState(next); }, []);
  const pendingCaret = useRef<number | null>(null);

  // True from an input event until the list is dismissed (a key, a blur, a pick): only then may `refresh` show it.
  const typing = useRef(false);

  const close = useCallback(() => { typing.current = false; if (stateRef.current.open) set(CLOSED); }, [set]);

  const pick = useCallback((index: number) => {
    const option = stateRef.current.options[index];
    typing.current = false;
    set(CLOSED);
    if (!option) return;
    const caret = latest.current.onPick(option);
    if (typeof caret === "number") pendingCaret.current = caret;
  }, [set]);

  // After the render that shows the picked text: the caret goes right after what was inserted.
  useLayoutEffect(() => {
    const caret = pendingCaret.current;
    if (caret === null) return;
    pendingCaret.current = null;
    const field = inputRef.current;
    if (field && document.activeElement === field) field.setSelectionRange(caret, caret);
  });

  // A row chosen with the arrows is brought into view; one under the pointer is in view already.
  useEffect(() => {
    if (!state.open || state.active < 0 || state.byPointer) return;
    document.getElementById(optionId(listId, state.active))?.scrollIntoView({ block: "nearest" });
  }, [state.open, state.active, state.byPointer, listId]);

  const show = useCallback((field: HTMLInputElement, keepRow: boolean) => {
    const caret = field.selectionStart ?? field.value.length;
    if (field.selectionEnd !== null && field.selectionEnd !== caret) { close(); return; }
    typing.current = true;
    const found = latest.current.compute(field.value, caret);
    const now = stateRef.current;
    // Typing always drops the highlight. A refresh keeps it when the same list comes back.
    const same = keepRow && now.open && found.length === now.options.length && found.every((o, i) => JSON.stringify(o) === JSON.stringify(now.options[i]));
    if (same) return;
    if (found.length) set({ open: true, options: found, active: -1, byPointer: false });
    else if (now.open) set(CLOSED);
  }, [close, set]);

  const onInput = useCallback((e: ChangeEvent<HTMLInputElement>) => show(e.target, false), [show]);

  /** The source changed (the artist names arrived): the list for what was just typed is built again. It never opens
   *  a list the user did not type for or has dismissed. */
  const refresh = useCallback(() => {
    const field = inputRef.current;
    if (typing.current && field && document.activeElement === field) show(field, true);
  }, [show]);

  /** True when the key belonged to the list (the page's own handler must then leave it alone). */
  const onKeyDown = useCallback((e: KeyboardEvent<HTMLInputElement>): boolean => {
    const now = stateRef.current;
    const step = suggestKey(
      { open: now.open, active: now.active, count: now.options.length },
      { key: e.key, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey, composing: e.nativeEvent.isComposing || e.keyCode === 229 },
    );
    if (step.prevent) e.preventDefault();
    if (step.stop) e.stopPropagation();
    if (step.pick !== null) pick(step.pick);
    else if (!step.open) close();
    else if (step.active !== now.active) set({ ...now, active: step.active, byPointer: false });
    return step.prevent;
  }, [close, pick, set]);

  const setActive = useCallback((index: number) => {
    const now = stateRef.current;
    if (now.open && now.active !== index) set({ ...now, active: index, byPointer: true });
  }, [set]);

  const leave = useCallback(() => {
    const now = stateRef.current;
    if (now.open && now.byPointer && now.active >= 0) set({ ...now, active: -1, byPointer: false });
  }, [set]);

  const inputProps = {
    ...comboboxAttrs(state.open, listId, state.active),
    onFocus: () => latest.current.onFocus?.(),
    onBlur: close,
    onMouseDown: close,
  };

  return { open: state.open, options: state.options, active: state.active, listId, inputRef, inputProps, onInput, onKeyDown, setActive, leave, pick, close, refresh };
}

export type SearchSuggest = ReturnType<typeof useSearchSuggest>;

// The last answer of GET /artists/names, kept while the app runs: a later focus starts with it while its own read runs.
let keptNames: ArtistEntry[] | null = null;

/** The artist names of the suggestions: one light read each time the field takes the focus (never per keystroke),
 *  so a names switch, a list refresh or a scan made while the page stayed open shows on the next focus. */
export function useArtistNames(): { entries: ArtistEntry[] | null; request(): void } {
  const [entries, setEntries] = useState<ArtistEntry[] | null>(keptNames);
  const asking = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const request = useCallback(() => {
    if (asking.current) return;
    asking.current = true;
    api.artistNames().then(rows => {
      keptNames = artistEntries(rows);
      if (mounted.current) setEntries(keptNames);
    }).catch(() => {
      // No toast: without the names the list simply offers no artists, or keeps the last ones.
    }).finally(() => { asking.current = false; });
  }, []);
  return { entries, request };
}
