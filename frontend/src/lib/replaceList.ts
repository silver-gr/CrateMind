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
  /** Present tracks the quality check has not measured yet (never, or not since their file changed), apart from the
   *  files listed as waiting. */
  unmeasured: number;
  /** Present tracks the quality check has measured: 0 means it never ran. */
  measured: number;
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
  /** The verdicts shown; empty shows every one. «Αντικαταστάθηκαν» never reads it: its rows are no longer suspect and
   *  the page shows no verdict chips there, so a choice made on another tab must not empty it. */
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
    && (filter.state === "replaced" || filter.verdicts.size === 0 || filter.verdicts.has(rowVerdict(row) as SuspectVerdict)));
}

/** The list after «Αγνόησε» (or its undo) changed these rows, as the backend would now send it: a listed file moves
 *  between «Για αντικατάσταση» and «Αγνοημένα» and the counts follow, so a click needs no new read of the whole list.
 *  Rows in another state (waiting, replaced) never move. */
export function withIgnored(list: ReplaceList, ids: readonly number[], ignored: boolean): ReplaceList {
  const changed = new Set(ids);
  const from: ReplaceState = ignored ? "replace" : "ignored";
  const to: ReplaceState = ignored ? "ignored" : "replace";
  const counts = { ...list.counts };
  const verdicts = { ...list.verdicts };
  const rows = list.rows.map(row => {
    if (!changed.has(row.id) || row.state !== from) return row;
    counts[from] -= 1;
    counts[to] += 1;
    const verdict = row.quality as SuspectVerdict;
    if (verdict in verdicts) verdicts[verdict] += ignored ? -1 : 1;
    return { ...row, state: to };
  });
  return { ...list, rows, counts, verdicts };
}

/** What a row is grouped by: the artist (lower case) or the folder. The backend's `group_key` and `groups` give the
 *  same keys and labels for the Markdown export (backend/tests/fixtures/twins/replace_rows.json). */
export function groupKey(row: Pick<ReplaceRow, "artist" | "folder">, by: ReplaceGroupBy): string {
  return by === "folder" ? row.folder : (row.artist ?? "").trim().toLowerCase();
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

// ---- «Πιθανά previews» (backend/app/services/preview_finder.py) ---------------------------------------------------

export type ReplaceKind = "quality" | "previews";
export const KIND_LABEL: Record<ReplaceKind, string> = { quality: "Ύποπτη ποιότητα", previews: "Πιθανά previews" };

/** Why a file looks like a cut of a longer track: the full version is in the collection, a source lists the same
 *  title longer, or its own name says so. */
export type PreviewKind = "library" | "source" | "word";

export interface PreviewRow {
  id: number;
  artist: string | null;
  title: string | null;
  folder: string;
  /** The file's own length, in seconds. */
  duration: number;
  kind: PreviewKind;
  /** The longer length, in seconds: the full version's (library) or the source's; null for `word`. */
  other_seconds: number | null;
  /** The source that lists it longer («spotify», «soundcloud», «youtube»); null otherwise. */
  service: string | null;
  /** The track that is the full version, when it is in the collection. */
  other_id: number | null;
  status: string | null;
  play_count: number;
  last_played_at: string | null;
  priority: 1 | 2 | 3;
  reasons: string[];
  search: string;
}

export interface PreviewList { rows: PreviewRow[]; stores: ReplaceStore[] }

const SERVICE_NAME: Record<string, string> = { spotify: "Spotify", soundcloud: "SoundCloud", youtube: "YouTube" };

/** Seconds as «7:26». */
export function lengthText(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** The reason in a few words, for the row's chip. */
export function previewReason(row: Pick<PreviewRow, "kind" | "other_seconds" | "service">): string {
  const longer = row.other_seconds == null ? "" : lengthText(row.other_seconds);
  if (row.kind === "library") return `Η πλήρης έκδοση είναι στη συλλογή · ${longer}`;
  if (row.kind === "source") return `${SERVICE_NAME[row.service ?? ""] ?? "Σε πηγή"}: ${longer}`;
  return "Λέει preview στο όνομα";
}

/** The reason as a sentence, for the chip's tooltip. */
export function previewReasonTitle(row: Pick<PreviewRow, "kind" | "other_seconds" | "service" | "duration">): string {
  const own = lengthText(row.duration);
  const longer = row.other_seconds == null ? "" : lengthText(row.other_seconds);
  if (row.kind === "library") {
    return `Το ίδιο κομμάτι υπάρχει στη συλλογή με διάρκεια ${longer}· αυτό το αρχείο έχει ${own}. Με «Αντικατάσταση αρχείου…» η δουλειά σου περνά στην πλήρη έκδοση.`;
  }
  if (row.kind === "source") {
    return `Στο ${SERVICE_NAME[row.service ?? ""] ?? "μια πηγή"} το ίδιο κομμάτι διαρκεί ${longer}· αυτό το αρχείο έχει ${own}.`;
  }
  return "Ο τίτλος ή το όνομα του αρχείου λέει preview, teaser, snippet ή clip.";
}

/** «3 πιθανά previews», for the view's count. */
export function previewCount(n: number): string {
  return n === 1 ? "1 πιθανό preview" : `${n.toLocaleString("el-GR")} πιθανά previews`;
}
