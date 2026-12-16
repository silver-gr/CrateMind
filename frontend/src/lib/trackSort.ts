/**
 * Client-side track sorting for the Library table. The backend `/tracks`
 * endpoint takes no `order`/`sort` param (search mini-language only), so the
 * already-loaded result set is sorted in the browser. Missing values always
 * sort last regardless of direction (standard table UX).
 */
import type { SoundCloudListTrack, Track } from "./types";
import { effectiveBpm } from "./tempo";
import { formatKey, toCamelot, shownKey } from "./camelot";
import { QUALITY_RANK, qualityVerdict } from "./fileQuality";

const NO_WALL_HZ = 30_000;
const collator = new Intl.Collator("el");

export type SortKey =
  | "title"
  | "status"
  | "energy"
  | "darkness"
  | "valence"
  | "melody"
  | "weirdness"
  | "role"
  | "bpm"
  | "key"
  | "loudness"
  | "quality"
  | "duration"
  | "genre"
  | "substyle"
  | "soundcloud_plays"
  | "soundcloud_likes"
  | "last"
  | "plays"
  | "added"
  | "modified"
  | "created";

export interface SortState {
  key: SortKey;
  dir: "asc" | "desc";
}

// DJ-meaningful ranking so "status" sorts by desirability, not alphabet.
export const STATUS_RANK: Record<string, number> = {
  weapon: 5,
  approved: 4,
  testing: 3,
  unknown: 2,
  retired: 1,
  avoid: 0,
};

export function keyOrder(t: Track): number | null {
  // Match the table's tag/analyzed precedence and key normalization.
  const camelot = toCamelot(formatKey(shownKey(t)));
  return camelot ? (camelot.n - 1) * 2 + (camelot.side === "B" ? 1 : 0) : null;
}

/** Compare full-array neighbors, including the row beyond a virtual viewport. */
export function isKeyGroupEnd(track: Track, nextTrack: Track | undefined, sortKey?: SortKey): boolean {
  return sortKey === "key" && nextTrack !== undefined && keyOrder(track) !== keyOrder(nextTrack);
}

/** The 5 BPM band of a track's shown tempo (170 for 170–174), the bands of «Ομαδοποίηση: BPM»; null without a tempo. */
export function bpmBand(track: Track): number | null {
  const bpm = effectiveBpm(track);
  return bpm === null ? null : Math.floor(Math.round(bpm) / 5) * 5;
}

/** In a list sorted by BPM, the last row of its 5 BPM band (the next row is in another band, or has no tempo). */
export function isBpmGroupEnd(track: Track, nextTrack: Track | undefined, sortKey?: SortKey): boolean {
  return sortKey === "bpm" && nextTrack !== undefined && bpmBand(track) !== bpmBand(nextTrack);
}

function cellValue(t: Track, key: SortKey): number | string | null {
  switch (key) {
    case "title":
      return (t.title || t.file_name || "").toLowerCase();
    case "status":
      return t.personal_status ? STATUS_RANK[t.personal_status] ?? null : null;
    case "energy":
      return t.energy ?? null;
    case "darkness":
      return t.darkness ?? null;
    case "valence":
      return t.valence ?? null;
    case "melody":
      return t.melody ?? null;
    case "weirdness":
      return t.weirdness ?? null;
    case "role":
      return t.set_role || null;
    case "bpm":
      return effectiveBpm(t);
    case "key":
      return keyOrder(t);
    case "loudness":
      return t.loudness_lufs ?? null;
    case "quality": {
      // The verdict's rank (worst highest), then a lower bandwidth first within it; unmeasured sorts last.
      // No wall (null) is the full band, the best within its verdict: it reads as a wall above any real one.
      const verdict = qualityVerdict(t);
      return verdict ? QUALITY_RANK[verdict] * 100_000 - (t.quality_cutoff_hz ?? NO_WALL_HZ) / 1000 : null;
    }
    case "duration":
      return t.duration != null && t.duration > 0 ? t.duration : null;
    case "genre":
      return t.genre || null;
    case "substyle":
      return t.psy_substyle || t.artist_substyle || null;
    case "soundcloud_plays":
      return (t as SoundCloudListTrack).soundcloud_playback_count ?? null;
    case "soundcloud_likes":
      return (t as SoundCloudListTrack).soundcloud_likes_count ?? null;
    case "last":
      return t.last_played_at || null; // ISO strings sort chronologically
    case "plays":
      return t.play_count || null; // never played sorts with the tracks that have no value
    case "added":
      return t.imported_at || null;
    case "modified":
      return t.modified_time ?? null;
    case "created":
      return t.created_time ?? null;
  }
}

/** Returns a new sorted array, or the original reference when `sort` is null. */
export function sortTracks(tracks: Track[], sort: SortState | null): Track[] {
  if (!sort) return tracks;
  const { key, dir } = sort;
  const arr = tracks.map(track => ({
    track,
    value: cellValue(track, key),
    bpm: key === "key" ? effectiveBpm(track) : null,
  }));
  arr.sort((a, b) => {
    const { value: va, bpm: bpmA } = a;
    const { value: vb, bpm: bpmB } = b;
    // Key direction changes the group order; tempos within every group stay low → high.
    if (key === "key" && va === vb) {
      if (bpmA === null && bpmB === null) return 0;
      if (bpmA === null) return 1;
      if (bpmB === null) return -1;
      return bpmA - bpmB;
    }
    const na = va === null || va === "";
    const nb = vb === null || vb === "";
    if (na && nb) return 0;
    if (na) return 1; // missing always last
    if (nb) return -1;
    const c =
      typeof va === "number" && typeof vb === "number"
        ? va - vb
        : collator.compare(String(va), String(vb));
    return dir === "asc" ? c : -c;
  });
  return arr.map(({ track }) => track);
}
