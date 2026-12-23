/** The list of «Μία οθόνη»: its head, its titles and its rows, in the box of `useOneLayout().list`. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type FocusEvent, type ReactNode, type RefObject } from "react";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { toast } from "sonner";
import { STALE_DIM, STALE_FADE } from "../../components/TrackTable";
import { ActionContextMenu } from "../../components/ui/context-menu";
import { OverlayScrollbar } from "../../components/ui/OverlayScrollbar";
import { BROWSE_FOCUS_CLASS } from "../../lib/browseTarget";
import { shownKey, toCamelot } from "../../lib/camelot";
import { cn } from "../../lib/cn";
import { useColorPalette } from "../../lib/colorPalette";
import { ChevronDown, ChevronRight } from "../../lib/icons";
import { hasOpenSurface } from "../../lib/keyboardGuard";
import { getDeckPlayState, subscribeDeckPlayState } from "../../lib/lastPlayingDeck";
import type { MenuSource } from "../../lib/menus/entries";
import type { TrackMenuSubject } from "../../lib/menus/useTrackMenu";
import { setOne, useOne } from "../../lib/onePrefs";
import { usePlayer } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { tableTextVars } from "../../lib/tableLook";
import { bandAction } from "../../lib/tagKeys";
import { useTheme } from "../../lib/theme";
import type { Track } from "../../lib/types";
import { useSessionPlays } from "../../lib/useSessionPlays";
import { wavePaletteId } from "../../lib/wavePalette";
import { readListAddress, writeListAddress, type ListLink } from "../address";
import { openPop } from "../blocks/pop";
import { Fit, Word } from "../blocks/word";
import { loadOnDeck, loadOnFree } from "../loadDeck";
import { changeStep, useStep } from "../steps";
import { tellListUsed } from "../look/useLook";
import { useOneLayout } from "../useLayout";
import { useCursor, type Cursor } from "./cursor";
import { fitPop } from "./FitPop";
import { useGuessed } from "./guessed";
import { ListHead, type HeadKeys } from "./ListHead";
import { useListen, type Listen } from "./listen";
import { ListTitles } from "./ListTitles";
import { OpenRow } from "./OpenRow";
import { rateRows } from "./rowRating";
import { Row, type RowActions, type RowLook } from "./Row";
import { useListRows, type ListRows } from "./useListRows";
import { useRowMenu } from "./useRowMenu";

const GROUP_H = 32;
const said = (why: string | null): void => { if (why) toast.info(why); };

function readStep(step: string): ListLink {
  const [path, search = ""] = step.split("?");
  return readListAddress(path, search) ?? readListAddress("/library", "")!;
}

export function OneList({ aside }: { aside?: ReactNode }) {
  const g = useOneLayout();
  const step = useStep();
  const a = useMemo(() => readStep(step), [step]);
  const rows = useListRows(a), listen = useListen();
  const scroller = useRef<HTMLDivElement>(null), top = useRef(0), head = useRef<HeadKeys>(null);
  const cursor = useCursor(rows, a, listen, top, () => scroller.current);
  const { menu, dialogs } = useRowMenu(a, () => cursor.keys.clear?.());
  useLink(a, rows, cursor, head, Math.round((g.body - g.row) / 2));

  // The head's keys, whichever pane is active.
  useLayoutEffect(() => { Object.assign(cursor.keys, { find: () => head.current?.find(), sources: () => head.current?.sources(), byFit: () => head.current?.byFit() }); }, [cursor.keys]);
  // Another list is another evening of listening.
  const { stop } = listen;
  useEffect(() => stop, [a.src, stop]);

  const selected = useMemo(() => (rows.order ?? rows.view).filter(track => cursor.selected.has(track.id)), [rows.order, rows.view, cursor.selected]);
  const { failed } = rows;
  return (
    <>
      <ListHead a={a} rows={rows} aside={aside} keys={head} selected={selected} menu={menu} />
      <ListTitles a={a} deck={rows.ref?.deck} />
      {/* Clipped: the scrollbar over the rows learns of a smaller list a moment late, and what sticks out then would give the whole
          screen scrollbars, which hold each other there. */}
      <div {...cursor.bind} className={cn("overflow-hidden", BROWSE_FOCUS_CLASS)} style={{ height: g.body }}>
        <Rows rows={rows} cursor={cursor} listen={listen} menu={menu} selected={selected} scroller={scroller} top={top} />
        {(failed || (!rows.loading && rows.rows.length === 0)) && (
          <div role={failed ? "alert" : "status"} className="one-said absolute inset-x-0 top-0 flex h-11 items-center gap-2 px-3 text-ui text-cm-muted">
            {failed ? <><Fit text="Δεν φορτώθηκε η λίστα" /><Word text="Ξανά" act onClick={rows.retry}>Ξανά</Word></>
              : <><Fit text="Κανένα track δεν ταιριάζει εδώ." />{a.q && <Word text="Χωρίς φίλτρα" act onClick={() => changeStep(writeListAddress({ ...a, q: "" }))}>Χωρίς φίλτρα</Word>}</>}
          </div>
        )}
      </div>
      {dialogs}
    </>
  );
}

/** What an address asks for once: its track comes into view (in the whole collection when this list lacks it), its row opens, the
 *  sources open. The plain address stands from then on, and the next session opens on it. */
function useLink(link: ListLink, rows: ListRows, cursor: Cursor, head: RefObject<HeadKeys | null>, middle: number): void {
  const wish = useRef<{ track: number | null; open: boolean; unfolded?: boolean } | null>(null);
  useLayoutEffect(() => {
    if (link.track === null && !link.openRow && !link.openSources) return;
    if (link.track !== null || link.openRow) wish.current = { track: link.track, open: link.openRow };
    if (link.openSources) head.current?.sources();
    changeStep(writeListAddress(link));
  }, [link, head]);

  const stand = !rows.loading && rows.source?.id === link.src;
  const { view, order } = rows;
  useLayoutEffect(() => {
    const asked = wish.current;
    if (!asked || !stand) return;
    const track = asked.track === null ? view[0] : view.find(one => one.id === asked.track);
    if (track) {
      wish.current = null;
      cursor.go(track, { ...(asked.open && { open: true }), scroll: asked.track === null ? { top: 0 } : { y: middle } });
      return;
    }
    const folded = order?.findIndex(one => one.id === asked.track) ?? -1;
    if (folded >= 0) {
      // Once: the same call again would fold it.
      if (asked.unfolded) return;
      asked.unfolded = true;
      let past = 0;
      const group = rows.rows.find(row => row.kind === "header" && (past += row.count) > folded);
      if (group?.kind === "header") rows.toggleGroup(group.groupId);
    } else if (asked.track !== null && (link.src !== "all" || link.q)) {
      changeStep(writeListAddress({ src: "all", q: "", order: null, group: "none" }));
    } else {
      wish.current = null;
      if (asked.track !== null) toast.info("Το κομμάτι δεν είναι στη λίστα των Αρχείων.");
    }
  }, [link, stand, view, order, rows, cursor, middle]);

  const address = writeListAddress(link);
  useEffect(() => { if (stand && !rows.failed) setOne({ list: { last: address } }); }, [stand, rows.failed, address]);
}

/** The rows that show, on a scroller which is the list's one tab stop. */
function Rows({ rows, cursor, listen, menu, selected, scroller, top }: {
  rows: ListRows; cursor: Cursor; listen: Listen; menu: MenuSource<TrackMenuSubject>; selected: readonly Track[];
  scroller: RefObject<HTMLDivElement | null>; top: RefObject<number>;
}) {
  const g = useOneLayout();
  const { view, rows: lines } = rows, { current, open, scroll } = cursor;
  const { slots } = usePlayer();
  const { playing } = useSyncExternalStore(subscribeDeckPlayState, getDeckPlayState, getDeckPlayState);
  const tonight = useSessionPlays();
  const look = useLook(rows);

  // The same object for good, so that a step draws two rows again and not forty.
  const live = useRef({ rows, cursor, listen, selected });
  live.current = { rows, cursor, listen, selected };
  const on = useMemo<RowActions>(() => ({
    press(track, e) { live.current.cursor.press(e, track, e.currentTarget.getBoundingClientRect().top - scroller.current!.getBoundingClientRect().top); },
    free(track) { if (live.current.cursor.twice(track)) said(loadOnFree(track)); },
    load: (deck, track) => said(loadOnDeck(deck, track)),
    cover(track) { live.current.cursor.go(track); live.current.listen.toggle(track); },
    wave(track, seconds) { live.current.cursor.go(track); live.current.listen.at(track, seconds); },
    band(track, scale, band) { live.current.cursor.go(track); rateRows(bandAction(scale, band), [track]); },
    number(track, e) { const { ref } = live.current.rows; if (ref) openPop({ ...fitPop(ref, track), id: `fit:${track.id}`, at: e.currentTarget }); },
  }), [scroller]);

  // The row a menu speaks of is the current one. Only as it opens: a finger asks for its row at every touch.
  const rowMenu = useMemo<MenuSource<TrackMenuSubject>>(() => ({
    entries: menu.entries,
    onOpenChange(open, subject) { if (open && subject.kind === "track") live.current.cursor.go(subject.track); menu.onOpenChange?.(open, subject); },
  }), [menu]);

  const lineOf = useMemo(() => {
    if (lines.length === view.length) return (index: number) => index;
    const at: number[] = [];
    lines.forEach((line, i) => { if (line.kind === "track") at[line.index] = i; });
    return (index: number) => at[index];
  }, [lines, view]);
  const index = useMemo(() => (current ? view.indexOf(current) : -1), [view, current]);
  const curLine = index < 0 ? -1 : lineOf(index), openLine = open ? curLine : -1;

  const v = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scroller.current,
    estimateSize: i => (lines[i].kind === "header" ? GROUP_H : g.row + (i === openLine ? g.card : 0)),
    // A new function lays the lines out again in the same render: the sizes are known, nothing is ever measured.
    getItemKey: useCallback((i: number) => { const line = lines[i]; return line.kind === "header" ? `group ${line.groupId}` : view[line.index].id; },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [lines, view, openLine, g.row, g.card]),
    overscan: 8,
    initialRect: { width: g.list.w, height: g.body },
    rangeExtractor: useCallback((range: Range) => {
      const shown = defaultRangeExtractor(range);
      return curLine < 0 || curLine >= range.count || shown.includes(curLine) ? shown : [...shown, curLine].sort((x, y) => x - y);
    }, [curLine]),
  });

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!scroll || !box) return;
    if (scroll.top !== undefined) { box.scrollTop = scroll.top; return; }
    const line = v.measurementsCache[curLine];
    if (!line) return;
    let to = scroll.y === undefined ? box.scrollTop : line.start - scroll.y;
    // A row that was pressed stays under the pointer, unless what it opened would be out of sight.
    if (scroll.y === undefined || open) to = Math.min(line.start, Math.max(to, line.end - g.body));
    box.scrollTop = to;
    // Once per wish: rows that change later leave the place alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroll]);

  // Under the last row the scene of the see-through look begins.
  const total = v.getTotalSize();
  useLayoutEffect(() => tellListUsed(total), [total]);

  /** Nothing in a row keeps the focus after a press: on a wave the keys would rest without a word, and ↵ on a pressed band would clear
   *  the rating. A Tab may stand on what the open row holds. */
  const byPointer = useRef(false);
  const takeBack = (e: FocusEvent<HTMLDivElement>) => {
    if (byPointer.current && e.target !== e.currentTarget && !e.target.matches("input, textarea")) e.currentTarget.focus({ preventScroll: true });
  };

  return (
    <>
      <ActionContextMenu menu={rowMenu} rowSelector="[data-one-row]"
        pick={(box): TrackMenuSubject | null => {
          const track = view.find(one => one.id === Number(box.dataset.oneRow));
          if (!track) return null;
          return selected.length > 1 && cursor.selected.has(track.id) ? { kind: "selection", tracks: [...selected] } : { kind: "track", track };
        }}
        // A window that an entry opened has the focus for itself.
        onCloseAutoFocus={() => { if (!hasOpenSurface()) scroller.current?.focus({ preventScroll: true }); }}>
        <div ref={scroller} role="grid" aria-label="Tracks" aria-rowcount={lines.length} tabIndex={0} aria-activedescendant={current ? `one-row-${current.id}` : undefined} aria-busy={rows.loading}
          className="cm-overlay-scroller h-full overflow-x-hidden overflow-y-auto outline-none" style={look.letters ? tableTextVars("large") : undefined}
          onPointerDownCapture={() => { byPointer.current = true; }} onKeyDownCapture={() => { byPointer.current = false; }} onFocus={takeBack}
          onScroll={e => { top.current = e.currentTarget.scrollTop; }}>
          <div className={cn("relative", STALE_FADE, rows.loading && STALE_DIM)} style={{ height: total }}>
            {v.getVirtualItems().map(({ key, index: i, start, size }) => {
              const line = lines[i];
              if (line.kind === "header") return (
                <div key={key} role="row" data-one-line="" className="one-group absolute inset-x-0 flex items-center px-3 shadow-[inset_0_-1px_0_var(--cm-border)]" style={{ top: start, height: size }}>
                  <button type="button" tabIndex={-1} aria-expanded={!line.collapsed} onClick={() => rows.toggleGroup(line.groupId)}
                    className="flex h-6 w-full cursor-pointer items-center gap-2 overflow-hidden text-xs">
                    {line.collapsed ? <ChevronRight aria-hidden className="size-3.5 shrink-0 text-cm-faint" /> : <ChevronDown aria-hidden className="size-3.5 shrink-0 text-cm-faint" />}
                    <Fit text={line.label} className="font-semibold" /><Fit text={line.count.toLocaleString("el-GR")} className="text-cm-faint" />
                  </button>
                </div>
              );
              const track = view[line.index], cur = i === curLine;
              const deck = slots.A.track?.id === track.id ? "A" : slots.B.track?.id === track.id ? "B" : undefined;
              return (
                <div key={key} data-one-line="" className="absolute inset-x-0" style={{ top: start, height: size }}>
                  <Row track={track} h={g.row} slots={g.C} cur={cur} sel={cursor.selected.has(track.id)} deck={deck} live={!!deck && playing[deck]}
                    fit={rows.fit.scores.get(track.id)} tonight={tonight.has(track.id)} heard={listen.id === track.id ? listen.position : undefined} look={look} on={on} />
                </div>
              );
            })}
            {/* One strip that moves along, in the room its row leaves for it: made anew at every step it would cost J most of a frame. */}
            {openLine >= 0 && current && (
              <div data-one-line="" className="absolute inset-x-0" style={{ top: v.measurementsCache[openLine].start + g.row, height: g.card }}><OpenRow track={current} w={g.list.w} h={g.card} listen={listen} /></div>
            )}
          </div>
        </div>
      </ActionContextMenu>
      <OverlayScrollbar target={scroller} />
    </>
  );
}

function useLook(rows: ListRows): RowLook {
  const { letters, marks } = useOne().list;
  const { slots } = usePlayer();
  const [keyFormat] = usePref("keyFormat");
  const [palette] = usePref("waveformPalette");
  const [theme] = useTheme();
  const accent = useColorPalette();
  const guessed = useGuessed(!!useOneLayout().C.mix);
  const held = rows.ref && slots[rows.ref.deck].track;
  const refKey = held && held.id === rows.ref?.id ? shownKey(held) : null;
  const wave = useMemo(() => ({ palette: wavePaletteId(palette, theme, accent), theme, accent }), [palette, theme, accent]);
  return useMemo(() => ({ letters: letters === "big", digits: marks === "digits", keyFormat, wave, refKey: toCamelot(refKey), guessed }), [letters, marks, keyFormat, wave, refKey, guessed]);
}
