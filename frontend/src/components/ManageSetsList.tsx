import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { apiMessage } from "../lib/facets";
import {
  SET_SORT_LABELS, deleteSetsMessage, deleteSetsOneByOne, deleteSetsSummary, emptySetIds, nextSetSort, selectSetRow, setShownDate, visibleSets,
  type SetSort, type SetSortKey,
} from "../lib/manageSets";
import { SET_CATALOG_CHANGED, SET_CHANGED } from "../lib/setChanges";
import { TRACKS_REMOVED } from "../lib/libraryRemoval";
import { formatSetDuration } from "../lib/setDuration";
import { Pencil, Plus, Search, X } from "../lib/icons";
import { isMacPlatform } from "../lib/settingsWindow";
import type { SetSummary } from "../lib/types";
import RenameSetDialog from "./RenameSetDialog";
import { FAB, FAB_PLAIN } from "./library/LibraryActionFabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Button } from "./ui/button";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { LoadingLine } from "./ui/LoadingLine";
import { Tip } from "./ui/tooltip";
import { useListMotion } from "../lib/useListMotion";

interface Props {
  active?: boolean;
  dialog?: { open: boolean; onOpenChange(open: boolean): void };
  openSetId: number | null;
  onSelectSet?(id: number): void;
  onCreateSet?(): void;
  onChanged(deleted: number[]): void;
}

const tracks = (n: number) => (n === 1 ? "1 κομμάτι" : `${n} κομμάτια`);
const sortKeys = Object.keys(SET_SORT_LABELS) as SetSortKey[];
const RENAME_SHOWN = "group-hover/set-row:pointer-events-auto group-hover/set-row:opacity-100 group-has-[:focus-visible]/set-row:pointer-events-auto group-has-[:focus-visible]/set-row:opacity-100";
const ROW_REVEAL = "group-hover/set-row:block group-has-[:focus-visible]/set-row:block";

function shownDate(set: SetSummary): string {
  const date = new Date(setShownDate(set));
  return Number.isNaN(date.getTime()) ? setShownDate(set)
    : date.toLocaleDateString("el-GR", { day: "numeric", month: "short", year: "numeric" });
}

export function ManageSetRow({ set, current, selected, sortKey, onRename, onSelect }: {
  set: SetSummary;
  current: boolean;
  selected: boolean;
  sortKey?: SetSortKey;
  onRename(): void;
  onSelect(keys: { shift: boolean; toggle: boolean }): void;
}) {
  const titleId = useId();
  const date = shownDate(set);
  const length = set.track_count ? `${tracks(set.track_count)} · ${formatSetDuration(set.duration_seconds)}` : "κενό";
  const detailClass = "min-w-0 truncate text-xs text-cm-faint";
  return (
    <li role="row" aria-selected={selected} className={cn("group/set-row relative min-w-0 select-none",
      current ? "row-current" : "hover:bg-cm-contrast/5",
      selected && "aria-selected:bg-cm-cyan/[0.14] aria-selected:hover:bg-cm-cyan/[0.18] dark:aria-selected:bg-cm-cyan/[0.12] dark:aria-selected:hover:bg-cm-cyan/[0.15]")}>
      <div role="gridcell">
        <button type="button" aria-current={current || undefined} aria-labelledby={titleId}
          aria-describedby={`${titleId}-detail`}
          onMouseDown={event => { if (event.shiftKey) event.preventDefault(); }}
          onClick={event => {
            const mac = isMacPlatform();
            if (mac && event.ctrlKey) return;
            onSelect({ shift: event.shiftKey, toggle: mac ? event.metaKey : event.ctrlKey });
          }}
          onKeyDown={event => {
            if (event.key !== " " && event.key !== "Enter") return;
            event.preventDefault();
            if (!event.repeat) onSelect({ shift: false, toggle: event.key === " " });
          }}
          className="block w-full min-w-0 cursor-pointer px-2 py-2 text-left text-sm text-cm-text group-hover/set-row:pr-8 group-has-[:focus-visible]/set-row:pr-8 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cm-cyan">
          <span className="flex items-baseline gap-1">
            <span id={titleId} title={set.title} className="min-w-0 truncate">{set.title}</span>
            {!sortKey && <span id={`${titleId}-detail`} className={cn(detailClass, "hidden max-w-[calc(100%-1.25rem)] shrink-0 text-2xs", ROW_REVEAL)}>{length} · {date}</span>}
          </span>
          {sortKey && <span id={`${titleId}-detail`} className={cn(detailClass, "block")}>{sortKey === "date" ? date : length}</span>}
        </button>
      </div>
      <div role="gridcell" className="pointer-events-none absolute inset-y-0 right-1 flex items-center">
        <Tip text="Μετονομασία…">
          <Button type="button" size="icon-sm" variant="ghost" className={cn("pointer-events-none size-7 opacity-0 motion-safe:transition-opacity motion-safe:duration-150", RENAME_SHOWN)}
            aria-label={`Μετονομασία «${set.title}»`} onClick={onRename}>
            <Pencil aria-hidden="true" />
          </Button>
        </Tip>
      </div>
    </li>
  );
}

export function SetSelectionBar({ count, emptyCount, pending, onSelectEmpty, onClear, onDelete }: {
  count: number;
  emptyCount: number;
  pending: boolean;
  onSelectEmpty(): void;
  onClear(): void;
  onDelete(): void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const emptyButton = useRef<HTMLButtonElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => {
    const box = bar.current, empty = emptyButton.current, left = summary.current, right = deleteButton.current;
    if (!box || !empty || !left || !right) return;
    // Measure controls that keep their widths in either layout, so moving them cannot change the result.
    const measure = () => {
      const gap = Number.parseFloat(getComputedStyle(box).columnGap);
      const needed = empty.getBoundingClientRect().width + left.getBoundingClientRect().width + right.getBoundingClientRect().width + 2 * gap;
      setFits(needed <= box.getBoundingClientRect().width);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    for (const element of [box, empty, left, right]) observer.observe(element);
    return () => observer.disconnect();
  }, [count, emptyCount]);

  if (!count && !emptyCount) return null;
  const inline = count > 0 && emptyCount > 0 && fits;
  return (
    <div data-set-selection-bar className="shrink-0 border-t border-cm-contrast/10 px-2 py-1.5">
      <div ref={bar} className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {emptyCount > 0 && (
          <Button ref={emptyButton} type="button" size="xs" variant="outline" disabled={pending} onClick={onSelectEmpty}
            className={inline ? "order-1" : undefined}>
            Επιλογή κενών ({emptyCount})
          </Button>
        )}
        {count > 0 && (
          <div className={inline ? "contents" : "flex flex-1 items-center justify-between gap-2"}>
            <div ref={summary} className="flex shrink-0 items-center gap-1">
              <span className="whitespace-nowrap text-xs text-cm-faint" aria-live="polite">Επιλεγμένα: {count}</span>
              <Tip text="Καθαρισμός επιλογής" side="top">
                <Button type="button" size="icon-xs" variant="ghost" aria-label="Καθαρισμός επιλογής" onClick={onClear}>
                  <X aria-hidden="true" />
                </Button>
              </Tip>
            </div>
            <Button ref={deleteButton} type="button" variant="destructive" size="xs" disabled={pending} onClick={onDelete}
              className={cn("ml-auto", inline && "order-2")}>Διαγραφή…</Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The list and its actions, shared by the left panel and the management dialog. */
export function ManageSetsList({ active = true, dialog, openSetId, onSelectSet, onCreateSet, onChanged }: Props) {
  const shownNow = dialog?.open ?? active;
  const [sets, setSets] = useState<SetSummary[] | null>(null);
  const [filter, setFilter] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [sort, setSort] = useState<SetSort>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [renaming, setRenaming] = useState<SetSummary | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const [failed, setFailed] = useState(false);
  const reload = useRef<() => void>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const selectionAnchor = useRef<number | null>(null);
  const searchBox = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  // A deleted set fades out and the rows under it slide up; a new filter or order swaps the list at once (its key).
  const rows = useListMotion<HTMLUListElement>();

  const dialogOpen = dialog?.open;
  useEffect(() => {
    if (!dialogOpen) return;
    setSets(null);
    setFilter("");
    setSearchOpen(false);
    setSelected(new Set());
    selectionAnchor.current = null;
  }, [dialogOpen]);

  useEffect(() => {
    if (!shownNow || deleting) return;
    let request: AbortController | undefined;
    function load() {
      request?.abort();
      const current = new AbortController();
      request = current;
      setRefreshing(true);
      setFailed(false);
      api.setSummaries(current.signal).then(result => {
        if (current.signal.aborted) return;
        setSets(result);
        setSelected(previous => new Set(result.filter(set => previous.has(set.id)).map(set => set.id)));
        setRefreshing(false);
      }).catch(error => {
        if (current.signal.aborted) return;
        setFailed(true);
        setRefreshing(false);
        toast.error("Δεν ήταν δυνατή η φόρτωση των sets", { description: apiMessage(error) });
      });
    }
    reload.current = load;
    load();
    const events = [SET_CHANGED, SET_CATALOG_CHANGED, TRACKS_REMOVED];
    for (const event of events) window.addEventListener(event, load);
    return () => {
      request?.abort();
      reload.current = null;
      for (const event of events) window.removeEventListener(event, load);
    };
  }, [shownNow, deleting]);

  const shown = visibleSets(sets ?? [], filter, sort);
  const empties = emptySetIds(shown);
  const unselectedEmpties = empties.filter(id => !selected.has(id));
  const chosen = (sets ?? []).filter(set => selected.has(set.id));
  const pending = refreshing || failed || deleting;
  const hasFilter = !!filter.trim();

  function select(id: number, keys: { shift: boolean; toggle: boolean }) {
    const next = selectSetRow(shown.map(set => set.id), selected, selectionAnchor.current, id, keys, openSetId, !!onSelectSet);
    selectionAnchor.current = next.anchor;
    setSelected(next.selected);
    if (next.open) onSelectSet?.(id);
  }

  function closeSearch() {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && searchBox.current?.contains(focused)) focused.blur();
    setSearchOpen(false);
  }

  async function deleteChosen() {
    if (pending || !chosen.length) return;
    setDeleting(true);
    const result = await deleteSetsOneByOne(chosen.map(({ id, title }) => ({ id, title })));
    setConfirming(false);
    const summary = deleteSetsSummary(result);
    if (summary.ok) toast.success(summary.title);
    else toast.error(summary.title, { description: summary.description });
    // Keep failed deletions selected for a retry.
    setSelected(new Set(result.failed.map(set => set.id)));
    if (result.deleted.length) onChanged(result.deleted.map(set => set.id));
    setDeleting(false);
  }

  const list = (
    <div data-manage-sets={dialog ? "dialog" : "panel"} aria-busy={refreshing} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Below the list's minimum, the outer rail scrolls so the FABs stay clear of the head and status bar. */}
      <div className={cn("relative flex flex-1 flex-col", dialog ? "min-h-0" : "min-h-30")}>
        <div className={cn("scroll-fade-y min-h-0 flex-1 overflow-y-auto scroll-pb-16", dialog && "overscroll-contain")}>
          <div className="space-y-2 px-1.5 pt-2 pb-16">
            <ChoiceSwitch size="xs" value={sort?.key ?? ""} onChange={key => { if (key) setSort(current => nextSetSort(current, key)); }}
              ariaLabel="Ταξινόμηση" className="ml-1.5 max-w-full flex-wrap"
              options={sortKeys.map(key => {
                const picked = sort?.key === key;
                const label = <>{SET_SORT_LABELS[key]}{picked && <span aria-hidden="true">{sort.desc ? " ↓" : " ↑"}</span>}</>;
                return {
                  value: key,
                  label,
                  renderButton: props => (
                    <Tip text={picked && !sort.desc ? "Πάτα ξανά για κατάργηση ταξινόμησης" : "Πάτα ξανά για αντίστροφη σειρά"} off={!picked}>
                      <button {...props}>{label}</button>
                    </Tip>
                  ),
                };
              })} />
            <div className="rounded-lg border border-cm-contrast/10">
              {failed && (
                <Button type="button" size="xs" variant="outline" className="m-2" onClick={() => reload.current?.()}>Επανάληψη φόρτωσης</Button>
              )}
              {sets === null ? (!failed && <LoadingLine label="Φόρτωση sets…" className="py-6" />)
                : !shown.length ? <p className="p-3 text-sm text-cm-faint">{sets.length ? "Κανένα set δεν ταιριάζει στο φίλτρο." : "Δεν υπάρχουν sets."}</p>
                  : (
                    <ul key={`${filter}|${sort?.key}|${sort?.desc}`} ref={rows} role="grid" aria-label="Sets" aria-multiselectable="true"
                      className="divide-y divide-cm-contrast/8">
                      {shown.map(set => (
                        <ManageSetRow key={set.id} set={set} current={set.id === openSetId} selected={selected.has(set.id)} sortKey={sort?.key}
                          onRename={() => setRenaming(set)} onSelect={keys => select(set.id, keys)} />
                      ))}
                    </ul>
                  )}
            </div>
          </div>
        </div>
        <div data-set-fabs className="pointer-events-none absolute inset-x-3 bottom-2 z-10 flex min-w-0 items-center justify-end gap-2">
          <div ref={searchBox} data-set-search={searchOpen ? "open" : "closed"}
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false); }}
            onKeyDown={event => { if (event.key === "Escape" && searchOpen) { event.preventDefault(); closeSearch(); } }}
            className={cn(FAB, FAB_PLAIN, "min-w-0 cursor-auto", searchOpen ? "flex-1 gap-2 px-3 focus-within:border-cm-cyan/50 focus-within:ring-[3px] focus-within:ring-cm-cyan/15"
              : hasFilter ? "max-w-full shrink" : "w-10")}>
            {searchOpen ? <Search aria-hidden="true" className="size-4 shrink-0 text-cm-cyan" /> : (
              <Tip text="Αναζήτηση sets" side="top">
                <button type="button" aria-label="Αναζήτηση sets" aria-expanded={false}
                  onFocus={() => searchInput.current?.focus()} onClick={() => searchInput.current?.focus()}
                  className={cn("flex h-full min-w-0 cursor-pointer items-center justify-center gap-2 rounded-full px-3 text-sm", hasFilter && "pr-0 text-cm-cyan")}>
                  <Search aria-hidden="true" className="size-4 shrink-0" />
                  {hasFilter && <span className="truncate" title={filter}>{filter}</span>}
                </button>
              </Tip>
            )}
            <input ref={searchInput} type="search" value={filter} tabIndex={searchOpen ? 0 : -1}
              aria-label="Φίλτρο sets" placeholder="Όνομα set…" autoComplete="off" autoCorrect="off" spellCheck={false}
              onFocus={() => setSearchOpen(true)} onChange={event => setFilter(event.target.value)}
              className={cn("appearance-none text-sm text-cm-text outline-none placeholder:text-cm-faint [&::-webkit-search-cancel-button]:appearance-none",
                searchOpen ? "min-w-0 flex-1" : "w-0 opacity-0")} />
            {hasFilter && (
              <Tip text="Καθαρισμός αναζήτησης" side="top">
                <button type="button" aria-label="Καθαρισμός αναζήτησης" onMouseDown={event => event.preventDefault()}
                  onClick={() => { if (searchOpen) searchInput.current?.focus(); setFilter(""); }}
                  className={cn("grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-cm-faint hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan",
                    !searchOpen && "mx-1")}>
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </Tip>
            )}
          </div>
          {!dialog && onCreateSet && (
            <Tip text="Νέο set" side="top">
              <button type="button" aria-label="Νέο set" onClick={onCreateSet} className={cn(FAB, FAB_PLAIN, "w-10")}>
                <Plus aria-hidden="true" className="size-4" />
              </button>
            </Tip>
          )}
        </div>
      </div>
      <SetSelectionBar count={chosen.length} emptyCount={unselectedEmpties.length} pending={pending}
        onSelectEmpty={() => setSelected(current => new Set([...current, ...unselectedEmpties]))}
        onClear={() => setSelected(new Set())} onDelete={() => setConfirming(true)} />
    </div>
  );

  return (
    <>
      {dialog ? (
        <Dialog open={dialog.open} onOpenChange={next => { if (!deleting) dialog.onOpenChange(next); }}>
          <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl"
            onEscapeKeyDown={event => { if (searchOpen) { event.preventDefault(); closeSearch(); } }}>
            <DialogHeader>
              <DialogTitle>Διαχείριση sets</DialogTitle>
              <DialogDescription>Επίλεξε sets για διαγραφή ή πάτησε το μολύβι για μετονομασία.</DialogDescription>
            </DialogHeader>
            {list}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => dialog.onOpenChange(false)}>Κλείσιμο</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : list}
      <Dialog open={confirming} onOpenChange={next => { if (!next && !deleting) setConfirming(false); }}>
        <DialogContent showCloseButton={false} onOpenAutoFocus={event => { event.preventDefault(); cancelButton.current?.focus(); }}>
          <DialogHeader>
            <DialogTitle>{chosen.length === 1 ? "Διαγραφή set" : `Διαγραφή ${chosen.length} sets`}</DialogTitle>
            <DialogDescription>{deleteSetsMessage(chosen.length)}</DialogDescription>
          </DialogHeader>
          <ul className="max-h-48 list-disc space-y-0.5 overflow-y-auto pl-5 text-sm text-cm-text">
            {chosen.map(set => <li key={set.id}>{set.title} <span className="text-cm-faint">({tracks(set.track_count)})</span></li>)}
          </ul>
          <DialogFooter>
            <Button ref={cancelButton} variant="outline" disabled={deleting} onClick={() => setConfirming(false)}>Ακύρωση</Button>
            <Button variant="destructive" disabled={pending || !chosen.length} onClick={() => { void deleteChosen(); }}>{deleting ? "Διαγραφή…" : "Διαγραφή"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <RenameSetDialog target={renaming} onCancel={() => setRenaming(null)} onRenamed={() => {
        setRenaming(null);
        onChanged([]);
      }} />
    </>
  );
}
