// «Συνέχεια με προτάσεις»: a list session («Αυτόματη μίξη») that reaches its last track asks the recommender once for the
// track after it and appends the pick through `setChanged`; the conductor then loads it paused on the free deck. Answers
// that come too late are dropped and forgotten, so the same question is asked again when it is wanted again.
import type { SetTransition } from "../transitions/types";
import type { Track } from "../types";
import { dispatchMix, getMixSession, setMixEndless, subscribeMix, type MixSession } from "./mixSession";

/** Suggestions asked per request (at most `RecommendQuery.limit`'s `le`), candidates fetched at most, ids left out at
 *  most (the backend's `exclude_ids` `max_length`). */
export const FEED_LIMIT = 24, FEED_TRIES = 3, FEED_EXCLUDE_MAX = 2000;
export const FEED_COPY = {
  none: "Δεν βρέθηκε επόμενο κομμάτι· η μίξη τελειώνει με αυτό.",
  failed: "Οι προτάσεις δεν ήρθαν· η μίξη τελειώνει με αυτό.",
} as const;

export interface PickDeps {
  recommend(body: { after_track_id: number; limit: number; exclude_ids: number[] }): Promise<{ track_id: number }[]>;
  getTrack(id: number): Promise<Track>;
  /** The next-up exclusions: both decks' tracks and every deck load of the last hours. */
  excluded(): Set<number>;
}
export interface FeedDeps extends PickDeps {
  /** The «Αυτόματο» transition of the pair; null when there is none. */
  resolve(fromId: number, toId: number): Promise<SetTransition | null>;
  toast(message: string): void;
}

/** The recommender's first usable track after `curId` that is neither in `seen` nor excluded, and has its file; null for
 *  none. A failed request rejects. */
export async function pickNext(curId: number, seen: ReadonlySet<number>, deps: PickDeps): Promise<Track | null> {
  const out = [...new Set([...seen, ...deps.excluded()])].filter(id => id !== curId).slice(0, FEED_EXCLUDE_MAX);
  const left = new Set(out);
  const recs = await deps.recommend({ after_track_id: curId, limit: FEED_LIMIT, exclude_ids: out });
  let tries = 0;
  for (const rec of recs) {
    if (rec.track_id === curId || left.has(rec.track_id)) continue;
    if (tries++ >= FEED_TRIES) break;
    const track = await deps.getTrack(rec.track_id).catch(() => null);
    if (track && !track.missing) return track;
  }
  return null;
}

/** The session wants its next track from the recommender: an endless list session playing its last track. */
export const wantsFeed = (s: MixSession): boolean =>
  s.endless && s.mode === "set" && s.setId === null && (s.status === "playing" || s.status === "loading") && s.index >= s.queue.length - 1;

const live = (s: MixSession) => s.status !== "idle" && s.status !== "stopping";

/** Follows the mix store; returns its dispose. One request in flight per (session, last track), no retry timer. */
export function runEndlessFeed(deps: FeedDeps): () => void {
  let disposed = false;
  let sid = 0;
  let seen = new Set<number>();
  let flight: { key: string; token: number } | null = null;
  let counter = 0;

  function check() {
    if (disposed) return;
    const s = getMixSession();
    if (s.id !== sid) { sid = s.id; seen = new Set(); flight = null; }
    if (live(s) && s.mode === "set" && s.setId === null) for (const q of s.queue) seen.add(q.trackId);
    if (!wantsFeed(s)) return;
    const cur = s.queue[s.index];
    const key = `${s.id}:${cur.trackId}`;
    if (flight?.key === key) return;
    const token = ++counter;
    flight = { key, token };
    void ask(s, cur.trackId, token);
  }

  async function ask(s: MixSession, curId: number, token: number) {
    let track: Track | null = null;
    let transition: SetTransition | null = null;
    let failed = false;
    try {
      track = await pickNext(curId, seen, deps);
      if (disposed) return;
      if (track) transition = s.plain ? null : await deps.resolve(curId, track.id).catch(() => null);
      if (disposed) return;
    } catch {
      if (disposed) return;
      failed = true;
    }
    if (flight?.token !== token) return;
    flight = null;
    const now = getMixSession();
    if (now.id !== s.id || !wantsFeed(now) || now.queue[now.index].trackId !== curId) return;
    if (!track) {
      deps.toast(failed ? FEED_COPY.failed : FEED_COPY.none);
      setMixEndless(false);
      return;
    }
    const rest = now.queue.slice(now.index);
    dispatchMix({
      type: "setChanged",
      tracks: [...rest.map(q => q.track), track],
      transitions: [...rest.flatMap(q => (q.transition ? [q.transition] : [])), ...(transition ? [transition] : [])],
    });
  }

  const unsubscribe = subscribeMix(check);
  check();
  return () => { disposed = true; unsubscribe(); };
}
