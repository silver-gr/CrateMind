/**
 * «Λίστα αντικατάστασης»: the files worth replacing with a better copy (backend/app/services/replace_list.py builds
 * the rows, their priority and reasons). Pure: the filters, the grouping and the stores' addresses the page opens on
 * a click. The app itself sends no request to a store.
 */
import { QUALITY_LABEL, type QualityVerdict } from "./fileQuality";

export type ReplaceState = "replace" | "pending" | "ignored" | "replaced";
export type SuspectVerdict = "damaged" | "transcode" | "clipped" | "low";
export type ReplaceGroupBy = "artist" | "folder";
export type ReplaceUsage = "all" | "high";

export interface ReplaceRow {
  id: number;
  artist: string | null;
  title: string | null;
  folder: string;
  state: ReplaceState;
  quality: string | null;
  /** The verdict the file had before its bytes last changed. */
  previous: string | null;
  cutoff_hz: number | null;
  kbps: number | null;
  clips: number | null;
  errors: number | null;
  codec: string | null;
  extension: string | null;
  bitrate: number | null;
  sample_rate: number | null;
  status: string | null;
  play_count: number;
  last_played_at: string | null;
  /** 1 high, 2 mid, 3 low. */
  priority: 1 | 2 | 3;
  /** Why, in Greek, written by the backend: «banger», «παίχτηκε πριν 3 μέρες», «7 plays». */
  reasons: string[];
  /** The words a store search gets: «artist title». */
  search: string;
}

export interface ReplaceStore { store: string; name: string; base: string }

export interface ReplaceList {
  rows: ReplaceRow[];
  counts: Record<ReplaceState, number>;
  verdicts: Record<SuspectVerdict, number>;
  /** Present tracks the quality check has not measured yet. */
  unmeasured: number;
  stores: ReplaceStore[];
}

export const SUSPECT_VERDICTS: readonly SuspectVerdict[] = ["transcode", "damaged", "clipped", "low"];

export const PRIORITY_LABEL: Record<1 | 2 | 3, string> = { 1: "Υψηλή", 2: "Μεσαία", 3: "Χαμηλή" };

export const STATE_LABEL: Record<ReplaceState, string> = {
  replace: "Για αντικατάσταση",
  pending: "Περιμένουν μέτρηση",
  ignored: "Αγνοημένα",
  replaced: "Αντικαταστάθηκαν",
};

/** A store's search address for the words: percent-encoded UTF-8, exactly as Python's `quote(words, safe="")`
 *  (encodeURIComponent leaves !'()* as they are; the backend's export encodes them), so the page and the exports
 *  give the same address (backend/tests/fixtures/twins/store_links.json). */
export function storeUrl(base: string, words: string): string {
  const encoded = encodeURIComponent(words.trim()).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return base + encoded;
}

export function storeLinks(stores: readonly ReplaceStore[], words: string): { store: string; name: string; url: string }[] {
  if (!words.trim()) return [];
  return stores.map(store => ({ store: store.store, name: store.name, url: storeUrl(store.base, words) }));
}

export interface ReplaceFilter {
  state: ReplaceState;
  /** The verdicts shown; empty shows every one. Only the list «Για αντικατάσταση» and «Αγνοημένα» read it. */
  verdicts: ReadonlySet<SuspectVerdict>;
  usage: ReplaceUsage;
}

/** The verdict a row is filtered and labelled by: its own, or, while it waits for a measurement, the one it had. */
export function rowVerdict(row: Pick<ReplaceRow, "quality" | "previous" | "state">): string | null {
  return row.state === "pending" ? row.previous : row.quality;
}

export function visibleRows(rows: readonly ReplaceRow[], filter: ReplaceFilter): ReplaceRow[] {
  return rows.filter(row => row.state === filter.state
    && (filter.usage === "all" || row.priority === 1)
    && (filter.verdicts.size === 0 || filter.verdicts.has(rowVerdict(row) as SuspectVerdict)));
}

/** What a row is grouped by: the artist (case folded, as the backend's `group_key`) or the folder. */
export function groupKey(row: Pick<ReplaceRow, "artist" | "folder">, by: ReplaceGroupBy): string {
  return by === "folder" ? row.folder : (row.artist ?? "").trim().toLocaleLowerCase("el");
}

export interface ReplaceGroup { key: string; label: string; rows: ReplaceRow[]; high: number }

/** Rows grouped by artist or folder, each group where its first row stands; the rows keep their (priority) order. */
export function groupRows(rows: readonly ReplaceRow[], by: ReplaceGroupBy): ReplaceGroup[] {
  const groups = new Map<string, ReplaceGroup>();
  for (const row of rows) {
    const key = groupKey(row, by);
    let group = groups.get(key);
    if (!group) {
      group = { key, label: by === "folder" ? row.folder : row.artist?.trim() || "Άγνωστος καλλιτέχνης", rows: [], high: 0 };
      groups.set(key, group);
    }
    group.rows.push(row);
    if (row.priority === 1) group.high += 1;
  }
  return [...groups.values()];
}

/** The groups shown before «Περισσότερα»: whole groups, until at least `rows` rows are on screen. */
export function firstGroups(groups: readonly ReplaceGroup[], rows: number): ReplaceGroup[] {
  const out: ReplaceGroup[] = [];
  let count = 0;
  for (const group of groups) {
    if (count >= rows) break;
    out.push(group);
    count += group.rows.length;
  }
  return out;
}

/** The row's verdict in words: «Ύποπτο transcode»; a waiting row says what it was. */
export function verdictText(row: Pick<ReplaceRow, "quality" | "previous" | "state">): string {
  const verdict = rowVerdict(row);
  const label = verdict && verdict in QUALITY_LABEL ? QUALITY_LABEL[verdict as QualityVerdict] : verdict ?? "";
  if (row.state === "pending") return `Περιμένει νέα μέτρηση · ήταν ${label}`;
  if (row.state === "replaced") return `Αντικαταστάθηκε · τώρα ${label}`;
  return label;
}

/** One line under the count: what the list holds and what is still to measure. */
export function listSummary(list: Pick<ReplaceList, "counts" | "unmeasured">): string {
  const parts = [`${list.counts.replace.toLocaleString("el-GR")} για αντικατάσταση`];
  if (list.counts.pending) parts.push(`${list.counts.pending.toLocaleString("el-GR")} περιμένουν νέα μέτρηση`);
  if (list.counts.ignored) parts.push(`${list.counts.ignored.toLocaleString("el-GR")} αγνοημένα`);
  if (list.counts.replaced) parts.push(`${list.counts.replaced.toLocaleString("el-GR")} αντικαταστάθηκαν`);
  if (list.unmeasured) parts.push(`${list.unmeasured.toLocaleString("el-GR")} δεν έχουν μετρηθεί ακόμη`);
  return parts.join(" · ");
}

/** «Καλύτερη ποιότητα» in the Duplicates view: why this copy is the best one, or null when it is not one of them
 *  (`best` is the backend's `best_quality`, given only when every copy is measured and the verdicts differ). */
export function bestCopyNote(copies: readonly { track_id: number; quality?: string | null }[], best: readonly number[] | undefined,
  trackId: number): string | null {
  if (!best?.includes(trackId)) return null;
  const label = (verdict?: string | null) => (verdict && verdict in QUALITY_LABEL ? QUALITY_LABEL[verdict as QualityVerdict] : "—");
  const mine = copies.find(copy => copy.track_id === trackId);
  const others = [...new Set(copies.filter(copy => !best.includes(copy.track_id)).map(copy => label(copy.quality)))];
  return `Καλύτερη ποιότητα: ${label(mine?.quality)}${others.length ? `, τα άλλα αντίγραφα ${others.join(", ")}` : ""}`;
}
