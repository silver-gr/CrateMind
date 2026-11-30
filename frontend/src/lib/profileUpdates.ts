// The profile-written window event. Every write of taste fields announces the track and the fields written, so the decks
// (lib/player.tsx), the Set Builder and /tag apply them without a read back: a deck's fast rating and pad banks
// (lib/fastRating.ts, lib/tagKeys.ts), /tag's keys, the track menu's status, the Library editor's save and a bulk edit
// (api.batchEdit). It imports nothing, so api.ts can use it.
import type { Profile } from "./types";

export const PROFILE_UPDATED = "cratemind:profile-updated";
/** A profile write; `patch` holds the fields written, when the writer knows them. */
export type ProfileUpdatedDetail = { trackId: number; patch?: Partial<Profile> };

/** Tags or vocabulary values written on tracks by something other than their open editor (a conversion from old
 *  fields): the Library reads its selected track's tags again. The facet lists follow `FACETS_CHANGED` as always. */
export const TRACK_TAGS_CHANGED = "cratemind:track-tags-changed";
export type TrackTagsChangedDetail = { trackIds: number[] };

export function announceTrackTags(trackIds: number[], target: EventTarget = window): void {
  if (trackIds.length === 0) return;
  target.dispatchEvent(new CustomEvent<TrackTagsChangedDetail>(TRACK_TAGS_CHANGED, { detail: { trackIds } }));
}

export function announceProfile(trackId: number, patch?: Partial<Profile>): void {
  window.dispatchEvent(new CustomEvent<ProfileUpdatedDetail>(PROFILE_UPDATED, { detail: { trackId, patch } }));
}
