// The open set's rows and their edits, shared by «Χτίσιμο set» and the Library's set column (components/SetColumn.tsx):
// the rows, the analysis, the pair notes, the transitions and the offers from other sets, kept in step with the server,
// and the remove, reorder, note and transition actions. Moved verbatim out of pages/SetBuilder.tsx; see
// .omc/plans/2026-12-10-library-set-split.md §2.1 for what changed while moving.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "./api";
import { newestPairNotes, noteBody } from "./transitionNote";
import { pairWarnings } from "./setChecks";
import { usePlayer } from "./player";
import { playbackContext, unlockPlaybackAudio } from "./playbackAudio";
import { isMixable } from "./transitions/mixable";
import { pairKey } from "./transitions/types";
import type { CarriedTransition } from "./transitions/carry";
import { afterSetMutation, createSecondPress, shouldRequireSecondPress, startTransitionPreview } from "./mix/mixStart";
import { getMixSession } from "./mix/mixSession";
import { getMixer } from "./mixer";
import { PROFILE_UPDATED, patchRowsProfile, type ProfileUpdatedDetail } from "./fastRating";
import { TRACKS_REMOVED, type TracksRemovedDetail } from "./libraryRemoval";
import { SET_CHANGED, type SetChangedDetail } from "./setChanges";
import { ANALYSIS_FINISHED, BPM_UPDATED, type BpmUpdatedDetail } from "./bpmUpdates";
import { MIX_COPY } from "./transitions/copy";
import type { PairNote, SetAnalysis, SetTrackRow, SetTransition, Track } from "./types";

const transitionsByPair = (list: SetTransition[]) =>
  Object.fromEntries(list.map(t => [pairKey(t.from_track_id, t.to_track_id), t]));

export type LiveRow = { row: SetTransition; at: number };

/** A read's rows with every live-saved row stamped after the read was sent laid over its pair: that read is older. */
export function withLiveRows(list: SetTransition[], live: ReadonlyMap<string, LiveRow>, since: number): SetTransition[] {
  return list.map(t => {
    const saved = live.get(pairKey(t.from_track_id, t.to_track_id));
    return saved && saved.at > since ? saved.row : t;
  });
}

/** How long the Library's set column waits after the last outside write before it reads the set again. */
export const OUTSIDE_RELOAD_MS = 200;

export function useSetEditor(setId: number | null, { followOutsideWrites = false }: { followOutsideWrites?: boolean } = {}) {
  const [rows, setRows] = useState<SetTrackRow[]>([]);
  /** The set's current order for the transition-reload listener (subscribed once). */
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const [loadedSetId, setLoadedSetId] = useState<number | null>(null);
  const [failedSetId, setFailedSetId] = useState<number | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);
  const orderPending = useRef(false);
  const activeSetId = useRef(setId);
  activeSetId.current = setId;
  const loadVersion = useRef(0);
  const transitionVersion = useRef(0);
  // Rows a live drag saved, stamped in order: a read sent before one of them lays it over its own (older) answer.
  const rowStamp = useRef(0);
  const liveRows = useRef(new Map<string, LiveRow>());
  const [analysis, setAnalysis] = useState<SetAnalysis | null>(null);
  // The transition editor's pair, by its outgoing row's index.
  const [editorIndex, setEditorIndex] = useState<number | null>(null);
  const [pairNotes, setPairNotes] = useState<Record<string, PairNote>>({});
  // The pair whose note field is open (its outgoing row's position): the pair menu's «Σημείωση μετάβασης» opens it.
  const [editingNote, setEditingNote] = useState<number | null>(null);
  // The rows the analysis was read with: its warnings name rows by position, the pair rows by their two tracks.
  const [analysisRows, setAnalysisRows] = useState<SetTrackRow[]>([]);
  const [transitions, setTransitions] = useState<Record<string, SetTransition>>({});
  const [elsewhere, setElsewhere] = useState<CarriedTransition[]>([]);
  const { load, slots, deckIsPlaying } = usePlayer();
  const previewPress = useRef(createSecondPress());

  /** `transitions` is null when that fetch failed: callers keep the ones they have. */
  const loadSet = useCallback(async (id: number): Promise<{ tracks: Track[]; transitions: SetTransition[] | null } | null> => {
    if (activeSetId.current !== id) return null;
    const version = ++loadVersion.current;
    const data = await api.getSet(id);
    // A late refresh must never overwrite another set or a newer order.
    if (activeSetId.current !== id || version !== loadVersion.current) return null;
    setRows(data.tracks);
    setLoadedSetId(id);
    const since = rowStamp.current;
    const [nextAnalysis, notes, fetchedTransitions, nextElsewhere] = await Promise.all([
      // Pills are an overlay: a failed transitions fetch must not fail the set load.
      api.setAnalysis(id), api.listAllPairNotes(), api.getSetTransitions(id).catch(() => null),
      api.getSetTransitionsElsewhere(id).catch(() => []),
    ]);
    if (activeSetId.current !== id || version !== loadVersion.current) return null;
    const nextTransitions = fetchedTransitions && withLiveRows(fetchedTransitions, liveRows.current, since);
    setAnalysis(nextAnalysis);
    setAnalysisRows(data.tracks);
    setPairNotes(newestPairNotes(notes)); // newest note per ordered pair wins
    if (nextTransitions) setTransitions(transitionsByPair(nextTransitions));
    setElsewhere(nextElsewhere);
    return { tracks: data.tracks.map(row => row.track), transitions: nextTransitions };
  }, []);

  // A transition was saved or reset (editor, other views): reload this set's pills.
  useEffect(() => {
    const reload = () => {
      const id = activeSetId.current;
      if (id === null) return;
      const request = ++transitionVersion.current;
      const since = rowStamp.current;
      api.getSetTransitions(id).then(fetched => {
        if (activeSetId.current !== id || request !== transitionVersion.current) return;
        const list = withLiveRows(fetched, liveRows.current, since);
        setTransitions(transitionsByPair(list));
        // A running mix of this set plays the saved (or reset) transition from its next pair on.
        afterSetMutation({ ok: true, setId: id, tracks: rowsRef.current.map(row => row.track), transitions: list });
      }).catch(() => {});
    };
    window.addEventListener("cratemind:set-transition", reload);
    return () => window.removeEventListener("cratemind:set-transition", reload);
  }, []);

  // A live drag has already patched the running queue. Apply just its row to the open set.
  useEffect(() => {
    const patch = (e: Event) => {
      const detail = (e as CustomEvent<SetTransition>).detail;
      if (detail == null || detail.set_id !== activeSetId.current) return;
      const key = pairKey(detail.from_track_id, detail.to_track_id);
      liveRows.current.set(key, { row: detail, at: ++rowStamp.current });
      setTransitions(current => ({ ...current, [key]: detail }));
    };
    window.addEventListener("cratemind:set-transition-row", patch);
    return () => window.removeEventListener("cratemind:set-transition-row", patch);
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

  // Tracks were removed from the library while this page is open (Settings is a window over it): the open set is read
  // again without their rows, and a running mix of it follows the rows that are left.
  useEffect(() => {
    function onTracksRemoved(e: Event) {
      const detail = (e as CustomEvent<TracksRemovedDetail>).detail;
      if (!detail) return;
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
      if (id !== null) api.setAnalysis(id).then(next => { if (alive && activeSetId.current === id) { setAnalysis(next); setAnalysisRows(rowsRef.current); } }).catch(() => {});
    };
    window.addEventListener("cratemind:pair-note", reload);
    return () => { alive = false; window.removeEventListener("cratemind:pair-note", reload); };
  }, []);

  useEffect(() => {
    setLoadedSetId(null);
    setAnalysis(null);
    setTransitions({});
    setElsewhere([]);
    setAnalysisRows([]);
    setEditingNote(null);
    setEditorIndex(null); // an editor never follows to another set
    setFailedSetId(null);
    if (setId !== null) {
      loadSet(setId).catch(() => {
        if (activeSetId.current === setId) {
          toast.error("Δεν ήταν δυνατή η φόρτωση του set");
          setFailedSetId(setId);
        }
      });
    }
  }, [setId, loadSet]);

  /** Read the open set again after a failed load (the Library's set column offers it). */
  function retry() {
    const id = setId;
    if (id === null) return;
    setFailedSetId(null);
    loadSet(id).catch(() => { if (activeSetId.current === id) setFailedSetId(id); });
  }

  // The Library's set column: the set changes from outside it too (the table's «+», a menu, the controller, a drop),
  // so a write announced for it, a BPM change of one of its tracks or a finished analysis reads it again, once per burst.
  useEffect(() => {
    if (!followOutsideWrites || setId === null) return;
    let timer: number | null = null;
    const fire = () => {
      timer = null;
      // An own write and its reload are under way: wait for them.
      if (orderPending.current) { arm(); return; }
      const before = rowsRef.current.map(row => row.track.id);
      loadSet(setId).then(fresh => {
        if (!fresh?.transitions) return;
        const after = fresh.tracks.map(track => track.id);
        // A running mix of this set follows an outside add or move.
        if (after.length !== before.length || after.some((id, i) => id !== before[i])) {
          afterSetMutation({ ok: true, setId, tracks: fresh.tracks, transitions: fresh.transitions });
        }
      }).catch(() => { toast.error("Δεν ήταν δυνατή η ανανέωση του set", { id: "set-split-reload" }); });
    };
    function arm() {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(fire, OUTSIDE_RELOAD_MS);
    }
    const onSetChanged = (e: Event) => { if ((e as CustomEvent<SetChangedDetail>).detail?.setId === setId) arm(); };
    const onBpm = (e: Event) => {
      const trackId = (e as CustomEvent<BpmUpdatedDetail>).detail?.trackId;
      if (rowsRef.current.some(row => row.track.id === trackId)) arm();
    };
    window.addEventListener(SET_CHANGED, onSetChanged);
    window.addEventListener(BPM_UPDATED, onBpm);
    window.addEventListener(ANALYSIS_FINISHED, arm);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener(SET_CHANGED, onSetChanged);
      window.removeEventListener(BPM_UPDATED, onBpm);
      window.removeEventListener(ANALYSIS_FINISHED, arm);
    };
  }, [followOutsideWrites, setId, loadSet]);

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
    // The rows changed under a drag (an outside add reloaded them): drop the drag and let the timeline show the loaded rows.
    if (ids.length !== rows.length || orderedRows.length !== rows.length ||
      orderedRows.some((row, i) => !row || row.track.id !== ids[i]) ||
      new Set(orderedRows.map((row) => row?.position)).size !== rows.length) { setRows(current => [...current]); return; }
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

  /**
   * A pair's note text, edited on its row: only the text is sent, so the note's rating and type stay (the route
   * updates the fields it is sent). Shown at once; the announcement reloads the notes and the analysis (a noted clash).
   */
  async function saveNote(fromId: number, toId: number, notes: string | null) {
    const key = `${fromId}-${toId}`;
    const before = pairNotes[key];
    setPairNotes(current => ({ ...current, [key]: { ...(before ?? { id: -1, from_track_id: fromId, to_track_id: toId }), notes } }));
    try {
      const saved = await api.createPairNote(noteBody(fromId, toId, notes));
      setPairNotes(current => ({ ...current, [key]: saved }));
      window.dispatchEvent(new Event("cratemind:pair-note"));
    } catch {
      setPairNotes(current => {
        const next = { ...current };
        if (before) next[key] = before; else delete next[key];
        return next;
      });
      toast.error("Η σημείωση μετάβασης δεν αποθηκεύτηκε.");
    }
  }

  function editTransition(i: number) {
    if (i + 1 >= rows.length) return;
    setEditorIndex(i);
  }
  function closeEditor() { setEditorIndex(null); }

  // The pill's ▶: the saved (or Auto) transition on the decks; loads happen here, inside the click.
  function previewTransition(i: number) {
    const from = rows[i]?.track, to = rows[i + 1]?.track;
    const transition = from && to ? transitions[pairKey(from.id, to.id)] : undefined;
    if (!from || !to || !transition) return;
    const setTrackIds = new Set(rows.map(row => row.track.id));
    if (shouldRequireSecondPress(slots, deckIsPlaying, setTrackIds, getMixSession()) && !previewPress.current.confirm(Date.now())) {
      toast.info(MIX_COPY.pressAgain);
      return;
    }
    previewPress.current.reset();
    startTransitionPreview({ load, unlock: () => { void unlockPlaybackAudio(); }, mixer: getMixer }, { from, to, transition });
  }

  // ---- derived (cheap, in-memory) ------------------------------------------
  // The editor's pair: rendered only while that pair and its transition row are loaded.
  const editorPair = (() => {
    if (editorIndex === null || setId === null || loadedSetId !== setId) return null;
    const from = rows[editorIndex], to = rows[editorIndex + 1];
    const transition = from && to ? transitions[pairKey(from.track.id, to.track.id)] : undefined;
    return from && to && transition ? { setId, from, to, transition } : null;
  })();
  const warningsByPair = useMemo(() => pairWarnings(analysis, analysisRows), [analysis, analysisRows]);
  const mixable = useMemo(() => {
    const sampleRate = playbackContext()?.sampleRate ?? 48000;
    return Object.fromEntries(rows.map(row => [row.track.id, isMixable(row.track, sampleRate)]));
  }, [rows]);

  return {
    setId, rows, setRows, loadedSetId, failedSetId, retry, savingOrder, setSavingOrder, orderPending, activeSetId,
    analysis, analysisRows, pairNotes, editingNote, setEditingNote, transitions, setTransitions, elsewhere, loadSet,
    remove, reorder, commitOrder, saveNote, editTransition, closeEditor, editorPair, previewTransition, warningsByPair, mixable,
  };
}

export type SetEditor = ReturnType<typeof useSetEditor>;
