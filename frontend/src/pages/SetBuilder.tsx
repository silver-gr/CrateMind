import { useCallback, useEffect, useId, useState, useRef } from "react";
import { motion } from "motion/react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { announceExport } from "../lib/exportDone";
import { exportForRekordbox } from "../lib/rekordboxExport";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Button } from "../components/ui/button";
import { EmptyState } from "../components/ui/EmptyState";
import { LoadingLine } from "../components/ui/LoadingLine";
import { ReadFailure } from "../components/ui/ReadFailure";
import { useVerifiedRead } from "../lib/useVerifiedRead";
import { verifiedList } from "../lib/readWithTimeout";
import SpecularButton from "../components/ui/SpecularButton";
import RecommendationCard from "../components/RecommendationCard";
import EnergyDirectionControl from "../components/EnergyDirectionControl";
import { withDirection, type EnergyDirection } from "../lib/energyDirection";
import SetInfoCards from "../components/SetInfoCards";
import SetKeyWheelCard from "../components/SetKeyWheelCard";
import { refillSetRecommendations, sameRecommendationEndpoints } from "../lib/setRecommendations";
import { RECS_LIMIT, clampPage, pageCountFor, pageRangeLabel, pageSlice } from "../lib/paging";
import { Pager } from "../components/ui/Pager";
import SetColumn from "../components/SetColumn";
import { useSetEditor } from "../lib/useSetEditor";
import { planFor } from "../lib/setClock";
import { useSetClockDrift } from "../lib/useSetClockDrift";
import { PlaylistImportDialog } from "../components/PlaylistImportDialog";
import SetActions from "../components/SetActions";
import { openPrep } from "../lib/prepWindow";
import { SET_EXPORTS, setMenuEntries, type SetExportFormat } from "../lib/menus/setMenu";
import { deleteSetAndCleanUp, duplicateSetById } from "../lib/setActions";
import AddToOtherSetMenu from "../components/AddToOtherSetMenu";
import DeleteSetDialog from "../components/DeleteSetDialog";
import ManageSetsDialog from "../components/ManageSetsDialog";
import AutoSetDialog, { type PlanStart } from "../components/AutoSetDialog";
import GigPrepDialog from "../components/GigPrepDialog";
import RenameSetDialog from "../components/RenameSetDialog";
import SetReorderDialog from "../components/SetReorderDialog";
import { apiMessage } from "../lib/facets";
import { focusBrowseList, useBrowseList } from "../lib/browseTarget";
import { GlassPanel } from "../components/ui/GlassPanel";
import KeyWheelSourceControl from "../components/KeyWheelSourceControl";
import { SectionHeader } from "../components/ui/SectionHeader";
import { ResizeHandle } from "../components/ui/ResizeHandle";
import { useResizable } from "../lib/useResizable";
import { PageRail, SIDE_PANEL_WIDTH } from "../lib/pageRail";
import { RIGHT_PANEL_KEY, usePagePanel } from "../lib/pagePanels";
import { setNavBarHidden } from "../lib/navBarState";
import { api } from "../lib/api";
import { PLAY_LOGGED } from "../lib/playHistory";
import { useSetTrackAddition } from "../lib/useSetTrackAddition";
import { ActionContextMenu } from "../components/ui/context-menu";
import { detailTrack, useTrackMenu, type TrackMenuSubject } from "../lib/menus/useTrackMenu";
import { KEY_WHEEL_SOURCE_LABELS, type KeyWheelSource } from "../lib/keyWheelSource";
import { recommendationSourceIsCurrent, recommendationSourceKey, recommendationSourceRequest, resolveRecommendationSource, type RecommendationSource } from "../lib/recommendationSource";
import { ListMusic, Maximize2, Minimize2, Waypoints } from "../lib/icons";
import { getPref, setPref, usePref } from "../lib/prefs";
import { usePlayer, type DeckId } from "../lib/player";
import { setBuilderModal } from "../lib/transitions/editorState";
import { afterSetMutation } from "../lib/mix/mixStart";
import { getMixSession } from "../lib/mix/mixSession";
import { useSetMixButton } from "../lib/mix/useSetMixButton";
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
  Recommendation,
  SetTrackRow,
  Track,
} from "../lib/types";


const NO_ROWS: SetTrackRow[] = [];
const NO_SETS: DJSet[] = [];

export default function SetBuilder() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { addToSet, duplicateDialog } = useSetTrackAddition();
  const readSets = useCallback((signal: AbortSignal) => api.listSets(signal).then(verifiedList), []);
  const { data: verifiedSets, state: setsState, reload: loadSets, replace: setSets } = useVerifiedRead(readSets);
  const sets = verifiedSets ?? NO_SETS;
  const [setId, setSetId] = useState<number | null>(null);
  // The open set's rows and their edits, shared with the Library's set column (lib/useSetEditor.ts).
  const editor = useSetEditor(setId);
  const {
    rows, setRows, loadedSetId, savingOrder, setSavingOrder, orderPending, activeSetId, analysis, transitions, loadSet,
  } = editor;
  const timelineRef = useRef<HTMLDivElement>(null);
  // "new" opens the new-set dialog (the transition editor is the set column's own, `editor.editorPair`).
  const [dialog, setDialog] = useState<{ kind: "new" } | null>(null);
  const [titleInput, setTitleInput] = useState("");
  const titleInputId = useId();
  const [savingDialog, setSavingDialog] = useState(false);
  const [deleting, setDeleting] = useState<{ id: number; title: string; trackCount: number } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: number; title: string } | null>(null);
  // «Βελτίωση σειράς…»: the open set's proposal (DJ profile).
  const [reordering, setReordering] = useState<{ id: number; title: string } | null>(null);
  const [managing, setManaging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [autoSet, setAutoSet] = useState(false);
  const [gigPrep, setGigPrep] = useState(false);
  // The page's one selection: a row of the open set (the candidates panel left on 2026-12-10, the owner's: tracks come
  // from «Αρχεία», the suggestions and the controller, and a split view of the Library and the set is planned).
  const [selection, setSelection] = useState<{ trackId: number; source: "set"; setId: number | null } | null>(null);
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
  const { play, current: playerTrack, playingTrackId, load, slots } = usePlayer();
  // «Ρολόι βραδιάς»: the open set's plan (a per-device preference per set) and, while a deck plays one of its tracks, the drift.
  const [setClocks] = usePref("setClocks");
  const clockPlan = planFor(setClocks, loadedSetId === setId ? setId : null);
  const clockRows = loadedSetId === setId ? rows : NO_ROWS;
  const clockDrift = useSetClockDrift(clockRows, clockPlan);
  const { state: setMix, disabled: mixDisabled, toggle: toggleSetMix, button: mixButton, mixFrom } =
    useSetMixButton(editor, sets.find(set => set.id === setId)?.title ?? "");
  const setTracks = loadedSetId === setId ? rows.map(row => row.track) : [];
  // Controller browse: the set's rows.
  const setBrowse = useBrowseList("setbuilder-set", {
    rows: () => setTracks,
    onCursor: track => setSelection({ trackId: track.id, source: "set", setId }),
  }, selection?.source === "set" && selection.setId === setId ? selection.trackId : undefined);
  useEffect(() => {
    if (selection) focusBrowseList("setbuilder-set");
  }, [selection?.source]); // eslint-disable-line react-hooks/exhaustive-deps
  const selectedTrack = selection && selection.setId === setId ? setTracks.find(track => track.id === selection.trackId) : undefined;
  const knownPlayingTrack = playingTrackId === null ? undefined
    : setTracks.find(track => track.id === playingTrackId)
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
    ++recRequest.current;
    recContext.current = null;
    pendingRecommendationTail.current = null;
    setRecs([]);
    setRecLabel("");
    setRecommending(false);
  }, [setId]);
  useEffect(() => () => { ++recRequest.current; recContext.current = null; }, []);

  // Active set is driven through the URL so deep links and the switcher agree.
  const selectSet = (id: number) => setParams({ id: String(id) });

  function newSet() { editor.closeEditor(); setTitleInput(""); setDialog({ kind: "new" }); }

  async function saveDialog(e: React.FormEvent) {
    e.preventDefault();
    if (dialog?.kind !== "new") return;
    setSavingDialog(true);
    try {
      if (!titleInput.trim()) return;
      const created = await api.createSet(titleInput.trim());
      await loadSets(); selectSet(created.id);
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
      void loadSets();
      const newest = remaining.reduce<DJSet | null>((a, b) => (a && a.id > b.id ? a : b), null);
      setParams(newest ? { id: String(newest.id) } : {}, { replace: true });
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
    const knownRemaining = sets.filter(set => !deleted.includes(set.id));
    setSets(knownRemaining);
    const remaining = await loadSets() ?? knownRemaining;
    if (!openGone) return;
    const newest = remaining.reduce<DJSet | null>((a, b) => (a && a.id > b.id ? a : b), null);
    setParams(newest ? { id: String(newest.id) } : {}, { replace: true });
  }

  /** «A» / «B» on a suggestion: the track goes on that deck paused, never over a playing deck or a running set mix. */
  function loadRecOnDeck(deck: DeckId, rec: Recommendation) {
    const mixing = () => { const m = getMixSession(); return m.mode === "set" && m.status !== "idle" && m.status !== "stopping"; };
    if (mixing()) { toast.error("Τρέχει μίξη set — δεν φορτώθηκε"); return; }
    api.getTrack(rec.track_id).then(detail => {
      if (mixing()) { toast.error("Τρέχει μίξη set — δεν φορτώθηκε"); return; }
      if (!load(deck, detailTrack(detail), { play: false, ifIdle: true })) toast.info(`Το Deck ${deck} παίζει — δεν φορτώθηκε`);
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
            const addedTrack = recs.find(rec => rec.track_id === trackId);
            const source = context.source?.source === "last"
              ? { source: "last" as const, track: { id: trackId, title: addedTrack?.title ?? null, file_name: String(trackId) } }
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
  const [analysisFolded, setAnalysisFolded] = usePref("setsAnalysisFolded");
  const [libraryProfile] = usePref("libraryProfile");
  // Scrolls to a timeline row and focuses it: the key path, the risk list and the warnings all land the same way.
  const jumpToRow = (position: number) => {
    const row = timelineRef.current?.querySelector<HTMLElement>(`[data-set-position="${position}"]`);
    row?.scrollIntoView({ block: "center", behavior: "auto" });
    row?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  };
  const focused = analysisFolded;
  // «Εστίαση στο set»: one tap hides/shows the side panel and the nav bar.
  const setFocus = useCallback((on: boolean) => {
    setAnalysisFolded(on);
    setNavBarHidden(on);
  }, [setAnalysisFolded]);
  // No other page can show the bar again (its top-bar button and key went on 2026-12-14), so it comes back with the page's close.
  useEffect(() => () => setNavBarHidden(false), []);
  // The top bar's button shows and hides the panel (a hidden panel takes no room: it comes back from there).
  usePagePanel("right", "Επιλεγμένο set", "επιλεγμένου set", !analysisFolded, () => setAnalysisFolded(!analysisFolded));
  // A portrait phone starts focused so the set list gets the whole width.
  const autoFocused = useRef(false);
  useEffect(() => {
    if (autoFocused.current || typeof window === "undefined") return;
    autoFocused.current = true;
    if (window.matchMedia("(max-width: 767px) and (orientation: portrait)").matches) setFocus(true);
  }, [setFocus]);

  // Track menus: recommendations add to the open set; a set row adds move and remove.
  const { menu: trackMenu, dialogs: trackMenuDialogs } = useTrackMenu({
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
      void loadSets();
    },
    onChanged: () => { if (setId !== null && loadedSetId === setId) loadSet(setId).catch(() => {}); },
  });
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
    prep: libraryProfile === "dj" && setId !== null ? () => openPrep({ kind: "set", setId },
      document.querySelector<HTMLButtonElement>('[data-rail-head] [data-tour="set-menu"]')) : undefined,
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

        {/* timeline */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {setsState === "failed" && (
            <div className="p-4">
              <ReadFailure message="Τα sets δεν φορτώθηκαν." stale={sets.length > 0} onRetry={() => void loadSets()} />
            </div>
          )}
          {setId !== null ? <SetColumn editor={editor} trackMenu={trackMenu} browseBind={setBrowse.bind} scrollRef={timelineRef}
            playingTrackId={playingTrackId} clockPlan={clockPlan} clockDrift={clockDrift}
            selectedTrackId={selection?.source === "set" ? selectedTrack?.id : null}
            onSelect={trackId => setSelection({ trackId, source: "set", setId })}
            onPlay={play} onBridge={bridgeBetween} mixFrom={mixFrom} rowAction={track => (
              <AddToOtherSetMenu track={track} sets={sets} currentSetId={setId} disabled={savingOrder}
                addToSet={addToSet} onSetCreated={() => {
                  // Without ?id= the page follows the newest set; pin the open one so the new set does not take over.
                  if (!params.get("id") && setId !== null) setParams({ id: String(setId) }, { replace: true });
                  void loadSets();
                }}
                onOpenSet={id => navigate(`/sets?id=${id}`)} />
            )} /> : setsState === "loading" || sets.length > 0 ? (
            <div className="p-4"><LoadingLine label="Φόρτωση sets…" /></div>
          ) : setsState === "ready" ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState icon={ListMusic} title="Δεν υπάρχουν DJ sets" className="w-full max-w-md" />
            </div>
          ) : null}
          {/* No footer bar: the mix button and, under it, focus mode float at the timeline's bottom right. */}
          <div className="pointer-events-none absolute bottom-3 right-4 z-30 flex flex-col items-center gap-2">
            {mixButton}
            <button type="button" onClick={() => setFocus(!focused)} aria-pressed={focused}
              aria-label={focused ? "Εμφάνιση panels και μπάρας πλοήγησης" : "Εστίαση στο set: απόκρυψη panels και μπάρας πλοήγησης"}
              title={focused ? "Εμφάνιση panels και μπάρας πλοήγησης" : "Εστίαση στο set"}
              className="pointer-events-auto flex size-10 items-center justify-center rounded-full border border-cm-contrast/12 text-cm-muted shadow-lg surface-menu transition hover:border-cm-violet/50 hover:bg-cm-violet/12 hover:text-cm-violet focus-visible:outline-2 focus-visible:outline-cm-cyan motion-safe:active:scale-95">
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
                  <SelectValue placeholder={setsState === "failed" ? "Μη διαθέσιμα" : setsState === "loading" ? "Φόρτωση sets…" : "Χωρίς sets"} />
                </SelectTrigger>
                <SelectContent>
                  {sets.map(set => <SelectItem key={set.id} value={String(set.id)}>{set.title}</SelectItem>)}
                </SelectContent>
              </Select>
              <SetActions onNew={newSet} onAutoSet={libraryProfile === "dj" ? () => setAutoSet(true) : undefined}
                onImport={() => { editor.closeEditor(); setImporting(true); }}
                onManage={() => setManaging(true)} entries={setEntries} />
            </div>
            {savingOrder && <p role="status" className="mt-1.5 text-2xs text-cm-faint">Αποθήκευση αλλαγών…</p>}
          </div>
          </ActionContextMenu>
          <aside data-rail-cards className="scroll-fade-y min-h-0 flex-1 space-y-3 overflow-y-auto">
          <SetInfoCards setId={setId} loadedSetId={loadedSetId} rows={rows} analysis={analysis} libraryProfile={libraryProfile}
            savingOrder={savingOrder} jumpToRow={jumpToRow} clockPlan={clockPlan} />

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

          <SetKeyWheelCard setTracks={setTracks} playingTrackId={playingTrackId} playingTrack={playingTrack} selectedTrack={selectedTrack} />
        </aside>
        </div>
        </PageRail>
      </div>
    {duplicateDialog}
    {trackMenuDialogs}
    <DeleteSetDialog target={deleting} busy={deleteBusy} onCancel={() => setDeleting(null)} onConfirm={() => { void confirmDelete(); }} />
    <SetReorderDialog target={reordering} onClose={() => setReordering(null)}
      onSaved={created => { setReordering(null); void loadSets().then(() => selectSet(created.id)); }} />
    <RenameSetDialog target={renaming} onCancel={() => setRenaming(null)} onRenamed={() => { setRenaming(null); void loadSets(); }} />
    {libraryProfile === "dj" && (
      <AutoSetDialog open={autoSet} onOpenChange={setAutoSet} starts={autoSetStarts()}
        onCreated={created => { void loadSets().then(() => selectSet(created.id)); }} />
    )}
    {importing && <PlaylistImportDialog defaultTarget="set" onClose={() => setImporting(false)}
      onImported={result => {
        setImporting(false);
        if (result.target === "set") {
          void loadSets().then(() => selectSet(result.id));
        } else if (result.query) {
          navigate(`/library?tab=crates&q=${encodeURIComponent(result.query)}`);
        }
      }} />}
    <GigPrepDialog setId={setId} open={gigPrep} onOpenChange={setGigPrep} />
    <ManageSetsDialog open={managing} onOpenChange={setManaging} openSetId={setId} onChanged={deleted => { void afterManageSets(deleted); }} />
    <Dialog open={setBuilderModal(dialog) === "form"} onOpenChange={open => { if (!open && !savingDialog) setDialog(null); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Νέο set</DialogTitle></DialogHeader>
        <form onSubmit={saveDialog} className="space-y-4">
          <div className="block space-y-2">
            <label htmlFor={titleInputId}>Τίτλος set</label>
            <Input id={titleInputId} required value={titleInput} onChange={e => setTitleInput(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={savingDialog} onClick={() => setDialog(null)}>Ακύρωση</Button><Button type="submit" disabled={savingDialog}>{savingDialog ? "Αποθήκευση…" : "Αποθήκευση"}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  </div>
  );
}
