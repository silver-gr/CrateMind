import { errorStatus } from "./labels";
import { noteSessionLoad } from "./nextUp";
import { getPref, setPref } from "./prefs";
import type { Track } from "./types";

/** One deck load, kept per device in the prefs blob (`recentDeckLoads`). */
export interface DeckLoad {
  id: number;
  deck: "A" | "B";
  at: number;
}

export const DECK_HISTORY_CAP = 20;

/** Newest first, one entry per track (its latest load), at most 20. */
export function recordDeckLoad(list: DeckLoad[], trackId: number, deck: "A" | "B", at: number): DeckLoad[] {
  return [{ id: trackId, deck, at }, ...list.filter((e) => e.id !== trackId)].slice(0, DECK_HISTORY_CAP);
}

/** Records a deck load in the prefs blob; PlayerProvider's `load` calls it for every load. */
export function rememberDeckLoad(trackId: number, deck: "A" | "B", at = Date.now()): void {
  noteSessionLoad(trackId, deck, at);
  setPref("recentDeckLoads", recordDeckLoad(getPref("recentDeckLoads"), trackId, deck, at));
}

/** «πριν 5 λ.»-style relative time. */
export function relativeTime(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "μόλις τώρα";
  if (minutes < 60) return `πριν ${minutes} λ.`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `πριν ${hours} ώ.`;
  return `πριν ${Math.floor(hours / 24)} ημ.`;
}

/** Splits the deck-load track fetches: a 404 is a deleted track (skipped); any other failure is an error to show. */
export function collectDeckTracks<T extends { id: number }>(
  results: PromiseSettledResult<{ track: T }>[],
): { found: Map<number, T>; failed: boolean } {
  const found = new Map<number, T>();
  let failed = false;
  for (const r of results) {
    if (r.status === "fulfilled") found.set(r.value.track.id, r.value.track);
    else if (errorStatus(r.reason) !== 404) failed = true;
  }
  return { found, failed };
}

/**
 * Tracks played in the last 30 days (search.py: `played_recently`). Fetched unbounded:
 * the server lists by artist/title, so a capped page could miss the newest plays.
 */
export const RECENT_PLAYS_QUERY = "played_recently:30";

function playedAt(t: Track): number {
  const ms = t.last_played_at ? Date.parse(t.last_played_at) : NaN;
  return Number.isNaN(ms) ? 0 : ms;
}

/** The most recently played tracks first; tracks never played are dropped. */
export function recentPlays(tracks: Track[], limit = 8): Track[] {
  return tracks
    .filter((t) => t.last_played_at)
    .sort((a, b) => playedAt(b) - playedAt(a))
    .slice(0, limit);
}
