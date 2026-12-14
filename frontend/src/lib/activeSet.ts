// The one active set (the owner, 2026-12-10): the set open last in «Χτίσιμο set», `Prefs.setsLastId`, while it exists;
// else the newest set (highest id, Set Builder's own fallback); none without sets. The Library split, the controller's
// set pad and the palette all read it from here, so a change in either page is what the other shows.
import { api } from "./api";
import { getPref } from "./prefs";

export type ActiveSet = { id: number; title: string };

export type SetsState = "loading" | "ready" | "failed";

/** What the set select says with no set to show, by the state of the list. */
export function setsPlaceholder(state: SetsState): string {
  return state === "loading" ? "Φόρτωση…" : state === "failed" ? "Τα sets δεν φορτώθηκαν" : "Χωρίς sets";
}

/** The set whose id is `stored`; else the newest (highest id); else null when there are no sets. */
export function resolveActiveSet<T extends { id: number }>(sets: readonly T[], stored: number | null): T | null {
  if (sets.length === 0) return null;
  return sets.find(set => set.id === stored) ?? sets.reduce((a, b) => (b.id > a.id ? b : a));
}

/** Fresh: `api.listSets()`, resolved with `getPref("setsLastId")`. Rejects when the list cannot be read. */
export async function readActiveSet(): Promise<ActiveSet | null> {
  const set = resolveActiveSet(await api.listSets(), getPref("setsLastId"));
  return set ? { id: set.id, title: set.title } : null;
}
