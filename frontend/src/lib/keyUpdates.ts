import { formatKey, type KeyFormat } from "./camelot";
import type { BpmFields } from "./bpmUpdates";
import type { KeyUpdate, Track } from "./types";

/** A key picked by hand (the owner's decision of 2026-12-06): a Camelot code from the wheel, or the pick's removal. */
export type KeyAction = { value: string } | "reset";

/** What a finished key write changed, for `notifyBpmUpdated`: the one field, so every view of the track follows. */
export function keyFieldsOf(update: KeyUpdate): BpmFields {
  return { key_manual: update.key_manual };
}

/** The key a track holds by hand, or null. */
export function handKey(track: Pick<Track, "key_manual">): string | null {
  return track.key_manual?.trim() || null;
}

/** «Αναίρεση» of a key write: an earlier hand key is picked again, anything else comes back through a reset. */
export function keyUndoPlan(before: string | null | undefined): KeyAction {
  return before?.trim() ? { value: before.trim() } : "reset";
}

/** Toast title of a key change: what was done, then the key shown before and the key shown now. A change that keeps
 *  the key already shown names that key once: a pick («Key με το χέρι: 8A», it is still pinned) and a reset to an
 *  automatic key equal to the hand key («Αυτόματο key: 8A»). */
export function keyChangeText(action: KeyAction, before: string | null | undefined, after: string | null | undefined, format?: KeyFormat): string {
  const what = action === "reset" ? "Αυτόματο key" : "Key με το χέρι";
  const from = formatKey(before, null, format), to = formatKey(after, null, format);
  return from === to ? `${what}: ${to}` : `${what}: ${from} → ${to}`;
}
