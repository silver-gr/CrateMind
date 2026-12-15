// Track structures as the Library list and the decks read them: fetched once per track, kept until an analysis finishes.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { api } from "./api";
import { ANALYSIS_FINISHED } from "./bpmUpdates";
import type { StructureSummary, TrackStructure } from "./trackStructure";

/** The batch route takes at most this many ids. */
const BATCH = 300;
export const STRUCTURE_LABELS_CHANGED = "cratemind:structure-labels-changed";
const summaries = new Map<number, StructureSummary | null>();   // null: asked, the track has none
const structures = new Map<number, TrackStructure | null>();
const queued = new Set<number>();
const inFlight = new Map<number, symbol>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function notify() { listeners.forEach(listener => listener()); }

async function readSummaries(ids: number[], keepOnMiss = false): Promise<void> {
  const request = Symbol();
  ids.forEach(id => inFlight.set(id, request));
  const found = await api.getTrackStructures(ids).catch((): Record<string, StructureSummary> => ({}));
  ids.forEach(id => {
    if (inFlight.get(id) !== request) return;
    inFlight.delete(id);
    const summary = found[id] ?? null;
    if (summary || !keepOnMiss || !summaries.has(id)) summaries.set(id, summary);   // a failed refresh keeps a known value
  });
  notify();
}

function flush(): void {
  const ids = [...queued].slice(0, BATCH);
  ids.forEach(id => queued.delete(id));
  timer = queued.size ? setTimeout(flush, 0) : null;
  // A failed ordinary read counts as "none" until the next analysis or reload.
  if (ids.length) void readSummaries(ids);
}

/** Ask for the sections of `ids`; tracks already known, queued or on their way are skipped. */
export function requestStructureSummaries(ids: readonly number[]): void {
  for (const id of ids) if (!summaries.has(id) && !inFlight.has(id)) queued.add(id);
  if (queued.size && timer == null) timer = setTimeout(flush, 60);   // one request for a burst of rows (a scroll, a new page)
}

/**
 * One row's sections (the Library's «Κυματομορφή» cell): undefined while loading, null when the track has none. Only
 * this track's entry is read, so a batch for other rows does not re-render the cell; it asks while the entry is unknown
 * (the store's 60 ms batch joins the rows of one scroll into one request).
 */
export function useStructureSummary(trackId: number): StructureSummary | null | undefined {
  const own = () => summaries.get(trackId);
  const value = useSyncExternalStore(subscribe, own, own);
  useEffect(() => { if (value === undefined) requestStructureSummaries([trackId]); }, [value, trackId]);
  return value;
}

/** Ask for a track's full structure, unless it is known or on its way. */
function fetchStructure(trackId: number): void {
  if (structures.has(trackId) || inFlight.has(-trackId)) return;
  void readStructure(trackId);
}

async function readStructure(trackId: number, keepOnMiss = false): Promise<void> {
  const key = -trackId;                                          // negative ids: full structures, apart from the summaries
  const request = Symbol();
  inFlight.set(key, request);
  const structure = await api.getTrackStructure(trackId).catch(() => null);
  if (inFlight.get(key) !== request) return;
  inFlight.delete(key);
  if (structure || !keepOnMiss || !structures.has(trackId)) structures.set(trackId, structure);
  notify();
}

/** A track's full structure (sections, anchors, phrase lines): undefined while loading, null when it has none (or the read failed). */
export function useTrackStructureState(trackId: number | null): TrackStructure | null | undefined {
  // This track's entry only, so another track's fetch (or a summary batch) does not re-render the decks. Undefined
  // (not asked) and null (none) stay apart, so a cleared "none" re-renders and the effect asks again.
  const own = () => (trackId == null ? null : structures.get(trackId));
  const value = useSyncExternalStore(subscribe, own, own);
  useEffect(() => { if (trackId != null) fetchStructure(trackId); });
  return value;
}

/** The same for the decks: null while loading too. */
export function useTrackStructure(trackId: number | null): TrackStructure | null {
  return useTrackStructureState(trackId) ?? null;
}

/** What a deck shows of a track's structure: `value` as the store gives it, except that while the store asks again for the
 *  same id (an analysis ended: every structure is forgotten) the last defined value stays. A different id never shows the old one. */
export type KeptStructure = { trackId: number; value: TrackStructure | null } | null;
export function keptStructure(kept: KeptStructure, trackId: number | null, value: TrackStructure | null | undefined): { kept: KeptStructure; value: TrackStructure | null | undefined } {
  if (trackId == null) return { kept: null, value };
  if (value !== undefined) return { kept: { trackId, value }, value };
  const same = kept?.trackId === trackId ? kept : null;
  return { kept: same, value: same ? same.value : undefined };
}

/** The decks' structure: as `useTrackStructureState`, but the track's last structure stays while an analysis's new answer is on its way. */
export function useDeckStructure(trackId: number | null): TrackStructure | null | undefined {
  const value = useTrackStructureState(trackId);
  const kept = useRef<KeptStructure>(null);
  const next = keptStructure(kept.current, trackId, value);
  kept.current = next.kept;
  return next.value;
}

/** The same, outside React: undefined while loading (an unknown track is asked for), null when it has none. */
export function peekTrackStructure(trackId: number): TrackStructure | null | undefined {
  fetchStructure(trackId);
  return structures.get(trackId);
}

/** A verdict, model or preference can rename parts. Keep the cached geometry usable while the new labels load. */
export function refreshStructures(ids?: readonly number[]): void {
  const summaryIds = new Set(ids ?? summaries.keys());
  const structureIds = new Set(ids ?? structures.keys());
  if (!ids) {
    for (const id of inFlight.keys()) {
      if (id < 0) structureIds.add(-id);
      else summaryIds.add(id);
    }
  }
  const batches = [...summaryIds];
  for (const id of batches) queued.delete(id);
  for (let i = 0; i < batches.length; i += BATCH) void readSummaries(batches.slice(i, i + BATCH), true);
  for (const id of structureIds) void readStructure(id, true);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(STRUCTURE_LABELS_CHANGED));
}

/** An analysis measures structures: forget what is cached, so rows and decks on screen ask again. */
export function clearStructureCache(): void {
  // A read started before analysis completed may still return the old version. Replace such
  // requests explicitly: a subscriber already waiting on undefined sees no snapshot change.
  const pending = [...inFlight.keys()];
  inFlight.clear();
  summaries.clear();
  structures.clear();
  requestStructureSummaries(pending.filter(id => id > 0));
  for (const id of pending) if (id < 0) fetchStructure(-id);
  notify();
}
if (typeof window !== "undefined") window.addEventListener(ANALYSIS_FINISHED, clearStructureCache);
/** Tracks left the library: their ids can be given to other files, so what is known under them goes. */
export function forgetStructures(trackIds: readonly number[]): void {
  for (const id of trackIds) { summaries.delete(id); structures.delete(id); queued.delete(id); inFlight.delete(id); inFlight.delete(-id); }
  notify();
}
