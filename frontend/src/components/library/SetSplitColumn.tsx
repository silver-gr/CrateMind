// «Ενεργό set δίπλα στα Αρχεία»: the active set beside the Library's table (pages/Library.tsx), as «Χτίσιμο set» draws
// its rows (components/SetColumn.tsx, lib/useSetEditor.ts), inside LibrarySplitColumn. A track dropped on it from
// the table or «Ιστορικό» is appended. Plan: .omc/plans/2026-12-10-library-set-split.md §2.8.
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import SetColumn from "../SetColumn";
import SetSelect, { setsPlaceholder, type SetsState } from "../SetSelect";
import AddToOtherSetMenu from "../AddToOtherSetMenu";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../ui/EmptyState";
import { LoadingLine } from "../ui/LoadingLine";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { announceExport } from "../../lib/exportDone";
import { exportForRekordbox } from "../../lib/rekordboxExport";
import { apiMessage } from "../../lib/facets";
import { deleteSetAndCleanUp, duplicateSetById } from "../../lib/setActions";
import { SET_EXPORTS, setMenuEntries, type SetExportFormat, type SetMenuActions } from "../../lib/menus/setMenu";
import { prepHref } from "../../lib/prepQueue";
import { SplitMixControls } from "./SplitMixControls";
import SetSplitActions from "./SetSplitActions";
import { SetRenameField, type SetRenameHandle } from "../ManageSetsList";
import GigPrepDialog from "../GigPrepDialog";
import DeleteSetDialog from "../DeleteSetDialog";
import { ActionContextMenu } from "../ui/context-menu";
import SetStatsLine from "../SetStatsLine";
import { useSetMixButton } from "../../lib/mix/useSetMixButton";
import { useSetEditor } from "../../lib/useSetEditor";
import { useBrowseList } from "../../lib/browseTarget";
import { useTrackDrop } from "../../lib/trackDrag";
import { usePlayer } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { planFor } from "../../lib/setClock";
import { useSetClockDrift } from "../../lib/useSetClockDrift";
import { cn } from "../../lib/cn";
import { ListMusic } from "../../lib/icons";
import type { MenuSource } from "../../lib/menus/entries";
import type { TrackMenuSubject } from "../../lib/menus/useTrackMenu";
import { SPLIT_EMPTY_HINT } from "../../lib/librarySplit";
import type { DJSet, SetTrackRow, Track } from "../../lib/types";

const NO_ROWS: SetTrackRow[] = [];

function SetSplitColumn({
  room, sets, setsState, activeSetId, onActiveSetChange, onRetrySets, onSetsChanged, trackMenu, selectedTrackId,
  onOpenTrack, addToSet, onDropTrack,
}: {
  /** The most the column may take; null while the split has no room, and the column is then hidden (still mounted). */
  room: number | null;
  sets: DJSet[];
  setsState: SetsState;
  activeSetId: number | null;
  onActiveSetChange: (id: number) => void;
  /** Accepted while the Library caller still passes its create action. */
  onCreateSet?: () => void;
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
  const listedSet = sets.find(set => set.id === activeSetId);
  const currentListedSet = useRef(listedSet);
  currentListedSet.current = listedSet;
  // Keep the saved title available while the set list is being refreshed.
  const [renameOverride, setRenameOverride] = useState<{ set: DJSet; previousTitle: string } | null>(null);
  const activeSet = renameOverride && listedSet?.id === renameOverride.set.id && listedSet.title === renameOverride.previousTitle
    ? renameOverride.set : listedSet;
  const selectorSets = activeSet && activeSet !== listedSet ? sets.map(set => set.id === activeSet.id ? activeSet : set) : sets;
  const title = activeSet?.title ?? "";
  const { button: mixButton } = useSetMixButton(editor, title);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState<{ id: number; title: string; trackCount: number } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const deleted = useRef(false);
  const [renaming, setRenaming] = useState<Pick<DJSet, "id" | "title"> | null>(null);
  const renameField = useRef<SetRenameHandle>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const renameAfterMenu = useRef<typeof renaming>(null);
  const gigPrepButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const setSelector = useRef<HTMLButtonElement>(null);
  const splitHead = useRef<HTMLDivElement>(null);
  const [gigPrep, setGigPrep] = useState(false);
  useEffect(() => {
    if (renaming && (room === null || renaming.id !== activeSetId)) setRenaming(null);
  }, [activeSetId, renaming, room]);
  useEffect(() => {
    if (renameOverride && sets.find(set => set.id === renameOverride.set.id)?.title !== renameOverride.previousTitle) {
      setRenameOverride(null);
    }
  }, [renameOverride, sets]);
  const clockPlan = planFor(setClocks, loaded ? activeSetId : null);
  const clockDrift = useSetClockDrift(loaded ? editor.rows : NO_ROWS, clockPlan);
  // Controller browse: the set's rows, a list of its own beside the table's; a hidden column offers none. No Load hold.
  const setBrowse = useBrowseList("library-set", {
    rows: () => (room !== null && loaded ? editor.rows.map(r => r.track) : []),
    onCursor: t => onOpenTrack(t.id),
  }, selectedTrackId);
  // A set row dragged within the column is no drop here (it would add itself again); a deck still takes it.
  const { over, handlers } = useTrackDrop(track => void onDropTrack(track), { ignoreSource: "set" });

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

  async function withSavedTitle(action: (id: number, title: string) => void | Promise<void>) {
    if (activeSetId === null || !loaded) return;
    const savedTitle = renameField.current ? await renameField.current.save() : title;
    if (savedTitle !== null && splitHead.current && currentListedSet.current?.id === activeSetId) await action(activeSetId, savedTitle);
  }

  async function duplicate(id: number, savedTitle: string) {
    try {
      const copy = await duplicateSetById(id, savedTitle);
      onSetsChanged();
      toast.success(`Δημιουργήθηκε αντίγραφο: ${copy.title}`);
    } catch (e) {
      toast.error("Δεν ήταν δυνατή η δημιουργία αντιγράφου", { description: apiMessage(e) });
    }
  }

  // The confirmation names the track count: the loaded rows hold it.
  function requestDelete(id: number, savedTitle: string) {
    deleted.current = false;
    setDeleting({ id, title: savedTitle, trackCount: editor.rows.length });
  }

  function restoreActionFocus(button: HTMLButtonElement | null) {
    const selector = setSelector.current;
    const target = button && !button.disabled ? button : selector && !selector.disabled ? selector : splitHead.current;
    target?.focus({ preventScroll: true });
  }

  async function confirmDelete() {
    if (!deleting) return;
    const { id, title: deletedTitle } = deleting;
    setDeleteBusy(true);
    try {
      await deleteSetAndCleanUp(id);
      deleted.current = true;
      setDeleting(null);
      onSetsChanged([id]);
      toast.success(`Διαγράφηκε το set «${deletedTitle}»`);
    } catch (e) {
      toast.error("Δεν ήταν δυνατή η διαγραφή του set", { description: apiMessage(e) });
    } finally {
      setDeleteBusy(false);
    }
  }

  const actions: SetMenuActions = {
    busy: !loaded || editor.savingOrder || exporting,
    gigPrep: { disabled: !loaded, run: () => setGigPrep(true) },
    prep: libraryProfile === "dj" && activeSetId !== null ? () => void import("../../lib/prepWindow").then(({ openPrep }) => openPrep({ kind: "set", setId: activeSetId }, document.querySelector<HTMLButtonElement>('[data-split-head] [data-tour="set-menu"]'))) : undefined,
    exportAs: fmt => void handleExport(fmt),
    exportRekordbox: all => { if (activeSetId !== null) void exportForRekordbox(all ? { all_sets: true } : { set_ids: [activeSetId] }); },
    duplicate: () => void withSavedTitle(duplicate),
    inlineRename: true,
    rename: () => { if (activeSet) setRenaming(current => current ?? activeSet); },
    remove: () => void withSavedTitle(requestDelete),
  };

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
        <EmptyState icon={ListMusic} title="Δεν υπάρχουν DJ sets" className="w-full max-w-md" />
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
    <div {...handlers}
      className={cn("@container/set-rows relative flex min-h-0 flex-1 flex-col",
        over && "bg-cm-cyan/5 ring-2 ring-inset ring-cm-cyan/50")}>
      {room !== null && (
        <ActionContextMenu menu={{ entries: id => id === activeSetId ? setMenuEntries({
          ...actions, rename: () => { renameAfterMenu.current = activeSet ?? null; },
        }) : [] }} pick={() => (loaded ? activeSetId : null)}
          onCloseAutoFocus={event => {
            // Let the menu release its focus scope before the inline field takes focus.
            const target = renameAfterMenu.current;
            renameAfterMenu.current = null;
            if (target && target.id === activeSetId) {
              event.preventDefault();
              setRenaming(current => current ?? target);
            }
          }}>
          <div ref={splitHead} data-split-head tabIndex={-1} className="grid shrink-0 grid-cols-[minmax(0,215px)_auto] items-center justify-between gap-x-2 gap-y-1 px-3 py-1.5 @min-[45rem]/set-rows:grid-cols-[minmax(0,215px)_minmax(0,1fr)_auto]">
            <div className="col-start-1 row-start-1 w-[215px] min-w-0 max-w-full [&_[data-slot=input]]:h-8">
              {renaming && renaming.id === activeSetId ? (
                <SetRenameField ref={renameField} set={renaming} onClose={restoreFocus => {
                  if (restoreFocus) renameButton.current?.focus({ preventScroll: true });
                  setRenaming(current => current === renaming ? null : current);
                }} onRenamed={set => {
                  const listed = currentListedSet.current;
                  if (listed?.id === set.id) setRenameOverride({ set, previousTitle: listed.title });
                  onSetsChanged();
                }} />
              ) : (
                <SetSelect sets={selectorSets} triggerRef={setSelector} value={activeSetId} onChange={onActiveSetChange} ariaLabel="Ενεργό set"
                  placeholder={setsPlaceholder(setsState)}
                  triggerClassName="h-8 w-full min-w-0 text-sm font-semibold text-cm-text [&>span]:block! [&>span]:min-w-0 [&>span]:truncate data-[size=default]:h-8" />
              )}
            </div>
            {loaded && editor.analysis && (
              <SetStatsLine analysis={editor.analysis} rows={editor.rows}
                className="col-span-full @min-[45rem]/set-rows:col-span-1 @min-[45rem]/set-rows:col-start-2 @min-[45rem]/set-rows:row-start-1" />
            )}
            <div className="col-start-2 row-start-1 @min-[45rem]/set-rows:col-start-3">
              <SetSplitActions entries={setMenuEntries(actions)} renameButton={renameButton}
                gigPrepButton={gigPrepButton} deleteButton={deleteButton} />
            </div>
            {editor.savingOrder && <span role="status" className="col-span-full text-2xs text-cm-faint">Αποθήκευση…</span>}
          </div>
        </ActionContextMenu>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {body}
        <SplitMixControls shown={room !== null} editor={editor} activeSetId={activeSetId}
          onActiveSetChange={onActiveSetChange} mixButton={mixButton} />
      </div>
      <DeleteSetDialog target={deleting} busy={deleteBusy} onCancel={() => setDeleting(null)} onConfirm={() => { void confirmDelete(); }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          restoreActionFocus(deleted.current ? null : deleteButton.current);
        }} />
      <GigPrepDialog setId={activeSetId} open={gigPrep} onOpenChange={setGigPrep}
        onCloseAutoFocus={event => {
          event.preventDefault();
          restoreActionFocus(gigPrepButton.current);
        }} />
    </div>
  );
}

export default memo(SetSplitColumn);
