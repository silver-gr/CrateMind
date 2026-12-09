import { firstRowsNote } from "../lib/libraryLimit";
import { useCallback, useEffect, useState, useMemo, useRef } from "react";
import { motion } from "motion/react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { announceExport } from "../lib/exportDone";
import { exportForRekordbox } from "../lib/rekordboxExport";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { SearchField } from "../components/ui/SearchField";
import { Textarea } from "../components/ui/textarea";
import { Button } from "../components/ui/button";
import SpecularButton from "../components/ui/SpecularButton";
import { sortTracks, type SortState } from "../lib/trackSort";
import Curve from "../components/Curve";
import { secondCurve, setCurveCopy } from "../lib/setCurves";
import RecommendationCard from "../components/RecommendationCard";
import RepeatedArtists from "../components/RepeatedArtists";
import SetChecks from "../components/SetChecks";
import EnergyDirectionControl from "../components/EnergyDirectionControl";
import { withDirection, type EnergyDirection } from "../lib/energyDirection";
import { bandOf } from "../lib/tasteProfile";
import SetStoryPanel from "../components/SetStoryPanel";
import { refillSetRecommendations, sameRecommendationEndpoints } from "../lib/setRecommendations";
import { RECS_LIMIT, clampPage, pageCountFor, pageRangeLabel, pageSlice } from "../lib/paging";
import { Pager } from "../components/ui/Pager";
import { newestPairNotes } from "../lib/transitionNote";
import SetTimeline from "../components/SetTimeline";
import { SetClockPanel } from "../components/SetClockPanel";
import { planFor, setClock, withPlan } from "../lib/setClock";
import { useSetClockDrift } from "../lib/useSetClockDrift";
import SetActions from "../components/SetActions";
import { prepHref } from "../lib/prepQueue";
import { SET_EXPORTS, setMenuEntries, type SetExportFormat } from "../lib/menus/setMenu";
import { transitionMenuEntries } from "../lib/menus/transitionMenu";
import { deleteSetAndCleanUp, duplicateSetById } from "../lib/setActions";
import AddToOtherSetMenu from "../components/AddToOtherSetMenu";
import DeleteSetDialog from "../components/DeleteSetDialog";
import ManageSetsDialog from "../components/ManageSetsDialog";
import AutoSetDialog, { type PlanStart } from "../components/AutoSetDialog";
import GigPrepDialog from "../components/GigPrepDialog";
import RenameSetDialog from "../components/RenameSetDialog";
import SetReorderDialog from "../components/SetReorderDialog";
import { apiMessage } from "../lib/facets";
import SetKeyPath from "../components/SetKeyPath";
import TrackTable, { type TrackTableHandle } from "../components/TrackTable";
import { BROWSE_FOCUS_CLASS, focusBrowseList, useBrowseList } from "../lib/browseTarget";
import { GlassPanel } from "../components/ui/GlassPanel";
import { KeyWheel } from "../components/ui/KeyWheel";
import KeyWheelSourceControl from "../components/KeyWheelSourceControl";
import { SectionHeader } from "../components/ui/SectionHeader";
import { ResizeHandle } from "../components/ui/ResizeHandle";
import { useResizable } from "../lib/useResizable";
import { LEFT_PANEL_WIDTH, PageLeftRail, PageRail, SIDE_PANEL_WIDTH } from "../lib/pageRail";
import { RIGHT_PANEL_KEY, usePagePanel } from "../lib/pagePanels";
import { setNavBarHidden } from "../lib/navBarState";
import { api } from "../lib/api";
import { PLAY_LOGGED } from "../lib/playHistory";
import { useSetTrackAddition } from "../lib/useSetTrackAddition";
import { ActionContextMenu } from "../components/ui/context-menu";
import { eitherMenu, mapMenu, SEPARATOR, type MenuSource } from "../lib/menus/entries";
import { detailTrack, useTrackMenu, type TrackMenuSubject } from "../lib/menus/useTrackMenu";
import { formatSetDuration } from "../lib/setDuration";
import { canonicalCamelot, KEY_WHEEL_SOURCE_LABELS, resolveKeyWheelSource, type KeyWheelSource } from "../lib/keyWheelSource";
import { recommendationSourceIsCurrent, recommendationSourceKey, recommendationSourceRequest, resolveRecommendationSource, type RecommendationSource } from "../lib/recommendationSource";
import type { AppIcon as LucideIcon } from "../lib/icons";
import { setKeyStats, formatSetBpmRange } from "../lib/setStats";
import { ChevronDown, ChevronUp, Clock, Gauge, KeyRound, LibraryIcon, ListMusic, Maximize2, Minimize2, Play, Waypoints, X } from "../lib/icons";
import { getPref, setPref, usePref } from "../lib/prefs";
import { useActiveDeckKey } from "../lib/activeDeckKey";
import { usePlayer, type DeckId } from "../lib/player";
import { playbackContext } from "../lib/playbackAudio";
import { isMixable } from "../lib/transitions/mixable";
import { pairKey } from "../lib/transitions/types";
import { applyCarry, type CarriedTransition } from "../lib/transitions/carry";
import { setBuilderModal } from "../lib/transitions/editorState";
import { afterSetMutation, createSecondPress, shouldRequireSecondPress, startSetMix, startTransitionPreview, useSetMixState } from "../lib/mix/mixStart";
import { getMixSession, stopMixSession } from "../lib/mix/mixSession";
import { getMixer } from "../lib/mixer";
import { PROFILE_UPDATED, patchRowsProfile, writeRating, type ProfileUpdatedDetail } from "../lib/fastRating";
import { TRACKS_REMOVED, type TracksRemovedDetail } from "../lib/libraryRemoval";
import { unlockPlaybackAudio } from "../lib/playbackAudio";
import { MIX_COPY } from "../lib/transitions/copy";
import { TransitionEditorDialog } from "../components/transitions/TransitionEditorDialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useListMotion } from "../lib/useListMotion";
import type {
  DJSet,
  PairNote,
  Recommendation,
  SetAnalysis,
  SetTrackRow,
  SetTransition,
  Track,
} from "../lib/types";


const transitionsByPair = (list: SetTransition[]) =>
  Object.fromEntries(list.map(t => [pairKey(t.from_track_id, t.to_track_id), t]));

function Stat({ label, value, icon: Icon }: { label: string; value: string | number; icon: LucideIcon }) {
  return (
    <div className="rounded-lg border border-cm-contrast/8 bg-cm-contrast/[0.02] px-2.5 py-2">
      <div className="flex items-center gap-1.5 micro-caption text-cm-faint"><Icon aria-hidden="true" className="h-3 w-3" />{label}</div>
      <div className="mt-0.5 font-mono text-sm tabular-nums text-cm-text">{value}</div>
    </div>
  );
}

const NO_ROWS: SetTrackRow[] = [];

// How many candidates one search brings; the panel says so when the list stops there.
const CANDIDATES_LIMIT = 300;

export default function SetBuilder() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { addToSet, duplicateDialog } = useSetTrackAddition();
  const [sets, setSets] = useState<DJSet[]>([]);
  const [setId, setSetId] = useState<number | null>(null);
  const [rows, setRows] = useState<SetTrackRow[]>([]);
  /** The set's current order for the transition-reload listener (subscribed once). */
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const timelineRef = useRef<HTMLDivElement>(null);
  const [loadedSetId, setLoadedSetId] = useState<number | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);
  const orderPending = useRef(false);
  const activeSetId = useRef(setId);
  activeSetId.current = setId;
  const loadVersion = useRef(0);
  const [analysis, setAnalysis] = useState<SetAnalysis | null>(null);
  const [candidates, setCandidates] = useState<Track[]>([]);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [candidateSort, setCandidateSort] = useState<SortState | null>(null);
  const candidatesNote = firstRowsNote(candidates.length, CANDIDATES_LIMIT);
  const sortedCandidates = useMemo(() => sortTracks(candidates, candidateSort), [candidates, candidateSort]);
  // "transition" opens the transition editor for the pair starting at `index`; "new"/"pair" open the form dialog.
  const [dialog, setDialog] = useState<{ kind: "new" } | { kind: "pair"; from: Track; to: Track; setId: number | null } | { kind: "transition"; index: number } | null>(null);
  const [titleInput, setTitleInput] = useState("");
  const [transitionInput, setTransitionInput] = useState("");
  const [ratingInput, setRatingInput] = useState("4");
  const [noteInput, setNoteInput] = useState("");
  const [savingDialog, setSavingDialog] = useState(false);
  const [deleting, setDeleting] = useState<{ id: number; title: string; trackCount: number } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: number; title: string } | null>(null);
  // «Βελτίωση σειράς…»: the open set's proposal (DJ profile).
  const [reordering, setReordering] = useState<{ id: number; title: string } | null>(null);
  const [managing, setManaging] = useState(false);
  const [autoSet, setAutoSet] = useState(false);
  const [gigPrep, setGigPrep] = useState(false);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<{ trackId: number; source: "candidate" | "set"; setId: number | null } | null>(null);
  const [keyWheelSource, setKeyWheelSource] = useState<KeyWheelSource>("last");
  const [recommendationSource, setRecommendationSource] = useState<KeyWheelSource>("last");
  const [fetchedPlayingTrack, setFetchedPlayingTrack] = useState<Track | null>(null);

  const {
    size: rightPanelWidth,
    isDragging: isRightDragging,
    handleProps: rightHandleProps,
  } = useResizable({
    direction: "horizontal",
    initial: SIDE_PANEL_WIDTH,
    min: 280,
    max: 500,
    storageKey: "cm:setbuilder-sidebar-width",
    reverse: true,
    onClick: () => setPref("setsAnalysisFolded", true),
  });

  const {
    size: candidatesWidth,
    isDragging: isCandidatesDragging,
    handleProps: candidatesHandleProps,
  } = useResizable({
    direction: "horizontal",
    initial: LEFT_PANEL_WIDTH,
    min: 240,
    max: 600,
    storageKey: "cm:setbuilder-candidates-width",
    reverse: false,
    onClick: () => setPref("setsCandidatesFolded", true),
  });
  const [recs, setRecs] = useState<Recommendation[]>([]);
  const [recPage, setRecPage] = useState(1);
  // Added cards leave the list; keep the page inside it.
  const shownRecPage = clampPage(recPage, recs.length);
  if (shownRecPage !== recPage) setRecPage(shownRecPage);
  const [recLabel, setRecLabel] = useState("");
  const [recommending, setRecommending] = useState(false);
  const recRequest = useRef(0);
  const recContext = useRef<{ setId: number; body: Record<string, unknown>; source: RecommendationSource | null } | null>(null);
  // «Ενέργεια» over the suggestions (DJ profile). Not a preference: every visit starts on «Ελεύθερα», today's results.
  const [direction, setDirection] = useState<EnergyDirection>("free");
  const directionRef = useRef(direction);
  directionRef.current = direction;
  const directionNow = (): EnergyDirection => (libraryProfile === "dj" ? directionRef.current : "free");
  const pendingRecommendationTail = useRef<{ setId: number; trackId: number } | null>(null);
  const [pairNotes, setPairNotes] = useState<Record<string, PairNote>>({});
  const [transitions, setTransitions] = useState<Record<string, SetTransition>>({});
  const [elsewhere, setElsewhere] = useState<CarriedTransition[]>([]);
  const { play, current: playerTrack, playingTrackId, load, slots, deckIsPlaying } = usePlayer();
  const { key: deckKey } = useActiveDeckKey();
  // «Ρολόι βραδιάς»: the open set's plan (a per-device preference per set) and, while a deck plays one of its tracks, the drift.
  const [setClocks] = usePref("setClocks");
  const clockPlan = planFor(setClocks, loadedSetId === setId ? setId : null);
  const clockRows = loadedSetId === setId ? rows : NO_ROWS;
  const clock = clockPlan ? setClock(clockRows.map(row => row.track.duration), clockPlan) : null;
  const clockDrift = useSetClockDrift(clockRows, clockPlan);
  const previewPress = useRef(createSecondPress());
  const mixPress = useRef(createSecondPress());
  const setMix = useSetMixState(setId);
  const setTracks = loadedSetId === setId ? rows.map(row => row.track) : [];
  // Controller browse: two lists, focus follows the page's single selection source.
  const candidatesRef = useRef<TrackTableHandle>(null);
  const candidateBrowse = useBrowseList("setbuilder-candidates", {
    rows: () => sortedCandidates,
    onCursor: (track, index) => { setSelection({ trackId: track.id, source: "candidate", setId: null }); candidatesRef.current?.scrollToIndex(index); },
    addToSet: track => { void add(track.id); },
  }, selection?.source === "candidate" ? selection.trackId : undefined);
  const setBrowse = useBrowseList("setbuilder-set", {
    rows: () => setTracks,
    onCursor: track => setSelection({ trackId: track.id, source: "set", setId }),
  }, selection?.source === "set" && selection.setId === setId ? selection.trackId : undefined);
  useEffect(() => {
    if (selection) focusBrowseList(selection.source === "set" ? "setbuilder-set" : "setbuilder-candidates");
  }, [selection?.source]); // eslint-disable-line react-hooks/exhaustive-deps
  const selectedTrack = selection?.source === "set"
    ? selection.setId === setId ? setTracks.find(track => track.id === selection.trackId) : undefined
    : candidates.find(track => track.id === selection?.trackId);
  const knownPlayingTrack = playingTrackId === null ? undefined
    : setTracks.find(track => track.id === playingTrackId)
      ?? candidates.find(track => track.id === playingTrackId)
      ?? (playerTrack?.id === playingTrackId ? playerTrack : undefined);
  const playingTrack = knownPlayingTrack
    ?? (fetchedPlayingTrack?.id === playingTrackId ? fetchedPlayingTrack : null);

  const lastTrack = setTracks[setTracks.length - 1];
  const recommendationTracks = { playing: playingTrack, selection: selectedTrack, last: lastTrack };
  const activeRecommendationSource = resolveRecommendationSource(recommendationSource, recommendationTracks);
  const activeRecommendationKey = recommendationSourceKey(activeRecommendationSource);
  const recommendationState = useRef(activeRecommendationSource);
  recommendationState.current = activeRecommendationSource;

  function recommendationContextIsCurrent(context: NonNullable<typeof recContext.current>) {
    if (activeSetId.current !== context.setId) return false;
    // A committed addition becomes the last track before its refreshed rows arrive.
    const pendingTail = pendingRecommendationTail.current;
    return recommendationSourceIsCurrent(context.source, recommendationState.current,
      pendingTail?.setId === context.setId ? pendingTail.trackId : undefined);
  }

  function clearRecommendations() {
    ++recRequest.current;
    recContext.current = null;
    pendingRecommendationTail.current = null;
    setRecs([]);
    setRecLabel("");
    setRecommending(false);
  }

  function selectRecommendationSource(source: KeyWheelSource) {
    clearRecommendations();
    setRecommendationSource(source);
  }

  useEffect(() => {
    const context = recContext.current;
    if (context && !recommendationContextIsCurrent(context)) clearRecommendations();
    else if (context?.source && activeRecommendationSource
      && recommendationSourceKey(context.source) === activeRecommendationKey) {
      setRecLabel(recommendationLabel(activeRecommendationSource));
    }
    if (pendingRecommendationTail.current?.trackId === lastTrack?.id) pendingRecommendationTail.current = null;
  }, [activeRecommendationKey, recommendationSource, lastTrack?.id]);

  // Secondary decks can play tracks outside this set, its candidates, or the primary player.
  useEffect(() => {
    if (playingTrackId === null || knownPlayingTrack) return;
    let cancelled = false;
    api.getTrack(playingTrackId).then(detail => {
      if (!cancelled) setFetchedPlayingTrack(detail.track);
    }).catch(() => {
      if (!cancelled) setFetchedPlayingTrack(null);
    });
    return () => { cancelled = true; };
  }, [playingTrackId, knownPlayingTrack]);

  const loadSets = useCallback(async () => {
    setSets(await api.listSets());
  }, []);

  /** `transitions` is null when only the transitions fetch failed: callers keep the ones they have. */
  const loadSet = useCallback(async (id: number): Promise<{ tracks: Track[]; transitions: SetTransition[] | null } | null> => {
    if (activeSetId.current !== id) return null;
    const version = ++loadVersion.current;
    const data = await api.getSet(id);
    // A late refresh must never overwrite another set or a newer order.
    if (activeSetId.current !== id || version !== loadVersion.current) return null;
    setRows(data.tracks);
    setLoadedSetId(id);
    const [nextAnalysis, notes, nextTransitions, nextElsewhere] = await Promise.all([
      // Pills are an overlay: a failed transitions fetch must not fail the set load.
      api.setAnalysis(id), api.listAllPairNotes(), api.getSetTransitions(id).catch(() => null),
      api.getSetTransitionsElsewhere(id).catch(() => []),
    ]);
    if (activeSetId.current !== id || version !== loadVersion.current) return null;
    setAnalysis(nextAnalysis);
    setPairNotes(newestPairNotes(notes)); // newest note per ordered pair wins
    setTransitions(transitionsByPair(nextTransitions ?? []));
    setElsewhere(nextElsewhere);
    return { tracks: data.tracks.map(row => row.track), transitions: nextTransitions };
  }, []);

  // A transition was saved or reset (editor, other views): reload this set's pills.
  useEffect(() => {
    const reload = () => {
      const id = activeSetId.current;
      if (id === null) return;
      api.getSetTransitions(id).then(list => {
        if (activeSetId.current !== id) return;
        setTransitions(transitionsByPair(list));
        // A running mix of this set plays the saved (or reset) transition from its next pair on.
        afterSetMutation({ ok: true, setId: id, tracks: rowsRef.current.map(row => row.track), transitions: list });
      }).catch(() => {});
    };
    window.addEventListener("cratemind:set-transition", reload);
    return () => window.removeEventListener("cratemind:set-transition", reload);
  }, []);

  // A profile write that names its fields (this page's energy meter, a deck, a pad bank, an undo) shows in the rows at once.
  useEffect(() => {
    function onProfileUpdated(e: Event) {
      const detail = (e as CustomEvent<ProfileUpdatedDetail>).detail;
      if (detail?.patch) setRows(current => patchRowsProfile(current, detail.trackId, detail.patch!));
    }
    window.addEventListener(PROFILE_UPDATED, onProfileUpdated);
    return () => window.removeEventListener(PROFILE_UPDATED, onProfileUpdated);
  }, []);

  // Tracks were removed from the library while this page is open (Settings is a window over it): the candidates drop
  // them, the open set is read again without their rows, and a running mix of it follows the rows that are left.
  useEffect(() => {
    function onTracksRemoved(e: Event) {
      const detail = (e as CustomEvent<TracksRemovedDetail>).detail;
      if (!detail) return;
      const gone = new Set(detail.trackIds);
      setCandidates(current => current.filter(track => !gone.has(track.id)));
      const id = activeSetId.current;
      if (id === null) return;
      loadSet(id).then(fresh => {
        if (fresh?.transitions && detail.setIds.includes(id)) {
          afterSetMutation({ ok: true, setId: id, tracks: fresh.tracks, transitions: fresh.transitions });
        }
      }).catch(() => {});
    }
    window.addEventListener(TRACKS_REMOVED, onTracksRemoved);
    return () => window.removeEventListener(TRACKS_REMOVED, onTracksRemoved);
  }, [loadSet]);

  // A transition note was rated from the controller: reload the pair notes so it shows live, and the open set's
  // analysis, whose «Σημειωμένο clash» warning follows the note.
  useEffect(() => {
    let alive = true;
    const reload = () => {
      api.listAllPairNotes().then(notes => { if (alive) setPairNotes(newestPairNotes(notes)); }).catch(() => {});
      const id = activeSetId.current;
      if (id !== null) api.setAnalysis(id).then(next => { if (alive && activeSetId.current === id) setAnalysis(next); }).catch(() => {});
    };
    window.addEventListener("cratemind:pair-note", reload);
    return () => { alive = false; window.removeEventListener("cratemind:pair-note", reload); };
  }, []);

  useEffect(() => {
    loadSets();
  }, [loadSets]);

  // Deep-link: honor ?id= from the URL (the Library «Sets» tab links /sets?id=N),
  // and re-resolve whenever the param or the loaded set list changes. Without ?id=
  // the set that was open last opens again (the owner, 2026-12-05; `Prefs.setsLastId`),
  // while it exists. Falls back to the newest set (highest id).
  useEffect(() => {
    if (!sets.length) { setSetId(null); return; }
    const wanted = params.get("id") ? Number(params.get("id")) : getPref("setsLastId");
    const match = sets.find((s) => s.id === wanted);
    const newest = sets.reduce((a, b) => (b.id > a.id ? b : a));
    setSetId(match ? match.id : newest.id);
  }, [sets, params]);

  useEffect(() => { if (setId !== null && getPref("setsLastId") !== setId) setPref("setsLastId", setId); }, [setId]);

  useEffect(() => {
    setLoadedSetId(null);
    setAnalysis(null);
    setTransitions({});
    setElsewhere([]);
    setDialog(current => (current?.kind === "transition" ? null : current)); // an editor never follows to another set
    ++recRequest.current;
    recContext.current = null;
    pendingRecommendationTail.current = null;
    setRecs([]);
    setRecLabel("");
    setRecommending(false);
    if (setId !== null) {
      loadSet(setId).catch(() => {
        if (activeSetId.current === setId) toast.error("Δεν ήταν δυνατή η φόρτωση του set");
      });
    }
  }, [setId, loadSet]);
  useEffect(() => () => { ++recRequest.current; recContext.current = null; }, []);
  // One request per keystroke: only the latest answer may land, since the rows of the one before stay on screen.
  const candidatesRequest = useRef(0);
  useEffect(() => {
    const request = ++candidatesRequest.current;
    setCandidatesLoading(true);
    api
      .listTracks(query, CANDIDATES_LIMIT)
      .then(found => { if (request === candidatesRequest.current) setCandidates(found); })
      .finally(() => { if (request === candidatesRequest.current) setCandidatesLoading(false); });
  }, [query]);

  // Active set is driven through the URL so deep links and the switcher agree.
  const selectSet = (id: number) => setParams({ id: String(id) });

  function newSet() { setTitleInput(""); setDialog({ kind: "new" }); }

  async function saveDialog(e: React.FormEvent) {
    e.preventDefault();
    if (!dialog) return;
    setSavingDialog(true);
    try {
      if (dialog.kind === "new") {
        if (!titleInput.trim()) return;
        const created = await api.createSet(titleInput.trim());
        await loadSets(); selectSet(created.id);
      } else if (dialog.kind === "pair") {
        await api.createPairNote({ from_track_id: dialog.from.id, to_track_id: dialog.to.id,
          transition_type: transitionInput.trim() || null, rating: ratingInput ? Number(ratingInput) : null, notes: noteInput.trim() || null });
        if (dialog.setId !== null) await loadSet(dialog.setId);
      }
      setDialog(null);
    } catch { toast.error("Δεν ήταν δυνατή η αποθήκευση"); }
    finally { setSavingDialog(false); }
  }

  async function duplicateSet() {
    if (setId === null) return;
    const copy = await duplicateSetById(setId, sets.find((s) => s.id === setId)?.title ?? "");
    await loadSets();
    selectSet(copy.id);
    toast.success(`Δημιουργήθηκε αντίγραφο: ${copy.title}`);
  }

  function requestDelete() {
    if (setId === null || loadedSetId !== setId) return;
    setDeleting({ id: setId, title: sets.find(set => set.id === setId)?.title ?? "", trackCount: rows.length });
  }

  async function confirmDelete() {
    if (!deleting) return;
    const { id, title } = deleting;
    setDeleteBusy(true);
    try {
      await deleteSetAndCleanUp(id);
      setDeleting(null);
      if (activeSetId.current === id) setRows([]);
      const remaining = sets.filter(set => set.id !== id);
      setSets(remaining);
      const newest = remaining.reduce<DJSet | null>((a, b) => (a && a.id > b.id ? a : b), null);
      setParams(newest ? { id: String(newest.id) } : {});
      toast.success(`Διαγράφηκε το set «${title}»`);
    } catch (e) {
      toast.error("Δεν ήταν δυνατή η διαγραφή του set", { description: apiMessage(e) });
    } finally {
      setDeleteBusy(false);
    }
  }

  // «Διαχείριση sets»: names refresh; when the open set was deleted, the newest remaining one opens, as after a single delete.
  async function afterManageSets(deleted: number[]) {
    const openGone = activeSetId.current !== null && deleted.includes(activeSetId.current);
    if (openGone) setRows([]);
    const remaining = await api.listSets().catch(() => sets.filter(set => !deleted.includes(set.id)));
    setSets(remaining);
    if (!openGone) return;
    const newest = remaining.reduce<DJSet | null>((a, b) => (a && a.id > b.id ? a : b), null);
    setParams(newest ? { id: String(newest.id) } : {});
  }

  /** «A» / «B» on a suggestion: the track goes on that deck paused, never over a playing deck or a running set mix. */
  function loadRecOnDeck(deck: DeckId, rec: Recommendation) {
    const mixing = () => { const m = getMixSession(); return m.mode === "set" && m.status !== "idle" && m.status !== "stopping"; };
    if (mixing()) { toast.error("Τρέχει μίξη set — δεν φορτώθηκε"); return; }
    api.getTrack(rec.track_id).then(detail => {
      if (mixing()) { toast.error("Τρέχει μίξη set — δεν φορτώθηκε"); return; }
      if (!load(deck, detailTrack(detail), { play: false, ifIdle: true })) toast(`Το Deck ${deck} παίζει — δεν φορτώθηκε`);
    }).catch(() => toast.error("Το κομμάτι δεν φορτώθηκε"));
  }

  async function add(trackId: number) {
    if (setId === null || orderPending.current || loadedSetId !== setId) return;
    const id = setId;
    orderPending.current = true;
    setSavingOrder(true);
    try {
      if (await addToSet(id, trackId)) {
        if (activeSetId.current === id) {
          // Remove only after the add commits; cancellation/failure keeps the card.
          ++recRequest.current;
          setRecs(current => current.filter(rec => rec.track_id !== trackId));
          const context = recContext.current;
          if (context?.setId === id && recommendationContextIsCurrent(context)) {
            const excluded = new Set([...rows.map(row => row.track.id), trackId]);
            // Explicit bridges keep their endpoints; last-track mode follows the addition.
            const addedTrack = candidates.find(track => track.id === trackId)
              ?? recs.find(rec => rec.track_id === trackId);
            const source = context.source?.source === "last"
              ? { source: "last" as const, track: { id: trackId, title: addedTrack?.title ?? null, file_name: addedTrack && "file_name" in addedTrack ? addedTrack.file_name : String(trackId) } }
              : context.source;
            if (source?.source === "last") pendingRecommendationTail.current = { setId: id, trackId };
            const nextContext = { setId: id, source, body: withDirection(source ? recommendationSourceRequest(source) : context.body, directionNow()) };
            recContext.current = nextContext;
            if (source) setRecLabel(recommendationLabel(source));
            // Same endpoints (bridge, selection): keep the survivors in place; a moved last track starts over.
            void requestRecommendations(nextContext, excluded, sameRecommendationEndpoints(context.body, nextContext.body));
          }
        }
        try {
          const fresh = await loadSet(id);
          // A running mix of this set queues the added track (the server's order is the only one known here).
          if (fresh) afterSetMutation({ ok: true, setId: id, tracks: fresh.tracks, transitions: fresh.transitions ?? Object.values(transitions) });
        } catch {
          if (pendingRecommendationTail.current?.setId === id) clearRecommendations();
          toast.error("Το κομμάτι προστέθηκε, αλλά δεν ανανεώθηκε το set");
        }
      }
    } finally {
      pendingRecommendationTail.current = null;
      orderPending.current = false;
      setSavingOrder(false);
    }
  }
  async function remove(trackId: number, position: number) {
    if (setId === null || orderPending.current || loadedSetId !== setId) return;
    const id = setId;
    orderPending.current = true;
    setSavingOrder(true);
    ++loadVersion.current;
    try {
      await api.removeSetTrack(id, trackId, position);
      const remaining = rows.filter(row => row.position !== position);
      if (activeSetId.current === id) setRows(current => current.filter(row => row.position !== position));
      let fresh: Awaited<ReturnType<typeof loadSet>> = null;
      try { fresh = await loadSet(id); } catch { toast.error("Το κομμάτι αφαιρέθηκε, αλλά δεν ανανεώθηκε το set"); }
      // A running mix of this set follows the committed order (fresh when the refresh succeeded).
      afterSetMutation({ ok: true, setId: id, tracks: fresh?.tracks ?? remaining.map(row => row.track), transitions: fresh?.transitions ?? Object.values(transitions) });
    } catch (error) {
      afterSetMutation({ ok: false, error });
      toast.error("Δεν ήταν δυνατή η αφαίρεση. Το set μπορεί να έχει αλλάξει.");
      try { await loadSet(id); } catch { /* Keep the last confirmed order. */ }
    } finally {
      orderPending.current = false;
      setSavingOrder(false);
    }
  }
  async function reorder(from: number, to: number) {
    if (from < 0 || from >= rows.length || to < 0 || to >= rows.length) return;
    const orderedRows = [...rows];
    const [m] = orderedRows.splice(from, 1);
    orderedRows.splice(to, 0, m);
    await commitOrder(orderedRows.map((r) => r.track.id), orderedRows.map((r) => r.position));
  }
  async function commitOrder(ids: number[], positions?: number[]) {
    if (setId === null || activeSetId.current !== setId || loadedSetId !== setId || orderPending.current) return;
    const byPosition = new Map(rows.map((row) => [row.position, row]));
    // Positions distinguish repeated tracks and preserve each occurrence's note.
    // The fallback supports callers that only have the ordered track IDs.
    const remaining = [...rows];
    const orderedRows = positions
      ? positions.map((position) => byPosition.get(position))
      : ids.map((trackId) => {
        const index = remaining.findIndex((row) => row.track.id === trackId);
        return index < 0 ? undefined : remaining.splice(index, 1)[0];
      });
    if (ids.length !== rows.length || orderedRows.length !== rows.length ||
      orderedRows.some((row, i) => !row || row.track.id !== ids[i]) ||
      new Set(orderedRows.map((row) => row?.position)).size !== rows.length) return;
    const nextRows = orderedRows as SetTrackRow[];
    if (nextRows.every((row, i) => row.position === rows[i].position)) return;
    const previousRows = rows;
    const id = setId;
    orderPending.current = true;
    setSavingOrder(true);
    // Invalidate refreshes that started before this optimistic update.
    ++loadVersion.current;
    setRows(nextRows);
    try {
      await api.reorderSet(id, ids, nextRows.map((row) => row.position));
      // The server rewrites positions from zero. Keep these occurrence IDs
      // current even if the subsequent analysis refresh fails.
      if (activeSetId.current === id) {
        setRows(nextRows.map((row, position) => ({ ...row, position })));
      }
      let fresh: Awaited<ReturnType<typeof loadSet>> = null;
      try { fresh = await loadSet(id); } catch {
        if (activeSetId.current === id) toast.error("Η σειρά αποθηκεύτηκε, αλλά δεν ανανεώθηκε η ανάλυση");
      }
      afterSetMutation({ ok: true, setId: id, tracks: fresh?.tracks ?? nextRows.map(row => row.track), transitions: fresh?.transitions ?? Object.values(transitions) });
    } catch (error) {
      afterSetMutation({ ok: false, error });
      if (activeSetId.current === id) {
        toast.error("Δεν ήταν δυνατή η αποθήκευση της σειράς");
        // Restore first, then fetch the actual order in case the server saved
        // the request but its response was interrupted.
        setRows([...previousRows]);
        try { await loadSet(id); } catch { /* Keep the last confirmed order. */ }
      }
    } finally {
      orderPending.current = false;
      setSavingOrder(false);
    }
  }

  async function requestRecommendations(context: NonNullable<typeof recContext.current>, excluded: ReadonlySet<number>, refill = false) {
    const { setId: id, body } = context;
    const version = ++recRequest.current;
    setRecommending(true);
    if (!refill) setRecPage(1);
    try {
      const fresh = await api.recommendNext(id, body);
      if (!recommendationContextIsCurrent(context) || version !== recRequest.current) return;
      setRecs(current => refillSetRecommendations(refill ? current : [], fresh, excluded, RECS_LIMIT));
    } catch {
      if (recommendationContextIsCurrent(context) && version === recRequest.current) {
        toast.error("Δεν ανανεώθηκαν οι προτάσεις. Δοκίμασε ξανά.");
      }
    } finally {
      if (activeSetId.current === id && version === recRequest.current) setRecommending(false);
    }
  }
  function recommendationLabel(source: RecommendationSource) {
    return `${KEY_WHEEL_SOURCE_LABELS[source.source]}: ${source.track.title || source.track.file_name}`;
  }

  async function recommendNext() {
    if (setId === null || orderPending.current || loadedSetId !== setId || !activeRecommendationSource) return;
    setRecLabel(recommendationLabel(activeRecommendationSource));
    setRecs([]);
    const context = { setId, body: withDirection(recommendationSourceRequest(activeRecommendationSource), directionNow()), source: activeRecommendationSource };
    recContext.current = context;
    await requestRecommendations(context, new Set(rows.map(row => row.track.id)));
  }
  async function bridgeBetween(i: number) {
    if (setId === null || orderPending.current || loadedSetId !== setId || i + 1 >= rows.length) return;
    const a = rows[i].track;
    const b = rows[i + 1].track;
    setRecLabel(`Γέφυρα: ${a.title || a.file_name} → ${b.title || b.file_name}`);
    const body = withDirection({
      after_track_id: a.id,
      before_track_id: b.id,
      need_bridge: true,
      limit: RECS_LIMIT,
    }, directionNow());
    const context = { setId, body, source: null };
    recContext.current = context;
    setRecs([]);
    await requestRecommendations(context, new Set(rows.map(row => row.track.id)));
  }
  /** A new direction asks the showing suggestions' question again, from page 1. */
  function changeDirection(next: EnergyDirection) {
    setDirection(next);
    directionRef.current = next;
    const context = recContext.current;
    if (!context || setId === null || context.setId !== setId || orderPending.current || loadedSetId !== setId
      || !recommendationContextIsCurrent(context)) return;
    const nextContext = { ...context, body: withDirection(context.body, directionNow()) };
    recContext.current = nextContext;
    void requestRecommendations(nextContext, new Set(rows.map(row => row.track.id)));
  }

  function addPairNote(i: number) {
    if (i + 1 >= rows.length) return;
    const from = rows[i].track, to = rows[i + 1].track;
    const existing = pairNotes[`${from.id}-${to.id}`];
    setTransitionInput(existing?.transition_type ?? "");
    setRatingInput(String(existing?.rating ?? 4));
    setNoteInput(existing?.notes ?? "");
    setDialog({ kind: "pair", from, to, setId });
  }

  function editTransition(i: number) {
    if (i + 1 >= rows.length) return;
    setDialog({ kind: "transition", index: i });
  }

  // The pill's ▶: the saved (or Auto) transition on the decks; loads happen here, inside the click.
  function previewTransition(i: number) {
    const from = rows[i]?.track, to = rows[i + 1]?.track;
    const transition = from && to ? transitions[pairKey(from.id, to.id)] : undefined;
    if (!from || !to || !transition) return;
    const setTrackIds = new Set(rows.map(row => row.track.id));
    if (shouldRequireSecondPress(slots, deckIsPlaying, setTrackIds, getMixSession()) && !previewPress.current.confirm(Date.now())) {
      toast(MIX_COPY.pressAgain);
      return;
    }
    previewPress.current.reset();
    startTransitionPreview({ load, unlock: () => { void unlockPlaybackAudio(); }, mixer: getMixer }, { from, to, transition });
  }

  // «Αναπαραγωγή ως μίξη»: the whole set on the two decks; the loads happen here, inside the click.
  function toggleSetMix() {
    if (setMix === "active") { stopMixSession("user"); return; }
    if (setMix !== "idle" || setId === null || loadedSetId !== setId || rows.length < 2 || savingOrder) return;
    const tracks = rows.map(row => row.track);
    if (shouldRequireSecondPress(slots, deckIsPlaying, new Set(tracks.map(t => t.id))) && !mixPress.current.confirm(Date.now())) {
      toast(MIX_COPY.pressAgain);
      return;
    }
    mixPress.current.reset();
    const title = sets.find(set => set.id === setId)?.title ?? "";
    startSetMix({ load, mixer: getMixer }, { setId, setTitle: title, tracks, transitions: Object.values(transitions) });
  }

  async function markPlayed() {
    if (setId === null) return;
    const r = await api.logSetPlay(setId, {});
    window.dispatchEvent(new Event(PLAY_LOGGED));
    toast.success(`Καταγράφηκε play για ${r.tracks_logged} κομμάτια`);
    loadSet(setId);
  }

  async function doExport(fmt: SetExportFormat) {
    if (setId === null) return;
    try {
      const r = await api.exportArtifact(fmt, { set_id: setId, overwrite: true });
      announceExport(r.path);
    } catch (e) {
      toast.error(`Αποτυχία εξαγωγής ${SET_EXPORTS.find(x => x.fmt === fmt)?.label ?? fmt}`, { description: apiMessage(e) });
    }
  }

  const recsParent = useListMotion<HTMLDivElement>();
  const recsList = useRef<HTMLDivElement | null>(null);
  const recsListRef = useCallback((node: HTMLDivElement | null) => { recsList.current = node; recsParent(node); }, [recsParent]);
  const [candidatesFolded, setCandidatesFolded] = usePref("setsCandidatesFolded");
  const [analysisFolded, setAnalysisFolded] = usePref("setsAnalysisFolded");
  const [libraryProfile] = usePref("libraryProfile");
  // Scrolls to a timeline row and focuses it: the key path, the risk list and the warnings all land the same way.
  const jumpToRow = (position: number) => {
    const row = timelineRef.current?.querySelector<HTMLElement>(`[data-set-position="${position}"]`);
    row?.scrollIntoView({ block: "center", behavior: "auto" });
    row?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  };
  const focused = candidatesFolded && analysisFolded;
  // «Εστίαση στο set»: one tap hides/shows both side panels and the nav bar.
  const setFocus = useCallback((on: boolean) => {
    setCandidatesFolded(on);
    setAnalysisFolded(on);
    setNavBarHidden(on);
  }, [setCandidatesFolded, setAnalysisFolded]);
  // The top bar's buttons show and hide the two panels (a hidden panel takes no room: it comes back from there).
  usePagePanel("left", "Υποψήφια tracks", "υποψηφίων tracks", !candidatesFolded, () => setCandidatesFolded(!candidatesFolded), LibraryIcon);
  usePagePanel("right", "Επιλεγμένο set", "επιλεγμένου set", !analysisFolded, () => setAnalysisFolded(!analysisFolded));
  // A portrait phone starts focused so the set list gets the whole width.
  const autoFocused = useRef(false);
  useEffect(() => {
    if (autoFocused.current || typeof window === "undefined") return;
    autoFocused.current = true;
    if (window.matchMedia("(max-width: 767px) and (orientation: portrait)").matches) setFocus(true);
  }, [setFocus]);

  // ---- derived (cheap, in-memory) ------------------------------------------
  const { counts: keyCounts, distinct: keyCount } = setKeyStats(setTracks);
  const wheelKeys: Record<KeyWheelSource, string | null> = {
    playing: playingTrackId === null ? null : canonicalCamelot(playingTrack),
    selection: canonicalCamelot(selectedTrack),
    last: canonicalCamelot(lastTrack),
  };
  const activeWheelSource = resolveKeyWheelSource(keyWheelSource, wheelKeys);
  const wheelTrack = activeWheelSource === "playing" ? playingTrack
    : activeWheelSource === "selection" ? selectedTrack : lastTrack;
  const bpmRange = formatSetBpmRange(analysis?.bpm_curve ?? []);
  // The editor's pair: rendered only while that pair and its transition row are loaded.
  const editorPair = (() => {
    if (dialog?.kind !== "transition" || setId === null || loadedSetId !== setId) return null;
    const from = rows[dialog.index], to = rows[dialog.index + 1];
    const transition = from && to ? transitions[pairKey(from.track.id, to.track.id)] : undefined;
    return from && to && transition ? { setId, from, to, transition } : null;
  })();
  const mixable = useMemo(() => {
    const sampleRate = playbackContext()?.sampleRate ?? 48000;
    return Object.fromEntries(rows.map(row => [row.track.id, isMixable(row.track, sampleRate)]));
  }, [rows]);

  // «Αναπαραγωγή ως μίξη» is a floating button at the timeline's bottom right, above the focus button, whatever panels
  // are open (the owner's choice of 2026-11-29: a leaner right panel).
  const mixDisabled = setMix === "stopping" || (setMix === "idle" && (rows.length < 2 || setId === null || loadedSetId !== setId || savingOrder));
  const mixLabel = setMix === "idle" ? MIX_COPY.playAsMix : MIX_COPY.stopMix;
  const mixButton = (
    <button type="button" onClick={toggleSetMix} disabled={mixDisabled} aria-label={mixLabel} title={mixLabel}
      className={`pointer-events-auto flex size-10 items-center justify-center rounded-full border shadow-lg surface-menu transition focus-visible:outline-2 focus-visible:outline-cm-cyan motion-safe:active:scale-95 disabled:cursor-default disabled:opacity-40 ${setMix === "idle" ? "border-cm-cyan/40 text-cm-cyan enabled:hover:bg-cm-cyan/12" : "border-cm-rose/50 text-cm-rose enabled:hover:bg-cm-rose/12"}`}>
      {setMix === "idle" ? <Play aria-hidden="true" className="ml-0.5 size-4" /> : <X aria-hidden="true" className="size-4" />}
    </button>
  );

  // Track menus: candidates and recommendations add to the open set; a set row adds move and remove.
  const { menu: trackMenu, trackRows: candidateMenu, dialogs: trackMenuDialogs } = useTrackMenu({
    ownSet: {
      id: setId,
      title: sets.find(set => set.id === setId)?.title ?? null,
      // The candidates' + is disabled in the same states, where `add` would do nothing.
      reason: setId === null ? "κανένα ανοιχτό set" : loadedSetId !== setId ? "φόρτωση…" : savingOrder ? "αποθήκευση…" : undefined,
      add: list => { if (list[0]) void add(list[0].id); },
    },
    sets,
    onSetCreated: () => {
      // Without ?id= the page follows the newest set; pin the open one so the new set does not take over.
      if (!params.get("id") && setId !== null) setParams({ id: String(setId) }, { replace: true });
      loadSets().catch(() => {});
    },
    onChanged: () => { if (setId !== null && loadedSetId === setId) loadSet(setId).catch(() => {}); },
  });
  const setRowMenu = mapMenu(trackMenu, (position: number): TrackMenuSubject | null => {
    const i = rows.findIndex(row => row.position === position);
    // The row was removed, or another set opened: nothing to show.
    if (i < 0) return null;
    const row = rows[i];
    return {
      kind: "track",
      // The set's rows carry the status on their profile.
      track: { ...row.track, personal_status: row.profile?.personal_status ?? row.track.personal_status },
      inOwnSet: true,
      placeItems: [
        { type: "item", icon: ChevronUp, label: "Μετακίνηση πάνω", disabled: savingOrder || i === 0, onSelect: () => void reorder(i, i - 1) },
        { type: "item", icon: ChevronDown, label: "Μετακίνηση κάτω", disabled: savingOrder || i === rows.length - 1, onSelect: () => void reorder(i, i + 1) },
        SEPARATOR,
        { type: "item", icon: X, label: "Αφαίρεση από το set", danger: true, disabled: savingOrder, onSelect: () => void remove(row.track.id, row.position) },
      ],
    };
  });
  // A connector between rows i and i+1: the pill's ▶ and edit, «γέφυρα» and the pair note.
  const connectorMenu: MenuSource<number> = {
    entries: i => {
      const from = rows[i]?.track, to = rows[i + 1]?.track;
      if (!from || !to) return [];
      return transitionMenuEntries({
        hasTransition: !!transitions[pairKey(from.id, to.id)],
        mixable: mixable[from.id] !== false && mixable[to.id] !== false,
        hasNote: !!pairNotes[`${from.id}-${to.id}`],
        preview: () => previewTransition(i),
        edit: () => editTransition(i),
        bridge: () => void bridgeBetween(i),
        note: () => addPairNote(i),
      });
    },
  };
  const timelineMenu = eitherMenu(setRowMenu, connectorMenu);
  // The open set: a right-click on the set controls and their «…» show this one list.
  const setEntries = setMenuEntries({
    busy: setId === null || loadedSetId !== setId || savingOrder,
    mix: { running: setMix !== "idle", disabled: mixDisabled, toggle: toggleSetMix },
    markPlayed: { disabled: setId === null, run: () => void markPlayed() },
    improveOrder: libraryProfile === "dj" ? {
      disabled: setId === null || loadedSetId !== setId || savingOrder || rows.length < 4,
      run: () => { if (setId !== null) setReordering({ id: setId, title: sets.find(set => set.id === setId)?.title ?? "" }); },
    } : undefined,
    gigPrep: { disabled: setId === null || loadedSetId !== setId, run: () => setGigPrep(true) },
    prep: libraryProfile === "dj" && setId !== null ? () => navigate(prepHref({ kind: "set", setId })) : undefined,
    exportAs: fmt => void doExport(fmt),
    exportRekordbox: all => { if (all) void exportForRekordbox({ all_sets: true }); else if (setId !== null) void exportForRekordbox({ set_ids: [setId] }); },
    duplicate: () => void duplicateSet(),
    rename: () => { if (setId !== null) setRenaming({ id: setId, title: sets.find(set => set.id === setId)?.title ?? "" }); },
    remove: requestDelete,
  });

  // «Αυτόματο set»: the tracks a plan may start on, the selection first, then the decks and the open set's last.
  function autoSetStarts(): PlanStart[] {
    const starts: PlanStart[] = [];
    const offer = (key: string, label: string, track: Track | null | undefined) => {
      if (track && !starts.some(start => start.track.id === track.id)) starts.push({ key, label, track });
    };
    offer("selection", "Επιλεγμένο", selectedTrack);
    offer("deck-a", "Deck A", slots.A.track);
    offer("deck-b", "Deck B", slots.B.track);
    offer("last", "Τελευταίο του set", lastTrack);
    return starts;
  }

  return (
    <div className="flex h-full flex-col">
      {/* body */}
      <div className="flex min-h-0 flex-1">
        {/* candidates: without a sidebar column, in the shell's left column, from under the top bar down */}
        <PageLeftRail empty={candidatesFolded}>
        <div
          style={{ width: `${candidatesWidth}px` }}
          className={`relative shrink-0 flex-col border-r border-cm-contrast/10 ${candidatesFolded ? "hidden" : "flex"}`}
        >
          {/* No line under this block: the list's caption row below is round at the top and draws its own edge. */}
          <div className="p-3">
            <SectionHeader>Υποψήφια tracks</SectionHeader>
            <SearchField
              size="sm"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="φίλτρο υποψηφίων…"
            />
            {candidatesNote && <p role="note" className="mt-2 text-2xs leading-4 text-cm-muted">{candidatesNote}</p>}
          </div>
          <div className={`min-h-0 flex-1 ${BROWSE_FOCUS_CLASS}`} {...candidateBrowse.bind}>
            <TrackTable
              ref={candidatesRef}
              matchKey={deckKey}
              tracks={sortedCandidates}
              sortKey={candidateSort?.key}
              sortDir={candidateSort?.dir}
              onSort={key => setCandidateSort(prev => ({key, dir: prev?.key === key && prev.dir === "asc" ? "desc" : "asc"}))}
              loading={candidatesLoading}
              variant="compact"
              selectedId={selection?.source === "candidate" ? selectedTrack?.id : undefined}
              onSelect={trackId => setSelection({ trackId, source: "candidate", setId: null })}
              onPlay={play}
              onAdd={add}
              addDisabled={setId === null || savingOrder || loadedSetId !== setId}
              rowMenu={candidateMenu}
            />
          </div>
          <ResizeHandle
            orientation="vertical"
            isDragging={isCandidatesDragging}
            ariaLabel="Αλλαγή πλάτους υποψηφίων tracks"
            className="absolute -right-1.5 inset-y-0 z-30"
            collapse={{ side: "right" }}
            {...candidatesHandleProps}
          />
        </div>
        </PageLeftRail>

        {/* timeline */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          <ActionContextMenu menu={timelineMenu} rowSelector="[data-set-position],[data-set-connector]"
            pick={row => {
              // A connector belongs to the row card just before it.
              const card = row.hasAttribute("data-set-connector") ? row.previousElementSibling : row;
              const i = loadedSetId === setId && card instanceof HTMLElement ? rows.findIndex(r => r.position === Number(card.dataset.setPosition)) : -1;
              if (i < 0) return null;
              return card === row ? { first: rows[i].position } : i + 1 < rows.length ? { second: i } : null;
            }}>
          <div className={`flex min-h-0 flex-1 flex-col ${BROWSE_FOCUS_CLASS}`} {...setBrowse.bind}>
          <motion.div ref={timelineRef} layoutScroll className="scroll-fade-y min-h-0 flex-1 overflow-auto pb-14" aria-busy={savingOrder}>
            <SetTimeline
              key={setId}
              rows={loadedSetId === setId ? rows : []}
              disabled={savingOrder}
              playingTrackId={playingTrackId}
              clockPlan={clockPlan}
              clockDrift={clockDrift}
              selectedTrackId={selection?.source === "set" ? selectedTrack?.id : null}
              onSelect={trackId => setSelection({ trackId, source: "set", setId })}
              pairNotes={pairNotes}
              onReorder={commitOrder}
              onMove={reorder}
              onRemove={remove}
              onPlay={play}
              onBridge={bridgeBetween}
              onAddPairNote={addPairNote}
              transitions={transitions}
              mixable={mixable}
              onEditTransition={editTransition}
              onPreviewTransition={previewTransition}
              elsewhere={elsewhere}
              onUseCarried={offer => { if (setId !== null) applyCarry(setId, offer, { save: api.saveSetTransition, announce: () => window.dispatchEvent(new Event("cratemind:set-transition")) })
                .then(() => toast.success("Η μετάβαση αντιγράφηκε σε αυτό το set"), () => toast.error("Δεν ήταν δυνατή η αντιγραφή της μετάβασης")); }}
              onRateEnergy={(row, action) => { void writeRating(action, { id: row.track.id, title: row.track.title || row.track.file_name }, { energy: row.profile?.energy ?? null, darkness: row.profile?.darkness ?? null, melody: row.profile?.melody ?? null }); }}
              rowAction={track => (
                <AddToOtherSetMenu track={track} sets={sets} currentSetId={setId} disabled={savingOrder}
                  addToSet={addToSet} onSetCreated={() => {
                    // Without ?id= the page follows the newest set; pin the open one so the new set does not take over.
                    if (!params.get("id") && setId !== null) setParams({ id: String(setId) }, { replace: true });
                    loadSets().catch(() => {});
                  }}
                  onOpenSet={id => navigate(`/sets?id=${id}`)} />
              )}
            />
          </motion.div>
          </div>
          </ActionContextMenu>
          {/* No footer bar: the mix button and, under it, focus mode float at the timeline's bottom right. */}
          <div className="pointer-events-none absolute bottom-3 right-4 z-30 flex flex-col items-center gap-2">
            {mixButton}
            <button type="button" onClick={() => setFocus(!focused)} aria-pressed={focused}
              aria-label={focused ? "Εμφάνιση panels και μπάρας πλοήγησης" : "Εστίαση στο set: απόκρυψη panels και μπάρας πλοήγησης"}
              title={focused ? "Εμφάνιση panels και μπάρας πλοήγησης" : "Εστίαση στο set"}
              className="pointer-events-auto flex size-10 items-center justify-center rounded-full border border-cm-contrast/12 text-cm-muted shadow-lg surface-menu transition hover:border-cm-cyan/40 hover:text-cm-cyan focus-visible:outline-2 focus-visible:outline-cm-cyan motion-safe:active:scale-95">
              {focused ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            </button>
          </div>
        </div>

        {/* analysis + recommendations: in the shell's right rail, so beside a dock in the page column it runs to the window's bottom */}
        <PageRail>
        <div
          style={{ width: `${rightPanelWidth}px` }}
          className={`relative shrink-0 flex-col h-full gap-3 ${analysisFolded ? "hidden" : "flex"}`}
        >
          <ResizeHandle
            orientation="vertical"
            isDragging={isRightDragging}
            ariaLabel="Αλλαγή πλάτους panel ανάλυσης"
            className="absolute -left-1.5 inset-y-0 z-30"
            collapse={{ side: "left", shortcut: RIGHT_PANEL_KEY }}
            {...rightHandleProps}
          />
          <ActionContextMenu menu={{ entries: () => setEntries }} pick={() => (setId !== null && loadedSetId === setId ? setId : null)}>
          {/* The cards are the panel (the owner, 2026-12-02): the set picker is a card that stays put, the rest scroll
              under it edge to edge, with no frame or padding around them. */}
          <div className="glass-strong shrink-0 rounded-2xl p-3" data-set-controls data-rail-head>
            <div className="mb-1.5 micro-label text-cm-faint">Επιλεγμένο set</div>
            <div className="flex min-w-0 items-center gap-2">
              <Select value={setId !== null ? String(setId) : ""}
                onValueChange={value => selectSet(Number(value))}>
                <SelectTrigger aria-label="Επιλογή set" className="h-9 min-w-0 flex-1 text-sm font-semibold text-cm-text [&>span]:truncate">
                  <SelectValue placeholder="Χωρίς sets" />
                </SelectTrigger>
                <SelectContent>
                  {sets.map(set => <SelectItem key={set.id} value={String(set.id)}>{set.title}</SelectItem>)}
                </SelectContent>
              </Select>
              <SetActions onNew={newSet} onAutoSet={libraryProfile === "dj" ? () => setAutoSet(true) : undefined}
                onManage={() => setManaging(true)} entries={setEntries} />
            </div>
            {savingOrder && <p role="status" className="mt-1.5 text-2xs text-cm-faint">Αποθήκευση αλλαγών…</p>}
          </div>
          </ActionContextMenu>
          <aside data-rail-cards className="scroll-fade-y min-h-0 flex-1 space-y-3 overflow-y-auto">
          <SetStoryPanel setId={loadedSetId} refreshKey={analysis} />
          {/* set energy curve */}
          <GlassPanel className="p-4">
            <SectionHeader>{setCurveCopy(libraryProfile).heading}</SectionHeader>
            {analysis ? (
              <div className="space-y-3">
                {/* DJ: the curves plot bands (1–5), and the energy line breaks where the style moves more than one rung. Therapy: the raw values, and valence in darkness' place. */}
                {libraryProfile === "dj" ? (
                  <Curve values={analysis.energy_curve.map(value => bandOf("energy", value))} min={1} max={5} breaks={analysis.style_breaks}
                    color="var(--color-cm-chartreuse)" height={64} />
                ) : (
                  <Curve values={analysis.energy_curve} min={0} max={10} color="var(--color-cm-chartreuse)" height={64} />
                )}
                {libraryProfile === "dj" && (analysis.style_breaks?.length ?? 0) > 0 && (
                  <p className="text-2xs text-cm-faint">Η γραμμή σπάει όπου το είδος αλλάζει πάνω από ένα σκαλί: η ενέργεια βαθμολογείται μέσα στο είδος κάθε κομματιού.</p>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <Curve label="BPM" values={analysis.bpm_curve} color="var(--color-cm-blue)" height={28} />
                  {libraryProfile === "dj" ? (
                    <Curve label="Σκοτεινότητα" values={analysis.darkness_curve.map(value => bandOf("darkness", value))} min={1} max={5} color="var(--color-cm-violet)" height={28} />
                  ) : (
                    <Curve label={setCurveCopy(libraryProfile).second.label} values={secondCurve(analysis, libraryProfile)} min={0} max={10} color="var(--color-cm-violet)" height={28} />
                  )}
                </div>
              </div>
            ) : (
              <div className="text-xs text-cm-faint">Διάλεξε set για να δεις ανάλυση.</div>
            )}
          </GlassPanel>

          {/* set stats */}
          {analysis && (
            <GlassPanel className="p-4">
              <SectionHeader>Στατιστικά set</SectionHeader>
              <div className="grid grid-cols-2 gap-2.5">
                <Stat icon={Clock} label="Διάρκεια" value={formatSetDuration(analysis.total_duration)} />
                <Stat icon={ListMusic} label="Tracks" value={analysis.track_count} />
                <Stat icon={Gauge} label="BPM" value={bpmRange} />
                <Stat icon={KeyRound} label="Keys" value={keyCount} />
              </div>

              <SetKeyPath key={setId} rows={rows} disabled={savingOrder}
                onJump={jumpToRow} />

              <RepeatedArtists artists={analysis.repeated_artists} />

              {libraryProfile === "dj" && <SetChecks analysis={analysis} rows={rows} onJump={jumpToRow} />}

              {analysis.not_approved.length > 0 && (
                <div className="mt-3 text-2xs text-cm-faint">
                  {analysis.not_approved.length} χωρίς ανθρώπινη έγκριση
                </div>
              )}
            </GlassPanel>
          )}

          {setId !== null && (
            <SetClockPanel key={setId} plan={clockPlan} clock={clock} disabled={loadedSetId !== setId}
              onChange={next => setPref("setClocks", withPlan(getPref("setClocks"), setId, next))} />
          )}

          {/* recommended next */}
          <GlassPanel className="p-4">
            <SectionHeader>Επόμενα προτεινόμενα</SectionHeader>
            <KeyWheelSourceControl value={activeRecommendationSource?.source ?? null}
              legend="Πηγή για το επόμενο προτεινόμενο track"
              keys={{
                playing: playingTrack ? playingTrack.title || playingTrack.file_name || String(playingTrack.id) : null,
                selection: selectedTrack ? selectedTrack.title || selectedTrack.file_name || String(selectedTrack.id) : null,
                last: lastTrack ? lastTrack.title || lastTrack.file_name || String(lastTrack.id) : null,
              }}
              unavailable={{ playing: playingTrackId === null ? "Δεν παίζει κομμάτι" : "Το κομμάτι δεν είναι διαθέσιμο", selection: "Επίλεξε κομμάτι", last: "Το set είναι άδειο" }}
              onChange={selectRecommendationSource} />
            {libraryProfile === "dj" && <EnergyDirectionControl className="mt-3" value={direction} onChange={changeDirection} />}
            {/* The button's own stylesheet sets its margin, so the gap under the source options is this wrapper's. */}
            <div className="mt-3">
              <SpecularButton
                size="sm"
                className="w-full"
                onClick={recommendNext}
                disabled={setId === null || savingOrder || recommending || loadedSetId !== setId || !activeRecommendationSource}
              >
                <Waypoints className="h-3.5 w-3.5" /> {recommending ? "Ανανέωση προτάσεων…" : "Πρότεινε επόμενο track"}
              </SpecularButton>
            </div>
            {/* What the suggestions follow, with the page's range at the line's end; the pager shows above and below the list. */}
            {(recLabel || recs.length > 0) && (
              <div className="mt-2 flex items-baseline gap-2 text-xs text-cm-muted">
                <span className="min-w-0 flex-1 truncate">{recLabel}</span>
                {recs.length > 0 && <span className="shrink-0 text-2xs tabular-nums text-cm-faint">{pageRangeLabel(shownRecPage, recs.length)}</span>}
              </div>
            )}
            {recs.length > 0 && <Pager page={shownRecPage} pageCount={pageCountFor(recs.length)} onPage={setRecPage} className="mt-2 w-full justify-center" />}
            <ActionContextMenu menu={trackMenu} rowSelector="[data-track-id]" pick={(row): TrackMenuSubject => ({ kind: "ref", id: Number(row.dataset.trackId) })}>
            <div ref={recsListRef} className={recs.length === 0 && !recommending && !recLabel ? undefined : "mt-3 scroll-mt-4 space-y-2"} aria-busy={recommending}>
              {recs.length === 0 ? (
                (recommending || recLabel) && (
                  <div className="text-2xs text-cm-faint">
                    {recommending ? "Ανανέωση προτάσεων…" : "Δεν υπάρχουν διαθέσιμες προτάσεις. Δοκίμασε ξανά."}
                  </div>
                )
              ) : (
                pageSlice(recs, shownRecPage).map(r => (
                  <RecommendationCard key={r.track_id} rec={r} onAdd={add} onDeck={loadRecOnDeck} />
                ))
              )}
            </div>
            </ActionContextMenu>
            {recs.length > 0 && (
              <div className="mt-3 flex flex-col items-end gap-1.5">
                <span className="text-2xs tabular-nums text-cm-faint">{pageRangeLabel(shownRecPage, recs.length)}</span>
                <Pager className="w-full justify-center" page={shownRecPage} pageCount={pageCountFor(recs.length)} onPage={page => {
                  setRecPage(page);
                  recsList.current?.scrollIntoView({ block: "start" });
                }} />
              </div>
            )}
          </GlassPanel>

          {/* key compatibility */}
          <GlassPanel className="p-4">
            <SectionHeader>Συμβατότητα key</SectionHeader>
            <KeyWheelSourceControl value={activeWheelSource} keys={wheelKeys} onChange={setKeyWheelSource}
              unavailable={{
                playing: playingTrackId === null ? "Δεν παίζει κομμάτι" : !playingTrack ? "Το κομμάτι δεν είναι διαθέσιμο" : "Χωρίς αναγνωρισμένο key",
                selection: selectedTrack ? "Χωρίς αναγνωρισμένο key" : "Επίλεξε κομμάτι",
                last: lastTrack ? "Χωρίς αναγνωρισμένο key" : "Το set είναι άδειο",
              }} />
            {activeWheelSource || setTracks.length > 0 ? (
              <div className="mt-3 flex flex-col items-center gap-2">
                <KeyWheel counts={keyCounts} selected={activeWheelSource ? wheelKeys[activeWheelSource] : null} size={236} />
                <div aria-live="polite" className="w-full text-center text-2xs text-cm-muted">
                  {activeWheelSource ? <>
                    <div className="truncate" title={wheelTrack?.title || wheelTrack?.file_name}>
                      {KEY_WHEEL_SOURCE_LABELS[activeWheelSource]}: {wheelTrack?.title || wheelTrack?.file_name}
                    </div>
                    <span className="font-mono text-cm-cyan">{wheelKeys[activeWheelSource]}</span> — τα τονισμένα ταιριάζουν αρμονικά
                  </> : "Επίλεξε κομμάτι με αναγνωρισμένο key για να δεις συμβατότητα."}
                </div>
              </div>
            ) : (
              <div aria-live="polite" className="mt-3 text-xs text-cm-faint">Πρόσθεσε, επίλεξε ή παίξε κομμάτι με αναγνωρισμένο key για να δεις το wheel.</div>
            )}
          </GlassPanel>
        </aside>
        </div>
        </PageRail>
      </div>
    {duplicateDialog}
    {trackMenuDialogs}
    <DeleteSetDialog target={deleting} busy={deleteBusy} onCancel={() => setDeleting(null)} onConfirm={() => { void confirmDelete(); }} />
    <SetReorderDialog target={reordering} onClose={() => setReordering(null)}
      onSaved={created => { setReordering(null); loadSets().then(() => selectSet(created.id)).catch(() => {}); }} />
    <RenameSetDialog target={renaming} onCancel={() => setRenaming(null)} onRenamed={() => { setRenaming(null); loadSets().catch(() => {}); }} />
    {libraryProfile === "dj" && (
      <AutoSetDialog open={autoSet} onOpenChange={setAutoSet} starts={autoSetStarts()}
        onCreated={created => { void loadSets().then(() => selectSet(created.id)); }} />
    )}
    <GigPrepDialog setId={setId} open={gigPrep} onOpenChange={setGigPrep} />
    <ManageSetsDialog open={managing} onOpenChange={setManaging} openSetId={setId} onChanged={deleted => { void afterManageSets(deleted); }} />
    {editorPair && (
      <TransitionEditorDialog
        key={pairKey(editorPair.from.track.id, editorPair.to.track.id)}
        open
        setId={editorPair.setId}
        from={editorPair.from}
        to={editorPair.to}
        transition={editorPair.transition}
        onClose={() => setDialog(null)}
        onSaved={t => setTransitions(current => ({ ...current, [pairKey(t.from_track_id, t.to_track_id)]: t }))}
      />
    )}
    <Dialog open={setBuilderModal(dialog) === "form"} onOpenChange={open => { if (!open && !savingDialog) setDialog(null); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{dialog?.kind === "pair" ? `Μετάβαση ${dialog.from.title || dialog.from.file_name} → ${dialog.to.title || dialog.to.file_name}` : "Νέο set"}</DialogTitle></DialogHeader>
        <form onSubmit={saveDialog} className="space-y-4">
          {dialog?.kind === "new" ? <label className="block space-y-2">Τίτλος set<Input autoFocus required value={titleInput} onChange={e => setTitleInput(e.target.value)} /></label> : <>
            <label className="block space-y-2">Τύπος μετάβασης<Input autoFocus placeholder="long blend, hard cut…" value={transitionInput} onChange={e => setTransitionInput(e.target.value)} /></label>
            <label className="block space-y-2">Βαθμός 1–5<Input type="number" min={1} max={5} step={1} value={ratingInput} onChange={e => setRatingInput(e.target.value)} /></label>
            <label className="block space-y-2">Σημείωση<Textarea aria-label="Σημείωση" value={noteInput} onChange={e => setNoteInput(e.target.value)} /></label>
          </>}
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={savingDialog} onClick={() => setDialog(null)}>Ακύρωση</Button><Button type="submit" disabled={savingDialog}>{savingDialog ? "Αποθήκευση…" : "Αποθήκευση"}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  </div>
  );
}
