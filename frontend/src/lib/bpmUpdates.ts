import { pollJob } from "./jobPolling";
import { tokenizeQuery } from "./queryGrammar";
import type { BpmUpdate, Job, Track } from "./types";

/** Window event dispatched when any BPM analysis job ends (dialog or Settings). */
export const ANALYSIS_FINISHED = "cratemind:analysis-finished";

const followedAnalysisJobs = new Set<number>();

/** Follow a running analyze, scan or djay import job (its keys may move the shown key) to its end, outside any page's
 * lifetime, and then dispatch ANALYSIS_FINISHED once. A job already followed is not followed twice. */
export function followAnalysisJob(job: Pick<Job, "id" | "kind" | "status">, read: (jobId?: number) => Promise<Job | null>): void {
  if (job.kind !== "analyze" && job.kind !== "scan" && job.kind !== "djay_import") return;
  if (job.status !== "pending" && job.status !== "running") return;
  if (followedAnalysisJobs.has(job.id)) return;
  followedAnalysisJobs.add(job.id);
  void pollJob({ jobId: job.id, read, onJob: () => {}, onConnection: () => {} }).then(end => {
    // The ended job travels along: the window of the analysis shows its result, also after a reload during the run.
    window.dispatchEvent(new CustomEvent(ANALYSIS_FINISHED, { detail: end }));
  });
}

/** A job whose starter dispatches ANALYSIS_FINISHED itself (the analysis dialog): never followed a second time.
 * False when a follower already has it (the top bar saw the job first): the starter must then not announce the end. */
export function claimAnalysisJob(jobId: number): boolean {
  if (followedAnalysisJobs.has(jobId)) return false;
  followedAnalysisJobs.add(jobId);
  return true;
}

/** Window event dispatched after a manual «×½ / ×2», a typed BPM or a reset, and (since 2026-12-06) after a key picked
 * by hand or its reset: CustomEvent<BpmUpdatedDetail>. One event for both, so every view that follows a hand BPM
 * (the Library and its cached list, the decks, «Συνέχεια», the history lists, «Χαρακτηρισμός tracks») follows a hand
 * key with no listener of its own. `fields` holds only what the write changed: the two BPM fields, or `key_manual`. */
export const BPM_UPDATED = "cratemind:bpm-updated";
export type BpmFields = Partial<Pick<Track, "bpm_consensus" | "bpm_consensus_sources" | "key_manual">>;
export type BpmUpdatedDetail = { trackId: number; fields: BpmFields };
export type BpmFactor = 0.5 | 2;

export function applyBpmFields<T extends Track>(track: T, fields: BpmFields): T {
  return { ...track, ...fields };
}

export function bpmFieldsOf(update: BpmUpdate): BpmFields {
  return { bpm_consensus: update.bpm_consensus, bpm_consensus_sources: update.bpm_consensus_sources };
}

export function notifyBpmUpdated(trackId: number, fields: BpmFields): void {
  window.dispatchEvent(new CustomEvent<BpmUpdatedDetail>(BPM_UPDATED, { detail: { trackId, fields } }));
}

/** Undo of a factor change: a manual old value comes back through the inverse factor, anything else through a reset. */
export function undoPlan(oldSource: string | null | undefined, factor: BpmFactor): { kind: "factor"; factor: BpmFactor } | { kind: "reset" } {
  return oldSource?.startsWith("manual:") ? { kind: "factor", factor: factor === 2 ? 0.5 : 2 } : { kind: "reset" };
}

/** A BPM typed by hand (v1.0 audit, should 3): the number itself, stored like a ×½ / ×2 result. */
export type BpmTyped = { value: number };
export type BpmAction = BpmFactor | "reset" | BpmTyped;
export const isTypedBpm = (action: BpmAction): action is BpmTyped => typeof action === "object";

/** The backend's MANUAL_BPM_BOUNDS (api/tracks.py); `tests/bpmUpdates.test.ts` compares the two. */
export const TYPED_BPM_BOUNDS = [30, 400] as const;

/** The BPM a typed text means: digits with at most two decimals after a point or a comma, inside the bounds; else null. */
export function parseTypedBpm(text: string): number | null {
  const clean = text.trim().replace(",", ".");
  if (!/^\d{2,3}(\.\d{1,2})?$/.test(clean)) return null;
  const value = Number(clean);
  return value >= TYPED_BPM_BOUNDS[0] && value <= TYPED_BPM_BOUNDS[1] ? value : null;
}

/** Undo of a typed BPM: an old value set by hand is typed back, anything else comes back through a reset. */
export function typedUndoPlan(oldSource: string | null | undefined, before: number | null | undefined): BpmTyped | "reset" {
  return oldSource?.startsWith("manual:") && before != null ? { value: before } : "reset";
}

const oneDecimal = (bpm: number | null | undefined) => (bpm == null ? "—" : String(Math.round(bpm * 10) / 10));
/** Toast title of a BPM change: what was done, then the old and the new value. */
export function bpmChangeText(action: BpmAction, before: number | null | undefined, after: number | null | undefined): string {
  const what = isTypedBpm(action) ? "BPM με το χέρι" : action === 2 ? "Διπλό BPM" : action === 0.5 ? "Μισό BPM" : "Αυτόματο BPM";
  return `${what}: ${oneDecimal(before)} → ${oneDecimal(after)}`;
}

/** The fields that read a track's BPM: `bpm:`, and `tempo:` (the BPM folded into the psy octave). */
const BPM_FIELDS = ["bpm", "tempo"];

/** A `bpm:` or `tempo:` filter can drop or gain a track whose BPM just changed, so the list must reload. */
export function queryHasBpmFilter(query: string): boolean {
  return tokenizeQuery(query).some(token => BPM_FIELDS.includes(token.field?.toLowerCase() ?? ""));
}

/** Whether a list under `query` must reload after an update of `fields`: a `bpm:` or `tempo:` filter after a BPM
 * change, a `key:` filter after a key picked by hand (or its reset). */
export function queryFollowsUpdate(query: string, fields: BpmFields): boolean {
  const wanted = "key_manual" in fields ? ["key"] : BPM_FIELDS;
  return tokenizeQuery(query).some(token => wanted.includes(token.field?.toLowerCase() ?? ""));
}

/** Button logic: one request at a time; a trigger while one is pending is ignored, a failure clears it.
 * A success stays locked for `cooldownMs`, so the second click of a double click never compounds
 * (a localhost request settles well inside a double-click gap). */
export function createOctaveController<A>({ send, onDone, onError, cooldownMs = 500 }: {
  send: (arg: A) => Promise<BpmUpdate>;
  onDone: (result: BpmUpdate, arg: A) => void;
  onError: (error: unknown, arg: A) => void;
  cooldownMs?: number;
}) {
  let pending = false;
  const release = () => {
    if (cooldownMs > 0) setTimeout(() => { pending = false; }, cooldownMs);
    else pending = false;
  };
  return {
    get pending() { return pending; },
    trigger(arg: A): boolean {
      if (pending) return false;
      pending = true;
      send(arg).then(
        result => { release(); onDone(result, arg); },
        error => { pending = false; onError(error, arg); },
      );
      return true;
    },
  };
}
