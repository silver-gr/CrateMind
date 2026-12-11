// «Κράτα τα cues όλης της λίστας…» on «Γρήγορη προετοιμασία» (pages/Prep.tsx): the suggested cues of pads 5–8 of a
// whole list kept as ordinary cues, with exactly the page's math per track (prepNeeds, keepSuggested). A count that only
// reads, a confirmation, then the write of the tracks the count called `keep`, each planned again from fresh reads. Every
// read and write goes through the injected io, so the tests run on stubs; the live io writes through the decks' own
// cue store and pad layouts. The last batch of the app's run can be undone (module memory, never the backend).
import { api } from "./api";
import { buildBeatGrid } from "./beatGrid";
import { assignTrackPad, loadCuePadSlots, settleTrackPads, type CuePadStorage } from "./cuePads";
import { errorStatus } from "./labels";
import { preferenceStorage } from "./preferenceStorage";
import { keepSuggested, PREP_MAX, prepNeeds, storeKeepIo, undoKeep } from "./prepQueue";
import { effectiveBpm } from "./tempo";
import { cachedTrackCues, trackCueAccess } from "./trackCues";
import { cueSuggestions, structureDuration, type CueRules, type CueSuggestion, type TrackStructure } from "./trackStructure";
import type { BeatGridDto, Track, TrackCue, TrackCueCreate } from "./types";

export interface BatchIo {
  grid(trackId: number): Promise<BeatGridDto | null>;          // null: the track has none (404)
  downbeat(trackId: number): Promise<number | null>;           // the user's downbeat, seconds
  structure(trackId: number): Promise<TrackStructure | null>;  // null: none (404)
  cues(trackId: number): Promise<TrackCue[]>;                  // rejects on a failed read
  cached(trackId: number): readonly TrackCue[] | null;
  createCue(trackId: number, input: TrackCueCreate): Promise<TrackCue>;
  deleteCue(trackId: number, cueId: number): Promise<void>;
  storage: CuePadStorage;
}

/** The io of the running app: the routes the decks read, the track's cue store and the saved pad layouts. */
export function liveBatchIo(): BatchIo {
  return {
    grid: api.getBeatGrid,
    downbeat: async id => (await api.getTrackDownbeat(id)).downbeat_s,
    structure: async id => {
      try { return await api.getTrackStructure(id); }
      catch (error) { if (errorStatus(error) === 404) return null; throw error; }
    },
    cues: id => trackCueAccess(id).load(),
    cached: cachedTrackCues,
    createCue: (id, input) => trackCueAccess(id).createCue(input),
    deleteCue: (id, cueId) => trackCueAccess(id).deleteCue(cueId),
    storage: preferenceStorage,
  };
}

/**
 * `keep` cues to keep; `wait` the bar line comes first («Κράτα τα cues» waits for it); `none` no suggestion at all;
 * `have` suggestions, but every pad or point already holds a cue; `unknown` a read failed (never `none`).
 */
export type BatchVerdict = "keep" | "wait" | "none" | "have" | "unknown";
export interface TrackPlan { trackId: number; verdict: BatchVerdict; keep: CueSuggestion[]; cues: readonly TrackCue[] }
export type BatchCounts = Record<BatchVerdict, number>;
/** `tracks`: the `keep` ones, in list order. */
export interface BatchPlan { counts: BatchCounts; cues: number; tracks: Track[]; stopped: boolean }
export interface KeptCue { trackId: number; slot: number; cue: TrackCue }
/** `tracks`: those that got a cue. */
export interface BatchResult { kept: KeptCue[]; failed: number; tracks: number; stopped: boolean }
export interface BatchOptions { signal?: AbortSignal; onProgress?(done: number, total: number): void }

/** One track, as the page computes it: never rejects (a failure is `unknown`). */
export async function planTrack(io: BatchIo, track: Track, rules: CueRules): Promise<TrackPlan> {
  const trackId = track.id;
  try {
    const [dto, downbeat, structure, cues] = await Promise.all([io.grid(trackId), io.downbeat(trackId), io.structure(trackId), io.cues(trackId)]);
    const bpm = effectiveBpm(track);
    const duration = track.duration != null && track.duration > 0 ? track.duration : structure ? structureDuration(structure.sections) : 0;
    const entry = cues.find(c => c.kind === "entry")?.position_ms;
    const grid = buildBeatGrid(dto, bpm, entry != null ? entry / 1000 : null, downbeat);
    const suggestions = grid && structure ? cueSuggestions(structure, grid, duration, rules) : [];
    const slots = loadCuePadSlots(io.storage, trackId, [...cues]);
    const needs = prepNeeds({ grid, downbeatReady: true, structure, suggestions, cues, cuesLoaded: true, slots });
    if (needs.keep.length === 0) return { trackId, verdict: needs.suggested.length === 0 ? "none" : "have", keep: [], cues };
    if (needs.cuesWait) return { trackId, verdict: "wait", keep: [], cues };
    return { trackId, verdict: "keep", keep: needs.keep, cues };
  } catch {
    return { trackId, verdict: "unknown", keep: [], cues: [] };
  }
}

const CHUNK = 4;

/** The count: reads only, four tracks at a time. `stopped` whenever the signal is aborted at return. */
export async function planBatch(io: BatchIo, tracks: readonly Track[], rules: CueRules, options: BatchOptions = {}): Promise<BatchPlan> {
  const { signal, onProgress } = options;
  const counts: BatchCounts = { keep: 0, wait: 0, none: 0, have: 0, unknown: 0 };
  const keepTracks: Track[] = [];
  let cues = 0;
  for (let i = 0; i < tracks.length; i += CHUNK) {
    if (signal?.aborted) return { counts, cues, tracks: keepTracks, stopped: true };
    const chunk = tracks.slice(i, i + CHUNK);
    const plans = await Promise.all(chunk.map(track => planTrack(io, track, rules)));
    plans.forEach((plan, j) => {
      counts[plan.verdict] += 1;
      if (plan.verdict === "keep") { cues += plan.keep.length; keepTracks.push(chunk[j]); }
    });
    onProgress?.(i + chunk.length, tracks.length);
  }
  return { counts, cues, tracks: keepTracks, stopped: !!signal?.aborted };
}

function trackKeepIo(io: BatchIo, trackId: number, known: readonly TrackCue[]) {
  return storeKeepIo(trackId, {
    read: () => io.cached(trackId), known,
    slots: c => loadCuePadSlots(io.storage, trackId, [...c]),
    createCue: input => io.createCue(trackId, input), deleteCue: cueId => io.deleteCue(trackId, cueId),
    assign: (slot, cueId) => { assignTrackPad(io.storage, trackId, slot, cueId); },
  });
}

/** The write: the counted tracks in order, each planned again from fresh reads and written only if still `keep`. */
export async function runBatch(io: BatchIo, tracks: readonly Track[], rules: CueRules, options: BatchOptions = {}): Promise<BatchResult> {
  const { signal, onProgress } = options;
  const result: BatchResult = { kept: [], failed: 0, tracks: 0, stopped: false };
  for (let i = 0; i < tracks.length; i++) {
    if (signal?.aborted) { result.stopped = true; break; }
    const id = tracks[i].id;
    const plan = await planTrack(io, tracks[i], rules);
    if (plan.verdict === "keep") {
      // Pads 1–8 as a visit would settle them, so a cue already on a pad keeps it once the new ones are saved.
      settleTrackPads(io.storage, id, [...plan.cues]);
      const { kept, failed } = await keepSuggested(trackKeepIo(io, id, plan.cues), plan.keep);
      for (const k of kept) result.kept.push({ trackId: id, slot: k.slot, cue: k.cue });
      result.failed += failed;
      if (kept.length) result.tracks += 1;
    }
    onProgress?.(i + 1, tracks.length);
  }
  return result;
}

/**
 * «Αναίρεση»: per track, the cues are read again; a kept cue that is gone is skipped, one moved, renamed or changed in
 * kind since is the user's now (`changed`, it stays), an exact match goes through `undoKeep` (its pad empties only
 * where it still holds it). A failed read or delete keeps the entries in `left` for another try, and so does a track
 * not reached before an abort (counted nowhere).
 */
export async function undoBatch(io: BatchIo, kept: readonly KeptCue[], options: BatchOptions = {}): Promise<{ removed: number; changed: number; failed: number; left: KeptCue[] }> {
  const { signal, onProgress } = options;
  const groups = new Map<number, KeptCue[]>();
  for (const entry of kept) groups.set(entry.trackId, [...(groups.get(entry.trackId) ?? []), entry]);
  const out = { removed: 0, changed: 0, failed: 0, left: [] as KeptCue[] };
  const all = [...groups];
  for (let i = 0; i < all.length; i++) {
    const [id, entries] = all[i];
    if (signal?.aborted) { for (const [, rest] of all.slice(i)) out.left.push(...rest); break; }
    let cues: TrackCue[];
    try { cues = await io.cues(id); }
    catch { out.failed += entries.length; out.left.push(...entries); onProgress?.(i + 1, all.length); continue; }
    const exact: KeptCue[] = [];
    for (const entry of entries) {
      const now = cues.find(c => c.id === entry.cue.id);
      if (!now) continue;
      if (now.position_ms !== entry.cue.position_ms || now.label !== entry.cue.label || now.kind !== entry.cue.kind) out.changed += 1;
      else exact.push(entry);
    }
    if (exact.length) {
      const { removed } = await undoKeep(trackKeepIo(io, id, cues), exact.map(e => ({ slot: e.slot, cue: e.cue })));
      out.removed += removed;
      const after = io.cached(id);
      for (const entry of exact) {
        if (after?.some(c => c.id === entry.cue.id)) { out.failed += 1; out.left.push(entry); }
      }
    }
    onProgress?.(i + 1, all.length);
  }
  return out;
}

// ── The last batch of the app's run ───────────────────────────────────────────────────────────────────

let lastBatch: { title: string; kept: KeptCue[] } | null = null;
export function getLastCueBatch(): { title: string; kept: KeptCue[] } | null { return lastBatch; }
export function setLastCueBatch(last: { title: string; kept: KeptCue[] } | null): void { lastBatch = last; }
/** Tracks left the library: their ids are given out again, so the undo forgets their cues. */
export function forgetCueBatchTracks(trackIds: readonly number[]): void {
  if (!lastBatch) return;
  const gone = new Set(trackIds);
  const kept = lastBatch.kept.filter(k => !gone.has(k.trackId));
  lastBatch = kept.length ? { ...lastBatch, kept } : null;
}

// ── Words ─────────────────────────────────────────────────────────────────────────────────────────────

const n = (x: number) => x.toLocaleString("el-GR");
const cuesWord = (x: number) => (x === 1 ? "1 cue" : `${n(x)} cues`);
const tracksWord = (x: number) => (x === 1 ? "1 κομμάτι" : `${n(x)} κομμάτια`);
/** «212 cues σε 61 κομμάτια». */
export const cuesInTracks = (cues: number, tracks: number) => `${cuesWord(cues)} σε ${tracksWord(tracks)}`;

export function batchConfirm(plan: BatchPlan, cut: boolean, replacesLast: boolean): { title: string; text: string; button: string; linesTitle?: string; lines?: string[]; note: string } {
  const { counts } = plan;
  const lines = [
    counts.wait > 0 ? `Περιμένουν την αρχή του bar: ${n(counts.wait)}` : null,
    counts.none > 0 ? `Χωρίς προτάσεις από τη δομή: ${n(counts.none)}` : null,
    counts.have > 0 ? `Δεν έχουν κάτι να κρατηθεί (τα pads ή τα σημεία έχουν ήδη cue): ${n(counts.have)}` : null,
    counts.unknown > 0 ? `Άγνωστο (δεν διαβάστηκαν): ${n(counts.unknown)}` : null,
  ].filter((line): line is string => line != null);
  let note = "Η «Αναίρεση» αφαιρεί μόνο τα cues αυτής της ενέργειας και ισχύει όσο μένει ανοιχτή η εφαρμογή.";
  if (replacesLast) note += " Η αναίρεση του προηγούμενου μαζικού κρατήματος δεν θα είναι πια διαθέσιμη.";
  if (cut) note += ` Μόνο τα πρώτα ${n(PREP_MAX)} κομμάτια της λίστας.`;
  return {
    title: "Κράτημα των προτεινόμενων cues",
    text: `${plan.cues === 1 ? "Θα αποθηκευτεί" : "Θα αποθηκευτούν"} ${cuesInTracks(plan.cues, plan.tracks.length)}, μόνο σε άδεια pads 5–8. Κανένα υπάρχον cue δεν αλλάζει και τίποτα δεν γράφεται στα αρχεία.`,
    button: `Κράτα ${cuesWord(plan.cues)}`,
    ...(lines.length ? { linesTitle: "Τα υπόλοιπα κομμάτια", lines } : {}),
    note,
  };
}

export function batchNothingText(counts: BatchCounts): string {
  let text = "Κανένα προτεινόμενο cue για κράτημα σε αυτή τη λίστα.";
  if (counts.wait > 0) text += counts.wait === 1 ? " 1 κομμάτι περιμένει πρώτα την αρχή του bar." : ` ${n(counts.wait)} κομμάτια περιμένουν πρώτα την αρχή του bar.`;
  if (counts.unknown > 0) text += counts.unknown === 1 ? " 1 κομμάτι δεν διαβάστηκε." : ` ${n(counts.unknown)} κομμάτια δεν διαβάστηκαν.`;
  return text;
}

export function batchDoneText(result: BatchResult): string {
  const k = result.kept.length;
  if (k === 0) return result.stopped ? "Διακόπηκε: δεν κρατήθηκε κανένα cue." : "Δεν κρατήθηκε κανένα cue: τα κομμάτια άλλαξαν στο μεταξύ.";
  const done = `${k === 1 ? "κρατήθηκε" : "κρατήθηκαν"} ${cuesInTracks(k, result.tracks)}`;
  return result.stopped ? `Διακόπηκε: ${done}` : done.charAt(0).toUpperCase() + done.slice(1);
}

export function batchFailedText(failed: number): string {
  return failed === 1 ? "Ένα cue δεν αποθηκεύτηκε." : `${n(failed)} cues δεν αποθηκεύτηκαν.`;
}

export function batchUndoText(result: { removed: number; changed: number }): string {
  const { removed, changed } = result;
  if (removed === 0 && changed === 0) return "Τα cues είχαν ήδη αφαιρεθεί.";
  let text = removed === 0 ? "Δεν αφαιρέθηκε κανένα cue" : removed === 1 ? "Αφαιρέθηκε 1 cue" : `Αφαιρέθηκαν ${n(removed)} cues`;
  if (changed > 0) text += changed === 1 ? " · 1 έμεινε, γιατί άλλαξε στο μεταξύ" : ` · ${n(changed)} έμειναν, γιατί άλλαξαν στο μεταξύ`;
  return text;
}

export const batchUndoFailedText = "Κάποια cues δεν αφαιρέθηκαν. Η «Αναίρεση» μένει για να δοκιμάσεις ξανά.";

export function batchProgressText(phase: "count" | "write" | "undo", done: number, total: number): string {
  const word = phase === "count" ? "Έλεγχος" : phase === "write" ? "Αποθήκευση" : "Αναίρεση";
  return `${word} ${n(done)} από ${n(total)}…`;
}
