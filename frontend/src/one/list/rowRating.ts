/** Rating rows of the list and the set by key or by a press on a band. */
import { applyBulkProfile } from "../../lib/bulkUndo";
import { lacksProfileFields, statusAction, writeRating } from "../../lib/fastRating";
import { digitFromEvent, letterFromEvent, tagKeyAction, type TagKeyAction } from "../../lib/tagKeys";
import type { Profile, Track } from "../../lib/types";

/** Today's letters without M, which is free here, and T for «δοκιμή». */
const LETTERS = "awxobrl";

/** What a key writes. While a deck holds a track the plain keys are the deck's, so rating takes ⌥. */
export function rowRating(e: KeyboardEvent, deckHolds: boolean): TagKeyAction | null {
  if (e.metaKey || e.ctrlKey || (deckHolds && !e.altKey)) return null;
  const digit = digitFromEvent(e);
  if (digit) return tagKeyAction(digit, e.shiftKey);
  // With ⌥ a Mac types signs (⌥W is «∑»), so the letter is the key's own.
  const letter = e.altKey ? e.code.match(/^Key([A-Z])$/)?.[1].toLowerCase() : letterFromEvent(e);
  if (letter === "t") return statusAction("testing");
  return letter && LETTERS.includes(letter) ? tagKeyAction(letter, false) : null;
}

/** One track with today's «Αναίρεση» to the values it showed, several as one bulk edit. Every reader hears of it by itself. */
export function rateRows(action: TagKeyAction, tracks: readonly Track[]): void {
  if (tracks.length > 1) { void applyBulkProfile(tracks.map(track => track.id), action.patch, action.label, () => {}); return; }
  const [track] = tracks;
  if (!track) return;
  // A track that came without its profile (a set's row) shows no value to go back to.
  const shown = lacksProfileFields(track) ? undefined
    : Object.fromEntries(Object.keys(action.patch).map(key => [key, track[key as keyof Track] ?? null])) as Partial<Profile>;
  void writeRating(action, { id: track.id, title: track.title || track.file_name }, shown);
}
