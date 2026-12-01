import { getPref, setPref } from "./prefs";
import type { SoundCloudListTrack, Track } from "./types";

// A library without one SoundCloud record (every new download) showed two columns of dashes and «Χωρίς συνδεδεμένη πηγή
// SoundCloud» on every track (v1.0 audit, should 19). The first list that holds a track with SoundCloud numbers turns
// `hasSoundCloud` on for good, so a filtered list without such tracks keeps its columns.

const SOUNDCLOUD_COLUMNS: ReadonlySet<string> = new Set(["soundcloud-plays", "soundcloud-likes"]);

export const isSoundCloudColumn = (id: string) => SOUNDCLOUD_COLUMNS.has(id);

/** Whether a column is offered at all: the SoundCloud ones only once the library has shown SoundCloud numbers. */
export const columnOffered = (id: string, hasSoundCloud: boolean) => hasSoundCloud || !isSoundCloudColumn(id);

export function hasSoundCloudNumbers(tracks: readonly Track[]): boolean {
  return tracks.some(track => {
    const row = track as SoundCloudListTrack;
    return row.soundcloud_playback_count != null || row.soundcloud_likes_count != null;
  });
}

export function noteSoundCloud(tracks: readonly Track[]): void {
  if (!getPref("hasSoundCloud") && hasSoundCloudNumbers(tracks)) setPref("hasSoundCloud", true);
}
