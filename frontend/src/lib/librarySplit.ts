// «Αρχεία» with the active set beside them (pages/Library.tsx, components/library/SetSplitColumn.tsx): the widths, the
// room rule, the head's summary and the Greek. Pure.
import { totalDurationLabel } from "./libraryExtras";

/** The Library part keeps at least this much of the page column. */
export const LIBRARY_SPLIT_MIN = 560;
/** The set column's narrowest, default (the owner's ~980 px) and widest width. */
export const SET_SPLIT_MIN = 480;
export const SET_SPLIT_DEFAULT = 980;
export const SET_SPLIT_MAX = 1600;
export const SPLIT_WIDTH_KEY = "cm:library-split-width";

/**
 * The most the set column may take of a page column `pageWidth` px wide, or null when the split has no room (or the
 * page is not measured yet, 0): the Library part keeps `LIBRARY_SPLIT_MIN`, the set needs `SET_SPLIT_MIN`.
 */
export function splitRoom(pageWidth: number): number | null {
  if (pageWidth <= 0 || pageWidth - LIBRARY_SPLIT_MIN < SET_SPLIT_MIN) return null;
  return Math.min(SET_SPLIT_MAX, pageWidth - LIBRARY_SPLIT_MIN);
}

/** The set column's width: the stored one, given way to the room there is (never under `SET_SPLIT_MIN`). */
export function splitWidth(stored: number, room: number): number {
  return Math.max(SET_SPLIT_MIN, Math.min(stored, room));
}

/** The head's «12 κομμάτια · 1 ώ 15 λ»; a missing duration counts as 0. */
export function splitSummary(rows: readonly { track: { duration?: number | null } }[]): string {
  const count = rows.length;
  const seconds = rows.reduce((sum, row) => sum + (row.track.duration ?? 0), 0);
  return `${count.toLocaleString("el-GR")} ${count === 1 ? "κομμάτι" : "κομμάτια"} · ${totalDurationLabel(seconds)}`;
}

export const SPLIT_TITLE = "Ενεργό set δίπλα στα Αρχεία";
export const SPLIT_NAME = "του ενεργού set";
export const SPLIT_NO_ROOM = "Το ενεργό set δεν χωράει δίπλα στον πίνακα σε αυτό το πλάτος. Κρύψε ένα panel ή μεγάλωσε το παράθυρο.";
export const SPLIT_EMPTY_HINT = "Σύρε εδώ κομμάτια από τον πίνακα, ή πάτα το + στη γραμμή τους.";
export const SPLIT_COLUMNS_NOTE = "Αυτές οι στήλες ισχύουν όσο το set στέκεται δίπλα στον πίνακα.";
