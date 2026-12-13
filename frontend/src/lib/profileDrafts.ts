import type { Profile } from "./types";
import { changedProfileFields } from "./profileFields";

/**
 * Unsaved edits of the therapy profile editor, kept per profile and track for the session (design audit F01,
 * 2026-12-13): picking another track, switching the Library's layout or leaving the page used to drop a note typed but
 * not saved. Only the touched fields are kept; on return they are laid over the track's current profile, so a field a
 * deck or a pad wrote meanwhile shows its new value and a save still sends only what the user changed. Nothing here
 * writes to the server: there is no silent auto-save.
 */
const drafts = new Map<string, Partial<Profile>>();

export function profileDraftKey(profile: string, trackId: number): string {
  return `${profile}:${trackId}`;
}

/** Keep the fields of `draft` that differ from `base`; forget the track when nothing differs. */
export function stashProfileDraft(key: string, draft: Partial<Profile>, base: Partial<Profile>): void {
  const edits = changedProfileFields(draft, base);
  if (Object.keys(edits).length > 0) drafts.set(key, edits);
  else drafts.delete(key);
}

/** The editor's starting state for a track: its current profile with any kept edits laid over it. */
export function restoreProfileDraft(key: string, profile: Partial<Profile> | null | undefined): { draft: Partial<Profile>; base: Partial<Profile> } {
  const base = profile ?? {};
  const edits = drafts.get(key);
  return { draft: edits ? { ...base, ...edits } : base, base };
}

export function hasProfileDraft(key: string): boolean {
  return drafts.has(key);
}

/** For tests. */
export function clearProfileDrafts(): void {
  drafts.clear();
}
