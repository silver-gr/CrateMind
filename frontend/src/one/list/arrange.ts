/** The list's rows from its tracks: order, groups, and which objects stay the same. Pure. */
import { flattenGroups, foldedOf, groupTracks, type GroupContext, type GroupFolding, type GroupKey, type TrackGroup } from "../../lib/libraryGrouping";
import { sortTracks } from "../../lib/trackSort";
import type { FitScore, Track } from "../../lib/types";
import type { OneOrder } from "../address";
import type { OneRow } from "./useListRows";

const same = (a: unknown, b: unknown): boolean =>
  Object.is(a, b) || (typeof a === "object" && typeof b === "object" && a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b));
const sameTrack = (a: Track, b: Track): boolean => {
  const keys = Object.keys(b) as (keyof Track)[];
  return keys.length === Object.keys(a).length && keys.every(key => same(a[key], b[key]));
};

/** An answer with the objects that already show wherever nothing changed: the rows are memoised on them. All the same: `old` itself. */
export function keepSame(old: Track[], fresh: Track[]): Track[] {
  const known = new Map(old.map(track => [track.id, track]));
  const kept = fresh.map(track => { const was = known.get(track.id); return was && sameTrack(was, track) ? was : track; });
  return kept.length === old.length && kept.every((track, i) => track === old[i]) ? old : kept;
}

/**
 * Places by «Μετά το A»: best first is «desc». Either way the track itself (`of`) stands first, so that the next row after it is the
 * best match, and what he put aside or what has no number stands last.
 */
export function rankByFit(tracks: readonly Track[], of: number, scores: ReadonlyMap<number, FitScore>, dir: "asc" | "desc"): ReadonlyMap<number, number> {
  const way = dir === "desc" ? -1 : 1;
  const rows = tracks.map(({ id, personal_status }) => {
    const { match = null, score = 0 } = scores.get(id) ?? {};
    return { id, match, score, part: id === of ? 0 : match === null || personal_status === "avoid" || personal_status === "retired" ? 2 : 1 };
  });
  rows.sort((a, b) => a.part - b.part || way * ((a.match ?? -1) - (b.match ?? -1)) || way * (a.score - b.score) || a.id - b.id);
  return new Map(rows.map((row, place) => [row.id, place]));
}

/** The tracks in order, and their groups. `places` holds an order by «Μετά»; a track it does not know stands after the rest. */
export interface Arranged { sorted: Track[]; groups: TrackGroup[] | null; at: ReadonlyMap<number, number> }
export function arrange(tracks: Track[], order: OneOrder | null, places: ReadonlyMap<number, number> | null, group: GroupKey, context: GroupContext): Arranged {
  const place = (track: Track) => places?.get(track.id) ?? Infinity;
  const sorted = order?.key !== "fit" ? sortTracks(tracks, order as Parameters<typeof sortTracks>[1])
    : places ? [...tracks].sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b))) : tracks;
  return { sorted, groups: group === "none" ? null : groupTracks(sorted, group, context), at: new Map(tracks.map((track, i) => [track.id, i])) };
}

/** Which of the tracks show, as places in the list that was arranged: a rating changes a track there and nothing here. */
export interface Shown { view: readonly number[]; rows: readonly OneRow[]; order: readonly number[] | null }
export function unfold({ sorted, groups, at }: Arranged, folding: GroupFolding): Shown {
  const places = (list: readonly Track[]) => list.map(track => at.get(track.id)!);
  if (!groups) return { view: places(sorted), rows: sorted.map((_, index) => ({ kind: "track", index })), order: null };
  const { view, rows, order } = flattenGroups(groups, foldedOf(groups, folding));
  return { view: places(view), rows, order: places(order) };
}
