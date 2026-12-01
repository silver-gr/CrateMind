// How many rows the Library asks for at once, and what it says when the library holds more. The number is the server's
// own bound (LIST_LIMIT_MAX in backend/app/api/tracks.py; tests/libraryLimit.test.ts compares the two): past it a list
// build costs the backend seconds and hundreds of MB (measured on made-up libraries of 20,000 and 60,000 tracks), so the
// page shows the first rows of the order it asked for and never calls that the whole library.
import type { Track } from "./types";

export const LIBRARY_LIST_CAP = 20000;

/** `total`: how many tracks match in all. null = the list was cut and the count could not be read (never a guess). */
export type CappedList = { rows: Track[]; total: number | null };

/** One list request; the count is asked only when the answer filled the cap, so a library under it costs no extra call. */
export async function loadCapped(
  q: string, list: (q: string, limit: number) => Promise<Track[]>, count: (q: string) => Promise<{ count: number }>,
  cap = LIBRARY_LIST_CAP,
): Promise<CappedList> {
  const rows = await list(q, cap);
  if (rows.length < cap) return { rows, total: rows.length };
  try {
    return { rows, total: Math.max(rows.length, (await count(q)).count) };
  } catch {
    return { rows, total: null };
  }
}

/** True when the rows on screen are not every match. */
export function isCut(shown: number, total: number | null): boolean {
  return total === null || total > shown;
}

const greek = new Intl.NumberFormat("el-GR");

/** The count line's words: «4.500 κομμάτια», «20.000 από 23.412 κομμάτια», or «τα πρώτα 20.000 κομμάτια». */
export function countLabel(shown: number, total: number | null): string {
  if (total === null) return `τα πρώτα ${greek.format(shown)} κομμάτια`;
  if (total > shown) return `${greek.format(shown)} από ${greek.format(total)} κομμάτια`;
  return `${greek.format(shown)} κομμάτια`;
}

/** The line under the toolbar while the list is cut: what is missing and how to reach it. */
export function cutNotice(shown: number, total: number | null, query: string): string {
  const first = `Η λίστα δείχνει τα πρώτα ${greek.format(shown)}`
    + (total === null ? " κομμάτια· το σύνολο δεν μπόρεσε να μετρηθεί." : ` από ${greek.format(total)} κομμάτια.`);
  const reach = query.trim() ? " Στένεψε την αναζήτηση για να δεις τα υπόλοιπα." : " Γράψε στην αναζήτηση για να φτάσεις στα υπόλοιπα.";
  return first + reach + " Η ταξινόμηση από τις στήλες και η ομαδοποίηση αφορούν μόνο όσα φαίνονται (για όλη τη βιβλιοθήκη: sort: στην αναζήτηση).";
}

/** «Πρόσφατα» on the Dashboard: the newest tracks of the last 30 days, never the whole of a library scanned this month. */
export const RECENT_LIST_CAP = 500;

/** The line a short pick list shows when it stopped at its own limit; null while it shows every match. */
export function firstRowsNote(shown: number, limit: number): string | null {
  return shown >= limit ? `Φαίνονται τα πρώτα ${greek.format(limit)}. Γράψε στην αναζήτηση για να βρεις τα υπόλοιπα.` : null;
}
