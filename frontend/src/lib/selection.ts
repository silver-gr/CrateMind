import type { BatchEditRequest, Facet, Profile } from "./types";

/**
 * A click on a row of the track table, as a file list takes it (the owner, 2026-12-04: no tick box; the highlight and
 * the standard click, Shift + click and Cmd + click). Pure: the rows' ids in table order, the selection, the anchor (the
 * row the last plain or Cmd click fell on) and the track open in the inspector go in.
 *
 * - A plain click drops the selection and opens the row (`open`): one highlighted row, as before.
 * - Cmd (Ctrl off the Mac) adds the row or takes it out. The first such click starts from the open track, so the row
 *   that was already highlighted stays in.
 * - Shift takes every row from the anchor (else the open track) to the clicked one, in place of the selection.
 *
 * The anchor is a track id, so a re-sort or reload keeps it on the same track; one that left the list counts for nothing.
 */
export function clickSelect(
  ids: readonly number[],
  selected: ReadonlySet<number>,
  anchor: number | null,
  index: number,
  keys: { shift: boolean; toggle: boolean },
  openId: number | null = null,
): { selected: Set<number>; anchor: number | null; open: boolean } {
  const id = ids[index];
  if (keys.shift) {
    const from = ids.indexOf(anchor ?? openId ?? id);
    if (from < 0) return { selected: new Set([id]), anchor: id, open: false };
    const [first, last] = from <= index ? [from, index] : [index, from];
    return { selected: new Set(ids.slice(first, last + 1)), anchor: ids[from], open: false };
  }
  if (keys.toggle) {
    const next = new Set(selected.size > 0 || openId === null || !ids.includes(openId) ? selected : [openId]);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return { selected: next, anchor: id, open: false };
  }
  return { selected: new Set(), anchor: id, open: true };
}

export type BatchScope = "selected" | "all";

/** One bulk request: the selected scope sends `track_ids`, the all scope sends `query`, never both. */
export function buildBatchRequest(args: {
  scope: BatchScope;
  selectedIds: ReadonlySet<number>;
  query: string;
  mode: "add" | "remove";
  tagIds: readonly number[];
  profile: Partial<Profile>;
  dryRun: boolean;
}): BatchEditRequest {
  const req: BatchEditRequest = args.scope === "selected"
    ? { track_ids: [...args.selectedIds].sort((a, b) => a - b) }
    : { query: args.query };
  if (args.tagIds.length) req[args.mode === "add" ? "add_tag_ids" : "remove_tag_ids"] = [...args.tagIds];
  if (Object.keys(args.profile).length) req.profile = { ...args.profile };
  req.dry_run = args.dryRun;
  return req;
}

/** The confirmation sentence built from the server's dry-run counts. */
export function confirmText({ matched, replaced }: { matched: number; replaced: number }): string {
  const n = (value: number) => value.toLocaleString("el-GR");
  const tracks = matched === 1 ? "Θα αλλάξει 1 κομμάτι." : `Θα αλλάξουν ${n(matched)} κομμάτια.`;
  if (!replaced) return tracks;
  const values = replaced === 1
    ? "Θα αντικατασταθεί 1 τιμή μονής επιλογής."
    : `Θα αντικατασταθούν ${n(replaced)} τιμές μονής επιλογής.`;
  return `${tracks} ${values}`;
}

/** Removing may take several values of one single-value vocabulary, so remove mode edits every vocabulary as multi. */
export function bulkFacets(facets: readonly Facet[], mode: "add" | "remove"): Facet[] {
  return mode === "remove" ? facets.map(facet => (facet.multi ? facet : { ...facet, multi: true })) : [...facets];
}

/** Back in add mode, a single-value vocabulary keeps only its first pending value (in vocabulary order). */
export function keepOnePerSingleFacet(pending: ReadonlySet<number>, facets: readonly Facet[]): Set<number> {
  const out = new Set(pending);
  for (const facet of facets) {
    if (facet.multi) continue;
    const chosen = facet.values.filter(value => out.has(value.id));
    for (const value of chosen.slice(1)) out.delete(value.id);
  }
  return out;
}

/** The pending values after a mode switch: only the switch to add prunes single-value vocabularies. */
export function switchMode(pending: ReadonlySet<number>, facets: readonly Facet[], next: "add" | "remove"): Set<number> {
  return next === "add" ? keepOnePerSingleFacet(pending, facets) : new Set(pending);
}

/** What the bulk edit will do, for the confirmation: «Προσθήκη:»/«Αφαίρεση:» with the values, then each axis. */
export function changeSummary(mode: "add" | "remove", values: readonly string[], axes: readonly (readonly [string, string | number])[]): string {
  const parts: string[] = [];
  if (values.length) parts.push(`${mode === "add" ? "Προσθήκη" : "Αφαίρεση"}: ${values.join(", ")}.`);
  for (const [label, value] of axes) parts.push(`${label}: ${value}.`);
  return parts.join(" ");
}

/** The ids of `ids` that are still rows of `rows`: a selection put back after a reload (the bulk edit's «Αναίρεση»)
 *  never holds a track the list no longer shows. */
export function stillShown(ids: readonly number[], rows: readonly { id: number }[]): Set<number> {
  const shown = new Set(rows.map(row => row.id));
  return new Set(ids.filter(id => shown.has(id)));
}

/** The previewed request with only `dry_run` changed, so the confirmed write is exactly what was counted. */
export function withDryRun(req: BatchEditRequest, dryRun: boolean): BatchEditRequest {
  return { ...req, dry_run: dryRun };
}
