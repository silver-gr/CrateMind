// A set played as one continuous mix: a module store with a pure reducer (`nextStep`) and the conductor loop
// (`runConductor`) that the headless <MixConductor/> runs. Timers are wake-ups, never clocks: every step re-reads the
// audio clock. The runner (`transitionRunner.ts`) executes each transition; this file decides when and what.
import { useSyncExternalStore } from "react";
import { barSeconds, snapToBar, timeAfterBars } from "../beatGrid";
import type { DeckId, DeckSlots, LoadOptions } from "../player";
import { getCrossfaderCurve, mixCentreRoom } from "../mixer";
import { MIX_COPY } from "../transitions/copy";
import { cutPoint, planTransition, tempoMatchRate, type LaneInput, type TransitionPlan } from "../transitions/planner";
import { PRESETS } from "../transitions/presets";
import { recipeOf } from "../transitions/recipePlacement";
import { swapBar, type LaneStructure } from "../transitions/structurePlacement";
import type { Preset, SetTransition, TransitionParams } from "../transitions/types";
import type { Track } from "../types";
import type { DeckTransport } from "./deckTransport";
import { activeRunner, armTransition, type Armed, type ArmError, type RunnerDeps, type RunnerResult } from "./transitionRunner";

export type MixStatus = "idle" | "loading" | "playing" | "armed" | "transitioning" | "stopping";
export interface QueueEntry { trackId: number; track: Track; transition: SetTransition | null }

export type PlannedWindow = Pick<TransitionPlan,
  "kind" | "outStartS" | "outEndS" | "inStartS" | "inEndS" | "bars" | "windowAudioS" | "rateIn"
> & { provisional: boolean };

export function windowOf(plan: TransitionPlan, provisional: boolean): PlannedWindow {
  const { kind, outStartS, outEndS, inStartS, inEndS, bars, windowAudioS, rateIn } = plan;
  return { kind, outStartS, outEndS, inStartS, inEndS, bars, windowAudioS, rateIn, provisional };
}

export interface MixSession {
  /** Bumped on every start; the conductor sets a session up once per id. */
  id: number;
  status: MixStatus;
  mode: "set" | "preview";
  setId: number | null;
  setTitle: string;
  /** From the playing track on; `transition` leads from this entry to the next one. */
  queue: QueueEntry[];
  index: number;
  currentDeck: DeckId;
  /** The track each deck must hold; `token` is the slot token once seen (ADOPT / TO_LOAD before that). */
  expected: Record<DeckId, { trackId: number; token: number } | null>;
  ready: Record<DeckId, boolean>;
  /** Audio time of the next hand-over (planned while playing, the runner's T0 once armed). */
  transitionAt: number | null;
  /** The conductor's latest plan, fixed to the runner's window once armed. */
  window: PlannedWindow | null;
  transitionPreset: Preset | null;
  restore: { keylock: Record<DeckId, boolean>; range: Record<DeckId, number> } | null;
  error: string | null;
  /** Bumped whenever the conductor must (re-)arm. */
  attempt: number;
  /** Missed arm deadlines for this transition (one re-plan, then a cut, then a stop). */
  replans: number;
  /** The next hand-over is a cut at outEnd (late readiness or a second missed deadline). */
  forceCut: boolean;
  /** «Παράλειψη» was used for this transition (at most once). */
  skipped: boolean;
  /** «Απλή αναπαραγωγή»: whole tracks at their own tempo, a 4-bar fade, no cues, no saved transitions. */
  plain: boolean;
  /** A list session keeps going with the recommender's next track when its list ends (lib/mix/endlessFeed.ts). */
  endless: boolean;
  /** A live bracket drag's window for the pair (`from`, `to`), set only by an accepted `override` event; it wins over
   *  the pair's saved anchors and bars until the hand-over, a stop or the end. Readers test `override == null`. */
  override: LiveOverride | null;
}

/** The window a live bracket drag chose for the playing pair (source seconds on each track, whole bars). */
export type LiveOverride = { from: number; to: number; outStartS: number; inStartS: number; bars: number };

/** Expected-slot tokens before a real one is seen: the caller loaded it (ADOPT; a loaded slot's token is ≥ 1) or the conductor must (TO_LOAD). */
export const ADOPT = 0;
export const TO_LOAD = -1;

export const MIX_MESSAGES = {
  notLoaded: MIX_COPY.notLoaded,
  deckChanged: "Η μίξη σταμάτησε: άλλαξε το deck",
  trackRemoved: "Η μίξη σταμάτησε: το κομμάτι αφαιρέθηκε από το set",
  armFailed: "Η μίξη σταμάτησε: η μετάβαση δεν ξεκίνησε εγκαίρως",
  takeover: "Η μίξη σταμάτησε: χειροκίνητος έλεγχος",
} as const;

export interface StartInput {
  mode: "set" | "preview"; setId: number | null; setTitle: string; tracks: Track[]; transitions: SetTransition[]; startIndex: number;
  restore: MixSession["restore"];
  plain?: boolean;
  endless?: boolean;
  deck?: DeckId;
}

/** The incoming deck as the conductor sees it: ready and paused, playing (the user took it), or not ready. */
export type IncomingState = "idle" | "playing" | "unready";

export type MixEvent =
  | ({ type: "start"; id: number } & StartInput)
  | { type: "ready"; deck: DeckId }
  /** `t0` / `outEnd`: audio times the planned window starts / the outgoing deck reaches the plan's end (null: not playing).
   *  `incoming` (absent: idle) gates the arm. */
  | { type: "tick"; now: number; t0: number | null; outEnd: number | null; incoming?: IncomingState; window?: PlannedWindow | null }
  | { type: "armed"; t0: number; window: PlannedWindow }
  | { type: "armFailed"; error: ArmError; incoming?: IncomingState }
  /** `started`: the window had begun when the runner aborted (it left the incoming deck playing). */
  | { type: "transitionDone"; result: RunnerResult; reason: string | null; started?: boolean }
  | { type: "slotChanged"; deck: DeckId; token: number; trackId: number }
  | { type: "ejected"; deck: DeckId }
  | { type: "readyTimeout" }
  | { type: "setChanged"; tracks: Track[]; transitions: SetTransition[] }
  /** A live bracket drag (lib/mix/liveBrackets.ts): `now` is the audio clock the sender read. */
  | ({ type: "override"; session: number; now: number } & LiveOverride)
  /** A live save answered: the saved row replaces the pair's transition in the playing queue. */
  | { type: "pairSaved"; transition: SetTransition }
  | { type: "setEndless"; on: boolean }
  /** `outPlaying`: the current deck is playing (a paused deck never skips). */
  | { type: "skip"; now: number; outPlaying: boolean }
  | { type: "stop"; reason: string }
  | { type: "stopped" }
  | { type: "ended" };

/** Arm no later than 4 s before the window, and at least 8 s before the plan's end; give up 2 s before that end. */
const ARM_LEAD_S = 4;
const ARM_BEFORE_END_S = 8;
const LAST_CHANCE_S = 2;
/** The audio time a set mix arms a pair at: its window starts at `t0` and the outgoing track reaches the plan's end at `outEnd`. */
export const armDeadline = (t0: number, outEnd: number): number => Math.min(t0 - ARM_LEAD_S, outEnd - ARM_BEFORE_END_S);
/** A live override needs the window more than this far ahead: no arm happens earlier (the deadline is ≥ t0 − 8). */
export const LIVE_LOCK_S = ARM_BEFORE_END_S;
/** Anchors this close count as the same (a saved row against the override). */
const ANCHOR_EPS = 0.001;
/** The same saved row read again (a saved row's every edit moves `updated_at`; a row never saved has none). */
const sameRow = (a: SetTransition | null, b: SetTransition | null): boolean => a === b || (a != null && b != null
  && a.updated_at === b.updated_at && a.preset === b.preset && a.bars === b.bars
  && a.out_anchor_s === b.out_anchor_s && a.in_anchor_s === b.in_anchor_s);

const IDLE: MixSession = {
  id: 0, status: "idle", mode: "set", setId: null, setTitle: "", queue: [], index: 0, currentDeck: "A", expected: { A: null, B: null },
  ready: { A: false, B: false }, transitionAt: null, window: null, transitionPreset: null, restore: null, error: null, attempt: 0, replans: 0,
  forceCut: false, skipped: false, plain: false, endless: false, override: null,
};

export const otherDeck = (d: DeckId): DeckId => (d === "A" ? "B" : "A");
const live = (s: MixSession) => s.status !== "idle" && s.status !== "stopping";
const stopWith = (s: MixSession, error: string | null): MixSession => ({ ...s, status: "stopping", window: null, error, override: null });

function toQueue(tracks: Track[], transitions: SetTransition[]): QueueEntry[] {
  return tracks.map((track, i) => {
    const to = tracks[i + 1];
    const transition = to ? transitions.find(t => t.from_track_id === track.id && t.to_track_id === to.id) ?? null : null;
    return { trackId: track.id, track, transition };
  });
}
const presetOf = (e: QueueEntry | undefined): Preset | null => (e ? e.transition?.preset ?? "fade" : null);
/** The armed window has begun by the audio clock, though the next tick has not turned the status yet. */
export const inTransitionWindow = (s: MixSession, now: number): boolean =>
  s.status === "transitioning" || (s.status === "armed" && s.transitionAt != null && now >= s.transitionAt);
/** «Παράλειψη» is possible: once per transition, the current deck playing, the next deck ready, and never once the
 *  window has begun. */
export const canSkip = (s: MixSession, now: number, outPlaying: boolean): boolean =>
  (s.status === "playing" || s.status === "armed") && outPlaying && !s.skipped && !!s.queue[s.index + 1]
  && s.ready[otherDeck(s.currentDeck)] && !inTransitionWindow(s, now);
const validAnchor = (x: number) => Number.isFinite(x) && x >= 0;
const sameOverride = (a: LiveOverride, b: LiveOverride) =>
  a.from === b.from && a.to === b.to && a.outStartS === b.outStartS && a.inStartS === b.inStartS && a.bars === b.bars;
/** Fresh per-transition bookkeeping (the override is the pair's, not the attempt's: it is kept). */
const freshPair = { transitionAt: null, window: null, replans: 0, forceCut: false, skipped: false } as const;

function sameWindow(a: PlannedWindow | null, b: PlannedWindow | null): boolean {
  if (a == null || b == null) return a == null && b == null;
  return a.kind === b.kind && a.outStartS === b.outStartS && a.outEndS === b.outEndS
    && a.inStartS === b.inStartS && a.inEndS === b.inEndS && a.bars === b.bars
    && a.windowAudioS === b.windowAudioS && a.rateIn === b.rateIn && a.provisional === b.provisional;
}

function withWindow(s: MixSession, t0: number | null, window = s.window): MixSession {
  const same = sameWindow(s.window, window);
  if (t0 === s.transitionAt && same) return s;
  return { ...s, transitionAt: t0, window: same ? s.window : window };
}

/** Pure: the session after one event. Returns `s` itself when nothing changes. */
export function nextStep(s: MixSession, e: MixEvent): MixSession {
  switch (e.type) {
    case "start": {
      const queue = toQueue(e.tracks.slice(Math.max(0, e.startIndex)), e.plain ? [] : e.transitions);
      if (!queue.length) return s;
      const currentDeck = e.deck ?? "A";
      const expected: MixSession["expected"] = { A: null, B: null };
      expected[currentDeck] = { trackId: queue[0].trackId, token: ADOPT };
      if (queue[1]) expected[otherDeck(currentDeck)] = { trackId: queue[1].trackId, token: ADOPT };
      return {
        ...IDLE, id: e.id, plain: e.plain ?? false, endless: !!e.endless && e.mode === "set" && e.setId === null, status: "loading", mode: e.mode, setId: e.setId, setTitle: e.setTitle, queue, index: 0, currentDeck,
        expected,
        transitionPreset: presetOf(queue[0]),
        // Replacing a live session keeps the user's values from before the first one.
        restore: live(s) && s.restore ? s.restore : e.restore,
      };
    }
    case "ready": {
      if (!live(s) || !s.expected[e.deck] || s.ready[e.deck]) return s;
      const ready = { ...s.ready, [e.deck]: true };
      const next = s.queue[s.index + 1];
      const both = ready[s.currentDeck] && (!next || ready[otherDeck(s.currentDeck)]);
      return { ...s, ready, status: s.status === "loading" && both ? "playing" : s.status };
    }
    case "tick": {
      if (s.status === "armed") return s.transitionAt != null && e.now >= s.transitionAt ? { ...s, status: "transitioning" } : s;
      // Loading with the current deck playing: the readiness policy already runs (the next deck may be the slow one).
      if (s.status !== "playing" && !(s.status === "loading" && s.ready[s.currentDeck])) return s;
      const base = withWindow(s, e.t0, e.window);
      if (!s.queue[s.index + 1] || e.t0 == null || e.outEnd == null) return base;
      const deadline = s.mode === "preview" ? -Infinity : armDeadline(e.t0, e.outEnd);
      if (e.now < deadline) return base;
      if (s.status === "playing" && s.ready[otherDeck(s.currentDeck)]) {
        // The user is playing the next deck (e.g. pre-listening): the mix cannot take it, so it hands control back.
        if (e.incoming === "playing") return stopWith(base, MIX_MESSAGES.takeover);
        if (e.incoming !== "unready") return { ...base, status: "armed", attempt: s.attempt + 1 };
      }
      if (e.now >= e.outEnd - LAST_CHANCE_S) return stopWith(base, MIX_MESSAGES.notLoaded);
      return base.forceCut ? base : { ...base, forceCut: true };
    }
    case "armed":
      return s.status === "armed" ? withWindow(s, e.t0, e.window) : s;
    case "armFailed": {
      if (s.status !== "armed") return s;
      if (e.incoming === "playing") return stopWith(s, MIX_MESSAGES.takeover);
      // Transient: the next tick re-arms only once the incoming deck is ready and paused (bounded by outEnd − 2 s).
      if (e.error === "not-ready") return { ...s, status: "playing" };
      if (s.replans === 0) return { ...s, replans: 1, attempt: s.attempt + 1 };
      if (!s.forceCut) return { ...s, replans: 2, forceCut: true, attempt: s.attempt + 1 };
      return stopWith(s, MIX_MESSAGES.armFailed);
    }
    case "transitionDone": {
      if (s.status !== "armed" && s.status !== "transitioning") return s;
      if (e.result === "aborted") {
        // The outgoing tempo moved before T0: plan again. After T0 the runner left the incoming deck playing: hand over.
        // Decided by the runner's audio time, not the status, which turns "transitioning" only on the next tick.
        if (e.reason !== "rate-changed") return stopWith(s, MIX_MESSAGES.takeover);
        if (!e.started) {
          // A «Παράλειψη» undone by a tempo move is tried once more right away; otherwise the usual deadline applies.
          if (s.skipped && s.replans < 1) return { ...s, status: "armed", ...freshPair, skipped: true, replans: 1, attempt: s.attempt + 1 };
          return { ...s, status: "playing", ...freshPair };
        }
      }
      const index = s.index + 1;
      const freed = s.currentDeck;
      const after = s.queue[index + 1];
      return {
        ...s, ...freshPair, override: null, status: "playing", index, currentDeck: otherDeck(freed),
        expected: { ...s.expected, [freed]: after ? { trackId: after.trackId, token: TO_LOAD } : null },
        ready: { ...s.ready, [freed]: false }, transitionPreset: presetOf(s.queue[index + 1] ? s.queue[index] : undefined),
      };
    }
    case "slotChanged": {
      const exp = s.expected[e.deck];
      if (!live(s) || !exp) return s;
      if (exp.token <= ADOPT) return e.trackId === exp.trackId ? { ...s, expected: { ...s.expected, [e.deck]: { trackId: exp.trackId, token: e.token } } } : s;
      return e.trackId === exp.trackId && e.token === exp.token ? s : stopWith(s, MIX_MESSAGES.deckChanged);
    }
    case "ejected":
      return live(s) && s.expected[e.deck] ? stopWith(s, MIX_MESSAGES.deckChanged) : s;
    case "readyTimeout":
      return live(s) ? stopWith(s, MIX_MESSAGES.notLoaded) : s;
    case "setChanged": {
      if (!live(s)) return s;
      const cur = s.queue[s.index];
      const entries = toQueue(e.tracks, s.plain ? [] : e.transitions);
      const pos = entries.findIndex(q => q.trackId === cur.trackId);
      if (pos < 0) return stopWith(s, MIX_MESSAGES.trackRemoved);
      let queue = entries.slice(pos);
      const committed = s.status === "armed" || s.status === "transitioning";
      const oldNext = s.queue[s.index + 1];
      if (committed && oldNext && queue[1]?.trackId !== oldNext.trackId) {
        // The armed pair plays out; the new order resumes after the incoming track, or after the playing track's new
        // place when the incoming one left the set (its own transition is gone: the default fade).
        const npos = entries.findIndex(q => q.trackId === oldNext.trackId);
        const rest = npos >= 0 ? entries.slice(npos) : [{ ...oldNext, transition: null }, ...entries.slice(pos + 1)];
        queue = [{ ...queue[0], transition: cur.transition }, ...rest];
      }
      const nextDeck = otherDeck(s.currentDeck);
      const next = queue[1];
      let { expected, ready } = s;
      if (!committed && (s.expected[nextDeck]?.trackId ?? null) !== (next?.trackId ?? null)) {
        expected = { ...expected, [nextDeck]: next ? { trackId: next.trackId, token: TO_LOAD } : null };
        ready = { ...ready, [nextDeck]: false };
      }
      // The override stays only for the same pair, and in a set mix only while the pair's row carries its window or
      // comes back unchanged (another pair's edit, a live save in flight or failed, a pair without a row): an editor
      // save or «Επαναφορά σε Αυτόματο» of the pair changes the row, and wins.
      const o = s.override;
      const row = queue[0].transition;
      const keep = o != null && queue[0].trackId === o.from && next?.trackId === o.to && (s.setId === null || (row != null
        && row.out_anchor_s != null && Math.abs(row.out_anchor_s - o.outStartS) <= ANCHOR_EPS
        && row.in_anchor_s != null && Math.abs(row.in_anchor_s - o.inStartS) <= ANCHOR_EPS && row.bars === o.bars)
        || sameRow(row, cur.transition));
      return {
        ...s, queue, index: 0, expected, ready, window: committed ? s.window : null, transitionPreset: presetOf(next ? queue[0] : undefined),
        override: keep ? o : null,
      };
    }
    case "override": {
      const w = s.window;
      if (s.mode !== "set" || s.status !== "playing" || e.session !== s.id || s.skipped || s.plain || s.forceCut
        || w == null || w.kind !== "mix" || w.provisional
        || s.queue[s.index]?.trackId !== e.from || s.queue[s.index + 1]?.trackId !== e.to
        || s.transitionAt == null || !(s.transitionAt - e.now > LIVE_LOCK_S)
        || !validAnchor(e.outStartS) || !validAnchor(e.inStartS) || !Number.isInteger(e.bars) || e.bars < 1) return s;
      const o: LiveOverride = { from: e.from, to: e.to, outStartS: e.outStartS, inStartS: e.inStartS, bars: e.bars };
      return s.override != null && sameOverride(s.override, o) ? s : { ...s, override: o };
    }
    case "pairSaved": {
      const t = e.transition;
      // A plain session never carries a transition.
      if (!live(s) || s.plain || s.setId !== t.set_id) return s;
      let hit = false;
      const queue = s.queue.map((q, i) => {
        if (q.trackId !== t.from_track_id || s.queue[i + 1]?.trackId !== t.to_track_id) return q;
        hit = true;
        return { ...q, transition: t };
      });
      if (!hit) return s;
      return { ...s, queue, transitionPreset: presetOf(queue[s.index + 1] ? queue[s.index] : undefined) };
    }
    case "setEndless":
      return live(s) && s.mode === "set" && s.setId === null && s.endless !== e.on ? { ...s, endless: e.on } : s;
    case "skip":
      return canSkip(s, e.now, e.outPlaying) ? { ...s, status: "armed", skipped: true, attempt: s.attempt + 1 } : s;
    case "stop":
      return live(s) ? stopWith(s, null) : s;
    case "stopped":
      return s.status === "stopping" ? { ...s, status: "idle", transitionAt: null, window: null, override: null } : s;
    case "ended": {
      if (!live(s)) return s;
      if (s.index >= s.queue.length - 1) return { ...s, status: "idle", transitionAt: null, window: null, override: null };
      return s.status === "playing" ? stopWith(s, MIX_MESSAGES.armFailed) : s;
    }
  }
}

// ---- store ---------------------------------------------------------------------------------------------------

let state: MixSession = IDLE;
let seq = 0;
const listeners = new Set<() => void>();
export function dispatchMix(e: MixEvent): void {
  const next = nextStep(state, e);
  if (next === state) return;
  state = next;
  listeners.forEach(l => l());
}
export const getMixSession = (): MixSession => state;
export function subscribeMix(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
export const useMixSession = (): MixSession => useSyncExternalStore(subscribeMix, getMixSession, getMixSession);
/** Status only, so the app shell re-renders on status changes, not on every countdown tick. */
export const useMixStatus = (): MixStatus => useSyncExternalStore(subscribeMix, () => state.status, () => state.status);

/** The conductor's audio clock, for the countdown; 0 without a conductor. */
let clock: () => number = () => 0;
export const mixClock = (): number => clock();
/** The conductor's deck transports; none without a conductor. */
let transports: (deck: DeckId) => DeckTransport | null = () => null;
/** The session's current deck is playing (gates «Παράλειψη»). */
export const mixOutPlaying = (): boolean => transports(state.currentDeck)?.playing ?? false;

/** Adopts the first deck or pair already loaded by the caller. */
export function startMixSession(input: StartInput): void { dispatchMix({ type: "start", id: ++seq, ...input }); }
export function stopMixSession(reason: string): void { dispatchMix({ type: "stop", reason }); }
export function setMixEndless(on: boolean): void { dispatchMix({ type: "setEndless", on }); }
export function skipToTransition(): void { dispatchMix({ type: "skip", now: mixClock(), outPlaying: mixOutPlaying() }); }
export function notifyMixSetChanged(setId: number, tracks: Track[], transitions: SetTransition[]): void {
  if (state.setId === setId) dispatchMix({ type: "setChanged", tracks, transitions });
}

// Polite screen-reader announcements of state changes, read by the region AppShell mounts permanently.
let announcement = "";
const announceListeners = new Set<() => void>();
export function announceMix(text: string): void { announcement = text; announceListeners.forEach(l => l()); }
const subscribeAnnouncement = (l: () => void) => { announceListeners.add(l); return () => { announceListeners.delete(l); }; };
export const useMixAnnouncement = (): string => useSyncExternalStore(subscribeAnnouncement, () => announcement, () => announcement);

// ---- conductor -----------------------------------------------------------------------------------------------

export interface ConductorDeps extends RunnerDeps {
  setDeckKeylock(deck: DeckId, on: boolean): void;
  setCrossfader(value: number): void;
  /** The player's slots as last rendered. */
  slots(): DeckSlots;
  load(deck: DeckId, track: Track, opts: LoadOptions): boolean;
  toast(message: string): void;
  announce(message: string): void;
  /** Wall clock in ms for the load timeout (default `performance.now`): a suspended audio clock must not stall it. */
  wallNow?(): number;
  /** A track's structure for «Χρονισμός από τη δομή»: null when the switch is off or it has none, undefined while loading. */
  structure?(trackId: number): LaneStructure | null | undefined;
  /** Where a track's last audible sound ends (source seconds), whatever the switch says; null or undefined while unknown. */
  soundEnd?(trackId: number): number | null | undefined;
  /** Per-device intro before the incoming bass, read only alongside structure timing on a ready mixing lane. */
  intro?(trackId: number): 16 | 32 | null;
}
export interface Conductor { step(): void; dispose(): void }

const TICK_MS = 250;
/** After ending a ramp-back: the mixer change reaches the deck on the next render, then the plan reads the settled rate. */
const SETTLE_MS = 100;
const MAX_ROUNDS = 8;
const ANNOUNCE_AHEAD_S = 30;
const PREVIEW_LEAD_BARS = 4;
const PREVIEW_TAIL_BARS = 2;
const SEEK_EPS = 0.001;
/** A first load (set: the playing track; preview: either track) not ready after this long stops the session. */
const READY_TIMEOUT_MS = 15_000;
/** A preview waits this long (from its first try) for the pair's structures, then starts without them. */
export const STRUCTURE_WAIT_MS = 1500;
/** A row-less pair (e.g. right after a reorder) mixes as «Ξεθώριασμα». */
const DEFAULT_PARAMS: TransitionParams = { ...PRESETS.fade, preset: "fade", out_anchor_s: null, in_anchor_s: null, tempo_match: true };
/** «Απλή αναπαραγωγή»: the incoming track from 0:00 (wins over cues and structure) at its own tempo (no rate: pitch 0). */
export const PLAIN_PARAMS: TransitionParams = { ...PRESETS.fade, preset: "fade", out_anchor_s: null, in_anchor_s: 0, tempo_match: false };

export const laneOf = (t: DeckTransport): LaneInput =>
  ({ trackId: t.trackId ?? 0, grid: t.grid, duration: t.duration, cues: t.cues, rate: t.rate, onEngine: t.onEngine });
/** The playing pair's parameters before an override or an anchor: what the conductor's plan starts from. */
export function pairParams(s: MixSession): TransitionParams {
  return s.plain ? PLAIN_PARAMS : s.queue[s.index]?.transition ?? DEFAULT_PARAMS;
}
/** A recipe's length away from its own place. «Αυτόματο» can ask 48 bars: while the next deck loads, counting them back from
 *  the track's end would call that deck late, and cut, a minute early, and its cut after a late call would move that much on
 *  once the deck is ready; a saved window keeps its bars in both. A «Παράλειψη» asks for the next track now, saved or not. */
const UNPLACED_BARS = 8;
/** The saved start of a recipe shortened to `bars` from `outS` on: moved on with the change, so the same bass still lands on it. */
function startFor(bars: number, p: TransitionParams, out: DeckTransport, inn: DeckTransport | null, outS: number): number | null {
  const at = p.in_anchor_s;
  if (at == null || !out.grid || !inn?.grid) return at;
  const barS = barSeconds(out.grid, outS), inBarS = barSeconds(inn.grid, at);
  const rateIn = (p.tempo_match ? tempoMatchRate(240 / barS, out.rate, 240 / inBarS) : null) ?? 1;
  const change = (n: number) => swapBar(p.eq_curve, p.filter_curve, n, p.volume_curve);
  return timeAfterBars(inn.grid, at, ((change(p.bars) - change(bars)) * (barS / out.rate) * rateIn) / inBarS);
}
/** A cut where the mix window would have ended, or at `atS`. */
const asCut = (p: TransitionPlan, atS = p.outEndS): TransitionPlan => p.kind === "cut" ? p
  : { ...p, kind: "cut", outStartS: atS, outEndS: atS, inEndS: p.inStartS, windowAudioS: 0, bars: 0, rateIn: null, loop: null, curves: null };

/** One session set up per id, across conductor instances (StrictMode, remounts). */
let preparedSession = 0;

/**
 * The effect loop behind <MixConductor/>: reads the store, the slots and the deck transports on every wake-up and
 * acts (pre-loads, plans, arms, restores). Store changes and `step()` (slot changes) wake it; while a session is
 * live a 250 ms wake-up keeps it ticking. `dispose()` aborts the live runner.
 */
export function runConductor(deps: ConductorDeps): Conductor {
  let disposed = false;
  let stepping = false;
  let again = false;
  let timer: (() => void) | null = null;
  let session = 0; // the session this conductor is driving
  let runner: Armed | null = null;
  let runnerAttempt = -1;
  const requested: Record<DeckId, number | null> = { A: null, B: null };
  let preview: { stage: "idle" | "seeking" | "starting" | "running"; detach: () => void } = { stage: "idle", detach: () => {} };
  let previewStopAt: number | null = null;
  let announcedFor = "";
  let loadingSince: { id: number; at: number } | null = null;
  let structureWait: { id: number; at: number } | null = null;
  /** Preview: the window start the outgoing deck was seeked for. */
  let previewOutS: number | null = null;
  const wallNow = () => (deps.wallNow ? deps.wallNow() : performance.now());
  clock = deps.now;
  transports = deps.transport;

  const wake = (ms: number) => {
    timer?.();
    timer = disposed ? null : deps.setTimer(() => { timer = null; step(); }, ms);
  };
  // Store changes are handled on a 0 ms wake-up: a click handler's loads render before it, so the slots are current.
  const unsubscribe = subscribeMix(() => { if (stepping) again = true; else wake(0); });

  function step() {
    if (disposed) return;
    if (stepping) { again = true; return; }
    stepping = true;
    try {
      for (let i = 0; i < MAX_ROUNDS; i++) {
        again = false;
        once();
        if (!again || disposed) break;
      }
    } finally { stepping = false; }
    if (!disposed && state.status !== "idle") wake(TICK_MS);
  }

  function teardown(ended: MixSession | null) {
    preview.detach();
    preview = { stage: "idle", detach: () => {} };
    previewStopAt = null;
    previewOutS = null;
    activeRunner.current?.dispose();
    runner = null;
    runnerAttempt = -1;
    requested.A = requested.B = null;
    session = 0;
    if (!ended) return; // replaced by a new session: it keeps the restore and sets itself up
    if (ended.mode === "preview") for (const d of ["A", "B"] as const) deps.transport(d)?.pause();
    const r = ended.restore;
    if (r) {
      for (const d of ["A", "B"] as const) {
        deps.setDeckKeylock(d, r.keylock[d]);
        if (deps.getMixer().fx[d].range !== r.range[d]) deps.setDeckRangePitch(d, r.range[d], 0);
      }
    }
    if (ended.error) deps.toast(ended.error);
    const finished = ended.status === "idle"; // the last track ended; a stop goes through "stopping"
    deps.announce(ended.error ?? (ended.mode === "preview" ? "Η προεπισκόπηση σταμάτησε" : finished ? "Η μίξη τελείωσε" : "Η μίξη σταμάτησε"));
    preparedSession = 0;
  }

  function setUp(s: MixSession) {
    session = s.id;
    if (preparedSession === s.id) return;
    preparedSession = s.id;
    deps.setDeckKeylock("A", true);
    deps.setDeckKeylock("B", true);
    const m = deps.getMixer();
    if (s.plain) for (const d of ["A", "B"] as const) if (m.fx[d].pitch !== 0) deps.setDeckRangePitch(d, m.fx[d].range, 0);
    if (!m.midiConnected) deps.setCrossfader(0);
    const xf = m.midiConnected ? m.crossfader : 0;
    if (m.volume.A === 0 || m.volume.B === 0 || Math.abs(xf) > mixCentreRoom(getCrossfaderCurve())) deps.toast("Για τη μίξη: ανέβασε τα faders και των δύο decks και κέντραρε το crossfader");
    deps.announce(s.mode === "preview" ? "Η προεπισκόπηση ξεκίνησε" : "Η μίξη ξεκίνησε");
  }

  /** Adopts the expected loads, pre-loads what the conductor owes, reports ejects and foreign loads. */
  function syncSlots(s: MixSession) {
    const slots = deps.slots();
    for (const d of ["A", "B"] as const) {
      const exp = s.expected[d];
      if (!exp) { requested[d] = null; continue; }
      const slot = slots[d];
      if (exp.token <= ADOPT) {
        if (slot.track?.id === exp.trackId) dispatchMix({ type: "slotChanged", deck: d, token: slot.token, trackId: exp.trackId });
        else if (exp.token === TO_LOAD && requested[d] !== exp.trackId) {
          const entry = s.queue.find(q => q.trackId === exp.trackId);
          requested[d] = exp.trackId;
          if (entry) deps.load(d, entry.track, { play: false, placed: "deck" });
        }
        continue;
      }
      if (!slot.track) dispatchMix({ type: "ejected", deck: d });
      else if (slot.track.id !== exp.trackId || slot.token !== exp.token) dispatchMix({ type: "slotChanged", deck: d, token: slot.token, trackId: slot.track.id });
    }
  }

  function syncReady(s: MixSession) {
    for (const d of ["A", "B"] as const) {
      const exp = s.expected[d];
      if (!exp || exp.token <= ADOPT || s.ready[d]) continue;
      const t = deps.transport(d);
      if (t?.ready && t.trackId === exp.trackId) dispatchMix({ type: "ready", deck: d });
    }
  }

  /** The first load cannot complete: an adopted deck that is still not ready reports a media error. */
  function loadFailed(s: MixSession): boolean {
    const decks: DeckId[] = s.mode === "set" ? [s.currentDeck] : ["A", "B"];
    return decks.some(d => {
      const exp = s.expected[d];
      if (!exp || s.ready[d] || exp.token <= ADOPT) return false;
      const t = deps.transport(d);
      return t?.trackId === exp.trackId && !!t.media?.error;
    });
  }

  /** Loading that never completes stops the session (`readyTimeout`); set mode only waits for the playing track here,
   *  the next one goes through the arm deadline policy. */
  function watchLoading(s: MixSession) {
    const at = wallNow();
    if (loadingSince?.id !== s.id) loadingSince = { id: s.id, at };
    if (loadFailed(s) || at - loadingSince.at >= READY_TIMEOUT_MS) dispatchMix({ type: "readyTimeout" });
  }

  function incomingOf(s: MixSession): IncomingState {
    const t = deps.transport(otherDeck(s.currentDeck));
    if (!t?.media) return "unready";
    if (t.playing) return "playing";
    return t.ready ? "idle" : "unready";
  }

  /** The plan for the current pair; the incoming lane is provisional (outgoing grid, unbounded) until that deck is ready. */
  function planFor(s: MixSession, outAnchor: number | null = null): { plan: TransitionPlan; out: DeckTransport; inReady: boolean } | null {
    const entry = s.queue[s.index];
    const out = deps.transport(s.currentDeck);
    const inn = deps.transport(otherDeck(s.currentDeck));
    if (!entry || !s.queue[s.index + 1] || !out?.media) return null;
    const inReady = s.ready[otherDeck(s.currentDeck)] && inn?.ready === true;
    const inLane: LaneInput = inReady && inn ? (s.plain ? { ...laneOf(inn), cues: [] } : laneOf(inn))
      : { trackId: 0, grid: out.grid, duration: Number.MAX_VALUE, cues: [], rate: 1, onEngine: out.onEngine };
    let params = pairParams(s);
    const o = s.override;
    if (o != null && o.from === entry.trackId && o.to === s.queue[s.index + 1].trackId) {
      params = { ...params, out_anchor_s: o.outStartS, in_anchor_s: o.inStartS, bars: o.bars };
    }
    // Behind the playhead (a set mix, no «Παράλειψη» anchor, no forced cut): an outgoing anchor less than 1 s of audio
    // ahead could only be armed on a failure path, so the pair is planned without it.
    const guarded = outAnchor == null && !s.forceCut && !s.plain && s.mode === "set";
    const aheadS = out.position() + out.rate;
    let dropped = false;
    if (guarded && params.out_anchor_s != null && params.out_anchor_s < aheadS) {
      params = { ...params, out_anchor_s: null };
      dropped = true;
    }
    if (recipeOf(params) && params.bars > UNPLACED_BARS) {
      if (outAnchor != null) params = { ...params, bars: UNPLACED_BARS, in_anchor_s: startFor(UNPLACED_BARS, params, out, inn, outAnchor) };
      else if ((!inReady || s.forceCut) && params.out_anchor_s == null) params = { ...params, bars: UNPLACED_BARS };
    }
    if (outAnchor != null) params = { ...params, out_anchor_s: outAnchor };
    const outLane = s.plain ? { ...laneOf(out), cues: [] } : laneOf(out);
    // The sound's end only once the incoming deck is ready (until then the file's end stays its last chance) and while it
    // is ahead of the playhead.
    const soundEndS = inReady ? deps.soundEnd?.(entry.trackId) : null;
    if (soundEndS != null && soundEndS >= aheadS) outLane.soundEndS = soundEndS;
    // Structure only once the incoming deck is ready and never for a forced cut: until then the plan, and with it the
    // arm deadline, is today's, so a late deck does not turn into a cut minutes early.
    if (deps.structure && inReady && !s.forceCut && !s.plain) {
      outLane.structure = deps.structure(entry.trackId) ?? null;
      inLane.structure = deps.structure(s.queue[s.index + 1].trackId) ?? null;
      inLane.introBars = deps.intro?.(s.queue[s.index + 1].trackId) ?? undefined;
      if (s.mode === "set") outLane.notBeforeS = aheadS;   // 1 s ahead of the playhead
    }
    let plan = planTransition(outLane, inLane, params);
    // Still behind (a passed exit cue or default window): a cut at the track's end. So is a window wholly behind the
    // playhead while the sound's end is still ahead (a seek into the last bars): it could never be armed.
    if ((guarded && dropped && plan.outStartS < aheadS)
      || (s.mode === "set" && outLane.soundEndS != null && plan.outEndS < aheadS)) plan = asCut(plan, cutPoint(outLane));
    // Preview: the deck was seeked for one window; a structure that arrives after the seek must not move it behind the playhead.
    // A caller's anchor («Παράλειψη») wins over that pin.
    if (previewOutS != null && outAnchor == null && plan.kind === "mix" && plan.outStartS !== previewOutS) plan = planTransition(outLane, inLane, { ...params, out_anchor_s: previewOutS });
    return { plan: s.forceCut ? asCut(plan) : plan, out, inReady };
  }

  /** Audio time the outgoing deck reaches source position `src` (estimated for an element deck). */
  function timeAt(out: DeckTransport, src: number, now: number): number | null {
    if (out.onEngine && out.engine) return out.engine.timeOf(src);
    return out.playing ? now + (src - out.position()) / (out.rate || 1) : null;
  }

  function tick(s: MixSession, now: number) {
    const p = planFor(s);
    const t0 = p ? timeAt(p.out, p.plan.kind === "mix" ? p.plan.outStartS : p.plan.outEndS, now) : null;
    const outEnd = p ? timeAt(p.out, p.plan.outEndS, now) : null;
    dispatchMix({ type: "tick", now, t0, outEnd, incoming: incomingOf(s), window: p ? windowOf(p.plan, !p.inReady) : null });
    if (!s.forceCut && state.id === s.id && state.forceCut) { // late readiness turned the next hand-over into a cut
      deps.toast(MIX_COPY.lateCut);
      deps.announce(MIX_COPY.lateCut);
    }
    const key = `${s.id}:${s.index}`;
    if (s.status === "playing" && t0 != null && t0 - now <= ANNOUNCE_AHEAD_S && t0 > now && announcedFor !== key) {
      announcedFor = key;
      deps.announce(`μετάβαση σε ${Math.round(t0 - now)} δ.`);
    }
  }

  function arm(s: MixSession) {
    // A ramp-back still running on the outgoing deck would move its rate after the plan is made, and the runner would
    // abort with "rate-changed" (a «Παράλειψη» mid-ramp was lost that way). The hand-over wins: end the ramp now and
    // plan on the settled rate at the next wake-up, once the mixer change has reached the deck.
    if (runner?.ramping) { runner.settleTempo(); wake(SETTLE_MS); return; }
    runnerAttempt = s.attempt;
    const out = deps.transport(s.currentDeck);
    // «Παράλειψη»: the window starts on the next bar line at least 0.5 s ahead.
    const skipAnchor = s.skipped && out?.grid ? snapToBar(out.grid, out.position() + 0.5, "up") : null;
    runner = null; // a stale runner's `done` must not count once this attempt replaces it
    const p = planFor(s, skipAnchor);
    if (!p) { dispatchMix({ type: "armFailed", error: "not-ready", incoming: incomingOf(s) }); return; }
    const r = armTransition(s.currentDeck, otherDeck(s.currentDeck), p.plan, deps);
    if ("error" in r) { dispatchMix({ type: "armFailed", error: r.error, incoming: incomingOf(s) }); return; }
    runner = r;
    const grid = p.out.grid;
    const tail = PREVIEW_TAIL_BARS * (grid ? barSeconds(grid, p.plan.outEndS) : 2);
    dispatchMix({ type: "armed", t0: r.t0, window: windowOf(p.plan, false) });
    void r.done.then(result => {
      if (disposed || runner !== r || state.id !== s.id) return;
      if (s.mode === "preview" && result !== "aborted") previewStopAt = r.t1 + tail;
      dispatchMix({ type: "transitionDone", result, reason: r.reason, started: r.started });
    });
  }

  /** Preview: seek A 4 bars before the window (listeners first; a no-op seek counts as settled), play it, then arm. */
  function previewStart(s: MixSession) {
    if (preview.stage !== "idle") return;
    if (structureWait?.id !== s.id) structureWait = { id: s.id, at: wallNow() };
    const loading = s.queue.slice(s.index, s.index + 2).some(q => deps.structure?.(q.trackId) === undefined);
    if (deps.structure && loading && wallNow() - structureWait.at < STRUCTURE_WAIT_MS) return;   // the next wake-up tries again
    const p = planFor(s);
    const media = p?.out.media;
    if (!p || !media) return;
    const grid = p.out.grid;
    const startS = p.plan.kind === "mix" ? p.plan.outStartS : p.plan.outEndS;
    previewOutS = p.plan.kind === "mix" ? startS : null;
    const target = Math.max(0, startS - PREVIEW_LEAD_BARS * (grid ? barSeconds(grid, startS) : 2));
    const play = () => { preview.stage = "starting"; deps.transport(s.currentDeck)?.play(); };
    const onSeeked = () => { if (preview.stage === "seeking") play(); };
    const onPlaying = () => {
      if (preview.stage !== "starting") return;
      preview.stage = "running";
      preview.detach();
      wake(0);
    };
    media.addEventListener("seeked", onSeeked);
    media.addEventListener("playing", onPlaying);
    preview = { stage: "idle", detach: () => { media.removeEventListener("seeked", onSeeked); media.removeEventListener("playing", onPlaying); } };
    if (Math.abs(p.out.position() - target) <= SEEK_EPS) { play(); return; }
    preview.stage = "seeking";
    p.out.seekTo(target);
  }

  function once() {
    let s = state;
    if (session && (s.id !== session || !live(s))) teardown(s.id === session ? s : null);
    s = state;
    if (s.status === "stopping") { dispatchMix({ type: "stopped" }); return; }
    if (s.status === "idle") return;
    if (!session) setUp(s);
    // Asking starts the fetch: the pair's structures load while the decks do.
    if (deps.structure && !s.plain) for (const q of s.queue.slice(s.index, s.index + 2)) deps.structure(q.trackId);
    deps.soundEnd?.(s.queue[s.index].trackId);
    syncSlots(s);
    if (state !== s) return; // re-run on the new state
    syncReady(s);
    if (state !== s) return;
    const now = deps.now();
    if (s.status === "loading") {
      if (s.mode === "set" && s.ready[s.currentDeck]) tick(s, now);
      else watchLoading(s);
      return;
    }
    if (s.mode === "preview" && preview.stage !== "running") {
      if (s.status === "playing") previewStart(s);
      return;
    }
    if (previewStopAt != null && now >= previewStopAt) { stopMixSession("preview-end"); return; }
    const out = deps.transport(s.currentDeck);
    if (s.status === "playing" && out?.media?.ended) { dispatchMix({ type: "ended" }); return; }
    if (s.status === "armed" && runnerAttempt !== s.attempt) { arm(s); return; }
    if (s.status === "transitioning" && !runner) { dispatchMix({ type: "transitionDone", result: "aborted", reason: "lost" }); return; }
    tick(s, now);
  }

  wake(0); // pick up a session that is already live (a remount)
  return {
    step,
    dispose() {
      if (disposed) return;
      disposed = true;
      timer?.();
      timer = null;
      unsubscribe();
      preview.detach();
      activeRunner.current?.dispose();
      if (clock === deps.now) clock = () => 0;
      if (transports === deps.transport) transports = () => null;
    },
  };
}
