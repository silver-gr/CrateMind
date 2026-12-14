import { api } from "./api";
import { apiMessage } from "./facets";
import { clickSelect } from "./selection";
import { deleteSetAndCleanUp } from "./setActions";
import type { DJSet, SetSummary } from "./types";

export type SetSortKey = "date" | "duration";
export type SetSort = { key: SetSortKey; desc: boolean } | null;

export const SET_SORT_LABELS: Record<SetSortKey, string> = { date: "Ημερομηνία", duration: "Διάρκεια" };

export const DEFAULT_PICKER_SORT = { key: "date", desc: true } as const;

export function nextPickerSort(sort: SetSort, key: SetSortKey): NonNullable<SetSort> {
  return { key, desc: sort?.key === key ? !sort.desc : true };
}

export function nextSetSort(sort: SetSort, key: SetSortKey): SetSort {
  if (sort?.key !== key) return { key, desc: true };
  return sort.desc ? { key, desc: false } : null;
}

/** The date a set shows: its own date when it has one, else the day it was made. */
export function setShownDate(set: SetSummary): string {
  return set.date || set.created_at;
}

/** The sets whose name contains the filter, with the highest id first when all sort values tie. */
export function visibleSets(sets: SetSummary[], filter: string, sort: SetSort): SetSummary[] {
  const needle = filter.trim().toLocaleLowerCase("el");
  const shown = needle ? sets.filter(set => set.title.toLocaleLowerCase("el").includes(needle)) : [...sets];
  const compare = (a: SetSummary, b: SetSummary) =>
    !sort ? a.title.localeCompare(b.title, "el", { sensitivity: "base", numeric: true })
      : sort.key === "date" ? setShownDate(a).localeCompare(setShownDate(b))
        : a.duration_seconds - b.duration_seconds || a.track_count - b.track_count;
  return shown.sort((a, b) => (sort?.desc ? -1 : 1) * compare(a, b) || b.id - a.id);
}

/** «Επιλογή κενών»: the shown sets with no tracks. */
export function emptySetIds(sets: SetSummary[]): number[] {
  return sets.filter(set => set.track_count === 0).map(set => set.id);
}

export function selectSetRow(
  ids: readonly number[], selected: ReadonlySet<number>, anchor: number | null, id: number,
  keys: { shift: boolean; toggle: boolean }, activeId: number | null, canActivate: boolean,
) {
  // The active set supplies a range's fallback, but does not seed a toggle selection.
  const rangeStart = anchor !== null && ids.includes(anchor) ? anchor : activeId;
  const next = clickSelect(ids, selected, rangeStart, ids.indexOf(id), keys);
  return { selected: next.open && !canActivate ? new Set([id]) : next.selected, anchor: id, open: next.open && canActivate };
}

type SetRenameResult = { status: "cancelled" } | { status: "renamed"; set: DJSet } | { status: "failed"; message: string };

/** Escape supplies no draft. Enter and blur submit the field's current value. */
export async function submitSetRename(
  set: Pick<SetSummary, "id" | "title">, draft: string | null, rename = api.renameSet,
): Promise<SetRenameResult> {
  const title = draft?.trim();
  if (!title || title === set.title) return { status: "cancelled" };
  try {
    return { status: "renamed", set: await rename(set.id, title) };
  } catch (error) {
    return { status: "failed", message: apiMessage(error) };
  }
}

export function deleteSetsMessage(count: number): string {
  const what = count === 1 ? "Το set θα διαγραφεί μαζί με τις μεταβάσεις του" : `Τα ${count} sets θα διαγραφούν μαζί με τις μεταβάσεις τους`;
  return `${what}. Τα κομμάτια μένουν στη συλλογή.`;
}

export interface DeleteSetsResult {
  deleted: { id: number; title: string }[];
  failed: { id: number; title: string; message: string }[];
}

/**
 * Deletes the sets one at a time through the single delete (each keeps its own audit entry, a running
 * mix of it stops); a failure is noted and the rest continue.
 */
export async function deleteSetsOneByOne(
  sets: { id: number; title: string }[],
  remove: (id: number) => Promise<void> = deleteSetAndCleanUp,
): Promise<DeleteSetsResult> {
  const result: DeleteSetsResult = { deleted: [], failed: [] };
  for (const set of sets) {
    try {
      await remove(set.id);
      result.deleted.push(set);
    } catch (error) {
      result.failed.push({ ...set, message: apiMessage(error) });
    }
  }
  return result;
}

/** The toast after a bulk delete: how many went, and which ones did not. */
export function deleteSetsSummary(result: DeleteSetsResult): { ok: boolean; title: string; description?: string } {
  const gone = result.deleted.length === 1 ? "Διαγράφηκε 1 set" : `Διαγράφηκαν ${result.deleted.length} sets`;
  if (!result.failed.length) return { ok: true, title: gone };
  return {
    ok: false,
    title: result.deleted.length ? `${gone}· ${result.failed.length} δεν ${result.failed.length === 1 ? "διαγράφηκε" : "διαγράφηκαν"}` : "Δεν ήταν δυνατή η διαγραφή",
    description: result.failed.map(set => `«${set.title}»: ${set.message}`).join("\n"),
  };
}
