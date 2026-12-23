/** The sets as «Μία οθόνη» knows them: one list for the column, for the word in the list's head and for what adds to the active set. */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { resolveActiveSet, type SetsState } from "../../lib/activeSet";
import { api } from "../../lib/api";
import { TRACKS_REMOVED } from "../../lib/libraryRemoval";
import { getPref, usePref } from "../../lib/prefs";
import { SET_CATALOG_CHANGED, SET_CHANGED } from "../../lib/setChanges";
import type { DJSet, SetSummary } from "../../lib/types";

export type Catalogue = { sets: SetSummary[]; state: SetsState };
export type ActiveSet = { id: number; title: string; count: number };

let now: Catalogue = { sets: [], state: "loading" };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const read = () => now;
function put(next: Catalogue): void { now = next; listeners.forEach(listener => listener()); }

/** Every read takes a number and only the newest one's answer counts, so one asked before «Νέο set» never takes the new set away. */
let turn = 0;
export function readSets(): void {
  const mine = ++turn;
  api.setSummaries().then(sets => { if (mine === turn) put({ sets, state: "ready" }); }, () => {
    if (mine !== turn) return;
    // A list that is there stays.
    if (now.state !== "ready") put({ ...now, state: "failed" });
    toast.error("Αποτυχία φόρτωσης sets");
  });
}

/** A set made or renamed here is there at once, then the list is read again. */
export function upsertSet(set: DJSet): void {
  put({ ...now, sets: now.sets.some(row => row.id === set.id) ? now.sets.map(row => (row.id === set.id ? { ...row, ...set } : row))
    : [{ created_at: "", track_count: 0, duration_seconds: 0, ...set }, ...now.sets] });
  readSets();
}

/** Something changed in the list of sets; the deleted ones leave it at once. */
export function setsChanged(deleted: readonly number[] = []): void {
  if (deleted.length) put({ ...now, sets: now.sets.filter(set => !deleted.includes(set.id)) });
  readSets();
}

export const useCatalogue = (): Catalogue => useSyncExternalStore(subscribe, read, read);

const QUIET_MS = 200;
/** Reads the list and keeps it: `OneSet` calls it once. A copy adds its tracks one by one, each with its own event. */
export function useCatalogueReader(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(readSets, QUIET_MS); };
    readSets();
    const events = [SET_CATALOG_CHANGED, SET_CHANGED, TRACKS_REMOVED];
    for (const event of events) window.addEventListener(event, soon);
    return () => { clearTimeout(timer); for (const event of events) window.removeEventListener(event, soon); };
  }, []);
}

const asActive = (set: SetSummary | null): ActiveSet | null => set && { id: set.id, title: set.title, count: set.track_count };
/** Both designs share which set is active; nothing here writes it by itself. */
export const activeSetNow = (): ActiveSet | null => asActive(resolveActiveSet(now.sets, getPref("setsLastId")));
export function useActiveSet(): ActiveSet | null {
  const { sets } = useCatalogue();
  const [stored] = usePref("setsLastId");
  const set = resolveActiveSet(sets, stored);
  return useMemo(() => asActive(set), [set]);
}

export function resetCatalogueForTests(): void { turn += 1; put({ sets: [], state: "loading" }); }
