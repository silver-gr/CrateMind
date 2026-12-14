import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { api } from "./api";
import { BPM_UPDATED, type BpmUpdatedDetail } from "./bpmUpdates";
import { PLAY_LOGGED, PLAYS_DELETED, applyBpmToPlays, defaultTitle, groupSessions, mergePlays, playStartMs, tracksLabel, type PlaySession } from "./playHistory";
import type { PlayHistoryEntry } from "./types";
import { sessionPlaysChanged } from "./useSessionPlays";

/**
 * The play history list shared by the «Ιστορικό» page and the Library tab. The first `enabled: true` starts the load
 * once; after that the rows, the `PLAY_LOGGED` refresh and the first-page `hasMore` live until unmount.
 */
export function usePlayHistoryList({ enabled, offerSetLink = true }: { enabled: boolean; offerSetLink?: boolean }) {
  const navigate = useNavigate();
  const [started, setStarted] = useState(enabled);
  if (enabled && !started) setStarted(true);
  const [plays, setPlays] = useState<PlayHistoryEntry[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  // Deletions in either reader also apply to refreshes and older pages still in flight.
  const deletedRef = useRef(new Set<number>());
  const refreshRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!started) return;
    let active = true;
    let first = true;
    const refresh = () => api.historyList().then(page => {
      if (!active) return;
      const fresh = page.plays.filter(play => !deletedRef.current.has(play.id));
      setPlays(loaded => (loaded ? mergePlays(loaded, fresh) : fresh));
      // Only the first page decides: a refresh adds rows at the top and never changes what lies older.
      if (first) { first = false; setHasMore(page.has_more); }
      setFailed(false);
    }).catch(() => { if (active) setFailed(true); });
    refreshRef.current = () => void refresh();
    void refresh();
    window.addEventListener(PLAY_LOGGED, refresh);
    return () => { active = false; refreshRef.current = null; window.removeEventListener(PLAY_LOGGED, refresh); };
  }, [started]);

  // Row changes in another list or a deck show here at once.
  useEffect(() => {
    const onDeleted = (e: Event) => {
      const { detail: ids } = e as CustomEvent<number[]>;
      if (!ids?.length) return;
      ids.forEach(id => deletedRef.current.add(id));
      setPlays(loaded => loaded?.filter(play => !deletedRef.current.has(play.id)) ?? null);
    };
    const onBpm = (e: Event) => {
      const detail = (e as CustomEvent<BpmUpdatedDetail>).detail;
      if (detail) setPlays(loaded => loaded && applyBpmToPlays(loaded, detail));
    };
    window.addEventListener(PLAYS_DELETED, onDeleted);
    window.addEventListener(BPM_UPDATED, onBpm);
    return () => {
      window.removeEventListener(PLAYS_DELETED, onDeleted);
      window.removeEventListener(BPM_UPDATED, onBpm);
    };
  }, []);

  const sessions = useMemo(() => groupSessions(plays ?? []), [plays]);

  async function loadOlder() {
    // The oldest loaded row in the server's order (start, then id); none left after deletes → the newest page.
    const oldest = plays?.length
      ? plays.reduce((a, b) => (playStartMs(b) < playStartMs(a) || (playStartMs(b) === playStartMs(a) && b.id < a.id) ? b : a))
      : null;
    setLoadingMore(true);
    try {
      const page = await api.historyList(oldest?.id);
      const fresh = page.plays.filter(play => !deletedRef.current.has(play.id));
      setPlays(loaded => mergePlays(loaded ?? [], fresh));
      setHasMore(page.has_more);
    } catch {
      toast.error("Δεν φορτώθηκαν παλιότερα");
    } finally {
      setLoadingMore(false);
    }
  }

  /** Deletes plays; resolves `true` once they are gone from the server and the list. */
  async function remove(ids: number[], message: string): Promise<boolean> {
    setBusy(true);
    try {
      await api.historyDeletePlays(ids);
      window.dispatchEvent(new CustomEvent(PLAYS_DELETED, { detail: ids }));
      sessionPlaysChanged();
      toast.success(message);
      return true;
    } catch {
      toast.error("Η διαγραφή απέτυχε");
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Saves the session as a DJ set; resolves `true` when it was saved. */
  async function saveAsSet(session: PlaySession): Promise<boolean> {
    const title = defaultTitle(session.startMs);
    setBusy(true);
    try {
      const { set_id, track_count } = await api.historySaveSet(session.plays.map(play => play.id), title);
      toast.success(`Αποθηκεύτηκε το set «${title}» (${tracksLabel(track_count)})`, offerSetLink ? {
        action: { label: "Άνοιγμα στο Χτίσιμο set", onClick: () => navigate(`/sets?id=${set_id}`) },
      } : undefined);
      return true;
    } catch {
      toast.error("Το set δεν αποθηκεύτηκε");
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** After a failed first load: shows the loading state again and asks once more. */
  function retry() {
    setFailed(false);
    refreshRef.current?.();
  }

  return { plays, sessions, hasMore, failed, loadingMore, busy, loadOlder, remove, saveAsSet, retry };
}
