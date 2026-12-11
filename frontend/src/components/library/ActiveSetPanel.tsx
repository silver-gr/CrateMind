import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { api } from "../../lib/api";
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
import type { SetsState } from "../LibraryTools";
import SetInfoCards from "../SetInfoCards";
import SetKeyWheelCard from "../SetKeyWheelCard";
import { GlassPanel } from "../ui/GlassPanel";
import { EmptyState } from "../ui/EmptyState";
import { LoadingLine } from "../ui/LoadingLine";
import { Button } from "@/components/ui/button";
import SetStatsLine from "../SetStatsLine";

const NO_ROWS: SetTrackRow[] = [];
/** One reload for a burst of changes (a selection added to the set is one write per track). */
const RELOAD_AFTER_MS = 200;
const LOAD_FAILED = "Δεν ήταν δυνατή η φόρτωση του set";

/** The Library's «Set» tab reads the active set on demand and keeps its cards in step with outside writes. */
export default function ActiveSetPanel({ shown, sets, setsState, onRetrySets, activeSetId, onCreateSet, selectedTrack, onOpenTrack }: {
  shown: boolean;
  sets: DJSet[];
  activeSetId: number | null;
  setsState: SetsState;
  onRetrySets(): void;
  onCreateSet(): void;
  selectedTrack: Track | null;
  onOpenTrack(trackId: number): void;
}) {
  const { playingTrackId, slots } = usePlayer();
  const [libraryProfile] = usePref("libraryProfile");
  const [setClocks] = usePref("setClocks");
  const [rows, setRows] = useState<SetTrackRow[]>([]);
  const [loadedSetId, setLoadedSetId] = useState<number | null>(null);
  const [analysis, setAnalysis] = useState<SetAnalysis | null>(null);
  /** The id whose first load failed: its card says so and offers «Δοκίμασε ξανά». */
  const [failed, setFailed] = useState<number | null>(null);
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
    window.addEventListener(PLAY_LOGGED, requestReload);
    window.addEventListener("cratemind:pair-note", requestReload);
    window.addEventListener(ANALYSIS_FINISHED, requestReload);
    window.addEventListener(PROFILE_UPDATED, onTrackChanged);
    window.addEventListener(BPM_UPDATED, onTrackChanged);
    return () => {
      window.removeEventListener(SET_CHANGED, onSetChanged);
      window.removeEventListener(TRACKS_REMOVED, requestReload);
      window.removeEventListener(PLAY_LOGGED, requestReload);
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
        <EmptyState icon={ListMusic} title="Δεν υπάρχουν DJ sets"
          action={<Button type="button" size="sm" onClick={onCreateSet}>Νέο set</Button>}>
          Φτιάξε το πρώτο με «Νέο set».
        </EmptyState>
      </GlassPanel>
    );
  } else {
    body = (
      <>
        <div data-active-set-title className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1">
          <h2 title={title} className="min-w-0 flex-1 basis-24 truncate text-sm font-semibold text-cm-text">{title}</h2>
          {analysis && <SetStatsLine analysis={analysis} rows={currentRows} />}
        </div>
        <SetInfoCards setId={activeSetId} loadedSetId={loadedSetId} rows={currentRows} analysis={analysis} libraryProfile={libraryProfile}
          showStatTiles={false} savingOrder={false} jumpToRow={jumpToRow} clockPlan={clockPlan} />
        <SetKeyWheelCard setTracks={setTracks} playingTrackId={playingTrackId} playingTrack={playingTrack} selectedTrack={selectedTrack} />
      </>
    );
  }

  return <div className="space-y-3">{body}</div>;
}
