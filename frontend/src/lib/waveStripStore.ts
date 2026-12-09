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
const inFlight = new Set<number>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function notify() { listeners.forEach(listener => listener()); }

async function flush() {
  const ids = [...queued].slice(0, STRIP_BATCH);
  ids.forEach(id => { queued.delete(id); inFlight.add(id); });
  timer = queued.size ? setTimeout(flush, 0) : null;
  // A failed request counts as "none" until the next analysis or reload, so a broken route is not asked on every scroll.
  const found = await api.getWaveformStrips(ids).catch((): Record<string, null> => ({}));
  ids.forEach(id => { inFlight.delete(id); strips.set(id, decodeStrip(found[id])); });
  notify();
}

/** Ask for the strips of `ids`; tracks already known, queued or on their way are skipped. */
export function requestWaveStrips(ids: readonly number[]): void {
  for (const id of ids) if (!strips.has(id) && !inFlight.has(id)) queued.add(id);
  if (queued.size && timer == null) timer = setTimeout(flush, 60);
}

/** One track's strip: undefined while not known yet, null when it has none. A cell asks for its own track (the store sends
 * one request per burst of rows) and re-renders only when its own entry changes, never the whole list; the cells exist
 * only while the column is shown, so nothing is asked for while it is hidden. */
export function useWaveStrip(trackId: number): WaveStrip | null | undefined {
  const own = () => strips.get(trackId);
  const strip = useSyncExternalStore(subscribe, own, own);
  useEffect(() => { if (strip === undefined) requestWaveStrips([trackId]); }, [strip, trackId]);
  return strip;
}

/** A deck just received the track's detail waveform, so the backend now has a stored one: a row that knew "none" asks again. */
export function noteDetailWaveform(trackId: number): void {
  if (strips.get(trackId) === null) { strips.delete(trackId); notify(); }
}

/** A scan or an analysis ended (files may have changed): forget every strip, so the rows on screen ask again. */
export function clearWaveStrips(): void { strips.clear(); queued.clear(); notify(); }
if (typeof window !== "undefined") window.addEventListener(ANALYSIS_FINISHED, clearWaveStrips);

/** Tracks left the library: their ids can be given to other files, so what is known under them goes. */
export function forgetWaveStrips(trackIds: readonly number[]): void {
  for (const id of trackIds) { strips.delete(id); queued.delete(id); }
  notify();
}
