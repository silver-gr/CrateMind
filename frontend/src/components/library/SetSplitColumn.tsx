// «Ενεργό set δίπλα στα Αρχεία»: the active set beside the Library's table (pages/Library.tsx), as «Χτίσιμο set» draws
// its rows (components/SetColumn.tsx, lib/useSetEditor.ts), inside LibrarySplitColumn. A track dropped on it from
// the table or «Ιστορικό» is appended. Plan: .omc/plans/2026-12-10-library-set-split.md §2.8.
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useNavigate } from "react-router-dom";
import SetColumn from "../SetColumn";
import type { SetsState } from "../../lib/activeSet";
import AddToOtherSetMenu from "../AddToOtherSetMenu";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../ui/EmptyState";
import { LoadingLine } from "../ui/LoadingLine";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { withDialogOpener } from "../../lib/dialogFocus";
import { announceExport } from "../../lib/exportDone";
import { exportForRekordbox } from "../../lib/rekordboxExport";
import { apiMessage } from "../../lib/facets";
import { GIG_MENU } from "../../lib/gigPrep";
import { deleteSetAndCleanUp, duplicateSetById } from "../../lib/setActions";
import { SET_EXPORTS, splitSetMenuEntries, splitSetTools, type SetExportFormat } from "../../lib/menus/setMenu";
import { SplitMixControls } from "./SplitMixControls";
import SetPicker from "./SetPicker";
import SetSplitActions, { SetPaneToggle } from "./SetSplitActions";
import { SetRenameField, type SetRenameHandle } from "../ManageSetsList";
import GigPrepDialog from "../GigPrepDialog";
import DeleteSetDialog from "../DeleteSetDialog";
import { ActionContextMenu } from "../ui/context-menu";
import SetStatsLine from "../SetStatsLine";
import AutoSetDialog, { type PlanStart } from "../AutoSetDialog";
import SetReorderDialog from "../SetReorderDialog";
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
import { SET_PANE_DRAWERS, SPLIT_EMPTY_HINT, paneDrawerMode, type PaneDrawerId, type PaneLayout } from "../../lib/librarySplit";
import type { DJSet, SetTrackRow, Track } from "../../lib/types";

const NO_ROWS: SetTrackRow[] = [];

function SetSplitColumn({
  room, sets, setsState, activeSetId, onActiveSetChange, onRetrySets, onSetsChanged, trackMenu, selectedTrackId,
  onOpenTrack, addToSet, onDropTrack, onSetUpsert, paneDrawer, onPaneDrawer, drawerHost, onPaneLayout,
  pickerPending, onPickerAck,
}: {
  /** The most the column may take; null while the split has no room, and the column is then hidden (still mounted). */
  room: number | null;
  sets: DJSet[];
  setsState: SetsState;
  activeSetId: number | null;
  onActiveSetChange: (id: number) => void;
  onSetUpsert: (set: DJSet) => void;
  onRetrySets: () => void;
  onSetsChanged: (deleted?: number[]) => void;
  trackMenu: MenuSource<TrackMenuSubject>;
  selectedTrackId: number | null | undefined;
  onOpenTrack: (id: number) => void;
  addToSet: (setId: number, trackId: number) => Promise<boolean>;
  onDropTrack: (track: Track) => Promise<void> | void;
  paneDrawer: PaneDrawerId | null;
  onPaneDrawer: (id: PaneDrawerId) => void;
  drawerHost: (el: HTMLDivElement | null) => void;
  onPaneLayout: (layout: PaneLayout) => void;
  pickerPending: boolean;
  onPickerAck: () => void;
}) {
  const editor = useSetEditor(activeSetId, { followOutsideWrites: true });
  const { play, playingTrackId, slots } = usePlayer();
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
  const title = activeSet?.title ?? "";
  const { button: mixButton, mixFrom } = useSetMixButton(editor, title);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState<{ id: number; title: string; trackCount: number } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [renaming, setRenaming] = useState<Pick<DJSet, "id" | "title"> | null>(null);
  const renameField = useRef<SetRenameHandle>(null);
  const renameAfterMenu = useRef<typeof renaming>(null);
  const restoreRenameFocus = useRef(false);
  const autoSetButton = useRef<HTMLButtonElement>(null);
  const reorderButton = useRef<HTMLButtonElement>(null);
  const gigPrepButton = useRef<HTMLButtonElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const setSelector = useRef<HTMLButtonElement>(null);
  const splitHead = useRef<HTMLDivElement>(null);
  const returnFocusTool = useRef<RefObject<HTMLButtonElement | null> | null>(null);
  const [gigPrep, setGigPrep] = useState(false);
  const [autoSet, setAutoSet] = useState<{ starts: PlanStart[]; opener: HTMLElement | null } | null>(null);
  const [startingAutoSet, setStartingAutoSet] = useState(false);
  const [reordering, setReordering] = useState<Pick<DJSet, "id" | "title"> | null>(null);
  useEffect(() => {
    if (room === null) setPickerOpen(false);
  }, [room]);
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
  const listBox = useRef<HTMLDivElement>(null);
  const [listBoxWidth, setListBoxWidth] = useState(0);
  const shown = room !== null;
  useLayoutEffect(() => {
    const box = listBox.current;
    if (room === null) {
      setListBoxWidth(0);
      return;
    }
    if (!box) return;
    const measure = () => setListBoxWidth(box.offsetWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box, { box: "border-box" });
    return () => observer.disconnect();
  }, [room]);
  const drawerWidth = paneDrawer ? SET_PANE_DRAWERS[paneDrawer].width : undefined;
  const mode = shown && listBoxWidth > 0 && drawerWidth !== undefined ? paneDrawerMode(listBoxWidth, drawerWidth) : null;
  const covered = mode === "overlay";
  const paddingLeft = mode === "column" ? drawerWidth : undefined;
  useLayoutEffect(() => {
    const box = listBox.current;
    if (!box) return;
    // WebKit can keep stale container queries when only the padding changes. Refresh as TopBar does.
    box.style.containerType = "normal";
    void box.offsetWidth;
    box.style.containerType = "";
  }, [paddingLeft]);
  useLayoutEffect(() => {
    onPaneLayout({ mode, covered });
    return () => onPaneLayout({ mode: null, covered: false });
  }, [mode, covered, onPaneLayout]);
  useLayoutEffect(() => {
    const box = listBox.current;
    if (!shown || !box) return;
    return () => {
      // The pane is hiding or unmounting. Move focus before its host goes away with the drawer still inside.
      const drawer = document.activeElement?.closest("[data-set-pane-drawer]");
      if (drawer && box.contains(drawer)) {
        document.querySelector<HTMLButtonElement>('[data-library-part-toggle="set"]')?.focus({ preventScroll: true });
      }
    };
  }, [shown]);
  // Controller browse has no Load hold. The covered list also drops out of focus cycling.
  const setBrowse = useBrowseList("library-set", {
    rows: () => (room !== null && loaded && !covered ? editor.rows.map(r => r.track) : []),
    onCursor: t => onOpenTrack(t.id),
  }, selectedTrackId, !covered);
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
    setDeleting({ id, title: savedTitle, trackCount: editor.rows.length });
  }

  const restoreActionFocus = useCallback((button: HTMLButtonElement | null = null) => {
    for (const target of [button, menuTrigger.current, setSelector.current, splitHead.current]) {
      if (!target) continue;
      target.focus({ preventScroll: true });
      if (document.activeElement === target) return;
    }
  }, []);

  useLayoutEffect(() => {
    if (renaming || !restoreRenameFocus.current) return;
    restoreRenameFocus.current = false;
    restoreActionFocus();
  }, [renaming, restoreActionFocus]);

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

  async function autoSetStarts(): Promise<PlanStart[]> {
    const deckA = slots.A.track;
    const deckB = slots.B.track;
    const rows = loaded ? editor.rows : NO_ROWS;
    let selection = rows.find(row => row.track.id === selectedTrackId)?.track
      ?? [deckA, deckB].find(track => track?.id === selectedTrackId);
    if (!selection && selectedTrackId != null) {
      try {
        selection = (await api.getTrack(selectedTrackId)).track;
      } catch (e) {
        toast.error("Δεν ήταν δυνατή η φόρτωση του επιλεγμένου track", { description: apiMessage(e) });
      }
    }

    const starts: PlanStart[] = [];
    const offer = (key: string, label: string, track: Track | null | undefined) => {
      if (track && !starts.some(start => start.track.id === track.id)) starts.push({ key, label, track });
    };
    offer("selection", "Επιλεγμένο", selection);
    offer("deck-a", "Deck A", deckA);
    offer("deck-b", "Deck B", deckB);
    offer("last", "Τελευταίο του set", rows[rows.length - 1]?.track);
    return starts;
  }

  async function openAutoSet() {
    if (startingAutoSet) return;
    const opener = splitHead.current;
    setStartingAutoSet(true);
    try {
      const starts = await autoSetStarts();
      if (splitHead.current) setAutoSet({ starts, opener });
    } finally {
      setStartingAutoSet(false);
    }
  }

  function activateCreatedSet(created: DJSet) {
    onSetsChanged();
    onActiveSetChange(created.id);
  }

  function closeReorder() {
    returnFocusTool.current = reorderButton;
    setReordering(null);
  }

  const actions: Parameters<typeof splitSetMenuEntries>[0] = {
    busy: !loaded || editor.savingOrder || exporting,
    autoSet: libraryProfile === "dj" ? { disabled: startingAutoSet, run: () => void openAutoSet() } : undefined,
    improveOrder: libraryProfile === "dj" ? {
      disabled: !loaded || editor.savingOrder || editor.rows.length < 4,
      run: () => {
        if (activeSetId !== null) withDialogOpener(splitHead.current, () => setReordering({ id: activeSetId, title }));
      },
    } : undefined,
    gigPrep: { disabled: !loaded, run: () => setGigPrep(true) },
    prep: libraryProfile === "dj" && activeSetId !== null ? () => void import("../../lib/prepWindow").then(({ openPrep }) => openPrep({ kind: "set", setId: activeSetId }, menuTrigger.current)) : undefined,
    exportAs: fmt => void handleExport(fmt),
    exportRekordbox: all => { if (activeSetId !== null) void exportForRekordbox(all ? { all_sets: true } : { set_ids: [activeSetId] }); },
    duplicate: () => void withSavedTitle(duplicate),
    rename: () => { if (activeSet) setRenaming(current => current ?? activeSet); },
    remove: () => void withSavedTitle(requestDelete),
  };
  const headTarget = loaded ? activeSetId : "empty";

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
        fit="container" emptyHint={SPLIT_EMPTY_HINT} mixFrom={mixFrom}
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
    <div {...(covered ? { onDragLeave: handlers.onDragLeave } : handlers)}
      className={cn("@container/set-rows relative flex min-h-0 flex-1 flex-col",
        over && !covered && "bg-cm-cyan/5 ring-2 ring-inset ring-cm-cyan/50")}>
      {room !== null && (
        <ActionContextMenu menu={{ entries: target => target === headTarget ? splitSetMenuEntries({
          ...actions, rename: () => { renameAfterMenu.current = activeSet ?? null; },
        }) : [] }} pick={() => headTarget}
          onCloseAutoFocus={event => {
            // Let the menu release its focus scope before the inline field takes focus.
            const target = renameAfterMenu.current;
            renameAfterMenu.current = null;
            if (target && target.id === activeSetId) {
              event.preventDefault();
              setRenaming(current => current ?? target);
            }
          }}>
          <div ref={splitHead} data-split-head tabIndex={-1}
            onFocus={event => {
              // The shared DJ dialogs return to the head. Pick the tool after the dialog closes, at the pane's current width.
              if (event.target !== event.currentTarget || !returnFocusTool.current) return;
              const button = returnFocusTool.current.current;
              returnFocusTool.current = null;
              restoreActionFocus(button);
            }}
            className="cm-page-header panel-head-edge flex shrink-0 flex-col gap-y-1.5 rounded-t-2xl bg-cm-bg px-4 pt-3.5 pb-4">
            <SetSplitActions tools={splitSetTools(actions)} menu={splitSetMenuEntries(actions)} toggles={<>
              <SetPaneToggle id="crates" label="Crates" open={paneDrawer === "crates"} onToggle={onPaneDrawer} />
              <SetPaneToggle id="analysis" label="Ανάλυση" open={paneDrawer === "analysis"} onToggle={onPaneDrawer}
                disabled={activeSetId === null && paneDrawer !== "analysis"} />
            </>}
              toolRefs={{ "Αυτόματο set…": autoSetButton, "Βελτίωση σειράς…": reorderButton, [GIG_MENU]: gigPrepButton }}
              menuTriggerRef={menuTrigger}
              selector={renaming && renaming.id === activeSetId ? (
                <SetRenameField ref={renameField} set={renaming} onClose={restoreFocus => {
                  restoreRenameFocus.current = restoreFocus;
                  setRenaming(current => current === renaming ? null : current);
                }} onRenamed={set => {
                  const listed = currentListedSet.current;
                  if (listed?.id === set.id) setRenameOverride({ set, previousTitle: listed.title });
                  onSetsChanged();
                }} />
              ) : (
                <SetPicker sets={sets} setsState={setsState} activeSetId={activeSetId} title={title}
                  open={pickerOpen} onOpenChange={setPickerOpen} triggerRef={setSelector} onChanged={onSetsChanged}
                  pickerPending={pickerPending && (!paneDrawer || mode === "column")} onPickerAck={onPickerAck}
                  onPick={set => { onSetUpsert(set); onActiveSetChange(set.id); }} onCreated={onSetUpsert} />
              )}
              stats={loaded && editor.analysis && <SetStatsLine analysis={editor.analysis} rows={editor.rows} className="min-w-0 h-5 overflow-hidden" />} />
            {editor.savingOrder && <span role="status" className="text-2xs text-cm-faint">Αποθήκευση…</span>}
          </div>
        </ActionContextMenu>
      )}
      <div ref={listBox} style={{ paddingLeft }}
        className="@container/set-rows relative flex min-h-0 flex-1 flex-col [&_.scroll-fade-y]:[scrollbar-width:none] [&_.scroll-fade-y::-webkit-scrollbar]:hidden">
        <div inert={covered} className="relative flex min-h-0 flex-1 flex-col">
          {body}
          <SplitMixControls shown={room !== null && !covered} editor={editor} activeSetId={activeSetId}
            onActiveSetChange={onActiveSetChange} mixButton={mixButton} />
        </div>
        <div ref={drawerHost} data-pane-drawer-host className="pointer-events-none absolute inset-0 z-40 overflow-hidden" />
      </div>
      <DeleteSetDialog target={deleting} busy={deleteBusy} onCancel={() => setDeleting(null)} onConfirm={() => { void confirmDelete(); }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          restoreActionFocus();
        }} />
      <GigPrepDialog setId={activeSetId} open={gigPrep} onOpenChange={setGigPrep}
        onCloseAutoFocus={event => {
          event.preventDefault();
          restoreActionFocus(gigPrepButton.current);
        }} />
      {libraryProfile === "dj" && <>
        <AutoSetDialog open={autoSet !== null} onOpenChange={open => {
          if (open) return;
          returnFocusTool.current = autoSetButton;
          setAutoSet(null);
        }}
          starts={autoSet?.starts ?? []} returnFocus={autoSet?.opener} onCreated={activateCreatedSet} />
        <SetReorderDialog target={reordering} onClose={closeReorder}
          onSaved={created => { closeReorder(); activateCreatedSet(created); }} />
      </>}
    </div>
  );
}

export default memo(SetSplitColumn);
