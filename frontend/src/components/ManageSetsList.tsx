import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { apiMessage } from "../lib/facets";
import {
  DEFAULT_PICKER_SORT, SET_SORT_LABELS, deleteSetsMessage, deleteSetsOneByOne, deleteSetsSummary, emptySetIds, nextPickerSort, nextSetSort,
  selectSetRow, setShownDate, submitSetRename, visibleSets,
  type SetSort, type SetSortKey,
} from "../lib/manageSets";
import { duplicateSetById } from "../lib/setActions";
import { SET_CATALOG_CHANGED, SET_CHANGED } from "../lib/setChanges";
import { TRACKS_REMOVED } from "../lib/libraryRemoval";
import { formatSetDuration } from "../lib/setDuration";
import { ArrowDown, ArrowUp, ArrowUpDown, Calendar, Clock, Copy, ListPlus, Pencil, Search, Trash2, X } from "../lib/icons";
import { isMacPlatform } from "../lib/settingsWindow";
import type { DJSet, SetSummary } from "../lib/types";
import { FAB, FAB_PLAIN, FAB_SMALL } from "./library/LibraryActionFabs";
import { BarIcon, useIconPlay } from "./layout/BarIcons";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Button } from "./ui/button";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { Input } from "./ui/input";
import { LoadingLine } from "./ui/LoadingLine";
import { SearchField } from "./ui/SearchField";
import { Tip } from "./ui/tooltip";
import { useListMotion } from "../lib/useListMotion";

interface Props {
  dialog?: { open: boolean; onOpenChange(open: boolean): void };
  mode?: "dialog" | "popover";
  openSetId: number | null;
  onPickSet?(set: SetSummary): void;
  onCreated?(set: DJSet): void;
  onChanged(deleted: number[]): void;
}

const tracks = (n: number) => (n === 1 ? "1 κομμάτι" : `${n} κομμάτια`);
const sortKeys = Object.keys(SET_SORT_LABELS) as SetSortKey[];
/** The sort switch shows an icon for each sort (the owner, 2026-12-28); its words live in the tooltip and the label. */
const SORT_FACE: Record<SetSortKey, { icon: typeof Calendar; by: string; desc: string; asc: string }> = {
  date: { icon: Calendar, by: "Ταξινόμηση κατά ημερομηνία", desc: "νεότερα πρώτα", asc: "παλαιότερα πρώτα" },
  duration: { icon: Clock, by: "Ταξινόμηση κατά διάρκεια", desc: "μεγαλύτερα πρώτα", asc: "μικρότερα πρώτα" },
};
/** The part of a row's second line that the list is sorted by. */
const SORTED_PART = "font-semibold text-cm-muted";
const RENAME_SHOWN = "group-hover/set-row:pointer-events-auto group-hover/set-row:opacity-100 group-has-[:focus-visible]/set-row:pointer-events-auto group-has-[:focus-visible]/set-row:opacity-100";
const ROW_ACTION = cn("pointer-events-none size-7 opacity-0 motion-safe:transition-opacity motion-safe:duration-150", RENAME_SHOWN);
const ROW_REVEAL = "group-hover/set-row:block group-has-[:focus-visible]/set-row:block";
const SET_CURRENT = "shadow-[inset_2px_0_0_var(--color-cm-cyan)]";

function shownDate(set: SetSummary): string {
  const date = new Date(setShownDate(set));
  return Number.isNaN(date.getTime()) ? setShownDate(set)
    : date.toLocaleDateString("el-GR", { day: "numeric", month: "short", year: "numeric" });
}

export function SetRenameField({ set, onClose, onRenamed }: {
  set: Pick<SetSummary, "id" | "title">;
  onClose(restoreFocus: boolean): void;
  onRenamed(set: DJSet): void;
}) {
  const editor = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // Blur and Enter share the same submission.
  const submission = useRef<Promise<void> | null>(null);
  const [saving, setSaving] = useState(false);

  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  function finish(draft: string | null, restoreFocus: boolean) {
    if (submission.current) return submission.current;
    setSaving(true);
    submission.current = submitSetRename(set, draft).then(result => {
      if (result.status === "failed") {
        toast.error("Δεν ήταν δυνατή η μετονομασία του set", { description: result.message });
        setSaving(false);
        submission.current = null;
        return;
      }
      onClose(restoreFocus && !!editor.current?.contains(document.activeElement));
      if (result.status === "cancelled") return;
      toast.success(`Το set λέγεται τώρα «${result.set.title}»`);
      onRenamed(result.set);
    });
    return submission.current;
  }

  return (
    <div ref={editor} data-set-rename-field aria-busy={saving}
      onClick={event => event.stopPropagation()}
      onKeyUp={event => event.stopPropagation()}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget) && input.current) void finish(input.current.value, false);
      }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          void finish(null, true);
        } else if (event.key === "Enter" && event.target === input.current) {
          event.preventDefault();
          void finish(input.current.value, true);
        }
      }}>
      <Input ref={input} aria-label="Νέο όνομα set" defaultValue={set.title} readOnly={saving}
        autoComplete="off" autoCorrect="off" spellCheck={false} className="h-7 px-2 text-sm select-text" />
    </div>
  );
}

/** With `actions` (the picker) the pencil is followed by copy and delete, on the row under the pointer or the focus. */
export function ManageSetRow({ set, current, selected, sortKey, onRenamed, onSelect, actions }: {
  set: SetSummary;
  current: boolean;
  selected: boolean;
  sortKey?: SetSortKey;
  onRenamed(set: DJSet): void;
  onSelect(keys: { shift: boolean; toggle: boolean }): void;
  actions?: { busy: boolean; duplicate(): void; remove(): void };
}) {
  const titleId = useId();
  const rowButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [editing, setEditing] = useState(false);
  useLayoutEffect(() => {
    if (!editing && restoreFocus.current) {
      restoreFocus.current = false;
      rowButton.current?.focus({ preventScroll: true });
    }
  }, [editing]);
  const date = shownDate(set);
  const length = set.track_count ? `${tracks(set.track_count)} · ${formatSetDuration(set.duration_seconds)}` : "κενό";
  // A sorted list's second line always says the date, the tracks and the length, and the one the list is sorted by
  // is bold (the owner, 2026-12-28: until then it said only the sorted one).
  const part = (text: string, sorted: boolean) => (sorted ? <span className={SORTED_PART}>{text}</span> : text);
  const sortedDetail = (
    <>
      {part(date, sortKey === "date")}{" · "}{set.track_count ? `${tracks(set.track_count)} · ` : ""}
      {part(set.track_count ? formatSetDuration(set.duration_seconds) : "κενό", sortKey === "duration")}
    </>
  );
  const detailClass = "min-w-0 truncate text-xs text-cm-faint";
  return (
    <li role="row" aria-selected={selected} data-current={current || undefined} className={cn("group/set-row relative min-w-0 select-none",
      // The open set and a selected row look different (the owner, 2026-12-12): the open set has the cyan bar and its
      // name in cyan and no fill; only a selected row is filled.
      current && SET_CURRENT,
      selected ? "aria-selected:bg-cm-cyan/[0.14] aria-selected:hover:bg-cm-cyan/[0.18] dark:aria-selected:bg-cm-cyan/[0.12] dark:aria-selected:hover:bg-cm-cyan/[0.15]" : "hover:bg-cm-contrast/5")}>
      {editing ? (
        <div role="gridcell" className="px-2 py-1">
          <SetRenameField set={set} onRenamed={onRenamed} onClose={focusRow => {
            restoreFocus.current = focusRow;
            setEditing(false);
          }} />
          {sortKey && <span className={cn(detailClass, "block")}>{sortedDetail}</span>}
        </div>
      ) : (
        <>
          <div role="gridcell">
            <button ref={rowButton} type="button" data-set-row-pick aria-current={current || undefined} aria-labelledby={titleId}
              aria-describedby={`${titleId}-detail`}
              onMouseDown={event => { if (event.shiftKey) event.preventDefault(); }}
              onClick={event => {
                const mac = isMacPlatform();
                if (mac && event.ctrlKey) return;
                onSelect({ shift: event.shiftKey, toggle: mac ? event.metaKey : event.ctrlKey });
              }}
              onKeyDown={event => {
                if (event.key === "F2") {
                  event.preventDefault();
                  if (!event.repeat) setEditing(true);
                  return;
                }
                if (event.key !== " " && event.key !== "Enter") return;
                event.preventDefault();
                if (!event.repeat) onSelect({ shift: false, toggle: event.key === " " });
              }}
              className={cn("block w-full min-w-0 cursor-pointer px-2 py-2 text-left text-sm text-cm-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cm-cyan",
                actions ? "group-hover/set-row:pr-24 group-has-[:focus-visible]/set-row:pr-24" : "group-hover/set-row:pr-8 group-has-[:focus-visible]/set-row:pr-8")}>
              <span className="flex items-baseline gap-1">
                <span id={titleId} title={set.title} className={cn("min-w-0 truncate", current && "font-semibold text-cm-cyan")}>{set.title}</span>
                {!sortKey && <span id={`${titleId}-detail`} className={cn(detailClass, "hidden max-w-[calc(100%-1.25rem)] shrink-0 text-2xs", ROW_REVEAL)}>{length} · {date}</span>}
              </span>
              {sortKey && <span id={`${titleId}-detail`} className={cn(detailClass, "block")}>{sortedDetail}</span>}
            </button>
          </div>
          <div role="gridcell" className="pointer-events-none absolute inset-y-0 right-1 flex items-center">
            <Tip text="Μετονομασία">
              <Button type="button" size="icon-sm" variant="ghost" className={ROW_ACTION}
                aria-label={`Μετονομασία «${set.title}»`} onClick={() => setEditing(true)}>
                <Pencil aria-hidden="true" />
              </Button>
            </Tip>
            {actions && <>
              <Tip text="Δημιουργία αντιγράφου">
                <Button type="button" size="icon-sm" variant="ghost" className={ROW_ACTION} disabled={actions.busy}
                  aria-label={`Δημιουργία αντιγράφου του «${set.title}»`} onClick={actions.duplicate}>
                  <Copy aria-hidden="true" />
                </Button>
              </Tip>
              <Tip text="Διαγραφή set">
                <Button type="button" size="icon-sm" variant="ghost" className={cn(ROW_ACTION, "hover:bg-cm-rose/12 hover:text-cm-rose")} disabled={actions.busy}
                  aria-label={`Διαγραφή του «${set.title}»`} onClick={actions.remove}>
                  <Trash2 aria-hidden="true" />
                </Button>
              </Tip>
            </>}
          </div>
        </>
      )}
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
    <div data-set-selection-bar className="shrink-0 border-t border-cm-contrast/10 px-3 py-2">
      <div ref={bar} className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {emptyCount > 0 && (
          <Button ref={emptyButton} type="button" size="xs" variant="outline" disabled={pending} onClick={onSelectEmpty}
            className={inline ? "order-1" : undefined}>
            Επιλογή κενών ({emptyCount})
          </Button>
        )}
        {count > 0 && (
          <div className={inline ? "contents" : "flex flex-1 items-center justify-between gap-2"}>
            <div ref={summary} className="flex shrink-0 items-center gap-2">
              <span className="whitespace-nowrap text-xs text-cm-faint" aria-live="polite">Επιλεγμένα: <strong className="font-bold tabular-nums text-cm-text">{count}</strong></span>
              <Tip text="Καθαρισμός επιλογής" side="top">
                <button type="button" aria-label="Καθαρισμός επιλογής" onClick={onClear}
                  className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-cm-muted transition-colors hover:bg-cm-cyan/15 hover:text-cm-cyan focus-visible:outline-2 focus-visible:outline-cm-cyan">
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </Tip>
            </div>
            <Button ref={deleteButton} type="button" variant="destructive" size="xs" disabled={pending} onClick={onDelete}
              className={cn("ml-auto", inline && "order-2")}><Trash2 aria-hidden="true" />Διαγραφή…</Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The list and its actions, shared by the management dialog and the picker. */
export function ManageSetsList({ dialog, mode = "dialog", openSetId, onPickSet, onCreated, onChanged }: Props) {
  const picker = mode === "popover";
  const dialogLayout = mode === "dialog";
  const shownNow = dialog?.open ?? true;
  const [sets, setSets] = useState<SetSummary[] | null>(null);
  const [filter, setFilter] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [sort, setSort] = useState<SetSort>(picker ? DEFAULT_PICKER_SORT : null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const [failed, setFailed] = useState(false);
  const reload = useRef<() => void>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const selectionAnchor = useRef<number | null>(null);
  const searchBox = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const listScroll = useRef<HTMLDivElement>(null);
  const scrolledToCurrent = useRef(false);
  const focusSearchAfterDelete = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  /** The set a row's bin asked about; null while the question is about the selection. Kept while the question fades out. */
  const [single, setSingle] = useState<SetSummary | null>(null);
  const [copying, setCopying] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingNewSet = useRef(false);
  const newSetInput = useRef<HTMLInputElement>(null);
  const newSetButton = useRef<HTMLButtonElement>(null);
  const restoreNewSetFocus = useRef(false);
  const [listRevision, setListRevision] = useState(0);
  const rows = useListMotion<HTMLUListElement>();
  const searchGlyph = useIconPlay();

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
    // A copy adds its tracks one by one, each with its own event: the list is read once, when it is done.
    if (!shownNow || deleting || copying) return;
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
  }, [shownNow, deleting, copying]);

  useLayoutEffect(() => {
    if (!picker || sets === null || scrolledToCurrent.current) return;
    scrolledToCurrent.current = true;
    listScroll.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [picker, sets]);

  const creating = draft !== null;
  useLayoutEffect(() => {
    if (creating) newSetInput.current?.focus();
    else if (restoreNewSetFocus.current) {
      restoreNewSetFocus.current = false;
      newSetButton.current?.focus({ preventScroll: true });
    }
  }, [creating]);

  const shown = visibleSets(sets ?? [], filter, sort);
  const empties = emptySetIds(shown);
  const unselectedEmpties = empties.filter(id => !selected.has(id));
  const chosen = (sets ?? []).filter(set => selected.has(set.id));
  const doomed = single ? [single] : chosen;
  const pending = refreshing || failed || deleting;
  const hasFilter = !!filter.trim();

  function select(set: SetSummary, keys: { shift: boolean; toggle: boolean }) {
    const next = selectSetRow(shown.map(row => row.id), selected, selectionAnchor.current, set.id, keys, openSetId, picker && !!onPickSet);
    selectionAnchor.current = next.anchor;
    setSelected(next.selected);
    if (next.open) onPickSet?.(set);
  }

  function movePickerFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const search = searchInput.current;
    const fromSearch = event.target === search;
    const row = (event.target as Element).closest?.('[role="row"]')?.querySelector<HTMLButtonElement>("[data-set-row-pick]");
    if ((!fromSearch && !row) || (fromSearch && event.key === "ArrowUp")) return;
    const buttons = Array.from(listScroll.current?.querySelectorAll<HTMLButtonElement>("[data-set-row-pick]") ?? []);
    const index = row ? buttons.indexOf(row) : -1;
    const next = event.key === "ArrowDown" ? buttons[index + 1] : buttons[index - 1] ?? search;
    event.preventDefault();
    next?.focus();
  }

  function closeNewSet(restoreFocus: boolean) {
    restoreNewSetFocus.current = restoreFocus;
    setDraft(null);
  }

  async function saveNewSet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = draft?.trim();
    if (!title || savingNewSet.current) return;
    savingNewSet.current = true;
    setSaving(true);
    try {
      const created = await api.createSet(title);
      toast.success(`Δημιουργήθηκε το set «${created.title}»`);
      closeNewSet(true);
      onCreated?.(created);
    } catch (error) {
      toast.error("Δεν ήταν δυνατή η δημιουργία του set", { description: apiMessage(error) });
    } finally {
      savingNewSet.current = false;
      setSaving(false);
    }
  }

  function closeSearch() {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && searchBox.current?.contains(focused)) focused.blur();
    setSearchOpen(false);
  }

  function resetListMotion() {
    // Ordinarily, sort and filter remount the list so a whole-list change does not animate.
    // Keep an editor in any row that stays visible so it can still show a failed blur save.
    if (!listScroll.current?.querySelector("[data-set-rename-field]")) setListRevision(current => current + 1);
  }

  function updateFilter(next: string) {
    resetListMotion();
    setFilter(next);
  }

  function renameComplete(renamed: DJSet) {
    setSets(current => current?.map(set => set.id === renamed.id ? { ...set, title: renamed.title } : set) ?? null);
    onChanged([]);
  }

  async function deleteChosen() {
    if (pending || !doomed.length) return;
    setDeleting(true);
    const result = await deleteSetsOneByOne(doomed.map(({ id, title }) => ({ id, title })));
    const summary = deleteSetsSummary(result);
    if (summary.ok) toast.success(summary.title);
    else toast.error(summary.title, { description: summary.description });
    // Keep failed deletions of a selection selected for a retry. A row's own bin leaves the rest of the selection alone.
    if (!single) setSelected(new Set(result.failed.map(set => set.id)));
    if (result.deleted.length) {
      const deleted = result.deleted.map(set => set.id);
      if (picker) {
        focusSearchAfterDelete.current = true;
        setSets(current => current?.filter(set => !deleted.includes(set.id)) ?? null);
      }
      onChanged(deleted);
    }
    setConfirming(false);
    setDeleting(false);
  }

  async function duplicate(set: SetSummary) {
    if (copying) return;
    setCopying(true);
    try {
      const copy = await duplicateSetById(set.id, set.title);
      toast.success(`Δημιουργήθηκε αντίγραφο: ${copy.title}`);
    } catch (error) {
      toast.error("Δεν ήταν δυνατή η δημιουργία αντιγράφου", { description: apiMessage(error) });
    } finally {
      setCopying(false);
      onChanged([]);
    }
  }

  function askDelete(set: SetSummary | null) {
    setSingle(set);
    setConfirming(true);
  }

  function selectEmpty() {
    setSelected(current => new Set([...current, ...unselectedEmpties]));
  }

  const sortSwitch = (
    // One field: the sort glyph as its caption, then an icon key for each sort, the picked one with its direction.
    <div className="inline-flex min-w-0 shrink-0 items-center rounded-lg border surface-field p-0.5">
      <ArrowUpDown aria-hidden="true" className="mx-1.5 size-3.5 shrink-0 text-cm-faint" />
      <ChoiceSwitch bare size="xs" value={sort?.key ?? ""} onChange={key => {
        if (!key) return;
        if (picker) {
          resetListMotion();
          setSort(current => nextPickerSort(current, key));
        } else {
          resetListMotion();
          setSort(current => nextSetSort(current, key));
        }
      }}
        ariaLabel="Ταξινόμηση"
        options={sortKeys.map(key => {
          const picked = sort?.key === key;
          const face = SORT_FACE[key];
          const Glyph = face.icon;
          const Direction = picked && (sort.desc ? ArrowDown : ArrowUp);
          const order = picked ? (sort.desc ? face.desc : face.asc) : "";
          const again = !picker && picked && !sort.desc ? "Πάτα ξανά για κατάργηση ταξινόμησης" : "Πάτα ξανά για αντίστροφη σειρά";
          return {
            value: key,
            label: SET_SORT_LABELS[key],
            renderButton: props => (
              <Tip text={picked ? `${SET_SORT_LABELS[key]}: ${order}. ${again}` : face.by}>
                {/* 24 px keys with 14 and 12 px glyphs: every box stands on whole pixels. */}
                <button {...props} aria-label={picked ? `${SET_SORT_LABELS[key]}, ${order}` : SET_SORT_LABELS[key]}
                  className={cn(props.className, "inline-flex items-center gap-0.5 px-2")}>
                  <Glyph aria-hidden="true" className="size-3.5 shrink-0" />
                  {Direction && <Direction aria-hidden="true" className="size-3 shrink-0" />}
                </button>
              </Tip>
            ),
          };
        })} />
    </div>
  );

  const list = (
    <div data-manage-sets={mode} aria-busy={refreshing} className="flex min-h-0 min-w-0 flex-1 flex-col"
      onKeyDown={picker ? movePickerFocus : undefined}>
      {picker && (
        <div className="shrink-0 border-b border-cm-contrast/10 px-2 py-1.5">
          <div className="flex items-center gap-1">
            <SearchField ref={searchInput} size="sm" type="search" aria-label="Φίλτρο sets" placeholder="Αναζήτηση set…"
              wrapperClassName="flex-1" value={filter} onChange={event => updateFilter(event.target.value)} onKeyDown={event => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                if (!event.repeat && shown[0]) select(shown[0], { shift: false, toggle: false });
              }} />
            {sortSwitch}
          </div>
          {draft === null ? (
            <Button ref={newSetButton} data-set-picker-new type="button" size="sm" variant="ghost"
              className="mt-1 w-full justify-start" onClick={() => setDraft("")}>
              <ListPlus aria-hidden="true" className="size-4 text-cm-muted" />Νέο set
            </Button>
          ) : (
            <form data-set-picker-new aria-busy={saving} className="mt-1 flex items-center gap-2"
              onBlur={event => {
                if (!draft.trim() && !event.currentTarget.contains(event.relatedTarget)) closeNewSet(false);
              }}
              onKeyDown={event => {
                if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                event.stopPropagation();
                if (!savingNewSet.current) closeNewSet(true);
              }}
              onSubmit={saveNewSet}>
              <Input ref={newSetInput} aria-label="Τίτλος νέου set" placeholder="Τίτλος set" value={draft} readOnly={saving}
                onChange={event => setDraft(event.target.value)} className="h-8 text-sm"
                autoComplete="off" autoCorrect="off" spellCheck={false} />
              <Button type="submit" variant="outline" size="xs" disabled={saving || !draft.trim()}>Αποθήκευση</Button>
            </form>
          )}
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={listScroll} className={cn("scroll-fade-y flex-1 cm-no-scrollbar overflow-y-auto px-1.5 pt-2",
          picker ? "min-h-40" : "min-h-0", "overscroll-contain",
          picker && !failed && sets !== null && !shown.length && "grid place-items-center")}>
          {dialogLayout && <div className="mb-2 ml-1.5">{sortSwitch}</div>}
          {failed && (
            <Button type="button" size="xs" variant="outline" className="m-2" onClick={() => reload.current?.()}>Επανάληψη φόρτωσης</Button>
          )}
          {sets === null ? (!failed && <LoadingLine label="Φόρτωση sets…" className="py-6" />)
            : !shown.length ? <p className={cn("p-3 text-sm text-cm-faint", picker && "text-center")}>{sets.length ? "Κανένα set δεν ταιριάζει στο φίλτρο." : "Δεν υπάρχουν sets."}</p>
              : (
                <ul key={listRevision} ref={rows} role="grid" aria-label="Sets" aria-multiselectable="true"
                  className="divide-y divide-cm-contrast/8">
                  {shown.map(set => (
                    <ManageSetRow key={set.id} set={set} current={set.id === openSetId} selected={selected.has(set.id)} sortKey={sort?.key}
                      onRenamed={renameComplete} onSelect={keys => select(set, keys)}
                      actions={picker ? { busy: pending || copying, duplicate: () => { void duplicate(set); }, remove: () => askDelete(set) } : undefined} />
                  ))}
                </ul>
              )}
          {picker && !chosen.length && unselectedEmpties.length > 0 && (
            <Button type="button" size="xs" variant="ghost" className="w-full justify-start text-cm-muted" disabled={pending}
              onClick={() => { searchInput.current?.focus(); selectEmpty(); }}>
              Επιλογή κενών ({unselectedEmpties.length})
            </Button>
          )}
        </div>
        {!picker && <div data-set-fabs className="pointer-events-none absolute inset-x-3 bottom-2 z-10 flex min-w-0 items-center justify-end gap-2">
          <div ref={searchBox} data-set-search={searchOpen ? "open" : "closed"}
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false); }}
            onKeyDown={event => { if (event.key === "Escape" && searchOpen) { event.preventDefault(); closeSearch(); } }}
            className={cn(FAB, FAB_PLAIN, FAB_SMALL, "min-w-0 cursor-auto", searchOpen ? "flex-1 gap-2 px-3 focus-within:border-cm-cyan/50 focus-within:ring-[3px] focus-within:ring-cm-cyan/15"
              : hasFilter ? "max-w-full shrink" : "w-8")}>
            {searchOpen ? <Search aria-hidden="true" className="size-4 shrink-0 text-cm-cyan" /> : (
              <Tip text="Αναζήτηση sets" side="top">
                <button type="button" aria-label="Αναζήτηση sets" aria-expanded={false} {...searchGlyph.hover}
                  onFocus={() => searchInput.current?.focus()} onClick={() => searchInput.current?.focus()}
                  className={cn("flex h-full min-w-0 cursor-pointer items-center justify-center gap-2 rounded-full px-2 text-sm", hasFilter && "pr-0 text-cm-cyan")}>
                  <BarIcon ref={searchGlyph.icon} icon={Search} className="size-4 shrink-0" />
                  {hasFilter && <span className="truncate" title={filter}>{filter}</span>}
                </button>
              </Tip>
            )}
            <input ref={searchInput} type="search" value={filter} tabIndex={searchOpen ? 0 : -1}
              aria-label="Φίλτρο sets" placeholder="Όνομα set…" autoComplete="off" autoCorrect="off" spellCheck={false}
              onFocus={() => setSearchOpen(true)} onChange={event => updateFilter(event.target.value)}
              className={cn("appearance-none text-sm text-cm-text outline-none placeholder:text-cm-faint [&::-webkit-search-cancel-button]:appearance-none",
                searchOpen ? "min-w-0 flex-1" : "w-0 opacity-0")} />
            {hasFilter && (
              <Tip text="Καθαρισμός αναζήτησης" side="top">
                <button type="button" aria-label="Καθαρισμός αναζήτησης" onMouseDown={event => event.preventDefault()}
                  onClick={() => { if (searchOpen) searchInput.current?.focus(); updateFilter(""); }}
                  className={cn("grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-cm-faint hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan",
                    !searchOpen && "mx-1")}>
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </Tip>
            )}
          </div>
        </div>}
      </div>
      {(!picker || chosen.length > 0) && (
        <SetSelectionBar count={chosen.length} emptyCount={unselectedEmpties.length} pending={pending}
          onSelectEmpty={selectEmpty}
          onClear={() => { if (picker) searchInput.current?.focus(); setSelected(new Set()); }} onDelete={() => askDelete(null)} />
      )}
    </div>
  );

  return (
    <>
      {dialog ? (
        <Dialog open={dialog.open} onOpenChange={next => { if (!deleting) dialog.onOpenChange(next); }}>
          <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl"
            onEscapeKeyDown={event => {
              // Radix sees Escape in capture, before the editor can handle it.
              if (event.target instanceof Element && event.target.closest("[data-set-rename-field]")) event.preventDefault();
              else if (searchOpen) { event.preventDefault(); closeSearch(); }
            }}>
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
        <DialogContent showCloseButton={false} onOpenAutoFocus={event => { event.preventDefault(); cancelButton.current?.focus(); }}
          onCloseAutoFocus={picker ? event => {
            if (!focusSearchAfterDelete.current) return;
            focusSearchAfterDelete.current = false;
            event.preventDefault();
            searchInput.current?.focus({ preventScroll: true });
          } : undefined}>
          <DialogHeader>
            <DialogTitle>{doomed.length === 1 ? "Διαγραφή set" : `Διαγραφή ${doomed.length} sets`}</DialogTitle>
            <DialogDescription>{deleteSetsMessage(doomed.length)}</DialogDescription>
          </DialogHeader>
          <ul className="max-h-48 list-disc space-y-0.5 overflow-y-auto pl-5 text-sm text-cm-text">
            {doomed.map(set => <li key={set.id}>{set.title} <span className="text-cm-faint">({tracks(set.track_count)})</span></li>)}
          </ul>
          <DialogFooter>
            <Button ref={cancelButton} variant="outline" disabled={deleting} onClick={() => setConfirming(false)}><X aria-hidden="true" />Ακύρωση</Button>
            <Button variant="destructive" disabled={pending || !doomed.length} onClick={() => { void deleteChosen(); }}><Trash2 aria-hidden="true" />{deleting ? "Διαγραφή…" : "Διαγραφή"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
