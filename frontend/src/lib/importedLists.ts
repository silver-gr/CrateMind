// «Λίστες» of the Library: the playlists and Likes he imported from the music services, by date, beside the table and the
// set (backend services/library_lists.py). The left panel's tab picks a list, the «Λίστες» view shows its tracks.
import { api } from "./api";
import { foldText } from "./queryGrammar";
import { readWithTimeout } from "./readWithTimeout";
import { useVerifiedRead } from "./useVerifiedRead";

export interface ImportedList {
  id: string; name: string | null; service: string;
  /** The day it was made (`made`), else the earliest day a track was added; null when no service says. */
  day: string | null; made: boolean;
  count: number;
  /** How many of its tracks have a file. */
  files: number;
  /** From an account he did not import himself: folded away, found by the search. */
  older: boolean;
}
/** A service's Likes; `months`: [«2024-10», tracks, those with a file], oldest first. */
export interface ImportedLikes { id: string; service: string; count: number; files: number; undated: number; months: [string, number, number][] }
export interface ImportedLists { likes: ImportedLikes[]; lists: ImportedList[] }
export interface ImportedEntry {
  id: string; service: string; title: string | null; artist: string | null; day: string | null; duration_ms: number | null;
  /** The file's track, or null: only on the service. */
  track_id: number | null;
  link: string | null;
}
export interface ImportedListDetail extends ImportedList { kind: "list" | "likes"; link: string | null; entries: ImportedEntry[] }

/** What `when` narrows the Likes to: a year («2024»), a month («2024-10»), or those without a date. */
export const UNDATED = "none";
export const inWhen = (day: string | null, when: string | null): boolean =>
  when === null || (when === UNDATED ? day === null : day !== null && day.startsWith(when));

const date = (day: string) => new Date(`${day.length === 7 ? `${day}-01` : day}T00:00:00Z`);
const greek = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat("el-GR", { ...options, timeZone: "UTC" });
  return (day: string) => format.format(date(day));
};
/** «12 Ιουν» · «12 Ιουν 2024» · «Οκτώβριος 2024». */
export const dayMonth = greek({ day: "numeric", month: "short" });
export const fullDay = greek({ day: "numeric", month: "short", year: "numeric" });
export const monthYear = greek({ month: "long", year: "numeric" });
export const whenLabel = (when: string) => (when === UNDATED ? "Χωρίς ημερομηνία" : when.length === 7 ? monthYear(when) : when);

export interface YearGroup { year: string | null; lists: ImportedList[] }
/** The lists (newest first, as they come) under their years; those without a date last. */
export function byYear(lists: readonly ImportedList[]): YearGroup[] {
  const groups: YearGroup[] = [];
  for (const list of lists) {
    const year = list.day?.slice(0, 4) ?? null;
    if (groups.length === 0 || groups[groups.length - 1].year !== year) groups.push({ year, lists: [] });
    groups[groups.length - 1].lists.push(list);
  }
  return groups;
}

export function findLists(lists: readonly ImportedList[], query: string, service: string | null): ImportedList[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  return lists.filter(list => (service === null || list.service === service)
    && (words.length === 0 || (name => words.every(word => name.includes(word)))(foldText(list.name ?? ""))));
}

export interface StripMonth { key: string; count: number; files: number }
export interface StripYear { year: string; count: number; months: StripMonth[] }
/** The years that have Likes, each with its twelve months, and the fullest month's count. */
export function likesStrip(months: ImportedLikes["months"]): { years: StripYear[]; most: number } {
  const known = new Map(months.map(([key, count, files]) => [key, { key, count, files }]));
  const years = [...new Set(months.map(([key]) => key.slice(0, 4)))].map(year => {
    const all = Array.from({ length: 12 }, (_, i) => {
      const key = `${year}-${String(i + 1).padStart(2, "0")}`;
      return known.get(key) ?? { key, count: 0, files: 0 };
    });
    return { year, months: all, count: all.reduce((sum, month) => sum + month.count, 0) };
  });
  return { years, most: Math.max(0, ...months.map(([, count]) => count)) };
}

export type FileFilter = "all" | "file" | "none";
export type ListRow = { head: string; count: number } | { entry: ImportedEntry; at: number };
/** The rows to draw, and how many each file filter would: the Likes under their months, a list in its own order. */
export function listRows(detail: Pick<ImportedListDetail, "kind" | "entries">, { when, query, filter }: { when: string | null; query: string; filter: FileFilter }):
  { rows: ListRow[]; counts: Record<FileFilter, number> } {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  const counts = { all: 0, file: 0, none: 0 };
  const rows: ListRow[] = [];
  let head: Extract<ListRow, { head: string }> | null = null;
  detail.entries.forEach((entry, at) => {
    if (!inWhen(entry.day, when)) return;
    if (words.length > 0) {
      const text = foldText(`${entry.artist ?? ""} ${entry.title ?? ""}`);
      if (!words.every(word => text.includes(word))) return;
    }
    const has = entry.track_id !== null ? "file" : "none";
    counts.all += 1;
    counts[has] += 1;
    if (filter !== "all" && filter !== has) return;
    if (detail.kind === "likes") {
      const month = entry.day?.slice(0, 7) ?? UNDATED;
      if (head?.head !== month) rows.push(head = { head: month, count: 0 });
      head.count += 1;
    }
    rows.push({ entry, at });
  });
  return { rows, counts };
}

let known: ImportedLists | null = null;
const readLists = async (signal: AbortSignal) => (known = await readWithTimeout(inner => api.importedLists(inner), signal));
/** The overview, read again each time its panel or view shows; the last answer stands meanwhile. */
export const useImportedLists = (enabled: boolean) => {
  const read = useVerifiedRead(readLists, { enabled });
  return { ...read, data: read.data ?? known };
};

let folds: ReadonlySet<string> | null = null;
/** The groups he opened in the tab, for the session; null: he has not touched one, so only the newest year is open. */
export const openFolds = () => folds;
export const keepFolds = (open: ReadonlySet<string>) => { folds = open; };
