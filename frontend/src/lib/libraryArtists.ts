import { getLunaGenreResult } from "./artistGenreResults";
import { foldText } from "./queryGrammar";
import type { ArtistProfile } from "./types";

/** A research genre finding that still waits for confirmation (the amber dot and the review card). */
export function awaitingReview(row: ArtistProfile): boolean {
  const r = getLunaGenreResult(row);
  return r !== null && !r.confirmed;
}

/** «Επιβεβαιωμένα» on the page and in the panel; every other artist is «Προς επιβεβαίωση». */
export function isConfirmedArtist(row: ArtistProfile): boolean {
  return row.confirmed ?? row.review?.state === "confirmed";
}

/** The genre a row shows: the confirmed one (also when it was confirmed before research findings had sources),
 *  else the genre of a finding that waits for confirmation. */
export function artistGenre(row: ArtistProfile): string | null {
  if (isConfirmedArtist(row)) return row.confirmed_genre ?? getLunaGenreResult(row)?.primaryGenre ?? null;
  return getLunaGenreResult(row)?.primaryGenre ?? null;
}

/** The Library «Καλλιτέχνες» tab's search: server order kept, names matched accent- and case-insensitively. */
export function filterArtists(rows: readonly ArtistProfile[], search: string): readonly ArtistProfile[] {
  const needle = foldText(search.trim());
  return needle ? rows.filter(row => foldText(row.canonical_name).includes(needle)) : rows;
}
