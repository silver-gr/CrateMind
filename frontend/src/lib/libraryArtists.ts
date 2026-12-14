import { getLunaGenreResult } from "./artistGenreResults";
import { fieldValues, foldText, setFieldValues } from "./queryGrammar";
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

/**
 * The Library search after a click on an artist in the «Καλλιτέχνες» tab. A plain click shows that artist alone, and
 * takes the filter off when it was the only one shown. `add` (Cmd-click; Ctrl off the Mac) puts the artist beside the
 * ones shown, `artist:"a" OR artist:"b"`, or takes just that one out. The rest of the query stays (`setFieldValues`).
 */
export function artistPickQuery(query: string, name: string, add: boolean): string {
  const shown = fieldValues(query, "artist");
  const key = foldText(name);
  const has = shown.some(value => foldText(value) === key);
  if (add) return setFieldValues(query, "artist", has ? shown.filter(value => foldText(value) !== key) : [...shown, name]);
  return setFieldValues(query, "artist", has && shown.length === 1 ? [] : [name]);
}

