/**
 * Is the library itself empty? A page that has nothing to show asks here before it words its empty state, so «no
 * music yet» is told apart from «the filter matched nothing». Nothing is read until a page with no rows asks, so a
 * library with tracks never pays for it on a page that has rows.
 */
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api";
import { ANALYSIS_FINISHED } from "./bpmUpdates";
import { isDesktopRuntime } from "./desktopRuntime";
import type { Job } from "./types";

export interface LibraryState {
  /** Music folders the library knows: on desktop every folder of the app's own config (a switched-off or unplugged one
   *  included), in the web runner the folders of the environment. */
  configured: number;
  /** Folders the backend can read right now (in Settings: every folder but those «Δεν βρέθηκε»). */
  connected: number;
  /** Tracks in the library, missing ones included. */
  tracks: number;
  /** The scan or analysis that is waiting or running now, read only while there is a folder and no track. */
  job: Job | null;
}

/** "empty": no folder and no track. "unplugged": folders, none readable, no track. "unscanned": a readable folder
 *  and no track. "ready": the library has tracks (then an empty page is the page's own matter). */
export type LibraryKind = "empty" | "unplugged" | "unscanned" | "ready";

export function libraryKind(state: Pick<LibraryState, "configured" | "connected" | "tracks">): LibraryKind {
  if (state.tracks > 0) return "ready";
  if (state.connected > 0) return "unscanned";
  return state.configured > 0 ? "unplugged" : "empty";
}

export const jobActive = (job: Pick<Job, "status"> | null | undefined): boolean =>
  job?.status === "pending" || job?.status === "running";

/** The three reads, as one answer. Any failed read fails the whole answer: a count that could not be read is not 0. */
export async function readLibraryState(desktop = isDesktopRuntime()): Promise<LibraryState> {
  const [settings, config, count] = await Promise.all([
    api.settings(), desktop ? api.desktopConfig() : null, api.trackCount(""),
  ]);
  const roots = settings.library_roots;
  if (!Array.isArray(roots) || !Number.isFinite(count.count)) throw new Error("Μη έγκυρη απάντηση για τη συλλογή.");
  const connected = roots.length;
  const configured = config ? config.library_roots.length : connected;
  const job = count.count === 0 && connected > 0 ? await api.scanStatus() : null;
  return { configured, connected, tracks: count.count, job: jobActive(job) ? job : null };
}

/** undefined: not read yet. null: the read failed (then nobody claims the library is empty). */
let cached: LibraryState | null | undefined;
let inFlight: Promise<LibraryState | null> | null = null;
let generation = 0;
const listeners = new Set<() => void>();

export const peekLibraryState = (): LibraryState | null | undefined => cached;

function publish(next: LibraryState | null | undefined): void {
  cached = next;
  listeners.forEach(listener => listener());
}

/** Read again and tell every page that asked. One read at a time; a second caller takes the same answer. */
export function refreshLibraryState(read: () => Promise<LibraryState> = readLibraryState): Promise<LibraryState | null> {
  if (inFlight) return inFlight;
  const started = generation;
  const request: Promise<LibraryState | null> = read().then(value => value, () => null).then(value => {
    if (inFlight === request) inFlight = null;
    // An answer from before forgetLibraryState() is dropped: it may describe the library before the write.
    if (started === generation) publish(value);
    return value;
  });
  inFlight = request;
  return request;
}

/** Something changed the library (a scan started or ended): the next page that asks reads again. A page that is
 *  showing the state keeps the last answer until the new one arrives, so its empty text never blinks. */
export function forgetLibraryState(): void {
  generation += 1;
  inFlight = null;
  if (listeners.size > 0) void refreshLibraryState();
  else cached = undefined;
}

if (typeof window !== "undefined") window.addEventListener(ANALYSIS_FINISHED, forgetLibraryState);

export function subscribeLibraryState(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * The library's state for a page that is empty. A library that has tracks is remembered for the app's run; any other
 * answer is read again each time a page mounts with it (the last answer shows meanwhile, so nothing flickers).
 */
export function useLibraryState(): LibraryState | null | undefined {
  const state = useSyncExternalStore(subscribeLibraryState, peekLibraryState, peekLibraryState);
  useEffect(() => {
    const known = peekLibraryState();
    if (!known || libraryKind(known) !== "ready") void refreshLibraryState();
  }, []);
  return state;
}
