import { createElement, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { CountText } from "../components/ui/CountText";
import { api } from "./api";
import { PARTS, type PartId } from "./analysisParts";
import { wasStopped } from "./analysisRun";
import { announceAnalysis, hasResult } from "./analysisWindow";
import { followAnalysisJob } from "./bpmUpdates";
import { pollJob } from "./jobPolling";
import { isScan, quietScanText } from "./scanResult";
import { TASK_RESULT_TOAST, errorStatus, jobKindLabel, translateJobError, translateJobMessage } from "./labels";
import { getPref } from "./prefs";
import { activeRootRanges, activeTempoRange } from "./tempoRanges";
import type { Job } from "./types";
import type { StartResult } from "./analyzeOnLoad";

// ── The running scan or analysis, as the top bar's poll last saw it ────────────────────────────────────────────
// One reader of /scan/status feeds it (the top bar, every few seconds while the window shows); the Library's scan
// button and its «περιμένουν ανάλυση» line only read it, so they cost no request of their own.

type Running = Pick<Job, "id" | "kind" | "status" | "processed" | "total" | "message">;
let running: Running | null = null;
const listeners = new Set<() => void>();

const active = (job: Pick<Job, "status"> | null | undefined) => job?.status === "pending" || job?.status === "running";

/** The top bar's poll hands every answer here; listeners hear only a real change. */
export function setRunningJob(job: Job | null): void {
  const next = job && active(job) ? job : null;
  if (next?.id === running?.id && next?.status === running?.status && next?.processed === running?.processed
    && next?.total === running?.total && next?.message === running?.message) return;
  running = next && { id: next.id, kind: next.kind, status: next.status, processed: next.processed, total: next.total, message: next.message };
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const runningJob = () => running;
/** The pending or running job (any kind) the top bar last saw, else null. */
export const useRunningJob = () => useSyncExternalStore(subscribe, runningJob, () => null);

/** Window event: a job was just started from a page, so the top bar asks for the status now instead of at its next poll. */
export const JOB_STARTED = "cratemind:job-started";

/** `ask`, one at a time: a call made while the last answer is still out is made once, when it comes. The jobs' status
 * waits for a lock that a file import or a removal holds for minutes; asked again every few seconds meanwhile, it
 * took every connection the web view has (six), and each other request of the app waited behind them. */
export function oneAtATime(ask: () => Promise<unknown>): () => void {
  let out = false, again = false;
  const run = () => {
    if (out) { again = true; return; }
    out = true;
    const done = () => { out = false; if (again) { again = false; run(); } };
    ask().then(done, done);
  };
  return run;
}

// ── Time left, from the job's own pace ─────────────────────────────────────────────────────────────────────────

/** The job's message while `analyze_all` waits for the decks (PLAYBACK_PAUSE_MESSAGE in audio_analysis.py). */
export const DECK_PAUSE = "Σε παύση όσο παίζει ένα deck";
/** No estimate before this much of the job was watched: a pace from a few steps is a guess. */
export const ESTIMATE_MIN_MS = 45_000;
export const ESTIMATE_MIN_STEPS = 10;

type Watch = { id: number; total: number; since: number; from: number; left: number | null };
let watch: Watch | null = null;

/**
 * Seconds a running job still needs, from the steps it finished while it was watched, or null when that cannot be said
 * honestly: no known total (a scan's walk), under ESTIMATE_MIN_MS or ESTIMATE_MIN_STEPS watched, or a job that waits for
 * the decks (the watch starts over when it goes on). A job's steps differ in length (first pass, beatgrid, key, LUFS),
 * so this is a rough figure and the text says «περίπου».
 */
export function observeJob(job: Pick<Job, "id" | "status" | "processed" | "total" | "message"> | null, now = Date.now()): number | null {
  const total = job?.total ?? 0;
  if (!job || job.status !== "running" || total <= 0 || job.message === DECK_PAUSE) {
    watch = null;
    return null;
  }
  if (!watch || watch.id !== job.id || watch.total !== total || job.processed < watch.from) {
    watch = { id: job.id, total, since: now, from: job.processed, left: null };
  }
  const elapsed = now - watch.since;
  const steps = job.processed - watch.from;
  watch.left = elapsed >= ESTIMATE_MIN_MS && steps >= ESTIMATE_MIN_STEPS
    ? Math.max(0, (total - job.processed) * (elapsed / steps) / 1000) : null;
  return watch.left;
}

/** The last estimate `observeJob` made for this job (the top bar feeds it), else null. */
export const jobSecondsLeft = (jobId: number): number | null => (watch?.id === jobId ? watch.left : null);

/** «απομένουν περίπου 25 λεπτά»; nothing without an estimate. */
export function timeLeftText(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  const minutes = seconds / 60;
  if (minutes < 2) return "απομένουν λιγότερο από 2 λεπτά";
  if (minutes < 10) return `απομένουν περίπου ${Math.round(minutes)} λεπτά`;
  if (minutes < 90) return `απομένουν περίπου ${Math.round(minutes / 5) * 5} λεπτά`;
  const hours = Math.round(minutes / 30) / 2;
  return hours === 1 ? "απομένει περίπου 1 ώρα" : `απομένουν περίπου ${hours.toLocaleString("el-GR")} ώρες`;
}

// ── Starting a scan or an analysis away from Settings ─────────────────────────────────────────────────────────

/** Settings shows the same result when it is open; one toast id per job keeps it to one toast. */
export const jobToastId = (jobId: number) => `job-${jobId}`;

/** Jobs that end without a toast: the analyses a deck load started (analyzeLoadedTrack). */
const quietJobs = new Set<number>();
export const isQuietJob = (jobId: number) => quietJobs.has(jobId);

/** The end of a job: a scan or an analysis with a result has its window (lib/analysisWindow.ts); any other is a toast: the error in Greek, «Διακόπηκε…» as a note, else the translated message. */
export function announceJobEnd(job: Pick<Job, "id" | "kind" | "status" | "message" | "error" | "result">): void {
  if (quietJobs.has(job.id)) return;  // «Ανάλυση στη φόρτωση» ends without a toast, from Settings too
  if (hasResult(job)) { announceAnalysis(job); return; }
  const options = { ...TASK_RESULT_TOAST, id: jobToastId(job.id) };
  if (job.status === "error") toast.error(translateJobError(job.error, `${jobKindLabel(job.kind)}: Απέτυχε`), options);
  else {
    const text = job.result && isScan(job.result) ? quietScanText(job.result)
      : job.message ? translateJobMessage(job.message) : `${jobKindLabel(job.kind)}: Ολοκληρώθηκε`;
    // A job's result is a line of counts: its numbers stand out, as in the Traktor import's toast.
    (wasStopped(job) ? toast.info : toast.success)(job.message ? createElement(CountText, { text }) : text, options);
  }
}

/** Follow a job started here to its end, wherever the user goes meanwhile, and say how it ended. */
function follow(job: Job): void {
  followAnalysisJob(job, api.scanStatus);
  setRunningJob(job);
  window.dispatchEvent(new Event(JOB_STARTED));
  void pollJob({ jobId: job.id, read: api.scanStatus, onJob: () => {}, onConnection: () => {} }).then(end => { if (end) announceJobEnd(end); });
}

async function start(request: () => Promise<Job>, started: string): Promise<boolean> {
  try {
    follow(await request());
    toast.info(started);
    return true;
  } catch (error) {
    toast.error((error as Error).message);
    return false;
  }
}

/** «Σάρωση για νέα μουσική»: the «Μόνο αλλαγές» scan of Settings, over every connected music folder. */
export const scanForNewMusic = () =>
  start(() => api.startScan(undefined, "delta", {
    tempoRange: activeTempoRange(), rootRanges: activeRootRanges(), fingerprintNew: getPref("scanFingerprint"),
  }),
    "Η σάρωση ξεκίνησε. Η πρόοδός της φαίνεται στην επάνω μπάρα.");

/** «Ανάλυση · μόνο νέα» with the parts chosen in its window; all of them is the request without parts. */
export const analyzeWaiting = (parts: PartId[]) =>
  start(() => api.startAnalyze({
    force: false, tempoRange: activeTempoRange(), rootRanges: activeRootRanges(), ...(parts.length < PARTS.length ? { parts } : {}),
  }),
    "Η ανάλυση ξεκίνησε. Η πρόοδός της φαίνεται στην επάνω μπάρα.");

/** «Ανάλυση στη φόρτωση»: start the analysis of one loaded track and follow it quietly: the top bar's chip and
 * ANALYSIS_FINISHED at its end, no toast at its start or its end. Never throws. */
export async function analyzeLoadedTrack(trackId: number): Promise<StartResult> {
  try {
    const job = await api.startAnalyze({ trackIds: [trackId], onLoad: true, tempoRange: activeTempoRange(), rootRanges: activeRootRanges() });
    quietJobs.add(job.id);
    followAnalysisJob(job, api.scanStatus);
    setRunningJob(job);
    window.dispatchEvent(new Event(JOB_STARTED));
    return "started";
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "already_analyzed") return "settled";
    return errorStatus(error) === 409 ? "busy" : "failed";
  }
}

// ── The Library's line about tracks that wait for an analysis ─────────────────────────────────────────────────

export type AnalysisPending = { new: number; outdated: number };

/** One calm sentence for the tracks «Ανάλυση · μόνο νέα» would take; null when none waits. */
export function waitingText({ new: fresh, outdated }: AnalysisPending): string | null {
  const count = (n: number) => n.toLocaleString("el-GR");
  const news = fresh === 1 ? "1 νέο κομμάτι" : `${count(fresh)} νέα κομμάτια`;
  const olds = `${outdated === 1 ? "1 κομμάτι" : `${count(outdated)} κομμάτια`} με ελλιπή ή παλιότερη ανάλυση`;
  if (fresh <= 0 && outdated <= 0) return null;
  const verb = fresh + outdated === 1 ? "Περιμένει ανάλυση" : "Περιμένουν ανάλυση";
  return `${verb}: ${fresh > 0 && outdated > 0 ? `${news} και ${olds}` : fresh > 0 ? news : olds}.`;
}
