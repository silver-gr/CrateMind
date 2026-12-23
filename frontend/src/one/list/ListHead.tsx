/** The head of the list: which list it is, how much it holds, the search, and what its order and its columns are. */
import { useCallback, useImperativeHandle, useRef, type ReactNode, type Ref } from "react";
import { countLabel, cutNotice, isCut } from "../../lib/libraryLimit";
import { totalDurationLabel } from "../../lib/libraryExtras";
import type { MenuSource } from "../../lib/menus/entries";
import type { TrackMenuSubject } from "../../lib/menus/useTrackMenu";
import type { Track } from "../../lib/types";
import type { ListAddress } from "../address";
import { openPop, opens } from "../blocks/pop";
import { NameTitle } from "../blocks/titles";
import { Word, WordMenu } from "../blocks/word";
import { activePane, type PaneKeys } from "../keys";
import { useOneLayout } from "../useLayout";
import { columnsPop } from "./ColumnsPop";
import { FindField } from "./FindField";
import { sourcePop } from "./SourcePop";
import { FIT_WORDS, sortedBy, toggleFit } from "./titleMenu";
import { wholeQuery, type ListRows } from "./useListRows";

/** «/» and ⌘K, G, N: the keys of the list that belong to its head. */
export type HeadKeys = Required<Pick<PaneKeys, "find" | "sources" | "byFit">>;

const number = new Intl.NumberFormat("el-GR");
const tracks = (n: number) => `${number.format(n)} ${n === 1 ? "track" : "tracks"}`;

/** What must stand right of the names for a word to show: the field keeps its 180 px and «Κλείσιμο set» its place. Under BOTH_ROOM the
 *  field takes the place of «Σειρά: …» while he types. */
const ORDER_ROOM = 490, BOTH_ROOM = 640, COLUMNS_ROOM = 330, MANY_W = 118;

export function ListHead({ a, rows, aside, keys, selected, menu }: {
  a: ListAddress; rows: ListRows; aside?: ReactNode; keys: Ref<HeadKeys>;
  /** For «12 επιλεγμένα ▾»: the selected tracks that show, in the list's order, and today's menu for them. */
  selected: readonly Track[]; menu: MenuSource<TrackMenuSubject>;
}) {
  const g = useOneLayout();
  const field = useRef<{ focus(): void }>(null), title = useRef<HTMLButtonElement>(null);
  const byFit = () => { if (rows.ref || a.order?.key === "fit") toggleFit(a); };
  /** The search as a crate would keep it; a set and the last loads are none. */
  const crate = a.q.trim() && rows.source?.read.kind === "query" ? wholeQuery(rows.source, a.q.trim()) : "";
  const sources = () => sourcePop(crate);
  useImperativeHandle(keys, () => ({
    find() { field.current?.focus(); },
    // At a place and not at its word: a key came from the rows, and they get the focus back.
    sources() { const { left, bottom } = title.current!.getBoundingClientRect(); openPop({ ...sources(), id: "sources", at: { x: left, y: bottom } }, true); },
    byFit,
  }), [a, rows.ref, crate]);

  const live = useRef(rows);
  live.current = rows;
  const found = useCallback(() => live.current.waiting() ?? Promise.resolve(live.current.view.length > 0), []);

  const name = rows.source?.name ?? "", loaded = (rows.order ?? rows.view).length, cut = isCut(loaded, rows.total);
  const count = !rows.answer ? "" : cut ? countLabel(loaded, rows.total) : !g.big && name.length > 15 ? number.format(loaded)
    : tracks(loaded) + (a.src === "all" && !a.q.trim() ? ` · ${totalDurationLabel(rows.seconds)}` : "");
  const max = g.LC - 14 - Math.min(g.big ? 150 : 110, Math.ceil(count.length * 6.3) + 14);
  const beside = g.list.w - g.LC, room = beside - (selected.length > 1 ? MANY_W : 0), many = `${number.format(selected.length)} επιλεγμένα ▾`, subject: TrackMenuSubject = { kind: "selection", tracks: [...selected] };
  return (
    <div data-one-head className="flex items-center" style={{ height: g.head }}>
      <div className="flex shrink-0 items-center gap-1.5 pr-3 pl-1" style={{ width: g.LC }}>
        <NameTitle ref={title} name={name} max={max} big={g.big} {...opens("sources", sources)} />
        <span className="min-w-0 flex-1 truncate pt-1 text-xs leading-5 text-cm-faint" title={cut && rows.answer ? cutNotice(loaded, rows.total, a.q) : undefined}>{count}</span>
      </div>
      <FindField ref={field} a={a} typed={rows.typed} found={found} width={Math.min(g.big ? 560 : 330, beside - (g.set ? 170 : 330))} />
      <div className="min-w-2 flex-1" />
      {selected.length > 1 && (
        <WordMenu entries={() => menu.entries(subject)} onOpenChange={open => menu.onOpenChange?.(open, subject)} back={activePane}><Word act small text={many}>{many}</Word></WordMenu>
      )}
      {sortedBy("fit", a) && rows.ref && room >= ORDER_ROOM && <Word small text={FIT_WORDS} keys="N" onClick={byFit} className={room < BOTH_ROOM ? "peer-focus-within:hidden" : undefined}>{FIT_WORDS}</Word>}
      {room >= COLUMNS_ROOM && <Word small text="Στήλες" {...opens("columns", columnsPop)}>Στήλες</Word>}
      {aside}
    </div>
  );
}
