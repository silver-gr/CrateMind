import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { announceExport } from "../../lib/exportDone";
import { exportForRekordbox } from "../../lib/rekordboxExport";
import { apiMessage } from "../../lib/facets";
import { deleteSetAndCleanUp, duplicateSetById } from "../../lib/setActions";
import { SET_EXPORTS, setMenuEntries, type SetExportFormat } from "../../lib/menus/setMenu";
import { prepHref } from "../../lib/prepQueue";
import { planFor } from "../../lib/setClock";
import { usePref } from "../../lib/prefs";
import { usePlayer } from "../../lib/player";
import { PLAY_LOGGED } from "../../lib/playHistory";
import { SET_CHANGED, type SetChangedDetail } from "../../lib/setChanges";
import { TRACKS_REMOVED } from "../../lib/libraryRemoval";
import { ANALYSIS_FINISHED, BPM_UPDATED, type BpmUpdatedDetail } from "../../lib/bpmUpdates";
import { PROFILE_UPDATED, type ProfileUpdatedDetail } from "../../lib/profileUpdates";
import { ListMusic } from "../../lib/icons";
import type { DJSet, SetAnalysis, SetTrackRow, Track } from "../../lib/types";
import SetSelect from "../SetSelect";
import { setsPlaceholder, type SetsState } from "../LibraryTools";
import SetActions from "../SetActions";
import SetInfoCards from "../SetInfoCards";
import SetKeyWheelCard from "../SetKeyWheelCard";
import ManageSetsDialog from "../ManageSetsDialog";
import GigPrepDialog from "../GigPrepDialog";
import DeleteSetDialog from "../DeleteSetDialog";
import RenameSetDialog from "../RenameSetDialog";
import { ActionContextMenu } from "../ui/context-menu";
import { GlassPanel } from "../ui/GlassPanel";
import { EmptyState } from "../ui/EmptyState";
import { LoadingLine } from "../ui/LoadingLine";
import { Button } from "@/components/ui/button";
import { Tip } from "../ui/tooltip";

const NO_ROWS: SetTrackRow[] = [];
/** One reload for a burst of changes (a selection added to the set is one write per track). */
const RELOAD_AFTER_MS = 200;
const LOAD_FAILED = "Δεν ήταν δυνατή η φόρτωση του set";

/**
 * The Library inspector's «Sets» tab: the one active set (the set open last in «Χτίσιμο set»), shown as Set Builder's
 * right panel shows it: a head card with the set select, «Άνοιγμα στο Χτίσιμο set» and the set's «…» menu, then its
 * story, curves, statistics, «Ρολόι βραδιάς» and key wheel. «Επόμενα προτεινόμενα» stays in «Χτίσιμο set».
 * It loads only while shown; hidden, a change only marks it stale. The head card renders into `headTarget` when the
 * page gives one (a fixed slot above the scrolling cards), else in place.
 */
export default function ActiveSetPanel({ headTarget, shown, sets, setsState, onRetrySets, activeSetId, onActiveSetChange, onCreateSet, onSetsChanged, selectedTrack, onOpenTrack }: {
  /** Where the head card stands: the page's slot above the scroller. */
  headTarget?: HTMLElement | null;
  shown: boolean;
  sets: DJSet[];
  activeSetId: number | null;
  setsState: SetsState;
  onRetrySets(): void;
  onActiveSetChange(id: number): void;
  onCreateSet(): void;
  onSetsChanged(deleted?: number[]): void;
  selectedTrack: Track | null;
  onOpenTrack(trackId: number): void;
}) {
  const navigate = useNavigate();
  const { playingTrackId, slots } = usePlayer();
  const [libraryProfile] = usePref("libraryProfile");
  const [setClocks] = usePref("setClocks");
  const [rows, setRows] = useState<SetTrackRow[]>([]);
  const [loadedSetId, setLoadedSetId] = useState<number | null>(null);
  const [analysis, setAnalysis] = useState<SetAnalysis | null>(null);
  /** The id whose first load failed: its card says so and offers «Δοκίμασε ξανά». */
  const [failed, setFailed] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState<{ id: number; title: string; trackCount: number } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: number; title: string } | null>(null);
  const [managing, setManaging] = useState(false);
  const [gigPrep, setGigPrep] = useState(false);

  const version = useRef(0);
  const idRef = useRef(activeSetId);
  idRef.current = activeSetId;
  const loadedRef = useRef(loadedSetId);
  loadedRef.current = loadedSetId;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  /** The shown set has changes it has not read yet: read on the next show. */
  const stale = useRef(true);

  // A load whose id or version moved meanwhile (another set chosen, the set deleted under it) is dropped silently.
  const load = useCallback(async (id: number) => {
    const request = ++version.current;
    const current = () => request === version.current && idRef.current === id;
    const reload = loadedRef.current === id;
    setFailed(null);
    let tracks: SetTrackRow[];
    try {
      tracks = (await api.getSet(id)).tracks;
    } catch {
      if (!current()) return;
      // A reload of a set already shown keeps its cards; a first load says so in the panel.
      if (reload) toast.error(LOAD_FAILED, { id: "active-set-load" });
      else setFailed(id);
      return;
    }
    if (!current()) return;
    setRows(tracks);
    setLoadedSetId(id);
    try {
      const next = await api.setAnalysis(id);
      if (current()) setAnalysis(next);
    } catch {
      if (current()) toast.error(LOAD_FAILED, { id: "active-set-load" });
    }
  }, []);

  // Another set: the old one's rows, analysis and failure never stand under the new set's name.
  useEffect(() => {
    ++version.current;
    setLoadedSetId(null);
    setAnalysis(null);
    setFailed(null);
    if (activeSetId === null) setRows([]);
    stale.current = true;
  }, [activeSetId]);

  useEffect(() => {
    if (!shown || activeSetId === null || !stale.current) return;
    stale.current = false;
    void load(activeSetId);
  }, [shown, activeSetId, load]);

  const timer = useRef<number | null>(null);
  const requestReload = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      const id = idRef.current;
      if (id === null) return;
      if (!shownRef.current) { stale.current = true; return; }
      void load(id);
    }, RELOAD_AFTER_MS);
  }, [load]);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);

  // What changes the set's rows, its analysis or its tracks' ratings, BPM and key. The «Track» tab writes while this
  // tab is mounted, and the curves, checks and story come from the analysis, so the set is read again, not patched.
  useEffect(() => {
    const inRows = (trackId: number | undefined) => trackId !== undefined && rowsRef.current.some(row => row.track.id === trackId);
    function onSetChanged(e: Event) {
      if ((e as CustomEvent<SetChangedDetail>).detail?.setId === idRef.current) requestReload();
    }
    function onTrackChanged(e: Event) {
      if (inRows((e as CustomEvent<ProfileUpdatedDetail | BpmUpdatedDetail>).detail?.trackId)) requestReload();
    }
    window.addEventListener(SET_CHANGED, onSetChanged);
    window.addEventListener(TRACKS_REMOVED, requestReload);
    window.addEventListener("cratemind:pair-note", requestReload);
    window.addEventListener(ANALYSIS_FINISHED, requestReload);
    window.addEventListener(PROFILE_UPDATED, onTrackChanged);
    window.addEventListener(BPM_UPDATED, onTrackChanged);
    return () => {
      window.removeEventListener(SET_CHANGED, onSetChanged);
      window.removeEventListener(TRACKS_REMOVED, requestReload);
      window.removeEventListener("cratemind:pair-note", requestReload);
      window.removeEventListener(ANALYSIS_FINISHED, requestReload);
      window.removeEventListener(PROFILE_UPDATED, onTrackChanged);
      window.removeEventListener(BPM_UPDATED, onTrackChanged);
    };
  }, [requestReload]);

  const loaded = activeSetId !== null && loadedSetId === activeSetId;
  const currentRows = loaded ? rows : NO_ROWS;
  const setTracks = currentRows.map(row => row.track);
  const title = sets.find(set => set.id === activeSetId)?.title ?? "";
  const clockPlan = planFor(setClocks, loaded ? activeSetId : null);
  const playingTrack = playingTrackId === null ? null
    : setTracks.find(track => track.id === playingTrackId)
      ?? (slots.A.track?.id === playingTrackId ? slots.A.track : slots.B.track?.id === playingTrackId ? slots.B.track : null);
  // The key path's and the checks' buttons name a row by its position: its track opens in the Library.
  const jumpToRow = (position: number) => {
    const row = currentRows.find(r => r.position === position);
    if (row) onOpenTrack(row.track.id);
  };

  async function markPlayed() {
    if (activeSetId === null) return;
    const id = activeSetId;
    try {
      const r = await api.logSetPlay(id, {});
      window.dispatchEvent(new Event(PLAY_LOGGED));
      toast.success(`Καταγράφηκε play για ${r.tracks_logged} κομμάτια`);
      if (idRef.current === id) void load(id);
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
    setDeleting({ id: activeSetId, title, trackCount: rows.length });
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
    busy: !loaded || exporting,
    open: activeSetId !== null ? () => navigate(`/sets?id=${activeSetId}`) : undefined,
    markPlayed: { disabled: activeSetId === null, run: () => void markPlayed() },
    gigPrep: { disabled: !loaded, run: () => setGigPrep(true) },
    prep: libraryProfile === "dj" && activeSetId !== null ? () => navigate(prepHref({ kind: "set", setId: activeSetId })) : undefined,
    exportAs: fmt => void handleExport(fmt),
    exportRekordbox: all => { if (activeSetId !== null) void exportForRekordbox(all ? { all_sets: true } : { set_ids: [activeSetId] }); },
    duplicate: () => void duplicate(),
    rename: () => { if (activeSetId !== null) setRenaming({ id: activeSetId, title }); },
    remove: requestDelete,
  });

  const noSets = setsState === "ready" && sets.length === 0;
  const listFailed = setsState === "failed";
  const setFailedNow = activeSetId !== null && failed === activeSetId;
  const loading = setsState === "loading" || (activeSetId !== null && !loaded && !setFailedNow);

  let body: ReactNode;
  if (listFailed || setFailedNow) {
    body = (
      <GlassPanel className="p-4">
        <p className="text-sm text-cm-muted">{LOAD_FAILED}</p>
        <Button type="button" size="sm" variant="outline" className="mt-3"
          onClick={() => { if (listFailed) onRetrySets(); else if (activeSetId !== null) void load(activeSetId); }}>
          Δοκίμασε ξανά
        </Button>
      </GlassPanel>
    );
  } else if (loading) {
    body = <GlassPanel className="p-4"><LoadingLine label="Φόρτωση set…" /></GlassPanel>;
  } else if (noSets) {
    body = (
      <GlassPanel className="p-4">
        <EmptyState icon={ListMusic} title="Δεν υπάρχουν DJ sets">Φτιάξε το πρώτο με «Νέο set».</EmptyState>
      </GlassPanel>
    );
  } else {
    body = (
      <>
        <SetInfoCards setId={activeSetId} loadedSetId={loadedSetId} rows={currentRows} analysis={analysis} libraryProfile={libraryProfile}
          savingOrder={false} jumpToRow={jumpToRow} clockPlan={clockPlan} />
        <SetKeyWheelCard setTracks={setTracks} playingTrackId={playingTrackId} playingTrack={playingTrack} selectedTrack={selectedTrack} />
      </>
    );
  }

  const head = (
    <ActionContextMenu menu={{ entries: () => entries }} pick={() => (loaded ? activeSetId : null)}>
      {/* The tab's head, fixed above its scrolling cards: the set switcher, the way to the set's tracks and its «…». */}
      <div className="glass-strong rounded-2xl p-3" data-active-set-head>
        <div className="mb-1.5 micro-label text-cm-faint">Ενεργό set</div>
        <div className="flex min-w-0 items-center gap-2">
          <SetSelect sets={sets} value={activeSetId} onChange={onActiveSetChange} onNew={onCreateSet} ariaLabel="Επιλογή set"
            placeholder={setsPlaceholder(setsState)}
            triggerClassName="h-9 min-w-0 flex-1 text-sm font-semibold text-cm-text [&>span]:truncate" />
          {activeSetId !== null && (
            <Tip text="Άνοιγμα στο Χτίσιμο set">
              <button type="button" aria-label="Άνοιγμα στο Χτίσιμο set" onClick={() => navigate(`/sets?id=${activeSetId}`)}
                className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border surface-field text-cm-muted transition hover:bg-cm-cyan/10 hover:text-cm-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan">
                <ListMusic className="size-4" />
              </button>
            </Tip>
          )}
          <SetActions onNew={onCreateSet} onManage={() => setManaging(true)} entries={entries} />
        </div>
      </div>
    </ActionContextMenu>
  );

  return (
    <div className="space-y-3">
      {headTarget ? createPortal(head, headTarget) : head}
      {body}
      <DeleteSetDialog target={deleting} busy={deleteBusy} onCancel={() => setDeleting(null)} onConfirm={() => { void confirmDelete(); }} />
      <RenameSetDialog target={renaming} onCancel={() => setRenaming(null)} onRenamed={() => { setRenaming(null); onSetsChanged(); }} />
      <GigPrepDialog setId={activeSetId} open={gigPrep} onOpenChange={setGigPrep} />
      {/* The active set is the one open last in «Χτίσιμο set», so its «ανοιχτό» mark stays true here. */}
      <ManageSetsDialog open={managing} onOpenChange={setManaging} openSetId={activeSetId} onChanged={deleted => onSetsChanged(deleted)} />
    </div>
  );
}
