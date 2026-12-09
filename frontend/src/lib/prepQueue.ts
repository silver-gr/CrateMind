// «Γρήγορη προετοιμασία»: a queue that walks a list of tracks one at a time and makes each gig-ready with one key per
// fix: the bar line (the user's downbeat) and the suggested cues of pads 5–8 kept as real cues. Pure: the page
// (pages/Prep.tsx) feeds it the data the decks already read, and writes only through the existing cue and downbeat
// stores, so the decks, the lists and the measured facts follow.
import { barLineUncertain, barLineUnscored, beatPosition, downbeatAfter, snapToBar, timeAtBeat, type BeatGrid } from "./beatGrid";
import { ghostPads, sectionKinds, STRUCTURE_SURE, type CueSuggestion, type TrackStructure } from "./trackStructure";
import type { CuePadSlots } from "./cuePads";
import type { TrackCue, TrackCueCreate } from "./types";

/** The queue that opens without a list: the /tag queue «Χρειάζονται downbeat». */
export const PREP_DEFAULT_QUERY = "needs_downbeat";
/** At most this many tracks in one walk (a query's first rows; a set or a selection is cut there too). */
export const PREP_MAX = 500;

/** Where the walk's tracks come from: a set (in its order), a search (the Library's order), or tracks by id (a selection). */
export type PrepSource =
  | { kind: "set"; setId: number }
  | { kind: "query"; q: string }
  | { kind: "tracks"; ids: number[]; cut?: true };

export const PREP_PATH = "/prep";

/** The page's address for a source. */
export function prepHref(source: PrepSource): string {
  if (source.kind === "set") return `${PREP_PATH}?set=${source.setId}`;
  if (source.kind === "tracks") {
    const cut = source.cut || source.ids.length > PREP_MAX;
    return `${PREP_PATH}?ids=${source.ids.slice(0, PREP_MAX).join(",")}${cut ? "&cut=1" : ""}`;
  }
  return source.q === PREP_DEFAULT_QUERY ? PREP_PATH : `${PREP_PATH}?q=${encodeURIComponent(source.q)}`;
}

/** The source an address names; anything it cannot read is the default queue. */
export function parsePrepSource(search: string): PrepSource {
  const params = new URLSearchParams(search);
  const set = Number(params.get("set"));
  if (params.has("set") && Number.isSafeInteger(set) && set > 0) return { kind: "set", setId: set };
  const raw = params.get("ids");
  if (raw != null) {
    const all = [...new Set(raw.split(",").map(Number).filter(id => Number.isSafeInteger(id) && id > 0))];
    const ids = all.slice(0, PREP_MAX);
    // A selection over PREP_MAX: the address holds the first ones only and says so («cut»), so the list's notice shows.
    if (ids.length) return all.length > PREP_MAX || params.get("cut") === "1" ? { kind: "tracks", ids, cut: true } : { kind: "tracks", ids };
  }
  const q = params.get("q")?.trim();
  return { kind: "query", q: q || PREP_DEFAULT_QUERY };
}

/** One key that names a source: the session's progress is kept per source while the app runs. */
export const sourceKey = (source: PrepSource): string =>
  source.kind === "set" ? `set:${source.setId}` : source.kind === "tracks" ? `ids:${source.ids.join(",")}` : `q:${source.q}`;

// ── What one track needs ─────────────────────────────────────────────────────────────────────────────

/**
 * The bar line: `failed` the user's downbeat could not be read (unknown; read again when the track opens again), `none` no grid to act on (none, or a plain estimate from the BPM), `guess` CrateMind's own grid with a
 * bar line it is unsure of (the deck's «?»), `unscored` its own grid measured before the bar line was scored, `sure`
 * a bar line it trusts (or djay's grid), `yours` the user's downbeat. `loading` until the grid and the downbeat are read.
 */
export type BarState = "loading" | "failed" | "none" | "guess" | "unscored" | "sure" | "yours";

export function barState(grid: BeatGrid | null | undefined, downbeatReady: boolean, downbeatFailed = false): BarState {
  if (!downbeatReady && downbeatFailed) return "failed";
  if (grid === undefined || !downbeatReady) return "loading";
  if (!grid || (grid.estimated && !grid.overridden)) return "none";
  if (grid.overridden) return "yours";
  if (barLineUncertain(grid)) return "guess";
  if (barLineUnscored(grid)) return "unscored";
  return "sure";
}

/** What is missing: the bar line to check, suggested cues to keep. */
export type PrepTodo = "downbeat" | "cues";

export interface PrepNeeds {
  bar: BarState;
  /** `loading`, `none` (no structure), `unsure` (below STRUCTURE_SURE), `sure`. */
  structure: "loading" | "none" | "unsure" | "sure";
  /** The suggested cues the decks show on pads 5–8 (empty without a structure or a trusted grid, and until the cues are read). */
  suggested: CueSuggestion[];
  /** The ones on an empty pad with no saved cue within a beat: what «Κράτα τα cues» stores. */
  keep: CueSuggestion[];
  /**
   * «Κράτα τα cues» waits for the bar line: the suggestions sit on the grid's bar lines, so cues kept while the bar line
   * is a guess, unscored, or sure but with the first bass off the 1 would stay a beat off after the bar line is fixed
   * (a saved cue within a beat blocks the corrected suggestion). The user's own bar line («Σωστό» included) lets them go.
   */
  cuesWait: boolean;
  todo: PrepTodo[];
  /** Everything is read and nothing is missing. */
  ready: boolean;
  loading: boolean;
  /** Something could not be read or measured (no beatgrid, a failed read): never counted as ready. */
  unknown: boolean;
}

export interface PrepInputs {
  /** The grid the decks would build (`buildBeatGrid` with the user's downbeat): undefined while loading. */
  grid: BeatGrid | null | undefined;
  downbeatReady: boolean;
  /** The downbeat read failed (useDownbeat's `failed`). */
  downbeatFailed?: boolean;
  structure: TrackStructure | null | undefined;
  /** `cueSuggestions` for this track and grid. */
  suggestions: readonly CueSuggestion[];
  cues: readonly TrackCue[];
  cuesLoaded: boolean;
  /** The cue read failed and nothing is loaded. */
  cuesFailed?: boolean;
  slots: CuePadSlots;
}

export function prepNeeds({ grid, downbeatReady, downbeatFailed = false, structure, suggestions, cues, cuesLoaded, cuesFailed = false, slots }: PrepInputs): PrepNeeds {
  const bar = barState(grid, downbeatReady, downbeatFailed);
  const structureState = structure === undefined ? "loading" : !structure ? "none" : structure.quality >= STRUCTURE_SURE ? "sure" : "unsure";
  // Until the cues are read nothing tells a free pad from a taken one, so no suggestion is shown yet.
  const suggested = cuesLoaded ? [...suggestions] : [];
  const keep = cuesLoaded ? ghostPads(suggested, slots, cues).filter((s): s is CueSuggestion => s != null) : [];
  const loading = bar === "loading" || structureState === "loading" || (!cuesLoaded && !cuesFailed);
  const unknown = bar === "failed" || bar === "none" || (!cuesLoaded && cuesFailed);
  const todo: PrepTodo[] = [];
  if (bar === "guess" || bar === "unscored") todo.push("downbeat");
  if (keep.length) todo.push("cues");
  const bassBeat = bassBeatInBar(grid, structure);
  const cuesWait = keep.length > 0 && (bar === "guess" || bar === "unscored" || (bar === "sure" && bassBeat != null && bassBeat !== 1));
  return { bar, structure: structureState, suggested, keep, cuesWait, todo, ready: !loading && !unknown && todo.length === 0, loading, unknown };
}

// ── The bar line ─────────────────────────────────────────────────────────────────────────────────────

/** Where the first bass comes in (the first drop, when a build-up leads into it); null without one. */
export function firstBassTime(structure: Pick<TrackStructure, "sections">): number | null {
  const first = sectionKinds(structure.sections).indexOf("main");
  return first >= 0 ? structure.sections[first].start_s : null;
}

/** Where the bar line is judged: the first bass, else the grid's first downbeat. */
export function referenceTime(grid: BeatGrid, structure: Pick<TrackStructure, "sections"> | null | undefined): number {
  return (structure ? firstBassTime(structure) : null) ?? Math.max(0, timeAtBeat(grid, 0));
}

/** «Σωστό»: the grid's own bar line nearest the reference, stored as the user's downbeat (the grid stays as it is). */
export function acceptedDownbeat(grid: BeatGrid, refS: number, durationS?: number | null): number {
  let v = snapToBar(grid, refS, "nearest");
  if (v < 0) v = snapToBar(grid, refS, "up");
  return Math.max(0, durationS != null && durationS > 0 && v > durationS ? snapToBar(grid, durationS, "down") : v);
}

/** «−1 beat» / «+1 beat»: the bar line one beat earlier or later, as the deck's DOWNBEAT ◀ ▶ moves it. */
export function shiftedDownbeat(grid: BeatGrid, refS: number, dir: -1 | 1, durationS?: number | null): number {
  return downbeatAfter(grid, refS, dir < 0 ? "prev" : "next", durationS);
}

/**
 * Where the first bass falls in the bar (1–4) on this grid: a drop almost always lands on the 1, so another number says
 * the bar line is probably that many beats off. null without a sure structure, a bass entrance or a trusted grid.
 */
export function bassBeatInBar(grid: BeatGrid | null | undefined, structure: TrackStructure | null | undefined): number | null {
  if (!grid || (grid.estimated && !grid.overridden) || !structure || structure.quality < STRUCTURE_SURE) return null;
  const bass = firstBassTime(structure);
  if (bass == null) return null;
  const beat = Math.round(beatPosition(grid, bass));
  return (((beat % 4) + 4) % 4) + 1;
}

/** The downbeat that puts the first bass on the 1: the grid's beat nearest the bass entrance. */
export function bassDownbeat(grid: BeatGrid, structure: Pick<TrackStructure, "sections">): number | null {
  const bass = firstBassTime(structure);
  return bass == null ? null : Math.max(0, timeAtBeat(grid, Math.round(beatPosition(grid, bass))));
}

// ── Keeping the suggested cues ───────────────────────────────────────────────────────────────────────

export interface KeepIo {
  /** The track the page shows now (a write bound to an earlier track is not assigned to this one's pads). */
  trackId(): number | null;
  cues(): readonly TrackCue[];
  slots(): CuePadSlots;
  createCue(input: TrackCueCreate): Promise<TrackCue>;
  deleteCue(cueId: number): Promise<void>;
  assign(slot: number, cueId: number | null): void;
}

export interface KeepResult { kept: { slot: number; cue: TrackCue }[]; failed: number }

/**
 * The KeepIo of a track's cue store. The cues (and the pads read from them) are read from the store again on every call,
 * since a deck key, a pad or the controller may save a cue to the same track while a keep or an undo runs; `known` (the
 * cues at the press, plus this io's own writes) stands in only when the store holds nothing (it was forgotten).
 */
export function storeKeepIo(trackId: number, deps: {
  read(): readonly TrackCue[] | null;
  known: readonly TrackCue[];
  slots(cues: readonly TrackCue[]): CuePadSlots;
  createCue(input: TrackCueCreate): Promise<TrackCue>;
  deleteCue(cueId: number): Promise<void>;
  assign(slot: number, cueId: number | null): void;
}): KeepIo {
  let known = [...deps.known];
  const cues = () => deps.read() ?? known;
  return {
    trackId: () => trackId,
    cues,
    slots: () => deps.slots(cues()),
    createCue: async input => { const cue = await deps.createCue(input); known = [...known.filter(c => c.id !== cue.id), cue]; return cue; },
    deleteCue: async cueId => { await deps.deleteCue(cueId); known = known.filter(c => c.id !== cueId); },
    assign: deps.assign,
  };
}

/**
 * «Κράτα τα cues»: each suggestion becomes an ordinary cue (never entry or exit) on its pad, one after another. Before
 * each write the pad and the saved cues are read again: a pad that holds a cue by now, or a saved cue within a beat of
 * the point, is left alone, so nothing is ever written over an existing cue.
 */
export async function keepSuggested(io: KeepIo, suggestions: readonly CueSuggestion[]): Promise<KeepResult> {
  const trackId = io.trackId();
  const result: KeepResult = { kept: [], failed: 0 };
  for (const s of [...suggestions].sort((a, b) => a.slot - b.slot)) {
    const still = ghostPads([s], io.slots(), io.cues())[s.slot];
    if (!still) continue;
    try {
      const cue = await io.createCue({ position_ms: Math.round(s.time_s * 1000), kind: "cue", label: s.label });
      result.kept.push({ slot: s.slot, cue });
      const occupant = io.slots()[s.slot];
      const free = occupant == null || !io.cues().some(c => c.id === occupant && c.id !== cue.id);
      if (io.trackId() === trackId && free) io.assign(s.slot, cue.id);
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

/**
 * «Αναίρεση»: the kept cues go again (a cue deleted meanwhile is skipped), and their pads empty where they still hold
 * them. The pad is read before the delete: after it the pads (read through the cues, as `loadCuePadSlots` does) no
 * longer name the cue, while the saved layout still would, and ids are given out again.
 */
export async function undoKeep(io: KeepIo, kept: KeepResult["kept"]): Promise<{ removed: number; failed: number }> {
  let removed = 0, failed = 0;
  for (const { slot, cue } of kept) {
    if (!io.cues().some(c => c.id === cue.id)) continue;
    const onPad = io.trackId() === cue.track_id && io.slots()[slot] === cue.id;
    try {
      await io.deleteCue(cue.id);
      removed += 1;
      if (onPad) io.assign(slot, null);
    } catch { failed += 1; }
  }
  return { removed, failed };
}

// ── The walk ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * A track the user moved on from: `done` («Επόμενο» with nothing missing), `checked` («Επόμενο» while something is still
 * missing, unknown or loading: never counted as ready), `skipped` («Παράλειψη»).
 */
export type PrepMark = "done" | "checked" | "skipped";
export interface PrepSession { ids: number[]; at: number; marks: Partial<Record<number, PrepMark>> }

export function startSession(ids: readonly number[]): PrepSession {
  return { ids: [...ids], at: ids.length ? 0 : -1, marks: {} };
}

/** The first unmarked track after `from`, then from the start; null when every track is marked. */
export function nextOpen(session: PrepSession, from: number): number | null {
  const n = session.ids.length;
  for (let step = 1; step <= n; step++) {
    const i = (from + step) % n;
    if (!session.marks[session.ids[i]]) return i;
  }
  return null;
}

/** Marks the current track and moves to the next unmarked one (`at` = -1: the walk is over). */
export function advance(session: PrepSession, mark: PrepMark): PrepSession {
  const id = session.ids[session.at];
  if (id == null) return session;
  const marks = { ...session.marks, [id]: mark };
  const moved = { ...session, marks };
  const next = nextOpen(moved, session.at);
  return { ...moved, at: next ?? -1 };
}

/** Goes to a track of the list (a click); its mark is dropped, so it counts as open again. */
export function goTo(session: PrepSession, index: number): PrepSession {
  if (index < 0 || index >= session.ids.length) return session;
  const marks = { ...session.marks };
  delete marks[session.ids[index]];
  return { ...session, at: index, marks };
}

/** The tracks that are not ready (skipped, or checked with something missing) open again, from the first of them. */
export function reopenSkipped(session: PrepSession): PrepSession {
  const marks: PrepSession["marks"] = {};
  for (const [id, mark] of Object.entries(session.marks)) if (mark === "done") marks[Number(id)] = mark;
  const first = session.ids.findIndex(id => !marks[id]);
  return { ...session, marks, at: first };
}

export function progress(session: PrepSession): { done: number; checked: number; skipped: number; total: number; left: number } {
  let done = 0, checked = 0, skipped = 0;
  for (const id of session.ids) {
    if (session.marks[id] === "done") done += 1;
    else if (session.marks[id] === "checked") checked += 1;
    else if (session.marks[id] === "skipped") skipped += 1;
  }
  return { done, checked, skipped, total: session.ids.length, left: session.ids.length - done - checked - skipped };
}

/** The end screen's counts: a track moved on from while something was missing is never counted as ready. */
export function prepEndCounts(c: Pick<ReturnType<typeof progress>, "done" | "checked" | "skipped">): string {
  const parts = [`Έτοιμα ${c.done}`];
  if (c.checked) parts.push(`ελέγχθηκαν χωρίς να είναι έτοιμα ${c.checked}`);
  parts.push(`παραλείφθηκαν ${c.skipped}`);
  return `${parts.join(", ")}.`;
}

/** A new list for the same source keeps the marks of the tracks still in it and the current track when it is still there. */
export function followList(session: PrepSession | undefined, ids: readonly number[]): PrepSession {
  if (!session) return startSession(ids);
  const keep = new Set(ids);
  const marks: PrepSession["marks"] = {};
  for (const [id, mark] of Object.entries(session.marks)) if (keep.has(Number(id))) marks[Number(id)] = mark;
  const currentId = session.ids[session.at];
  const at = currentId != null && keep.has(currentId) ? ids.indexOf(currentId) : ids.findIndex(id => !marks[id]);
  return { ids: [...ids], at, marks };
}

/** Each source's walk, kept while the app runs (by `sourceKey`): a return to the page goes on where it stopped. */
export const prepSessions = new Map<string, PrepSession>();

/** Tracks left the library: their ids are given out again, so no walk may keep them or their marks. */
export function forgetPrepTracks(trackIds: readonly number[]): void {
  const gone = new Set(trackIds);
  for (const [key, session] of prepSessions) {
    if (session.ids.some(id => gone.has(id))) prepSessions.set(key, followList(session, session.ids.filter(id => !gone.has(id))));
  }
}

// ── Keys ─────────────────────────────────────────────────────────────────────────────────────────────

export type PrepAction = "accept" | "earlier" | "later" | "bass" | "keep" | "next" | "skip" | "deckA" | "deckB";

/** The page's keys, by physical key (a Greek layout gives Greek letters in `key`). Shown as caps by `PREP_KEYS`. */
const KEY_CODES: Record<string, PrepAction> = {
  KeyD: "accept", BracketLeft: "earlier", BracketRight: "later", KeyM: "bass",
  KeyK: "keep", Enter: "next", NumpadEnter: "next", KeyP: "skip", KeyA: "deckA", KeyB: "deckB",
};

/** The caps each action shows. */
export const PREP_KEYS: Record<PrepAction, string> = {
  accept: "D", earlier: "[", later: "]", bass: "M", keep: "K", next: "Enter", skip: "P", deckA: "A", deckB: "B",
};

/**
 * The action a key press asks for, or null. No modifier (Shift, ⌘, Ctrl, ⌥), no repeat, and Enter only when it would
 * not press a focused button or link (that keeps its own activation). The deck keys (Space, the arrows, 1–8, I, O, C)
 * are never taken. The caller also checks `isTypingTarget`.
 */
export function prepKeyAction(e: { code: string; shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; repeat?: boolean; targetTag?: string }): PrepAction | null {
  if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return null;
  const action = KEY_CODES[e.code];
  if (!action) return null;
  if (action === "next" && (e.targetTag === "BUTTON" || e.targetTag === "A")) return null;
  return action;
}

// ── Hand-over from the Library ───────────────────────────────────────────────────────────────────────

let handed: { ids: string; tracks: unknown[] } | null = null;
/** A Library selection goes to the page with its rows already read; the address carries the ids for a reload. */
export function handOffTracks<T extends { id: number }>(tracks: readonly T[]): void {
  handed = { ids: tracks.slice(0, PREP_MAX).map(t => t.id).join(","), tracks: tracks.slice(0, PREP_MAX) };
}
/**
 * The handed rows when they are exactly these ids (else the page reads them itself). Only a look: a read that is
 * dropped (React's development double effect) leaves them for the next one, and the page drops them once its list landed.
 */
export function handedTracks<T>(ids: readonly number[]): T[] | null {
  return handed && handed.ids === ids.join(",") ? (handed.tracks as T[]) : null;
}
export function dropHandedTracks(): void { handed = null; }
