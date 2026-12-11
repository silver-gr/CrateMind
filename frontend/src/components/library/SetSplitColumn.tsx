// «Ενεργό set δίπλα στα Αρχεία»: the active set beside the Library's table (pages/Library.tsx), as «Χτίσιμο set» draws
// its rows (components/SetColumn.tsx, lib/useSetEditor.ts), about 980 px wide and resizable. A track dropped on it from
// the table or «Ιστορικό» is appended. Plan: .omc/plans/2026-12-10-library-set-split.md §2.8.
import { memo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import SetColumn from "../SetColumn";
import SetSelect from "../SetSelect";
import AddToOtherSetMenu from "../AddToOtherSetMenu";
import { setsPlaceholder, type SetsState } from "../LibraryTools";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../ui/EmptyState";
import { LoadingLine } from "../ui/LoadingLine";
import { ResizeHandle } from "../ui/ResizeHandle";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { announceExport } from "../../lib/exportDone";
import { exportForRekordbox } from "../../lib/rekordboxExport";
import { apiMessage } from "../../lib/facets";
import { deleteSetAndCleanUp, duplicateSetById } from "../../lib/setActions";
import { SET_EXPORTS, setMenuEntries, type SetExportFormat } from "../../lib/menus/setMenu";
import { prepHref } from "../../lib/prepQueue";
import SetActions from "../SetActions";
import ManageSetsDialog from "../ManageSetsDialog";
import GigPrepDialog from "../GigPrepDialog";
import DeleteSetDialog from "../DeleteSetDialog";
import RenameSetDialog from "../RenameSetDialog";
import { ActionContextMenu } from "../ui/context-menu";
import SetStatsLine from "../SetStatsLine";
import { PLAY_LOGGED } from "../../lib/playHistory";
import { useSetMixButton } from "../../lib/mix/useSetMixButton";
import { useSetEditor } from "../../lib/useSetEditor";
import { useBrowseList } from "../../lib/browseTarget";
import { useTrackDrop } from "../../lib/trackDrag";
import { useResizable } from "../../lib/useResizable";
import { usePlayer } from "../../lib/player";
import { setPref, usePref } from "../../lib/prefs";
import { planFor } from "../../lib/setClock";
import { useSetClockDrift } from "../../lib/useSetClockDrift";
import { SPLIT_KEY } from "../../lib/pagePanels";
import { cn } from "../../lib/cn";
import { ListMusic } from "../../lib/icons";
import type { MenuSource } from "../../lib/menus/entries";
import type { TrackMenuSubject } from "../../lib/menus/useTrackMenu";
import { SET_SPLIT_DEFAULT, SET_SPLIT_MAX, SET_SPLIT_MIN, SPLIT_EMPTY_HINT, SPLIT_WIDTH_KEY, splitWidth } from "../../lib/librarySplit";
import type { DJSet, SetTrackRow, Track } from "../../lib/types";

const NO_ROWS: SetTrackRow[] = [];

function SetSplitColumn({
  room, sets, setsState, activeSetId, onActiveSetChange, onCreateSet, onRetrySets, onSetsChanged, trackMenu, selectedTrackId,
  onOpenTrack, addToSet, onDropTrack,
}: {
  /** The most the column may take; null while the split has no room, and the column is then hidden (still mounted). */
  room: number | null;
  sets: DJSet[];
  setsState: SetsState;
  activeSetId: number | null;
  onActiveSetChange: (id: number) => void;
  onCreateSet: () => void;
  onRetrySets: () => void;
  onSetsChanged: (deleted?: number[]) => void;
  trackMenu: MenuSource<TrackMenuSubject>;
  selectedTrackId: number | null | undefined;
  onOpenTrack: (id: number) => void;
  addToSet: (setId: number, trackId: number) => Promise<boolean>;
  onDropTrack: (track: Track) => Promise<void> | void;
}) {
  const editor = useSetEditor(activeSetId, { followOutsideWrites: true });
  const { play, playingTrackId } = usePlayer();
  const navigate = useNavigate();
  const [libraryProfile] = usePref("libraryProfile");
  const [setClocks] = usePref("setClocks");
  const loaded = activeSetId !== null && editor.loadedSetId === activeSetId;
  const title = sets.find(set => set.id === activeSetId)?.title ?? "";
  const { button: mixButton } = useSetMixButton(editor, title);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState<{ id: number; title: string; trackCount: number } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: number; title: string } | null>(null);
  const [managing, setManaging] = useState(false);
  const [gigPrep, setGigPrep] = useState(false);
  const clockPlan = planFor(setClocks, loaded ? activeSetId : null);
  const clockDrift = useSetClockDrift(loaded ? editor.rows : NO_ROWS, clockPlan);
  // Controller browse: the set's rows, a list of its own beside the table's; a hidden column offers none. No Load hold.
  const setBrowse = useBrowseList("library-set", {
    rows: () => (room !== null && loaded ? editor.rows.map(r => r.track) : []),
    onCursor: t => onOpenTrack(t.id),
  }, selectedTrackId);
  const { size, isDragging, handleProps } = useResizable({
    direction: "horizontal",
    initial: SET_SPLIT_DEFAULT,
    min: SET_SPLIT_MIN,
    max: SET_SPLIT_MAX,
    limit: room ?? undefined,
    storageKey: SPLIT_WIDTH_KEY,
    reverse: true,
    onClick: () => setPref("librarySplit", false),
  });
  const width = room === null ? undefined : splitWidth(size, room);
  // A set row dragged within the column is no drop here (it would add itself again); a deck still takes it.
  const { over, handlers } = useTrackDrop(track => void onDropTrack(track), { ignoreSource: "set" });

  async function markPlayed() {
    if (activeSetId === null) return;
    const id = activeSetId;
    try {
      const r = await api.logSetPlay(id, {});
      window.dispatchEvent(new Event(PLAY_LOGGED));
      toast.success(`Καταγράφηκε play για ${r.tracks_logged} κομμάτια`);
    } catch (e) {
      toast.error("Δεν ήταν δυνατή η σήμανση του set ως παιγμένου", { description: apiMessage(e) });
    }
  }

  async function handleExport(fmt: SetExportFormat) {
    if (activeSetId === null) return;
    setExporting(true);
    try {
      // A set has its own export file; exporting it again replaces that file.
      const res = await api.exportArtifact(fmt, { set_id: activeSetId, overwrite: true });
      announceExport(res.path);
    } catch (e) {
      toast.error(`Αποτυχία εξαγωγής ${SET_EXPORTS.find(x => x.fmt === fmt)?.label ?? fmt}`, { description: apiMessage(e) });
    } finally {
      setExporting(false);
    }
  }

  async function duplicate() {
    if (activeSetId === null) return;
    try {
      const copy = await duplicateSetById(activeSetId, title);
      onSetsChanged();
      toast.success(`Δημιουργήθηκε αντίγραφο: ${copy.title}`);
    } catch (e) {
      toast.error("Δεν ήταν δυνατή η δημιουργία αντιγράφου", { description: apiMessage(e) });
    }
  }

  // The confirmation names the track count: the loaded rows hold it.
  function requestDelete() {
    if (activeSetId === null || !loaded) return;
    setDeleting({ id: activeSetId, title, trackCount: editor.rows.length });
  }

  async function confirmDelete() {
    if (!deleting) return;
    const { id, title: deletedTitle } = deleting;
    setDeleteBusy(true);
    try {
      await deleteSetAndCleanUp(id);
      setDeleting(null);
      onSetsChanged([id]);
      toast.success(`Διαγράφηκε το set «${deletedTitle}»`);
    } catch (e) {
      toast.error("Δεν ήταν δυνατή η διαγραφή του set", { description: apiMessage(e) });
    } finally {
      setDeleteBusy(false);
    }
  }

  const entries = setMenuEntries({
    busy: !loaded || editor.savingOrder || exporting,
    markPlayed: { disabled: activeSetId === null, run: () => void markPlayed() },
    gigPrep: { disabled: !loaded, run: () => setGigPrep(true) },
    prep: libraryProfile === "dj" && activeSetId !== null ? () => navigate(prepHref({ kind: "set", setId: activeSetId })) : undefined,
    exportAs: fmt => void handleExport(fmt),
    exportRekordbox: all => { if (activeSetId !== null) void exportForRekordbox(all ? { all_sets: true } : { set_ids: [activeSetId] }); },
    duplicate: () => void duplicate(),
    rename: () => { if (activeSetId !== null) setRenaming({ id: activeSetId, title }); },
    remove: requestDelete,
  });

  let body: ReactNode;
  if (activeSetId === null) {
    body = setsState === "loading" ? (
      <div className="p-4"><LoadingLine label="Φόρτωση sets…" /></div>
    ) : setsState === "failed" ? (
      <div className="flex flex-col items-start gap-2 p-4 text-sm text-cm-muted">
        <p>Τα sets δεν φορτώθηκαν.</p>
        <Button type="button" variant="outline" size="sm" onClick={onRetrySets}>Δοκίμασε ξανά</Button>
      </div>
    ) : (
      <div className="flex flex-1 items-center justify-center p-6">
        <EmptyState icon={ListMusic} title="Δεν υπάρχουν DJ sets" className="w-full max-w-md"
          action={<Button type="button" size="sm" onClick={onCreateSet}>Νέο set</Button>}>
          Φτιάξε το πρώτο με «Νέο set».
        </EmptyState>
      </div>
    );
  } else if (loaded) {
    body = (
      <SetColumn editor={editor} trackMenu={trackMenu} browseBind={setBrowse.bind} playingTrackId={playingTrackId}
        clockPlan={clockPlan} clockDrift={clockDrift} selectedTrackId={selectedTrackId} onSelect={onOpenTrack} onPlay={play}
        fit="container" emptyHint={SPLIT_EMPTY_HINT}
        rowAction={track => (
          <AddToOtherSetMenu track={track} sets={sets} currentSetId={activeSetId} disabled={editor.savingOrder}
            addToSet={addToSet} onSetCreated={onSetsChanged} onOpenSet={id => navigate(`/sets?id=${id}`)} />
        )} />
    );
  } else if (editor.failedSetId === activeSetId) {
    body = (
      <div className="flex flex-col items-start gap-2 p-4 text-sm text-cm-muted">
        <p>Δεν ήταν δυνατή η φόρτωση του set</p>
        <Button type="button" variant="outline" size="sm" onClick={editor.retry}>Δοκίμασε ξανά</Button>
      </div>
    );
  } else {
    body = <div className="p-4"><LoadingLine label="Φόρτωση set…" /></div>;
  }

  return (
    <section data-library-split aria-label="Ενεργό set" hidden={room === null} style={{ width }} {...handlers}
      className={cn("@container/set-rows relative flex h-full min-h-0 shrink-0 flex-col shadow-[inset_1px_0_0_var(--cm-border)]",
        over && "bg-cm-cyan/5 ring-2 ring-inset ring-cm-cyan/50")}>
      <ResizeHandle orientation="vertical" isDragging={isDragging} ariaLabel="Αλλαγή πλάτους του set"
        collapse={{ side: "left", shortcut: SPLIT_KEY }} className="absolute inset-y-0 -left-1.5 z-30" {...handleProps} />
      {room !== null && (
        <ActionContextMenu menu={{ entries: () => entries }} pick={() => (loaded ? activeSetId : null)}>
          <div data-split-head className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-3 py-1.5 @min-[30rem]/set-rows:grid-cols-[minmax(8rem,1fr)_minmax(0,auto)_auto]">
            <SetSelect sets={sets} value={activeSetId} onChange={onActiveSetChange} onNew={onCreateSet} ariaLabel="Ενεργό set"
              placeholder={setsPlaceholder(setsState)}
              triggerClassName="col-start-1 row-start-1 h-8 w-full min-w-0 text-sm font-semibold text-cm-text [&>span]:block! [&>span]:min-w-0 [&>span]:truncate data-[size=default]:h-8" />
            {loaded && editor.analysis && (
              <SetStatsLine analysis={editor.analysis} rows={editor.rows}
                className="col-span-full @min-[30rem]/set-rows:col-span-1 @min-[30rem]/set-rows:col-start-2 @min-[30rem]/set-rows:row-start-1" />
            )}
            <div className="col-start-2 row-start-1 @min-[30rem]/set-rows:col-start-3">
              <SetActions onNew={onCreateSet} onManage={() => setManaging(true)} entries={entries} tooltip />
            </div>
            {editor.savingOrder && <span role="status" className="col-span-full text-2xs text-cm-faint">Αποθήκευση…</span>}
          </div>
        </ActionContextMenu>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {body}
        <div className="pointer-events-none absolute bottom-3 right-4 z-30 flex flex-col items-center gap-2">
          {mixButton}
        </div>
      </div>
      <DeleteSetDialog target={deleting} busy={deleteBusy} onCancel={() => setDeleting(null)} onConfirm={() => { void confirmDelete(); }} />
      <RenameSetDialog target={renaming} onCancel={() => setRenaming(null)} onRenamed={() => { setRenaming(null); onSetsChanged(); }} />
      <GigPrepDialog setId={activeSetId} open={gigPrep} onOpenChange={setGigPrep} />
      {/* The active set is the one open last in «Χτίσιμο set», so its «ανοιχτό» mark stays true here. */}
      <ManageSetsDialog open={managing} onOpenChange={setManaging} openSetId={activeSetId} onChanged={onSetsChanged} />
    </section>
  );
}

export default memo(SetSplitColumn);
