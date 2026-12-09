// The Library's mini waveforms («Κυματομορφή»): asked for the rows on screen only, in one request per burst of rows,
// and kept per track id while the app runs. Nothing here runs while the column is hidden (the hook is not enabled).
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api";
import { ANALYSIS_FINISHED } from "./bpmUpdates";
import { decodeStrip, type WaveStrip } from "./waveStrip";

/** The batch route takes at most this many ids (`MAX_IDS` in waveform_strip.py). */
export const STRIP_BATCH = 300;
const strips = new Map<number, WaveStrip | null>();   // null: asked, the track has no stored waveform
const queued = new Set<number>();
/** The ids of the request on its way, each with the generation it was asked under. */
const inFlight = new Map<number, number>();
/** Shown cells per id: an id no cell shows any more leaves the queue, and an answer that came too late is asked for
 * again only while a cell still shows it. */
const wanted = new Map<number, number>();
/** Bumped for an id whose answer on its way must not be kept (a removal, a scan's end, a newly stored waveform). */
const generation = new Map<number, number>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let sending = false;   // one request at a time: a fast scroll queues ids, it never piles up requests

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function notify() { listeners.forEach(listener => listener()); }
const generationOf = (id: number) => generation.get(id) ?? 0;
function invalidate(id: number) { if (inFlight.has(id)) generation.set(id, generationOf(id) + 1); }

function schedule(delay: number) {
  if (timer == null && !sending && queued.size) timer = setTimeout(flush, delay);
}
function stopIfIdle() {
  if (timer != null && !queued.size) { clearTimeout(timer); timer = null; }
}

async function flush() {
  timer = null;
  const ids = [...queued].slice(0, STRIP_BATCH);
  if (!ids.length) return;
  ids.forEach(id => { queued.delete(id); inFlight.set(id, generationOf(id)); });
  sending = true;
  // A failed request counts as "none" until the next analysis or reload, so a broken route is not asked on every scroll.
  const found = await api.getWaveformStrips(ids).catch((): Record<string, null> => ({}));
  sending = false;
  for (const id of ids) {
    const askedAt = inFlight.get(id);
    inFlight.delete(id);
    if (askedAt === generationOf(id)) strips.set(id, decodeStrip(found[id]));
    else if (wanted.has(id) && !strips.has(id)) queued.add(id);   // a stale answer: a shown cell asks again
  }
  notify();
  schedule(0);
}

/** Ask for the strips of `ids`; tracks already known, queued or on their way are skipped. */
export function requestWaveStrips(ids: readonly number[]): void {
  for (const id of ids) if (!strips.has(id) && !inFlight.has(id)) queued.add(id);
  schedule(60);
}

/** One track's strip: undefined while not known yet, null when it has none. A cell asks for its own track (the store sends
 * one request per burst of rows) and re-renders only when its own entry changes, never the whole list; the cells exist
 * only while the column is shown, so nothing is asked for while it is hidden. */
export function useWaveStrip(trackId: number): WaveStrip | null | undefined {
  const own = () => strips.get(trackId);
  const strip = useSyncExternalStore(subscribe, own, own);
  useEffect(() => showWaveStripCell(trackId), [trackId]);
  useEffect(() => { if (strip === undefined) requestWaveStrips([trackId]); }, [strip, trackId]);
  return strip;
}

/** A deck just received the track's detail waveform, so the backend now has a stored one: a row that knew "none" asks
 * again, and an answer on its way (made before the waveform was stored) is not kept. */
export function noteDetailWaveform(trackId: number): void {
  invalidate(trackId);
  if (strips.get(trackId) === null) { strips.delete(trackId); notify(); }
}

/** A scan or an analysis ended (files may have changed): forget every strip, so the rows on screen ask again. */
export function clearWaveStrips(): void {
  for (const id of inFlight.keys()) invalidate(id);
  strips.clear(); queued.clear(); stopIfIdle(); notify();
}
if (typeof window !== "undefined") window.addEventListener(ANALYSIS_FINISHED, clearWaveStrips);

/** Tracks left the library: their ids can be given to other files, so what is known under them goes. */
export function forgetWaveStrips(trackIds: readonly number[]): void {
  for (const id of trackIds) { invalidate(id); strips.delete(id); queued.delete(id); }
  stopIfIdle();
  notify();
}

/** A cell for `trackId` is shown (what `useWaveStrip` does on mount); returns what its unmount does. */
export function showWaveStripCell(trackId: number): () => void {
  wanted.set(trackId, (wanted.get(trackId) ?? 0) + 1);
  return () => {
    const left = (wanted.get(trackId) ?? 1) - 1;
    if (left > 0) { wanted.set(trackId, left); return; }
    wanted.delete(trackId);
    queued.delete(trackId);   // scrolled away before it was asked for
    stopIfIdle();
  };
}
