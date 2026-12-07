/**
 * The first-run step («Πρόσθεσε τη μουσική σου», components/FirstRun.tsx): its stored stage and whether it shows.
 *
 * Adding a music folder restarts the desktop app's backend: the folders are fixed in the backend's environment when
 * its process starts (desktop_runtime/config.py configure_environment), so `PATCH /api/desktop/config` asks the shell
 * to start a new one (server.py → `restart_for_config`, native/src-tauri/src/lib.rs). The new backend has a new port
 * and session secret, so the page is loaded again from a new origin and nothing in the page's memory survives. The
 * per-device preferences do (a file beside the library, read before the first render), so the stage lives there:
 * "scan" before the restart means «start the scan after it, with no other click».
 *
 * An install that never had the key (every library from before this step) never opens it and reads nothing extra at
 * launch: only the first-launch question writes "ask".
 */
import { useSyncExternalStore } from "react";
import { analysisProgress } from "./analysisRun";
import { api } from "./api";
import { followAnalysisJob } from "./bpmUpdates";
import { translateJobError, translateJobMessage } from "./labels";
import { preferenceStorage } from "./preferenceStorage";
import { getPref, setPref } from "./prefs";
import { forgetLibraryState, libraryKind, type LibraryState } from "./libraryState";
import { activeRootRanges, activeTempoRange, isDjRangeKey, validRootRanges, type DjRangeKey } from "./tempoRanges";
import type { Job } from "./types";

export const FIRST_RUN_KEY = "cratemind:first-run";

/** "ask": show the step at launch while the library is empty. "scan": start a scan as soon as the page is up (set
 *  just before the restart, or by «Σάρωση τώρα»). "closed": «Αργότερα», or the scan was started. */
export type FirstRunStage = "ask" | "scan" | "closed";
export interface FirstRunRecord {
  stage: FirstRunStage;
  /** The BPM range chosen for the folders of this first run (DJ profile), applied to them after the restart. */
  range?: DjRangeKey;
}

/** The range the step proposes: «Μικτό 4/4» reads house, techno, trance and drum & bass at their own tempo, where
 *  the psytrance range (the app's default) doubles a 124 BPM track to 248. */
export const FIRST_RUN_RANGE: DjRangeKey = "mixed";

const STAGES: readonly FirstRunStage[] = ["ask", "scan", "closed"];

/** A stored value read whole; anything this build does not know is no record. */
export function parseFirstRun(raw: string | null): FirstRunRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<FirstRunRecord> | null;
    if (!value || typeof value !== "object" || !STAGES.includes(value.stage as FirstRunStage)) return null;
    return isDjRangeKey(value.range) ? { stage: value.stage as FirstRunStage, range: value.range } : { stage: value.stage as FirstRunStage };
  } catch {
    return null;
  }
}

/** Does the step show by itself when the app starts? */
export function opensAtLaunch(record: FirstRunRecord | null): boolean {
  return record?.stage === "ask" || record?.stage === "scan";
}

export type FirstRunView =
  /** The library's state is being read. */
  | "loading"
  /** It could not be read: say so, never guess. */
  | "failed"
  /** Desktop, no folder and no track: choose the folder and the BPM range. */
  | "choose"
  /** Web runner, no folder and no track: the folders come from the environment, so only a hint. */
  | "web"
  /** Folders exist but none can be read (a drive that is not plugged in). */
  | "unplugged"
  /** The scan: starting, running, or ready to start. */
  | "scan"
  /** The library has tracks and no scan belongs to this step: nothing to show. */
  | "none";

/** What the step shows. `scan`: the stage asked for a scan when the step opened, or this page is following one, so
 *  the scan's panel stays up whatever the library holds by now. */
export function firstRunView(scan: boolean, library: LibraryState | null | undefined, desktop: boolean): FirstRunView {
  if (scan) return "scan";
  if (library === undefined) return "loading";
  if (library === null) return "failed";
  switch (libraryKind(library)) {
    case "empty": return desktop ? "choose" : "web";
    case "unplugged": return "unplugged";
    case "unscanned": return "scan";
    case "ready": return "none";
  }
}

let record: FirstRunRecord | null | undefined;
let open = false;
const listeners = new Set<() => void>();

function load(): void {
  if (record !== undefined) return;
  try { record = parseFirstRun(preferenceStorage.getItem(FIRST_RUN_KEY)); } catch { record = null; }
  open = opensAtLaunch(record);
}
function emit(): void { listeners.forEach(listener => listener()); }
function store(next: FirstRunRecord): void {
  record = next;
  try { preferenceStorage.setItem(FIRST_RUN_KEY, JSON.stringify(next)); } catch { /* private mode: the step still works for this visit */ }
}

export function firstRunRecord(): FirstRunRecord | null { load(); return record ?? null; }
export function firstRunOpen(): boolean { load(); return open; }

/** The first-launch question was answered: the step follows it. */
export function beginFirstRun(): void {
  load();
  store({ stage: "ask" });
  open = true;
  emit();
}

/** Open the step from an empty page. With `scan`, it starts a scan as soon as it shows («Σάρωση τώρα»). The range of
 *  a first start that failed is kept, so the scan never falls back to the app's default range. */
export function openFirstRun(scan = false): void {
  load();
  if (scan) store(record?.range ? { stage: "scan", range: record.range } : { stage: "scan" });
  open = true;
  emit();
}

/** The folder is chosen: remember to scan after the restart. Await preferenceStorage.flush() before the restart. */
export function armFirstRunScan(range?: DjRangeKey): void {
  load();
  store(range ? { stage: "scan", range } : { stage: "scan" });
  emit();
}

/** Back to the question (the folder could not be saved). */
export function disarmFirstRunScan(): void {
  load();
  store({ stage: "ask" });
  emit();
}

/**
 * Save the first run's folders. The save restarts the app, so the scan is asked for first and that request is on
 * disk (the awaited flush) before the PATCH; `stop` silences the decks before the restart. A flush or a save that
 * fails goes back to the question and throws, so nothing is armed for a restart that will not come.
 */
export async function saveFirstFolders(
  roots: Parameters<typeof api.patchDesktopConfig>[0], range: DjRangeKey | undefined, stop: () => void,
): Promise<void> {
  armFirstRunScan(range);
  try {
    await preferenceStorage.flush();
    stop();
    await api.patchDesktopConfig(roots);
  } catch (reason) {
    disarmFirstRunScan();
    throw reason;
  }
}

/** The step never opens by itself again. `started`: the backend took the scan and the range is written, so nothing
 *  is left to carry. Otherwise («Αργότερα», also after a start that failed) a chosen range stays for «Σάρωση τώρα». */
export function settleFirstRun(started = false): void {
  load();
  const range = started ? undefined : record?.range;
  if (record?.stage !== "closed" || (started && record.range)) store(range ? { stage: "closed", range } : { stage: "closed" });
  emit();
}

/** Leave the step. `forGood` («Αργότερα») also stops it from opening at the next launch; the empty pages still link to it. */
export function closeFirstRun(forGood = false): void {
  load();
  if (forGood) settleFirstRun();
  open = false;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useFirstRunOpen = (): boolean => useSyncExternalStore(subscribe, firstRunOpen, firstRunOpen);

/** The per-folder BPM ranges with this first run's range given to every listed folder that has none of its own. The
 *  keys are the folder strings Settings lists, which is what the backend matches a track's path against. */
export function rangesForFirstScan(
  roots: readonly string[], current: Record<string, DjRangeKey>, range: DjRangeKey | undefined,
): Record<string, DjRangeKey> {
  if (!range) return current;
  const missing = roots.filter(root => !Object.prototype.hasOwnProperty.call(current, root));
  return missing.length === 0 ? current : { ...current, ...Object.fromEntries(missing.map(root => [root, range])) };
}

/** No folder can be read right now (the drive was unplugged, or the folder is switched off). */
export class NoFolderConnected extends Error {
  constructor() { super("Κανένας φάκελος μουσικής δεν είναι συνδεδεμένος αυτή τη στιγμή."); }
}

let starting: Promise<Job> | null = null;

/**
 * Start the library's scan through the ordinary route (the scan job then analyses the tracks it added). The range of
 * this first run is written to its folders first. Only one start is in flight at a time, so a second call (React's
 * double effect, a second click) takes the same job. The stage settles only once the backend has taken the scan, so
 * a start that failed is tried again at the next launch.
 */
export function startFirstScan(): Promise<Job> {
  if (starting) return starting;
  const run = (async () => {
    const settings = await api.settings();
    const roots = Array.isArray(settings.library_roots) ? settings.library_roots.map(String) : [];
    if (roots.length === 0) throw new NoFolderConnected();
    const range = firstRunRecord()?.range;
    if (range && getPref("libraryProfile") === "dj") {
      const current = validRootRanges(getPref("tempoRangeByRoot"));
      const next = rangesForFirstScan(roots, current, range);
      if (next !== current) setPref("tempoRangeByRoot", next);
    }
    const job = await api.startScan(undefined, "delta", {
      tempoRange: activeTempoRange(), rootRanges: activeRootRanges(), fingerprintNew: getPref("scanFingerprint"),
    });
    settleFirstRun(true);
    forgetLibraryState();
    followAnalysisJob(job, api.scanStatus);
    return job;
  })();
  const wrapped: Promise<Job> = run.finally(() => { if (starting === wrapped) starting = null; });
  starting = wrapped;
  return wrapped;
}

export type FirstScanPhase = "waiting" | "scanning" | "analysing" | "done" | "failed";
/** The worker's messages while it still walks the folders (jobs/worker.py); any later message belongs to the analysis. */
const SCANNING_MESSAGES = ["checking file changes", "scanning library"];

/** Which part of the scan job runs: the walk through the folders, or the analysis of the tracks it added. */
export function firstScanPhase(job: Pick<Job, "status" | "message">): FirstScanPhase {
  if (job.status === "error") return "failed";
  if (job.status === "done") return "done";
  if (job.status !== "running") return "waiting";
  return !job.message || SCANNING_MESSAGES.includes(job.message) ? "scanning" : "analysing";
}

/** How many tracks the scan job is about to analyse, from the worker's "analyzing N new tracks" (shown only until
 *  the first track is done, so a caller keeps the number once seen). */
export function analysingCount(job: Pick<Job, "status" | "message"> | null): number | null {
  if (job?.status !== "running") return null;
  const found = /^analyzing (\d+) new tracks$/i.exec(job.message ?? "");
  return found ? Number(found[1]) : null;
}

/** How many tracks a finished scan added (the worker's "added N, …"), or null when its message does not say. */
export function scanAdded(job: Pick<Job, "status" | "message">): number | null {
  const found = job.status === "done" ? /^added (\d+),/i.exec(job.message ?? "") : null;
  return found ? Number(found[1]) : null;
}

/** Where the first scan stands, in one plain Greek line (never the worker's own English). */
export function firstScanLine(job: Pick<Job, "status" | "processed" | "total" | "message" | "error">): string {
  switch (firstScanPhase(job)) {
    case "failed": return translateJobError(job.error, "Η σάρωση σταμάτησε με σφάλμα");
    case "done": return job.message ? translateJobMessage(job.message) : "Η σάρωση ολοκληρώθηκε";
    case "waiting": return "Σε αναμονή…";
    case "scanning":
      return job.processed > 0 ? `Σάρωση: ${job.processed.toLocaleString("el-GR")} αρχεία ως τώρα` : "Σάρωση του φακέλου…";
    case "analysing":
      // The analysis waits while a deck plays, and says so in Greek itself (audio_analysis.PLAYBACK_PAUSE_MESSAGE).
      if (job.message && /[\u0370-\u03ff]/.test(job.message)) return `Ανάλυση: ${job.message.charAt(0).toLowerCase()}${job.message.slice(1)}`;
      // «Fingerprint στα νέα tracks»: after the analysis, the same job counts the tracks it fingerprints.
      if (/^fingerprinting \d+ new tracks$/i.test(job.message ?? "")) {
        return `Fingerprints: ${job.processed.toLocaleString("el-GR")} από ${(job.total ?? 0).toLocaleString("el-GR")} κομμάτια`;
      }
      return `Ανάλυση: ${analysisProgress(job)}`;
  }
}

/** Tests only: forget what was read, so the next call reads the storage again. */
export function resetFirstRunForTests(): void {
  record = undefined;
  open = false;
}
