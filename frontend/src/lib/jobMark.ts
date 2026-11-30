import type { StatusMarkStatus } from "../components/ui/StatusMark";
import { wasStopped } from "./analysisRun";
import type { Job } from "./types";

export interface JobMark { status: StatusMarkStatus; /** 0..1 while running with a known total; null = not known. */ progress: number | null }

/** The share of a job done, 0..1, or null while its total is not known. */
export function jobShare(job: Pick<Job, "processed" | "total">): number | null {
  if (job.total === undefined || !Number.isFinite(job.total) || job.total <= 0 || !Number.isFinite(job.processed)) return null;
  return Math.min(1, Math.max(0, job.processed / job.total));
}

/**
 * What a StatusMark draws for a job row: dashes while it waits, the arc while it runs (its share when the total is
 * known), a check when done, a cross on an error, and the bar for a job that «Διακοπή» stopped (`wasStopped`, the test
 * Settings uses for the word «Διακόπηκε»). A status this build does not know waits.
 */
export function jobMark(job: Pick<Job, "status" | "processed" | "total" | "message">): JobMark {
  if (job.status === "running") return { status: "running", progress: jobShare(job) };
  if (job.status === "done") return { status: wasStopped(job) ? "cancelled" : "done", progress: null };
  if (job.status === "error") return { status: "failed", progress: null };
  return { status: "pending", progress: null };
}

/** «41%» for a running job with a known total, else null. Never 100% while it still runs. */
export function jobPercentText(job: Pick<Job, "status" | "processed" | "total">): string | null {
  const share = job.status === "running" ? jobShare(job) : null;
  return share === null ? null : `${Math.min(99, Math.floor(share * 100))}%`;
}
