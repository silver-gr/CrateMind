/** The window of the analysis: what waits, before a run, and what came of it, after. One store for the whole app; the
 *  window (components/AnalysisDialog.tsx) is mounted once in AppShell. */
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { didNothing, outcomeTitle, type AnalysisResult } from "./analysisParts";
import { openSurfaceCount } from "./keyboardGuard";
import { getDeckPlayState } from "./lastPlayingDeck";
import { TASK_RESULT_TOAST } from "./labels";
import { getMixSession } from "./mix/mixSession";
import { isWindowOpen } from "./openWindows";
import { recordingActive } from "./recorder";
import { isTextEntry } from "./tour";
import type { Job } from "./types";
import { visualsOpen } from "./visuals";

export type FinishedAnalysis = Pick<Job, "id"> & { result: AnalysisResult };
export type AnalysisView = { kind: "start" } | { kind: "result"; job: FinishedAnalysis };

let view: AnalysisView | null = null;
const listeners = new Set<() => void>();
const set = (next: AnalysisView | null) => { view = next; for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const analysisView = () => view;
export const useAnalysisView = () => useSyncExternalStore(subscribe, analysisView, () => null);
/** «Ανάλυση · μόνο νέα»: choose the parts. */
export const openAnalysis = () => set({ kind: "start" });
export const closeAnalysis = () => set(null);

/** Whether a window over the page would be in the way: a deck plays, a mix or a recording runs, «Οπτικά» is on, a text
 *  field has the focus, or a window other than «Ρυθμίσεις» (where the run is watched), a menu or a list is open. */
export function busyNow(): boolean {
  const { playing } = getDeckPlayState();
  const field = typeof document === "undefined" ? null : document.activeElement as HTMLElement | null;
  return playing.A || playing.B || getMixSession().status !== "idle" || recordingActive() || visualsOpen()
    || openSurfaceCount() > (isWindowOpen("settings") ? 1 : 0)
    || (field !== null && isTextEntry({ tag: field.tagName, type: field.getAttribute("type"), editable: field.isContentEditable }));
}

export const hasResult = (job: Pick<Job, "status" | "result">): boolean =>
  job.status === "done" && Array.isArray(job.result?.parts) && !didNothing(job.result);

const announced = new Set<number>();
/** The end of an analysis that has a result: its window, once per job, or a toast that opens it when a window would be in
 *  the way. Several followers can report the same end (Settings, the starter, the top bar after a reload). */
export function announceAnalysis(job: Pick<Job, "id" | "result">): void {
  if (announced.has(job.id) || !job.result) return;
  announced.add(job.id);
  const finished = { id: job.id, result: job.result };
  const show = () => set({ kind: "result", job: finished });
  if (!busyNow()) { show(); return; }
  const { title, good } = outcomeTitle(finished.result);
  (good ? toast.success : toast.info)(title, { ...TASK_RESULT_TOAST, id: `job-${job.id}`, action: { label: "Αποτέλεσμα", onClick: show } });
}

/** Tests: forget what was shown. */
export function resetAnalysisWindow(): void { announced.clear(); set(null); }
