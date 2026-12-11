// «Ανάλυση στη φόρτωση» (Prefs.analyzeOnLoad): which loaded tracks to ask an analysis for, and when. Pure; the hook
// (useAnalyzeOnLoad.ts) hands it the reads and the start.

/** started: a job runs now. settled: the backend says nothing waits. busy: another job runs. failed: anything else. */
export type StartResult = "started" | "settled" | "busy" | "failed";
export type OnLoadIo = {
  /** The switch, read at the moment of each request. */
  on: () => boolean;
  /** true / false from GET grid-measured; null when the read failed. */
  measured: (id: number) => Promise<boolean | null>;
  start: (id: number) => Promise<StartResult>;
};
type Ids = readonly (number | null)[];

const settled = new Set<number>();   // ids done with for this app run: measured, already analysed, or their job started
let asking = false;
let queued: Ids | null = null;

/** Tracks left the library: their ids can be given to other files. */
export function forgetAnalyzeOnLoad(ids: readonly number[]): void { for (const id of ids) settled.delete(id); }
/** Tests only. */
export function resetAnalyzeOnLoad(): void { settled.clear(); asking = false; queued = null; }

/** One pass; true when it ended with a job running or the switch off, so nothing more is asked until the next trigger. */
async function pass(ids: Ids, io: OnLoadIo): Promise<boolean> {
  for (const id of new Set(ids)) {
    if (id == null || settled.has(id)) continue;
    if (!io.on()) return true;
    const measured = await io.measured(id);
    if (measured === true) { settled.add(id); continue; }
    if (measured === null) continue;
    if (!io.on()) return true;
    const result = await io.start(id);
    if (result === "started" || result === "settled") settled.add(id);
    if (result === "started" || result === "busy") return true;
  }
  return false;
}

/** Ask for the loaded tracks. One pass at a time: a call during a pass leaves its ids for one more pass. */
export async function askLoaded(ids: Ids, io: OnLoadIo): Promise<void> {
  if (asking) { queued = ids; return; }
  asking = true;
  try {
    let turn: Ids | null = ids;
    while (turn) {
      queued = null;
      turn = (await pass(turn, io)) ? null : queued;
    }
  } finally {
    asking = false;
    queued = null;
  }
}
