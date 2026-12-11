import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { apiMessage } from "../lib/facets";
import {
  SET_SORT_LABELS, deleteSetsMessage, deleteSetsOneByOne, deleteSetsSummary, emptySetIds, setShownDate, visibleSets,
  type SetSort, type SetSortKey,
} from "../lib/manageSets";
import { SET_CATALOG_CHANGED, SET_CHANGED } from "../lib/setChanges";
import { TRACKS_REMOVED } from "../lib/libraryRemoval";
import { formatSetDuration } from "../lib/setDuration";
import { Pencil, Search, Trash2 } from "../lib/icons";
import type { SetSummary } from "../lib/types";
import RenameSetDialog from "./RenameSetDialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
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
  onChanged(deleted: number[]): void;
}

const tracks = (n: number) => (n === 1 ? "1 κομμάτι" : `${n} κομμάτια`);
const sortKeys = Object.keys(SET_SORT_LABELS) as SetSortKey[];

function shownDate(set: SetSummary): string {
  const date = new Date(setShownDate(set));
  return Number.isNaN(date.getTime()) ? setShownDate(set)
    : date.toLocaleDateString("el-GR", { day: "numeric", month: "short", year: "numeric" });
}

export function ManageSetRow({ set, current, checked, onToggle, onRename, onSelect }: {
  set: SetSummary;
  current: boolean;
  checked: boolean;
  onToggle(): void;
  onRename(): void;
  onSelect?(): void;
}) {
  const checkboxId = useId();
  const titleClass = cn("col-start-2 row-start-1 min-w-0 cursor-pointer text-sm text-cm-text", !current && "col-span-2");
  const detailClass = "col-span-2 col-start-2 row-start-2 min-w-0 break-words text-xs text-cm-faint";
  const details = `${set.track_count ? `${tracks(set.track_count)} · ${formatSetDuration(set.duration_seconds)}` : "κενό"} · ${shownDate(set)}`;
  return (
    <li className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-2 px-2 py-2 hover:bg-cm-contrast/[0.03]">
      <input id={checkboxId} type="checkbox" className="col-start-1 row-span-2 row-start-1 size-4 cursor-pointer accent-cm-cyan"
        aria-label={`Επιλογή «${set.title}»`} checked={checked} onChange={onToggle} />
      {onSelect ? (
        <button type="button" aria-current={current || undefined} title={set.title} onClick={onSelect}
          className={cn(titleClass, "justify-self-start rounded-sm text-left [overflow-wrap:anywhere] hover:text-cm-cyan focus-visible:outline-2 focus-visible:outline-cm-cyan")}>
          {set.title}
        </button>
      ) : (
        <label htmlFor={checkboxId} title={set.title} className={cn(titleClass, "truncate")}>{set.title}</label>
      )}
      {current && <span className="col-start-3 row-start-1 rounded border border-cm-cyan/30 px-1 text-2xs text-cm-cyan">ανοιχτό</span>}
      {onSelect ? <span className={detailClass}>{details}</span> : <label htmlFor={checkboxId} className={cn(detailClass, "cursor-pointer")}>{details}</label>}
      <Tip text="Μετονομασία…">
        <Button type="button" size="icon-sm" variant="ghost" className="col-start-4 row-span-2 row-start-1"
          aria-label={`Μετονομασία «${set.title}»`} onClick={onRename}>
          <Pencil />
        </Button>
      </Tip>
    </li>
  );
}

/** The list and its actions, shared by the left panel and the management dialog. */
export function ManageSetsList({ active = true, dialog, openSetId, onSelectSet, onChanged }: Props) {
  const shownNow = dialog?.open ?? active;
  const [sets, setSets] = useState<SetSummary[] | null>(null);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<SetSort>({ key: "date", desc: true });
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [renaming, setRenaming] = useState<SetSummary | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const [failed, setFailed] = useState(false);
  const reload = useRef<() => void>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  // A deleted set fades out and the rows under it slide up; a new filter or order swaps the list at once (its key).
  const rows = useListMotion<HTMLUListElement>();

  const dialogOpen = dialog?.open;
  useEffect(() => {
    if (!dialogOpen) return;
    setSets(null);
    setFilter("");
    setSelected(new Set());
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
  const chosen = (sets ?? []).filter(set => selected.has(set.id));
  const pending = refreshing || failed || deleting;

  function toggle(id: number) {
    setSelected(current => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function sortBy(key: SetSortKey) {
    setSort(current => (current.key === key ? { key, desc: !current.desc } : { key, desc: key !== "name" }));
  }

  async function deleteChosen() {
    if (pending || !chosen.length) return;
    setDeleting(true);
    const result = await deleteSetsOneByOne(chosen.map(({ id, title }) => ({ id, title })));
    setConfirming(false);
    const summary = deleteSetsSummary(result);
    if (summary.ok) toast.success(summary.title);
    else toast.error(summary.title, { description: summary.description });
    // The ones that failed stay ticked, so another try is one click.
    setSelected(new Set(result.failed.map(set => set.id)));
    if (result.deleted.length) onChanged(result.deleted.map(set => set.id));
    setDeleting(false);
  }

  const deleteButton = (
    <Button type="button" variant="destructive" size={dialog ? "default" : "xs"} disabled={pending || !chosen.length}
      onClick={() => setConfirming(true)}>
      <Trash2 /> Διαγραφή επιλεγμένων…
    </Button>
  );

  const list = (
    <div data-manage-sets={dialog ? "dialog" : "panel"} aria-busy={refreshing}
      className={cn("min-h-0 min-w-0", dialog
        ? "flex flex-1 flex-col gap-3"
        : "scroll-fade-y flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 py-2")}>
      <div className="flex flex-wrap items-center gap-2">
        <div className={cn("relative", dialog ? "min-w-40 flex-1" : "w-full")}>
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 z-10 size-4 -translate-y-1/2 text-cm-faint" />
          <Input value={filter} onChange={event => setFilter(event.target.value)} placeholder="φίλτρο ονόματος…"
            aria-label="Φίλτρο sets" className="h-8 pl-8 text-sm" />
        </div>
        <ChoiceSwitch size="xs" value={sort.key} onChange={sortBy} ariaLabel="Ταξινόμηση" className="max-w-full flex-wrap"
          options={sortKeys.map(key => {
            const label = <>{SET_SORT_LABELS[key]}{sort.key === key && <span aria-hidden="true">{sort.desc ? " ↓" : " ↑"}</span>}</>;
            return {
              value: key,
              label,
              renderButton: props => (
                <Tip text="Πάτα ξανά για αντίστροφη σειρά" off={sort.key !== key}>
                  <button {...props}>{label}</button>
                </Tip>
              ),
            };
          })} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button type="button" size="xs" variant="outline" disabled={pending || !empties.length}
          onClick={() => setSelected(current => new Set([...current, ...empties]))}>
          Επιλογή όλων των κενών{empties.length ? ` (${empties.length})` : ""}
        </Button>
        {selected.size > 0 && (
          <Button type="button" size="xs" variant="ghost" onClick={() => setSelected(new Set())}>Καθαρισμός επιλογής</Button>
        )}
        <span className="ml-auto text-cm-faint" aria-live="polite">{chosen.length ? `Επιλεγμένα: ${chosen.length}` : ""}</span>
      </div>
      {!dialog && deleteButton}
      <div className={cn("rounded-lg border border-cm-contrast/10", dialog && "min-h-0 flex-1 overflow-y-auto")}>
        {failed && (
          <Button type="button" size="xs" variant="outline" className="m-2" onClick={() => reload.current?.()}>Επανάληψη φόρτωσης</Button>
        )}
        {sets === null ? (!failed && <LoadingLine label="Φόρτωση sets…" className="py-6" />)
          : !shown.length ? <p className="p-3 text-sm text-cm-faint">{sets.length ? "Κανένα set δεν ταιριάζει στο φίλτρο." : "Δεν υπάρχουν sets."}</p>
            : (
              <ul key={`${filter}|${sort.key}|${sort.desc}`} ref={rows} className="divide-y divide-cm-contrast/8">
                {shown.map(set => (
                  <ManageSetRow key={set.id} set={set} current={set.id === openSetId} checked={selected.has(set.id)}
                    onToggle={() => toggle(set.id)} onRename={() => setRenaming(set)}
                    onSelect={onSelectSet && (() => onSelectSet(set.id))} />
                ))}
              </ul>
            )}
      </div>
    </div>
  );

  return (
    <>
      {dialog ? (
        <Dialog open={dialog.open} onOpenChange={next => { if (!deleting) dialog.onOpenChange(next); }}>
          <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Διαχείριση sets</DialogTitle>
              <DialogDescription>Όλα τα sets σου. Τσέκαρε όσα θέλεις να σβήσεις ή άλλαξε όνομα σε ένα. Τα κομμάτια δεν αγγίζονται.</DialogDescription>
            </DialogHeader>
            {list}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => dialog.onOpenChange(false)}>Κλείσιμο</Button>
              {deleteButton}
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
