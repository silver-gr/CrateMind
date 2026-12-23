/** The list's current row, the open one, the selection, and where the list stands. One cursor for keys, mouse and controller. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { focusBrowseList, getFocusedBrowseId, useBrowseList } from "../../lib/browseTarget";
import { stepVisible } from "../../lib/libraryGrouping";
import { setOpenTrack } from "../../lib/openTrack";
import { clickSelect } from "../../lib/selection";
import { isMacPlatform } from "../../lib/settingsWindow";
import type { Track } from "../../lib/types";
import type { ListAddress } from "../address";
import { LIST, paneChanged, registerPane, type PaneKeys } from "../keys";
import { addToSet } from "../set/OneSet";
import type { Listen } from "./listen";
import type { ListRows } from "./useListRows";

/** Where the rows go, once per object: to a `top`; so that the current row stands at the height `y` of the screen; else only as far as
 *  it takes to see it. */
export interface Scroll { top?: number; y?: number }

interface State {
  /** `index` is where the track stood last: with the track gone, J and K go on from there. */
  id: number | null; index: number;
  open: boolean; selected: ReadonlySet<number>; anchor: number | null;
  scroll: Scroll | null;
}

export interface Cursor extends Pick<State, "open" | "selected" | "scroll"> {
  /** Null when its track left the rows: nothing is rated or loaded then, never a neighbour. */
  current: Track | null;
  /** What the keys do on this list. The same object for good, and it reads what is true at the moment. */
  keys: PaneKeys;
  /** A press on a row that stands at the height `y`: selects, or makes it current, and the current one opens or closes. */
  press(e: MouseEvent, track: Track, y: number): void;
  /** Whether both presses of a double one were on this row: the first may have moved the rows. */
  twice(track: Track): boolean;
  /** Current without a step: a press inside the row, a right click, a link. */
  go(track: Track, how?: { open?: boolean; scroll?: Scroll }): void;
  /** For the box round the rows. No wheel: scrolling must not change which track a key rates. */
  bind: { onPointerDownCapture(): void; "data-browse-focused"?: boolean };
}

const NONE: ReadonlySet<number> = new Set();
const START: State = { id: null, index: 0, open: false, selected: NONE, anchor: null, scroll: null };

/** Where each list was left, for this session. */
const places = new Map<string, { id: number | null; index: number; top: number }>();
export const forgetPlaces = (): void => places.clear();

const indexIn = (view: readonly Track[], { id, index }: State): number =>
  id === null ? -1 : view[index]?.id === id ? index : view.findIndex(track => track.id === id);

/** `top`: where the rows stand, as the last scroll said it. `element`: the scroller. */
export function useCursor(rows: ListRows, a: ListAddress, listen: Listen, top: RefObject<number>, element: () => HTMLElement | null): Cursor {
  const [state, setState] = useState(START);
  // Keys and the controller may come faster than the page draws: they read and write here.
  const now = useRef(state);
  const live = useRef({ rows, listen, element });
  live.current = { rows, listen, element };
  const pressed = useRef<{ id: number; open: boolean } | null>(null);

  const own = useMemo(() => {
    const view = () => live.current.rows.view;
    const put = (patch: Partial<State>) => setState(now.current = { ...now.current, ...patch });
    const at = () => indexIn(view(), now.current);
    const placeOf = ({ id }: Track) => view().findIndex(track => track.id === id);
    const current = () => view()[at()] ?? null;

    /** The row `by` steps away: of a folded group's track the next one that shows, of a track that is gone the one in its place. */
    function away(by: number): number {
      const here = at(), { id, index } = now.current, { order } = live.current.rows;
      if (here < 0 && id !== null && order?.some(track => track.id === id)) {
        const next = stepVisible(order, new Set(view().map(track => track.id)), id, by);
        return next ? placeOf(next) : -1;
      }
      return Math.max(0, Math.min(view().length - 1, here >= 0 ? here + by : by > 0 ? index + by - 1 : index + by));
    }
    function move(index: number): void {
      const track = view()[index];
      if (!track || track.id === now.current.id) return;
      put({ id: track.id, index, scroll: {} });
      live.current.listen.follow(track);
    }
    const first = (): Partial<State> => ({ id: view()[0]?.id ?? null, index: 0, scroll: { top: 0 }, selected: NONE, anchor: null });

    const keys: PaneKeys = {
      step: by => move(away(by)),
      edge: to => move(to === "first" ? 0 : view().length - 1),
      current,
      element: () => live.current.element(),
      toggleOpen: () => { if (current()) put({ open: !now.current.open, scroll: {} }); },
      clear: () => { if (now.current.selected.size > 0) put({ selected: NONE, anchor: null }); },
      targets() {
        const track = current(), { selected } = now.current, { order } = live.current.rows;
        if (!track) return [];
        return selected.has(track.id) ? (order ?? view()).filter(one => selected.has(one.id)) : [track];
      },
      waiting: () => live.current.rows.waiting(),
      listen() { const track = current(); if (track) live.current.listen.toggle(track); },
    };
    return {
      put, at, away, move, first, keys,
      press(e: MouseEvent, track: Track, y: number) {
        const mac = isMacPlatform();
        if (mac && e.ctrlKey) return;   // the Mac's right click
        const { selected, anchor, open } = now.current, here = current()?.id ?? null, index = placeOf(track);
        const next = clickSelect(view().map(one => one.id), selected, anchor, index, { shift: e.shiftKey, toggle: mac ? e.metaKey : e.ctrlKey }, here);
        if (!next.open) { put({ selected: next.selected, anchor: next.anchor }); return; }
        const again = e.detail > 1;
        // A double press loads: whatever its first half did to the row is taken back.
        if (again && pressed.current?.id === track.id) { put({ open: pressed.current.open, scroll: { y } }); return; }
        pressed.current = again ? null : { id: track.id, open };
        put({ id: track.id, index, open: track.id === here ? !open : open, selected: NONE, anchor: next.anchor, scroll: { y } });
      },
      twice: (track: Track) => pressed.current?.id === track.id,
      go(track: Track, { open = now.current.open, scroll }: { open?: boolean; scroll?: Scroll } = {}) {
        put({ id: track.id, index: placeOf(track), open, scroll: scroll ?? now.current.scroll });
      },
    };
  }, []);

  const index = useMemo(() => indexIn(rows.view, state), [rows.view, state]);
  const current = rows.view[index] ?? null;
  // Rows that moved: from here on its new place counts, should the track leave.
  useLayoutEffect(() => { if (index >= 0) now.current = { ...now.current, index }; }, [index]);

  /** What the last answer was to. */
  const list = useRef<{ src: string; q: string; ref: number | null } | null>(null);
  useLayoutEffect(() => {
    if (!rows.answer) return;
    const { by } = rows.answer, { src, q } = a, from = list.current;
    const ref = a.order?.key === "fit" ? rows.ref?.id ?? null : null;
    list.current = { src, q, ref };
    if (from?.src !== src) {
      if (from) places.set(from.src, { id: now.current.id, index: now.current.index, top: top.current });
      const left = places.get(src);
      own.put({ ...own.first(), ...(left && rows.view.some(track => track.id === left.id) && { id: left.id, index: left.index, scroll: { top: left.top } }) });
    } else if (by === "quiet") {
      // Another track to follow has moved every row: his stays current, so a rating lands where it would have, and comes into view.
      if (ref !== from.ref) own.put({ scroll: {} });
    } else if (own.at() < 0 || (by === "typed" ? q : q === from.q)) {
      // What he typed, ordered or grouped for stands at the top.
      own.put(own.first());
    } else {
      own.put({ selected: NONE, anchor: null, scroll: {} });
    }
    // Once per answer: what else it reads belongs to that answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.answer]);
  useLayoutEffect(() => () => {
    if (list.current) places.set(list.current.src, { id: now.current.id, index: now.current.index, top: top.current });
  }, [top]);

  const { bind } = useBrowseList(LIST, {
    rows: () => live.current.rows.view,
    onCursor: (_, to) => own.move(to),
    stepFromMissing: (_, by) => live.current.rows.view[own.away(Math.sign(by))] ?? null,
    addToSet: track => { void addToSet([track]); },
  }, current?.id);
  useLayoutEffect(() => registerPane(LIST, own.keys), [own]);
  useEffect(() => { focusBrowseList(LIST); }, []);
  // A push on the knob renders every list and tells no pane by itself.
  const focused = getFocusedBrowseId();
  useLayoutEffect(() => { paneChanged(); }, [current, focused]);

  // The palette's «ενέργεια 4» rates this row while no deck plays, as today's open track.
  useEffect(() => { setOpenTrack(current); }, [current]);
  useEffect(() => () => setOpenTrack(null), []);

  const { open, selected, scroll } = state;
  return {
    current, open, selected, scroll, keys: own.keys, press: own.press, twice: own.twice, go: own.go,
    bind: { onPointerDownCapture: () => focusBrowseList(LIST), "data-browse-focused": bind["data-browse-focused"] },
  };
}
