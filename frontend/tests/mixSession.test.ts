import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import type { StretchDeck } from "../src/lib/audio/stretchDeck";
import type { BeatGrid } from "../src/lib/beatGrid";
import { getFxRack, resetFxRack } from "../src/lib/fxRack";
import { DEFAULT_AMOUNT, DEFAULT_PRESET_ID } from "../src/lib/fxRack/presets";
import type { MediaLike } from "../src/lib/media";
import { setTransportOwner, type DeckTransport } from "../src/lib/mix/deckTransport";
import {
  ADOPT, LIVE_LOCK_S, MIX_MESSAGES, TO_LOAD, dispatchMix, getMixSession, nextStep, runConductor, skipToTransition, startMixSession, stopMixSession,
  type Conductor, type ConductorDeps, type MixEvent, type MixSession, type PlannedWindow,
  PLAIN_PARAMS, STRUCTURE_WAIT_MS, pairParams,
} from "../src/lib/mix/mixSession";
import { activeRunner } from "../src/lib/mix/transitionRunner";
import { NEUTRAL_FX, type MixerState } from "../src/lib/mixer";
import type { DeckId, DeckSlots } from "../src/lib/player";
import { resetPrefs } from "../src/lib/prefs";
import { MIX_COPY } from "../src/lib/transitions/copy";
import { HAND_PRESETS, HAND_RECIPES, PRESETS } from "../src/lib/transitions/presets";
import type { SetTransition } from "../src/lib/transitions/types";
import type { Track, TrackCue } from "../src/lib/types";

const track = (id: number): Track => ({ id, title: `T${id}`, file_name: `t${id}.mp3` }) as Track;
const T = [track(1), track(2), track(3)];
const blend = (from: number, to: number, o: Partial<SetTransition> = {}): SetTransition => ({
  id: null, set_id: 7, from_track_id: from, to_track_id: to, persisted: false, resolved_preset: "blend", reasons: [], updated_at: null,
  preset: "auto", bars: 8, volume_curve: "overlap", eq_curve: "three_band", filter_curve: "none", loop_beats: null,
  out_anchor_s: null, in_anchor_s: null, tempo_match: true, ...o,
});
const TR = [blend(1, 2), blend(2, 3)];
const restore = { keylock: { A: false, B: false }, range: { A: 0.08, B: 0.16 } };
const mixWindow: PlannedWindow = {
  kind: "mix", outStartS: 182, outEndS: 198, inStartS: 0, inEndS: 16,
  bars: 8, windowAudioS: 16, rateIn: 1, provisional: false,
};

function started(o: Partial<{ mode: "set" | "preview"; tracks: Track[] }> = {}): MixSession {
  const idle = getMixSession();
  return nextStep({ ...idle, status: "idle" }, {
    type: "start", id: 1, mode: o.mode ?? "set", setId: 7, setTitle: "Βράδυ", tracks: o.tracks ?? T, transitions: TR, startIndex: 0, restore,
  });
}
const adopt = (s: MixSession) => nextStep(nextStep(s, { type: "slotChanged", deck: "A", token: 5, trackId: 1 }), { type: "slotChanged", deck: "B", token: 3, trackId: 2 });
const playing = () => nextStep(nextStep(adopt(started()), { type: "ready", deck: "A" }), { type: "ready", deck: "B" });

describe("reducer", () => {
  test("start → loading with both decks expected (adopted on the first slot seen) and the restore captured", () => {
    const s = started();
    expect(s.status).toBe("loading");
    expect(s.expected).toEqual({ A: { trackId: 1, token: ADOPT }, B: { trackId: 2, token: ADOPT } });
    expect(s.restore).toEqual(restore);
    expect(s.currentDeck).toBe("A");
    expect(s.queue.map(q => q.trackId)).toEqual([1, 2, 3]);
    expect(s.queue[0].transition).toBe(TR[0]);
    expect(s.transitionPreset).toBe("auto");
    const a = adopt(s);
    expect(a.expected).toEqual({ A: { trackId: 1, token: 5 }, B: { trackId: 2, token: 3 } });
  });

  test("both ready → playing; one is not enough", () => {
    const s = adopt(started());
    expect(nextStep(s, { type: "ready", deck: "A" }).status).toBe("loading");
    expect(playing().status).toBe("playing");
  });

  test("start without a deck retains the previous Deck A session state", () => {
    expect(started()).toEqual({
      id: 1, status: "loading", mode: "set", setId: 7, setTitle: "Βράδυ",
      queue: T.map((track, i) => ({ trackId: track.id, track, transition: TR[i] ?? null })), index: 0, currentDeck: "A",
      expected: { A: { trackId: 1, token: ADOPT }, B: { trackId: 2, token: ADOPT } },
      ready: { A: false, B: false }, transitionAt: null, window: null, transitionPreset: "auto", restore, error: null, attempt: 0,
      replans: 0, forceCut: false, skipped: false, plain: false, endless: false, override: null,
    });
  });

  test("one track on B can adopt, receive and prepare a next track on A, then hand over", () => {
    const event = {
      type: "start", id: 1, mode: "set", setId: null, setTitle: "Automix", tracks: [T[0]], transitions: [],
      startIndex: 0, restore, endless: true, deck: "B",
    } as const;
    const idle = { ...getMixSession(), status: "idle" as const };
    expect(nextStep(idle, { ...event, tracks: T, transitions: TR }).expected).toEqual({
      A: { trackId: 2, token: ADOPT }, B: { trackId: 1, token: ADOPT },
    });
    let s = nextStep(idle, event);
    expect(s.status).toBe("loading");
    expect(s.currentDeck).toBe("B");
    expect(s.expected).toEqual({ A: null, B: { trackId: 1, token: ADOPT } });
    s = nextStep(s, { type: "slotChanged", deck: "B", token: 3, trackId: 1 });
    s = nextStep(s, { type: "ready", deck: "B" });
    expect(s.status).toBe("playing");
    s = nextStep(s, { type: "setChanged", tracks: T.slice(0, 2), transitions: TR });
    expect(s.expected.A).toEqual({ trackId: 2, token: TO_LOAD });
    expect(s.transitionPreset).toBe("auto");
    s = nextStep(s, { type: "slotChanged", deck: "A", token: 5, trackId: 2 });
    s = nextStep(s, { type: "ready", deck: "A" });
    const replaced = nextStep(s, { type: "slotChanged", deck: "A", token: 6, trackId: 3 });
    expect(replaced.status).toBe("stopping");
    expect(replaced.error).toBe(MIX_MESSAGES.deckChanged);
    s = nextStep(s, { type: "tick", now: 18, t0: 22, outEnd: 38 });
    expect(s.status).toBe("armed");
    s = nextStep(s, { type: "transitionDone", result: "completed", reason: null });
    expect(s).toMatchObject({ status: "playing", index: 1, currentDeck: "A", endless: true, error: null });
  });

  test("tick: countdown before the deadline, armed at min(T0 − 4, outEnd − 8)", () => {
    const s = playing();
    const before = nextStep(s, { type: "tick", now: 17.9, t0: 22, outEnd: 38 });
    expect(before.status).toBe("playing");
    expect(before.transitionAt).toBe(22);
    const armed = nextStep(before, { type: "tick", now: 18, t0: 22, outEnd: 38 });
    expect(armed.status).toBe("armed");
    expect(armed.attempt).toBe(before.attempt + 1);
    // a short window: outEnd − 8 comes first
    expect(nextStep(s, { type: "tick", now: 20.5, t0: 25, outEnd: 28.5 }).status).toBe("armed");
    const withT0 = nextStep(armed, { type: "armed", t0: 22, window: mixWindow });
    expect(nextStep(withT0, { type: "tick", now: 21.9, t0: 22, outEnd: 38 }).status).toBe("armed");
    expect(nextStep(withT0, { type: "tick", now: 22, t0: 22, outEnd: 38 }).status).toBe("transitioning");
  });

  test("playing ticks compare windows by value, preserve an omitted window and clear an explicit null", () => {
    const tick = { type: "tick", now: 10, t0: 22, outEnd: 38 } as const;
    const before = playing();
    const s = nextStep(before, { ...tick, window: mixWindow });
    expect(s.window).toEqual(mixWindow);
    expect(before.window).toBeNull();
    expect(nextStep(s, { ...tick, window: { ...mixWindow } })).toBe(s);
    expect(nextStep(s, tick)).toBe(s);
    expect(nextStep(s, { ...tick, window: { ...mixWindow, provisional: true } }).window?.provisional).toBe(true);
    expect(nextStep(s, { ...tick, window: null }).window).toBeNull();
  });

  test("armed and transitioning ticks keep the window committed with the runner's time", () => {
    const planned = nextStep(playing(), { type: "tick", now: 18, t0: 22, outEnd: 38, window: mixWindow });
    const window = { ...mixWindow, outStartS: 180, outEndS: 196 };
    const armed = nextStep(planned, { type: "armed", t0: 20, window });
    expect(armed).toMatchObject({ transitionAt: 20, window });
    expect(nextStep(armed, { type: "armed", t0: 20, window: { ...window } })).toBe(armed);
    const tick = { type: "tick", t0: 22, outEnd: 38, window: mixWindow } as const;
    expect(nextStep(armed, { ...tick, now: 19 })).toBe(armed);
    const transitioning = nextStep(armed, { ...tick, now: 20 });
    expect(transitioning.status).toBe("transitioning");
    expect(transitioning.window).toBe(armed.window);
    expect(nextStep(transitioning, { ...tick, now: 20.25, window: null })).toBe(transitioning);
  });

  test("transitionDone(completed) swaps roles, advances and expects the next track on the free deck", () => {
    let s = nextStep(nextStep(playing(), { type: "tick", now: 18, t0: 22, outEnd: 38 }), { type: "armed", t0: 22, window: mixWindow });
    s = nextStep(nextStep(s, { type: "tick", now: 22, t0: 22, outEnd: 38 }), { type: "transitionDone", result: "completed", reason: null });
    expect(s.status).toBe("playing");
    expect(s.currentDeck).toBe("B");
    expect(s.index).toBe(1);
    expect(s.expected.A).toEqual({ trackId: 3, token: TO_LOAD });
    expect(s.expected.B).toEqual({ trackId: 2, token: 3 });
    expect(s.ready.A).toBe(false);
    expect(s.transitionAt).toBeNull();
    expect(s.window).toBeNull();
    // the last pair: nothing left to pre-load
    s = nextStep(nextStep(nextStep(s, { type: "slotChanged", deck: "A", token: 6, trackId: 3 }), { type: "ready", deck: "A" }), { type: "tick", now: 56, t0: 60, outEnd: 70 });
    s = nextStep(nextStep(s, { type: "armed", t0: 60, window: mixWindow }), { type: "transitionDone", result: "cut", reason: null });
    expect(s.currentDeck).toBe("A");
    expect(s.index).toBe(2);
    expect(s.expected.B).toBeNull();
  });

  test("slotChanged: the expected load is adopted, anything else stops; an eject stops", () => {
    const s = playing();
    expect(nextStep(s, { type: "slotChanged", deck: "B", token: 3, trackId: 2 })).toBe(s);
    const changed = nextStep(s, { type: "slotChanged", deck: "B", token: 4, trackId: 2 });
    expect(changed.status).toBe("stopping");
    expect(changed.error).toBe("Η μίξη σταμάτησε: άλλαξε το deck");
    expect(nextStep(s, { type: "slotChanged", deck: "A", token: 5, trackId: 9 }).status).toBe("stopping");
    expect(nextStep(s, { type: "ejected", deck: "B" }).status).toBe("stopping");
  });

  test("readiness: late-ready before outEnd − 2 forces a cut; undecoded at outEnd − 2 stops and ignores ended", () => {
    const s = nextStep(adopt(started()), { type: "ready", deck: "A" });
    // B never got ready: force it through as playing (A plays, B is loading)
    const p = { ...s, status: "playing" as const };
    const late = nextStep(p, { type: "tick", now: 18, t0: 22, outEnd: 38 });
    expect(late.status).toBe("playing");
    expect(late.forceCut).toBe(true);
    const ready = nextStep(nextStep(late, { type: "ready", deck: "B" }), { type: "tick", now: 30, t0: 22, outEnd: 38 });
    expect(ready.status).toBe("armed");
    expect(ready.forceCut).toBe(true);

    const gave = nextStep(late, { type: "tick", now: 36, t0: 22, outEnd: 38 });
    expect(gave.status).toBe("stopping");
    expect(gave.error).toBe("Η μίξη σταμάτησε: το επόμενο κομμάτι δεν φορτώθηκε");
    expect(nextStep(gave, { type: "ended" })).toBe(gave);
    const idle = nextStep(gave, { type: "stopped" });
    expect(idle.status).toBe("idle");
    expect(nextStep(idle, { type: "ended" })).toBe(idle);
    expect(nextStep(late, { type: "readyTimeout" }).error).toBe(MIX_MESSAGES.notLoaded);
  });

  test("setChanged rebuilds the queue from the new order from the playing track; a removed playing track stops", () => {
    const s = nextStep(playing(), { type: "tick", now: 10, t0: 22, outEnd: 38, window: mixWindow });
    const order = [T[0], T[2], T[1]];
    const t = [blend(1, 3), blend(3, 2)];
    const re = nextStep(s, { type: "setChanged", tracks: order, transitions: t });
    expect(re.status).toBe("playing");
    expect(re.queue.map(q => q.trackId)).toEqual([1, 3, 2]);
    expect(re.index).toBe(0);
    expect(re.queue[0].transition).toBe(t[0]);
    expect(re.expected.B).toEqual({ trackId: 3, token: TO_LOAD });
    expect(re.ready.B).toBe(false);
    expect(re.window).toBeNull();
    // the playing track moved later: still found, queue from there
    const moved = nextStep(s, { type: "setChanged", tracks: [T[2], T[0], T[1]], transitions: [] });
    expect(moved.queue.map(q => q.trackId)).toEqual([1, 2]);
    expect(moved.expected.B).toEqual({ trackId: 2, token: 3 });
    expect(moved.window).toBeNull();
    const gone = nextStep(s, { type: "setChanged", tracks: [T[1], T[2]], transitions: [] });
    expect(gone.status).toBe("stopping");
    expect(gone.error).toBe(MIX_MESSAGES.trackRemoved);
    // an armed pair plays out even if the next track moved
    const armed = nextStep(nextStep(s, { type: "tick", now: 18, t0: 22, outEnd: 38 }), { type: "armed", t0: 22, window: mixWindow });
    const keep = nextStep(armed, { type: "setChanged", tracks: order, transitions: t });
    expect(keep.queue.map(q => q.trackId)).toEqual([1, 2]);
    expect(keep.expected.B).toEqual({ trackId: 2, token: 3 });
    expect(keep.window).toBe(armed.window);
  });

  test("skip re-arms at most once per transition", () => {
    const s = playing();
    const sk = nextStep(s, { type: "skip", now: 12, outPlaying: true });
    expect(sk.status).toBe("armed");
    expect(sk.skipped).toBe(true);
    expect(sk.attempt).toBe(s.attempt + 1);
    expect(nextStep(sk, { type: "skip", now: 12.5, outPlaying: true })).toBe(sk);
    const notReady = { ...s, ready: { ...s.ready, B: false } };
    expect(nextStep(notReady, { type: "skip", now: 12, outPlaying: true })).toBe(notReady);
  });

  test("skip is refused once the armed window has begun, before the tick turns the status", () => {
    const armed = nextStep(nextStep(playing(), { type: "tick", now: 18, t0: 22, outEnd: 38 }), { type: "armed", t0: 22, window: mixWindow });
    expect(armed.status).toBe("armed");
    expect(nextStep(armed, { type: "skip", now: 22.1, outPlaying: true })).toBe(armed);
    expect(nextStep(armed, { type: "skip", now: 21.9, outPlaying: true }).skipped).toBe(true);
  });

  test("a missed arm deadline: one re-plan, then a cut, then a reported stop (bounded)", () => {
    const armed = nextStep(playing(), { type: "tick", now: 18, t0: 22, outEnd: 38 });
    const r1 = nextStep(armed, { type: "armFailed", error: "too-late" });
    expect(r1.status).toBe("armed");
    expect(r1.attempt).toBe(armed.attempt + 1);
    expect(r1.forceCut).toBe(false);
    const r2 = nextStep(r1, { type: "armFailed", error: "too-late" });
    expect(r2.status).toBe("armed");
    expect(r2.forceCut).toBe(true);
    expect(r2.attempt).toBe(r1.attempt + 1);
    const r3 = nextStep(r2, { type: "armFailed", error: "too-late" });
    expect(r3.status).toBe("stopping");
    expect(r3.error).toBe(MIX_MESSAGES.armFailed);
    // not-ready waits instead of counting
    expect(nextStep(armed, { type: "armFailed", error: "not-ready" }).status).toBe("playing");
  });

  test("an abort is the user taking over (stop); a rate change before T0 re-plans", () => {
    const armed = nextStep(nextStep(playing(), { type: "tick", now: 18, t0: 22, outEnd: 38 }), { type: "armed", t0: 22, window: mixWindow });
    const stopped = nextStep(armed, { type: "transitionDone", result: "aborted", reason: "pause" });
    expect(stopped.status).toBe("stopping");
    expect(stopped.window).toBeNull();
    const replanned = nextStep(armed, { type: "transitionDone", result: "aborted", reason: "rate-changed", started: false });
    expect(replanned.status).toBe("playing");
    expect(replanned.index).toBe(0);
    expect(replanned.window).toBeNull();
  });

  test("a rate change that undoes a «Παράλειψη» re-arms it once, then the usual deadline applies", () => {
    const sk = nextStep(playing(), { type: "skip", now: 12, outPlaying: true });
    const retry = nextStep(sk, { type: "transitionDone", result: "aborted", reason: "rate-changed", started: false });
    expect(retry.status).toBe("armed");
    expect(retry.skipped).toBe(true);
    expect(retry.replans).toBe(1);
    expect(retry.attempt).toBe(sk.attempt + 1);
    const dropped = nextStep(retry, { type: "transitionDone", result: "aborted", reason: "rate-changed", started: false });
    expect(dropped.status).toBe("playing");
    expect(dropped.skipped).toBe(false);
  });

  test("a rate change after T0 hands over even while the status still says armed", () => {
    const armed = nextStep(nextStep(playing(), { type: "tick", now: 18, t0: 22, outEnd: 38 }), { type: "armed", t0: 22, window: mixWindow });
    const s = nextStep(armed, { type: "transitionDone", result: "aborted", reason: "rate-changed", started: true });
    expect(s.status).toBe("playing");
    expect(s.index).toBe(1);
    expect(s.currentDeck).toBe("B");
    // a takeover after T0 still stops
    expect(nextStep(armed, { type: "transitionDone", result: "aborted", reason: "pause", started: true }).status).toBe("stopping");
  });

  test("the last track's end → idle; stop → stopping → stopped → idle", () => {
    const ready = nextStep(nextStep(adopt(started({ tracks: [T[0], T[1]] })), { type: "ready", deck: "A" }), { type: "ready", deck: "B" });
    const two = nextStep(ready, { type: "tick", now: 10, t0: 22, outEnd: 38, window: mixWindow });
    let s = nextStep(nextStep(two, { type: "tick", now: 18, t0: 22, outEnd: 38 }), { type: "armed", t0: 22, window: mixWindow });
    s = nextStep(s, { type: "transitionDone", result: "completed", reason: null });
    expect(nextStep(s, { type: "ended" }).status).toBe("idle");
    expect(nextStep({ ...s, window: mixWindow }, { type: "ended" }).window).toBeNull();
    // not the last track and no transition happened: a reported stop
    expect(nextStep(two, { type: "ended" }).status).toBe("stopping");
    const st = nextStep(two, { type: "stop", reason: "user" });
    expect(st.status).toBe("stopping");
    expect(st.error).toBeNull();
    expect(st.window).toBeNull();
    expect(nextStep(st, { type: "stopped" }).status).toBe("idle");
    expect(nextStep({ ...st, window: mixWindow }, { type: "stopped" }).window).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Conductor: fake decks (engine-like media on one audio clock), fake slots/load, a manual timer queue.

let clock = 10;
let log: unknown[][] = [];
type Timer = { fn: () => void; live: boolean; owner: string };
let timers: Timer[] = [];
const timerFor = (owner: string) => (fn: () => void, _ms: number) => {
  const t = { fn, live: true, owner };
  timers.push(t);
  return () => { t.live = false; };
};
/** Sets the clock and fires the pending timers, round after round, until none is due (bounded). */
function at(t: number, rounds = 8) {
  clock = t;
  for (let i = 0; i < rounds; i++) {
    const due = timers.filter(x => x.live);
    timers = [];
    if (!due.length) return;
    for (const x of due) { x.live = false; x.fn(); }
  }
}
const flush = () => new Promise(r => setTimeout(r, 0));
const writes = (name: string, op?: string) => log.filter(e => e[0] === name && (op === undefined || e[1] === op));

class FakeMedia extends EventTarget {
  paused = true; ended = false; playbackRate = 1; duration = 200; readyState = 4; error = null; src = "x"; currentSrc = "x";
  anchor: { input: number; output: number; rate: number } | null = null;
  held = 0;
  loop: { start: number; end: number } | null = null;
  constructor(public name: string) { super(); }
  get currentTime() { return this.anchor && !this.paused ? this.anchor.input + Math.max(0, clock - this.anchor.output) * this.anchor.rate : this.held; }
  start(input: number) { this.paused = false; this.anchor = { input, output: clock, rate: this.playbackRate }; return this; }
  timeOf(p: number) { return this.paused || !this.anchor || p > this.duration ? null : this.anchor.output + (p - this.anchor.input) / this.anchor.rate; }
  playAt(t: number, input: number, rate: number) {
    log.push([this.name, "playAt", t, input, rate]);
    if (!this.paused || t < clock + 0.16) return null;
    this.playbackRate = rate; this.paused = false; this.anchor = { input, output: t, rate };
    this.dispatchEvent(new Event("play"));
    return t;
  }
  scheduleAutomation(p: unknown) { log.push([this.name, "auto", p]); return true; }
  cancelAutomation(mode: string) { log.push([this.name, "cancel", mode]); }
  setLoop(s: number, e: number) { this.loop = { start: s, end: e }; return true; }
  clearLoop() { this.loop = null; }
  play() { this.start(this.held); return Promise.resolve(); }
  pause() { if (this.paused) return; log.push([this.name, "pause"]); this.held = this.currentTime; this.paused = true; this.dispatchEvent(new Event("pause")); }
  emit(type: string) { this.dispatchEvent(new Event(type)); }
}

type Deck = { media: FakeMedia; ready: boolean; trackId: number | null; grid: BeatGrid | null; cues?: TrackCue[] };
let decks: Record<DeckId, Deck>;
let slots: DeckSlots;
let mixer: MixerState;
let toasts: string[];
let announced: string[];
const grid120: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false };

const transport = (d: DeckId): DeckTransport | null => {
  const x = decks[d];
  const m = x.media;
  return {
    trackId: x.trackId, engine: m as unknown as StretchDeck, media: m as unknown as MediaLike, onEngine: true, ready: x.ready,
    playing: !m.paused, rate: m.playbackRate, position: () => m.currentTime, duration: m.duration, grid: x.grid, cues: x.cues ?? [], bpm: 120,
    play: () => { log.push([m.name, "transport-play"]); void m.play(); },
    pause: () => m.pause(),
    seekTo: s => { log.push([m.name, "seekTo", s]); m.held = s; },
  };
};

function makeDeps(owner = "c"): ConductorDeps {
  return {
    now: () => clock,
    transport,
    setTimer: timerFor(owner),
    setDeckRangePitch: (d, range, pitch) => { log.push(["mixer", "rangePitch", d, range, pitch]); mixer.fx[d] = { ...mixer.fx[d], range, pitch }; },
    setDeckPitch: (d, pitch) => { log.push(["mixer", "pitch", d, pitch]); mixer.fx[d] = { ...mixer.fx[d], pitch }; },
    getMixer: () => mixer,
    setDeckKeylock: (d, on) => { log.push(["mixer", "keylock", d, on]); mixer.fx[d] = { ...mixer.fx[d], keylock: on }; },
    setCrossfader: v => { log.push(["mixer", "crossfader", v]); mixer.crossfader = v; },
    slots: () => slots,
    load: (d, t, o) => {
      log.push(["load", d, t.id, o.play]);
      slots = { ...slots, [d]: { track: t, token: slots[d].token + 1, autoPlay: o.play ?? true } };
      decks[d] = { media: new FakeMedia(d), ready: false, trackId: t.id, grid: grid120 };
      return true;
    },
    toast: m => { toasts.push(m); },
    announce: m => { announced.push(m); },
  };
}

function startSet(mode: "set" | "preview" = "set", tracks = T) {
  // What the click handler does: B then A loaded, then the session starts.
  slots = { A: { track: tracks[0], token: 5, autoPlay: mode === "set" }, B: { track: tracks[1], token: 3, autoPlay: false } };
  startMixSession({ mode, setId: 7, setTitle: "Βράδυ", tracks, transitions: TR, startIndex: 0, restore });
}

/** Every conductor a test starts; disposed before the next test, so a failing test cannot leak one into the rest. */
let conductors: Conductor[] = [];
const conduct = (deps: ConductorDeps): Conductor => { const c = runConductor(deps); conductors.push(c); return c; };

/** No conductor, runner, mix session or deck owner left: before each test, and after the last for the files that run next
 *  (2026-12-20: CI ran keyShiftUi and nextUpPlacement after this file, and they found the last test's preview still armed). */
function settle() {
  for (const c of conductors.splice(0)) c.dispose();
  activeRunner.current?.dispose();
  if (getMixSession().status !== "idle") { dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" }); }
  setTransportOwner("A", null); setTransportOwner("B", null);
}
afterAll(settle);

beforeEach(() => {
  settle();
  clock = 10; log = []; timers = []; toasts = []; announced = [];
  decks = {
    A: { media: new FakeMedia("A").start(170), ready: true, trackId: 1, grid: grid120 },
    B: { media: new FakeMedia("B"), ready: true, trackId: 2, grid: grid120 },
  };
  mixer = { volume: { A: 1, B: 1 }, crossfader: 0.4, midiConnected: false, master: 1, fx: { A: { ...NEUTRAL_FX }, B: { ...NEUTRAL_FX, range: 0.16 } } };
});

describe("conductor", () => {
  test("an adopted element deck cuts at the end and hands over to the preloaded engine deck", async () => {
    const deps = makeDeps();
    const c = conduct({ ...deps, transport: d => {
      const t = deps.transport(d);
      return t && d === "B" ? { ...t, onEngine: false, engine: null } : t;
    } });
    decks.A.media.pause();
    decks.B.media.start(170);
    slots = { A: { track: T[0], token: 5, autoPlay: false }, B: { track: T[1], token: 3, autoPlay: true } };
    startMixSession({ mode: "set", setId: null, setTitle: "Automix", tracks: [T[1]], transitions: [], startIndex: 0, restore, endless: true, deck: "B" });
    at(10);
    expect(getMixSession()).toMatchObject({ status: "playing", currentDeck: "B" });
    expect(writes("load")).toEqual([]);
    dispatchMix({ type: "setChanged", tracks: [T[1], T[2]], transitions: [TR[1]] });
    at(11);
    expect(writes("load")).toEqual([["load", "A", 3, false]]);
    decks.A.ready = true;
    at(32);
    expect(getMixSession()).toMatchObject({ status: "armed", transitionAt: 40, transitionPreset: "auto", forceCut: false });
    at(39);
    expect(writes("A", "playAt")).toEqual([]);
    at(40);
    expect(writes("A", "playAt")).toHaveLength(1);
    at(41);
    await flush();
    expect(getMixSession()).toMatchObject({ status: "playing", currentDeck: "A", index: 1, endless: true, error: null });
    expect(decks.A.media.paused).toBe(false);
    expect(decks.B.media.paused).toBe(true);
    expect(toasts).toEqual([]);
    stopMixSession("user");
    c.step();
    expect(decks.A.media.paused).toBe(false);
    expect(mixer.fx.A.keylock).toBe(restore.keylock.A);
    c.dispose();
  });

  test("set mode: adopts, waits for readiness, key lock on, crossfader centred, arms at the deadline and completes", async () => {
    const c = conduct(makeDeps());
    startSet();
    at(10);
    const s = getMixSession();
    expect(s.status).toBe("playing");
    expect(s.expected).toEqual({ A: { trackId: 1, token: 5 }, B: { trackId: 2, token: 3 } });
    expect(writes("mixer", "keylock")).toEqual([["mixer", "keylock", "A", true], ["mixer", "keylock", "B", true]]);
    expect(mixer.crossfader).toBe(0);
    expect(s.transitionAt).toBe(22); // outStartS 182 from 170 at ctx 10
    expect(announced).toContain("Η μίξη ξεκίνησε");
    expect(writes("B", "playAt")).toEqual([]);

    at(18);
    expect(getMixSession().status).toBe("armed");
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 22, 0, 1]]);
    at(22);
    expect(getMixSession().status).toBe("transitioning");
    at(38.3);
    await flush();
    at(38.3);
    const done = getMixSession();
    expect(done.status).toBe("playing");
    expect(done.currentDeck).toBe("B");
    expect(done.index).toBe(1);
    // the third track is pre-loaded on the free deck, cued
    expect(log.filter(e => e[0] === "load")).toEqual([["load", "A", 3, false]]);
    c.dispose();
  });

  test("a hint when a fader is down; with a controller the crossfader is left alone", () => {
    mixer.volume.B = 0;
    mixer.midiConnected = true;
    const c = conduct(makeDeps());
    startSet();
    at(10);
    expect(mixer.crossfader).toBe(0.4);
    expect(toasts.length).toBe(1);
    c.dispose();
  });

  test("preview: ready → owned seek → seeked → play() once → playing → arm", () => {
    decks.A.media = new FakeMedia("A"); // paused at 0
    const c = conduct(makeDeps());
    startSet("preview");
    at(10);
    expect(writes("A", "seekTo")).toEqual([["A", "seekTo", 174]]); // outStartS 182 − 4 bars
    expect(writes("A", "transport-play")).toEqual([]);
    decks.A.media.emit("seeked");
    expect(writes("A", "transport-play").length).toBe(1);
    at(10);
    expect(writes("B", "playAt")).toEqual([]); // not before playing
    decks.A.media.emit("playing");
    at(10);
    expect(getMixSession().status).toBe("armed");
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 18, 0, 1]]);
    expect(writes("A", "transport-play").length).toBe(1);
    const order = log.findIndex(e => e[1] === "transport-play") < log.findIndex(e => e[1] === "playAt");
    expect(order).toBe(true);
    c.dispose();
  });

  test("preview: a start already at the target proceeds without waiting for seeked", () => {
    decks.A.media = new FakeMedia("A");
    decks.A.media.held = 174;
    const c = conduct(makeDeps());
    startSet("preview");
    at(10);
    expect(writes("A", "seekTo")).toEqual([]);
    expect(writes("A", "transport-play").length).toBe(1);
    decks.A.media.emit("playing");
    at(10);
    expect(writes("B", "playAt").length).toBe(1);
    c.dispose();
  });

  test("preview: «Παράλειψη» in the lead-in re-arms on the next bar, not the window it seeked to", () => {
    decks.A.media = new FakeMedia("A");
    const c = conduct(makeDeps());
    startSet("preview");
    at(10);
    decks.A.media.emit("seeked");
    decks.A.media.emit("playing");
    at(10);
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 18, 0, 1]]);
    at(11);
    skipToTransition();
    at(11);
    expect(writes("B", "playAt").at(-1)).toEqual(["B", "playAt", 12, 0, 1]);
    c.dispose();
  });

  test("StrictMode double mount: one runner, the first conductor's timers are dead and it never acts", () => {
    const c1 = conduct(makeDeps("c1"));
    c1.dispose();
    const c2 = conduct(makeDeps("c2"));
    startSet();
    at(10);
    at(18);
    expect(writes("B", "playAt").length).toBe(1);
    expect(timers.filter(t => t.owner === "c1").length).toBe(0);
    expect(activeRunner.current).not.toBeNull();
    c2.dispose();
  });

  test("cleanup aborts the active runner", () => {
    const c = conduct(makeDeps());
    startSet();
    at(10);
    at(18);
    expect(activeRunner.current?.state).toBe("armed");
    c.dispose();
    expect(activeRunner.current).toBeNull();
    expect(writes("B", "pause").length).toBe(1);
  });

  test("a suspended audio clock never completes early", async () => {
    const c = conduct(makeDeps());
    startSet();
    at(10);
    at(18);
    for (let i = 0; i < 20; i++) at(18);
    await flush();
    expect(getMixSession().status).toBe("armed");
    expect(activeRunner.current?.state).toBe("armed");
    c.dispose();
  });

  test("Διακοπή mid ramp-back: key lock and pitch range restored, B back at rate 1", async () => {
    decks.B.grid = { ...grid120, period: 0.525 }; // 114.3 BPM → rateIn 1.05
    const c = conduct(makeDeps());
    startSet();
    at(10);
    at(18);
    expect(writes("B", "playAt")[0][4] as number).toBeCloseTo(1.05, 6);
    expect(mixer.fx.B.pitch).not.toBe(0);
    at(38.3);
    await flush();
    at(39);
    expect(getMixSession().currentDeck).toBe("B");
    const midRamp = mixer.fx.B.pitch;
    expect(midRamp).not.toBe(0);
    stopMixSession("user");
    at(39);
    expect(getMixSession().status).toBe("idle");
    expect(mixer.fx.B).toMatchObject({ range: 0.16, pitch: 0, keylock: false });
    expect(mixer.fx.A).toMatchObject({ range: 0.08, keylock: false });
    expect(toasts).toEqual([]);
    expect(announced.at(-1)).toBe("Η μίξη σταμάτησε");
    c.dispose();
  });

  test("«Παράλειψη» during the ramp-back settles the tempo first, then arms on the settled rate", async () => {
    // The decks mirror the mixer as MiniPlayer does: a pitch write reaches the engine's rate on a later render,
    // modelled as the next timer round.
    const deps = makeDeps();
    const mirror = (d: DeckId) => {
      const rate = 1 + mixer.fx[d].pitch * mixer.fx[d].range;
      timers.push({ fn: () => { decks[d].media.playbackRate = rate; }, live: true, owner: "mirror" });
    };
    const base = { setDeckRangePitch: deps.setDeckRangePitch, setDeckPitch: deps.setDeckPitch };
    deps.setDeckRangePitch = (d, range, pitch) => { base.setDeckRangePitch(d, range, pitch); mirror(d); };
    deps.setDeckPitch = (d, pitch) => { base.setDeckPitch(d, pitch); mirror(d); };
    decks.B.grid = { ...grid120, period: 0.525 }; // 114.3 BPM → rateIn 1.05
    const c = conduct(deps);
    startSet();
    at(10);
    at(18);
    at(38.3);
    await flush();
    at(39);
    expect(getMixSession().currentDeck).toBe("B");
    expect(mixer.fx.B.pitch).not.toBe(0);
    expect(decks.B.media.playbackRate).not.toBe(1);
    decks.A.ready = true; // track 3 decoded on A
    at(39); // the tick registers it
    skipToTransition();
    at(39);
    // The ramp ended at once (range from before, pitch 0, rate 1) and the arm followed on the settle wake-up.
    expect(mixer.fx.B).toMatchObject({ range: 0.16, pitch: 0 });
    expect(decks.B.media.playbackRate).toBe(1);
    expect(getMixSession().status).toBe("armed");
    expect(getMixSession().skipped).toBe(true);
    expect(writes("A", "playAt").length).toBe(1);
    expect(activeRunner.current?.state).toBe("armed");
    at(40);
    at(41);
    // One arm, never undone by the ramp's last mixer write reaching the deck late.
    expect(activeRunner.current?.reason).toBeNull();
    expect(writes("A", "playAt").length).toBe(1);
    c.dispose();
  });

  test("«Παράλειψη» arms on the next bar line at least 0.5 s ahead, once", () => {
    const c = conduct(makeDeps());
    startSet();
    at(10);
    expect(getMixSession().window?.outStartS).toBe(182);
    skipToTransition();
    at(10);
    expect(getMixSession().status).toBe("armed");
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 12, 0, 1]]); // 170 + 0.5 → bar 172, 2 s ahead
    skipToTransition();
    at(10);
    expect(writes("B", "playAt").length).toBe(1);
    at(10.25);
    at(11);
    expect(getMixSession()).toMatchObject({ status: "armed", transitionAt: 12, window: { ...mixWindow, outStartS: 172, outEndS: 188 } });
    at(12);
    at(12.25);
    expect(getMixSession()).toMatchObject({ status: "transitioning", transitionAt: 12, window: { ...mixWindow, outStartS: 172, outEndS: 188 } });
    expect(getMixSession().transitionAt).toBe(activeRunner.current?.t0);
    c.dispose();
  });

  test("B undecoded at outEnd − 2: reported stop, A keeps playing", () => {
    decks.B.ready = false;
    const c = conduct(makeDeps());
    startSet();
    at(10);
    const s = getMixSession();
    // A is ready and playing; B never is. The session waits in loading, then the policy runs from the ticks.
    expect(s.status).toBe("loading");
    expect(s.window).toEqual({ ...mixWindow, provisional: true });
    at(36.1);
    expect(getMixSession().status).toBe("idle");
    expect(toasts).toEqual([MIX_MESSAGES.notLoaded]);
    expect(decks.A.media.paused).toBe(false);
    c.dispose();
  });
  test("«Παράλειψη» just after T0 (status not yet transitioning) is refused and the transition plays out", () => {
    const c = conduct(makeDeps());
    startSet();
    at(10);
    at(18);
    expect(getMixSession().transitionAt).toBe(22);
    clock = 22.1; // the window has begun; the next conductor tick has not run yet
    skipToTransition();
    expect(getMixSession().skipped).toBe(false);
    at(22.1);
    expect(getMixSession().status).toBe("transitioning");
    expect(writes("B", "playAt").length).toBe(1);
    expect(decks.A.media.paused).toBe(false);
    expect(decks.B.media.paused).toBe(false);
    c.dispose();
  });

  test("an outgoing rate change just after T0, seen before the next tick, hands over to B", async () => {
    const c = conduct(makeDeps());
    startSet();
    at(10);
    at(18);
    clock = 22.1;
    decks.A.media.playbackRate = 1.02;
    decks.A.media.emit("timeupdate"); // the runner sees it first
    expect(activeRunner.current?.state).toBe("aborted");
    await flush();
    at(22.1);
    const s = getMixSession();
    expect(s.status).toBe("playing");
    expect(s.currentDeck).toBe("B");
    expect(s.index).toBe(1);
    expect(decks.A.media.paused).toBe(true);
    expect(decks.B.media.paused).toBe(false);
    c.dispose();
  });

  test("«Διακοπή» mid-window, rate inside B's range: B back at its range with pitch 0, A paused", () => {
    decks.B.grid = { ...grid120, period: 0.525 }; // rateIn 1.05, inside ±16 %
    const c = conduct(makeDeps());
    startSet();
    at(10);
    at(18);
    expect(mixer.fx.B.range).toBe(0.16);
    expect(mixer.fx.B.pitch).not.toBe(0);
    at(22);
    at(25);
    expect(getMixSession().status).toBe("transitioning");
    stopMixSession("user");
    at(25);
    expect(getMixSession().status).toBe("idle");
    expect(mixer.fx.B).toMatchObject({ range: 0.16, pitch: 0, keylock: false });
    expect(decks.A.media.paused).toBe(true);
    expect(decks.B.media.paused).toBe(false);
    c.dispose();
  });

  test("«Διακοπή» mid-window with a widened range: the runner puts B back at the range from before, pitch 0", () => {
    mixer.fx.B = { ...mixer.fx.B, range: 0.08 };
    decks.B.grid = { ...grid120, period: 0.56 }; // rateIn 1.12, outside ±8 %
    const c = conduct(makeDeps());
    startSet();
    at(10);
    at(18);
    expect(mixer.fx.B.range).toBe(0.16);
    at(22);
    at(25);
    stopMixSession("user");
    log = [];
    at(25);
    expect(writes("mixer", "rangePitch")[0]).toEqual(["mixer", "rangePitch", "B", 0.08, 0]);
    expect(mixer.fx.B.pitch).toBe(0);
    c.dispose();
  });

  test("StrictMode remount while armed: the second conductor re-arms once, with no second set-up", () => {
    const c1 = conduct(makeDeps("c1"));
    startSet();
    at(10);
    at(18);
    expect(getMixSession().status).toBe("armed");
    expect(writes("B", "playAt").length).toBe(1);
    c1.dispose();
    const c2 = conduct(makeDeps("c2"));
    at(18);
    at(18.5);
    expect(getMixSession().status).toBe("armed");
    expect(writes("B", "playAt").length).toBe(2);
    expect(writes("mixer", "keylock").length).toBe(2);
    expect(writes("mixer", "crossfader").length).toBe(1);
    expect(activeRunner.current?.state).toBe("armed");
    expect(timers.filter(t => t.owner === "c1" && t.live).length).toBe(0);
    c2.dispose();
  });

  test("B ready after the deadline: one «απλό cut» notice, then a cut at outEnd through the conductor", async () => {
    decks.B.ready = false;
    const c = conduct(makeDeps());
    startSet();
    at(10);
    at(18);
    expect(getMixSession().forceCut).toBe(true);
    at(19);
    expect(toasts).toEqual([MIX_COPY.lateCut]);
    decks.B.ready = true;
    at(20);
    expect(getMixSession().status).toBe("playing");
    expect(getMixSession().transitionAt).toBe(38); // the cut point, outEnd 198
    at(30);
    expect(getMixSession().status).toBe("armed");
    expect(getMixSession().window).toEqual({ kind: "cut", outStartS: 198, outEndS: 198, inStartS: 0, inEndS: 0, bars: 0, windowAudioS: 0, rateIn: null, provisional: false });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 38, 0, 1]]);
    expect(writes("A", "auto").map(e => (e[2] as { at: number; volume: Float32Array }).at)).toEqual([38]);
    at(38.01);
    await flush();
    at(38.01);
    expect(getMixSession().currentDeck).toBe("B");
    expect(toasts).toEqual([MIX_COPY.lateCut]);
    c.dispose();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Whole-branch review fixes: unplayable tracks, failed first loads, a playing incoming deck, a paused skip.

const aiff = (id: number): Track => ({ ...track(id), extension: "aiff" }) as Track;

describe("reducer: review fixes", () => {
  test("an AIFF track stays in the queue, on start and on a set edit", () => {
    const s = started({ tracks: [T[0], aiff(9), T[1], T[2]] });
    expect(s.queue.map(q => q.trackId)).toEqual([1, 9, 2, 3]);
    expect(s.expected.B).toEqual({ trackId: 9, token: ADOPT });
    const re = nextStep(playing(), { type: "setChanged", tracks: [T[0], aiff(9), T[2]], transitions: [] });
    expect(re.queue.map(q => q.trackId)).toEqual([1, 9, 3]);
    expect(re.expected.B).toEqual({ trackId: 9, token: TO_LOAD });
  });

  test("the incoming deck playing at the arm deadline is a takeover; an unready one never arms", () => {
    const s = playing();
    const taken = nextStep(s, { type: "tick", now: 18, t0: 22, outEnd: 38, incoming: "playing" });
    expect(taken.status).toBe("stopping");
    expect(taken.error).toBe(MIX_MESSAGES.takeover);
    const waiting = nextStep(s, { type: "tick", now: 18, t0: 22, outEnd: 38, incoming: "unready" });
    expect(waiting.status).toBe("playing");
    expect(nextStep(waiting, { type: "tick", now: 36, t0: 22, outEnd: 38, incoming: "unready" }).error).toBe(MIX_MESSAGES.notLoaded);
    // the arm itself saw a playing incoming deck: a takeover, not a 250 ms re-arm loop
    const armed = nextStep(s, { type: "tick", now: 18, t0: 22, outEnd: 38 });
    const failed = nextStep(armed, { type: "armFailed", error: "not-ready", incoming: "playing" });
    expect(failed.status).toBe("stopping");
    expect(failed.error).toBe(MIX_MESSAGES.takeover);
    // a transient not-ready waits, and the next tick re-arms only once the incoming deck is idle again
    const back = nextStep(armed, { type: "armFailed", error: "not-ready", incoming: "unready" });
    expect(back.status).toBe("playing");
    expect(nextStep(back, { type: "tick", now: 18.25, t0: 22, outEnd: 38, incoming: "unready" }).status).toBe("playing");
    expect(nextStep(back, { type: "tick", now: 18.5, t0: 22, outEnd: 38, incoming: "idle" }).status).toBe("armed");
  });

  test("«Παράλειψη» is refused while the playing deck is paused", () => {
    const s = playing();
    expect(nextStep(s, { type: "skip", now: 12, outPlaying: false })).toBe(s);
  });

  test("a set edit that removes the armed incoming track keeps the rest of the new order after it", () => {
    const four = [...T, track(4)];
    const tr = [blend(1, 2), blend(2, 3), blend(3, 4)];
    let s = nextStep({ ...getMixSession(), status: "idle" }, {
      type: "start", id: 1, mode: "set", setId: 7, setTitle: "Βράδυ", tracks: four, transitions: tr, startIndex: 0, restore,
    });
    s = nextStep(nextStep(adopt(s), { type: "ready", deck: "A" }), { type: "ready", deck: "B" });
    const armed = nextStep(s, { type: "tick", now: 18, t0: 22, outEnd: 38 });
    const re = nextStep(armed, { type: "setChanged", tracks: [four[0], four[3], four[2]], transitions: [blend(1, 4), blend(4, 3)] });
    expect(re.queue.map(q => q.trackId)).toEqual([1, 2, 4, 3]);
    expect(re.queue[0].transition).toBe(tr[0]); // the armed pair plays out as planned
    expect(re.queue[1].transition).toBeNull(); // from the removed track: the default fade
    expect(re.queue[2].transition?.from_track_id).toBe(4);
    expect(re.expected.B).toEqual({ trackId: 2, token: 3 });
  });
});

describe("conductor: review fixes", () => {
  test("set mode: the first track fails to load → a reported stop at once, key lock restored", () => {
    decks.A = { media: new FakeMedia("A"), ready: false, trackId: 1, grid: grid120 };
    (decks.A.media as unknown as { error: unknown }).error = { code: 4 };
    const c = conduct(makeDeps());
    startSet();
    at(10);
    expect(getMixSession().status).toBe("idle");
    expect(toasts).toContain(MIX_MESSAGES.notLoaded);
    expect(writes("mixer", "keylock").slice(-2)).toEqual([["mixer", "keylock", "A", false], ["mixer", "keylock", "B", false]]);
    c.dispose();
  });

  test("preview: B never decodes → stopped after the load timeout, not stuck in «φόρτωση…»", () => {
    decks.B.ready = false;
    let wall = 1000;
    const c = conduct({ ...makeDeps(), wallNow: () => wall });
    startSet("preview");
    at(10);
    expect(getMixSession().status).toBe("loading");
    wall += 14_900;
    at(10.5);
    expect(getMixSession().status).toBe("loading");
    wall += 200;
    at(11);
    expect(getMixSession().status).toBe("idle");
    expect(toasts).toContain(MIX_MESSAGES.notLoaded);
    c.dispose();
  });

  test("set mode: the first track never becomes ready → stopped after the load timeout", () => {
    decks.A = { media: new FakeMedia("A"), ready: false, trackId: 1, grid: grid120 };
    let wall = 0;
    const c = conduct({ ...makeDeps(), wallNow: () => wall });
    startSet();
    at(10);
    expect(getMixSession().status).toBe("loading");
    wall = 15_000;
    at(10.25);
    expect(getMixSession().status).toBe("idle");
    expect(toasts).toContain(MIX_MESSAGES.notLoaded);
    c.dispose();
  });

  test("B playing (pre-listened) at the arm deadline → a takeover stop, no re-arm loop, A keeps playing", () => {
    const c = conduct(makeDeps());
    startSet();
    at(10);
    expect(getMixSession().status).toBe("playing");
    void decks.B.media.play();
    at(18);
    expect(getMixSession().status).toBe("idle");
    expect(toasts).toEqual([MIX_MESSAGES.takeover]);
    expect(writes("B", "playAt")).toEqual([]);
    expect(decks.A.media.paused).toBe(false);
    c.dispose();
  });

  test("«Παράλειψη» while the playing deck is paused does nothing", () => {
    const c = conduct(makeDeps());
    startSet();
    at(10);
    decks.A.media.pause();
    skipToTransition();
    at(10.25);
    const s = getMixSession();
    expect(s.status).toBe("playing");
    expect(s.skipped).toBe(false);
    expect(writes("B", "playAt")).toEqual([]);
    c.dispose();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// «Χρονισμός από τη δομή»: the conductor plans from the tracks' structure through `deps.structure`.

describe("conductor: timed from the structure", () => {
  /** 120 BPM with a phrase line every 8 bars; bass from 32 s, gone at 160 s of 200. */
  const phrased: BeatGrid = { ...grid120, phrases: Array.from({ length: 13 }, (_, i) => i * 16) };
  const sections = { sections: [[0, false], [32, true], [160, false]].map(([start_s, bass]) => ({ start_s: start_s as number, beats: 64, bass: bass as boolean, level: 1 })) };
  /** Both decks on phrased grids, A playing from `from` at ctx 10. */
  const withGrids = (from: number) => {
    decks.A = { ...decks.A, media: new FakeMedia("A").start(from), grid: phrased };
    decks.B = { ...decks.B, grid: phrased };
  };

  test("the dep wired but the switch off (null): the window is today's", () => {
    withGrids(170);
    const c = conduct({ ...makeDeps(), structure: () => null });
    startSet();
    at(10);
    expect(getMixSession().transitionAt).toBe(22);
    at(18);
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 22, 0, 1]]);
    c.dispose();
  });

  test("on: the window is the structure's, the incoming deck starts a lead before its bass", () => {
    withGrids(100);
    const asked: number[] = [];
    const c = conduct({ ...makeDeps(), structure: id => { asked.push(id); return sections; } });
    startSet();
    at(10);
    expect(getMixSession().transitionAt).toBe(62); // swap on 160: the window starts at 152, from 100 at ctx 10
    expect(new Set(asked)).toEqual(new Set([1, 2]));
    at(58);
    expect(getMixSession().status).toBe("armed");
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 62, 24, 1]]);
    c.dispose();
  });

  test("a playhead past the structure window plans today's", () => {
    withGrids(160);
    const c = conduct({ ...makeDeps(), structure: () => sections });
    startSet();
    at(10);
    expect(getMixSession().transitionAt).toBe(32); // 182 from 160
    c.dispose();
  });

  test("the incoming track's intro choice reaches the plan and the runner starts its longer window", () => {
    withGrids(100);
    const asked: number[] = [];
    const c = conduct({ ...makeDeps(), structure: () => ({ ...sections, quality: 0.9 }), intro: id => { asked.push(id); return 16; } });
    startSet();
    at(10);
    expect(getMixSession().transitionAt).toBe(38); // 32 bars at 128, bass swap at 160
    expect(asked.length).toBeGreaterThan(0);
    expect(new Set(asked)).toEqual(new Set([2]));
    at(34);
    expect(getMixSession().status).toBe("armed");
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 38, 0, 1]]);
    c.dispose();
  });

  test("an incoming deck that gets ready after the structure window passed still mixes at today's window", () => {
    withGrids(100);
    decks.B.ready = false;
    const c = conduct({ ...makeDeps(), structure: () => sections });
    startSet();
    at(10);
    expect(getMixSession().transitionAt).toBe(92); // planned without structure: 182 from 100
    at(70);
    expect(getMixSession().forceCut).toBe(false);
    decks.B.ready = true;
    at(70);
    expect(getMixSession()).toMatchObject({ status: "playing", transitionAt: 92, forceCut: false });
    at(88);
    expect(getMixSession().status).toBe("armed");
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 92, 24, 1]]);
    expect(toasts).toEqual([]);
    c.dispose();
  });

  /** «Αυτόματο» as the resolver gives it at 120 BPM and up: 48 bars asked, no anchors. */
  const autoSwap = () => startPair(blend(1, 2, { ...PRESETS.bass_swap, preset: "auto", bars: 48 }));
  /** A set whose first pair plays `transition`, both decks loaded. */
  function startPair(transition: SetTransition) {
    slots = { A: { track: T[0], token: 5, autoPlay: true }, B: { track: T[1], token: 3, autoPlay: false } };
    startMixSession({ mode: "set", setId: 7, setTitle: "Βράδυ", tracks: T, startIndex: 0, restore, transitions: [transition, TR[1]] });
  }
  /** «Αλλαγή μπάσου» saved with its window: 48 bars from 64 s, the next track from its beginning. */
  const savedSwap = (o: Partial<SetTransition> = {}) => blend(1, 2, { ...PRESETS.bass_swap, preset: "bass_swap", bars: 48, out_anchor_s: 64, in_anchor_s: 0, persisted: true, resolved_preset: null, ...o });
  /** An older type, 32 bars long, saved without a window. */
  const olderBlend = blend(1, 2, { ...HAND_PRESETS.long_blend, preset: "long_blend", persisted: true, resolved_preset: null });

  test("a long recipe asks for no earlier deck: while the next one loads its window counts 8 bars, then the real one", () => {
    withGrids(100);
    decks.B.ready = false;
    const c = conduct({ ...makeDeps(), structure: () => sections });
    autoSwap();
    at(10);
    // 48 bars before the end start at 102 s, 2 s away: a deck still loading would have turned the mix into a cut.
    expect(getMixSession()).toMatchObject({ transitionAt: 92, forceCut: false });
    at(20);
    decks.B.ready = true;
    at(20);
    // From 110 s on: 32 bars, its bass swap 16 bars in on the line at 160 and the incoming bass (32 s) on it.
    expect(getMixSession()).toMatchObject({ status: "playing", transitionAt: 38, forceCut: false, window: { outStartS: 128, inStartS: 0, bars: 32 } });
    at(34);
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 38, 0, 1]]);
    c.dispose();
  });

  test("«Παράλειψη» on an unplaced recipe mixes over 8 bars, not the 48 it asks for", () => {
    withGrids(60);
    const c = conduct({ ...makeDeps(), structure: () => sections });
    autoSwap();
    at(10);
    expect(getMixSession().window?.bars).toBe(32);
    skipToTransition();
    at(10);
    // On the next bar line at least 0.5 s ahead of 60 s, and not at the recipe's own place near the bass stop.
    expect(getMixSession()).toMatchObject({ status: "armed", transitionAt: 12, window: { kind: "mix", outStartS: 62, bars: 8 } });
    c.dispose();
  });

  test("«Παράλειψη» on a saved recipe: 8 bars too, from the next bar, with the bass it was saved for still on the change", () => {
    for (const [transition, bars, inStartS] of [
      // 48 bars change 32 bars in, on the next track's bar 32; 8 bars change 4 bars in, so the track starts at bar 28.
      [savedSwap(), 8, 56],
      // «Ταξίδι» of 32 bars changes at bar 16 and waits for the bass; the wait stays as long: from bar 12.
      [savedSwap({ ...HAND_RECIPES.journey, preset: "journey" }), 8, 24],
      // Shorter than 8 bars already: as saved.
      [savedSwap({ ...PRESETS.cut_on_one, preset: "cut_on_one", in_anchor_s: 30 }), 2, 30],
    ] as const) {
      settle();
      withGrids(40);
      decks.B.media = new FakeMedia("B");
      const c = conduct({ ...makeDeps(), structure: () => sections });
      startPair(transition);
      at(10);
      expect(getMixSession().window).toMatchObject({ outStartS: 64, bars: transition.bars });
      skipToTransition();
      at(10);
      expect(getMixSession()).toMatchObject({ status: "armed", transitionAt: 12, window: { kind: "mix", outStartS: 42, bars, inStartS } });
      c.dispose();
    }
  });

  test("a saved recipe keeps its bars while the next deck loads, once it is ready, and in the late call", () => {
    withGrids(40);
    decks.B.ready = false;
    const c = conduct({ ...makeDeps(), structure: () => sections });
    startPair(savedSwap());
    at(10);
    expect(getMixSession()).toMatchObject({ transitionAt: 34, window: { outStartS: 64, bars: 48, provisional: true } });
    // Still loading 4 s before its window: the late call cuts where the saved window ends, before and after the deck is ready.
    at(30);
    expect(getMixSession()).toMatchObject({ forceCut: true });
    at(30.25);
    expect(getMixSession().window).toMatchObject({ kind: "cut", outEndS: 160 });
    decks.B.ready = true;
    at(31);
    expect(getMixSession().window).toMatchObject({ kind: "cut", outEndS: 160, provisional: false });
    c.dispose();
    settle();

    withGrids(40);
    decks.B = { media: new FakeMedia("B"), ready: true, trackId: 2, grid: phrased };
    const ready = conduct({ ...makeDeps(), structure: () => sections });
    startPair(savedSwap());
    at(10);
    expect(getMixSession().window).toMatchObject({ outStartS: 64, inStartS: 0, bars: 48, provisional: false });
    ready.dispose();
  });

  test("the 8 bars are the recipes' only: an older type without a window keeps its 32 on a «Παράλειψη» and while the deck loads", () => {
    withGrids(60);
    decks.B.ready = false;
    const c = conduct(makeDeps());
    startPair(olderBlend);
    at(10);
    expect(getMixSession().window).toMatchObject({ kind: "mix", bars: 32, provisional: true });
    decks.B.ready = true;
    at(11);
    expect(getMixSession().window).toMatchObject({ bars: 32, provisional: false });
    skipToTransition();
    at(11);
    expect(getMixSession()).toMatchObject({ status: "armed", window: { kind: "mix", outStartS: 62, bars: 32 } });
    c.dispose();
  });

  test("a recipe called late with an exit cue cuts where the notice said, also once the deck is ready", () => {
    withGrids(100);
    decks.A.cues = [cue(1, "exit", 120)];
    decks.B.ready = false;
    const c = conduct({ ...makeDeps(), structure: () => sections });
    autoSwap();
    at(10);
    expect(getMixSession()).toMatchObject({ transitionAt: 30, window: { outStartS: 120, bars: 8 } });
    at(26);
    expect(getMixSession().forceCut).toBe(true);
    at(26.25);
    expect(getMixSession().window).toMatchObject({ kind: "cut", outEndS: 136 });
    decks.B.ready = true;
    at(27);
    // Not at 184 s or later, the end of the length «Αυτόματο» asks for: 48 s of the track alone after its own exit cue.
    expect(getMixSession()).toMatchObject({ transitionAt: 46, window: { kind: "cut", outEndS: 136, provisional: false } });
    c.dispose();
  });

  test("a recipe whose place went by mixes over what is left instead of cutting", () => {
    withGrids(160);
    const c = conduct({ ...makeDeps(), structure: () => sections });
    autoSwap();
    at(10);
    expect(getMixSession()).toMatchObject({ status: "playing", transitionAt: 24, window: { kind: "mix", outStartS: 174, bars: 12 } });
    at(20);
    expect(getMixSession()).toMatchObject({ status: "armed", forceCut: false, replans: 0 });
    expect(toasts).toEqual([]);
    c.dispose();
  });

  test("a forced cut is today's cut", () => {
    withGrids(170);
    decks.B.ready = false;
    const introAsked: number[] = [];
    const c = conduct({ ...makeDeps(), structure: () => sections, intro: id => { introAsked.push(id); return 32; } });
    startSet();
    at(10);
    at(18);
    expect(getMixSession().forceCut).toBe(true);
    decks.B.ready = true;
    at(20);
    expect(getMixSession().transitionAt).toBe(38); // the cut point, outEnd 198
    at(30);
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 38, 0, 1]]);
    expect(introAsked).toEqual([]);
    c.dispose();
  });

  test("preview: waits for a loading structure, and seeks for its window once it is there", () => {
    withGrids(0);
    decks.A.media = new FakeMedia("A");
    let wall = 0, known = false;
    const c = conduct({ ...makeDeps(), wallNow: () => wall, structure: () => (known ? sections : undefined) });
    startSet("preview");
    at(10);
    wall = STRUCTURE_WAIT_MS - 100;
    at(10);
    expect(writes("A", "seekTo")).toEqual([]);
    known = true;
    at(10);
    expect(writes("A", "seekTo")).toEqual([["A", "seekTo", 144]]); // window at 152, 4 bars of lead
    c.dispose();
  });

  test("preview: goes without after STRUCTURE_WAIT_MS, and a structure that arrives before the arm keeps the window it seeked to", () => {
    withGrids(0);
    decks.A.media = new FakeMedia("A");
    let wall = 0, known = false;
    const c = conduct({ ...makeDeps(), wallNow: () => wall, structure: () => (known ? sections : undefined) });
    startSet("preview");
    at(10);
    expect(writes("A", "seekTo")).toEqual([]);
    wall = STRUCTURE_WAIT_MS;
    at(10);
    expect(writes("A", "seekTo")).toEqual([["A", "seekTo", 174]]); // today's window at 182
    known = true;
    decks.A.media.emit("seeked");
    decks.A.media.emit("playing");
    at(10);
    expect(getMixSession().status).toBe("armed");
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 18, 24, 1]]); // 182 from 174 at ctx 10, not the window at 152
    expect(toasts).toEqual([]);
    c.dispose();
  });
});

describe("conductor: the hand presets", () => {
  const hand = (name: "echo_out" | "long_blend" | "lull_drop" | "band_by_band") => blend(1, 2, { preset: name, ...HAND_PRESETS[name], persisted: true, resolved_preset: null });
  /** A preview of tracks 1 → 2 with `transition`, up to the armed window (A plays from 4 bars before it at ctx 10 → T0 = 18). */
  function preview(transition: SetTransition) {
    decks.A.media = new FakeMedia("A");
    const c = conduct(makeDeps());
    slots = { A: { track: T[0], token: 5, autoPlay: false }, B: { track: T[1], token: 3, autoPlay: false } };
    startMixSession({ mode: "preview", setId: 7, setTitle: "Βράδυ", tracks: T.slice(0, 2), transitions: [transition], startIndex: 0, restore });
    at(10);
    decks.A.media.emit("seeked");
    decks.A.media.emit("playing");
    at(10);
    expect(getMixSession().status).toBe("armed");
    return c;
  }
  beforeEach(() => { resetPrefs(); resetFxRack(); });

  test("preview of «Έξοδος με echo»: the outgoing deck's Echo rises before the cut at the middle and is off again after the window", async () => {
    const c = preview(hand("echo_out"));
    expect(writes("A", "seekTo")).toEqual([["A", "seekTo", 158]]); // 16 bars: 166 → 198, minus 4 bars
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 18, 0, 1]]);
    at(29);
    expect(getFxRack().decks.A.on).toBe(false);
    at(32); // the rise: 30 → 34 (the cut)
    expect(getFxRack().decks.A).toMatchObject({ preset: "echo", on: true });
    expect(getFxRack().decks.A.amount).toBeCloseTo(0.35, 9);
    at(40);
    expect(getFxRack().decks.A.amount).toBeCloseTo(0.7, 9);
    expect(getFxRack().decks.B.on).toBe(false);
    at(50.3);
    await flush();
    expect(getFxRack().decks.A).toMatchObject({ preset: DEFAULT_PRESET_ID, amount: DEFAULT_AMOUNT, on: false });
    c.dispose();
  });

  test("preview of «Έξοδος με echo», stopped during the rise: the Echo is released", () => {
    const c = preview(hand("echo_out"));
    at(32);
    expect(getFxRack().decks.A.on).toBe(true);
    stopMixSession("test");
    at(32);
    expect(getFxRack().decks.A).toMatchObject({ preset: DEFAULT_PRESET_ID, on: false });
    c.dispose();
  });

  test("preview of «Μακριά ανάμειξη»: a 32-bar window with the staged curves on both decks, and no effect", () => {
    const c = preview(hand("long_blend"));
    expect(writes("A", "seekTo")).toEqual([["A", "seekTo", 126]]); // 32 bars: 134 → 198, minus 4 bars
    const [outAuto] = writes("A", "auto"), [inAuto] = writes("B", "auto");
    const auto = (e: unknown[]) => e[2] as { at: number; duration: number; eq: { lo: Float32Array; hi: Float32Array } };
    expect([auto(outAuto).at, auto(outAuto).duration]).toEqual([18, 64]);
    expect([auto(inAuto).eq.lo[0], auto(inAuto).eq.lo.at(-1), auto(outAuto).eq.hi[0], auto(outAuto).eq.hi.at(-1)]).toEqual([-1, 0, 0, -1]);
    at(60);
    expect(getFxRack().decks.A.on).toBe(false);
    c.dispose();
  });

  type Auto = { at: number; duration: number; volume: Float32Array; eq: { lo: Float32Array; mid: Float32Array; hi: Float32Array }; filter: Float32Array };
  const autoOf = (e: unknown[]) => e[2] as Auto;

  test("preview of «Ηρεμία και drop»: a 16-bar window, the outgoing deck high-passed down to the lull, the incoming deck in at the end", () => {
    const c = preview(hand("lull_drop"));
    expect(writes("A", "seekTo")).toEqual([["A", "seekTo", 158]]); // 16 bars: 166 → 198, minus 4 bars
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 18, 0, 1]]);
    const out = autoOf(writes("A", "auto")[0]), inn = autoOf(writes("B", "auto")[0]);
    expect([out.at, out.duration, inn.at, inn.duration]).toEqual([18, 32, 18, 32]);
    expect([out.volume[0], out.volume.at(-2), out.volume.at(-1)]).toEqual([1, 0.25, 0]);
    expect([out.filter[0], out.filter.at(-1)]).toEqual([0, 1]);
    expect([inn.volume[0], inn.volume.at(-2), inn.volume.at(-1)]).toEqual([0, 0, 1]);
    at(40);
    expect(getFxRack().decks.A.on).toBe(false);
    c.dispose();
  });

  test("preview of «Μία ζώνη τη φορά»: a 16-bar window, highs, then mids, then the lows swapped at the end", () => {
    const c = preview(hand("band_by_band"));
    expect(writes("A", "seekTo")).toEqual([["A", "seekTo", 158]]);
    const out = autoOf(writes("A", "auto")[0]), inn = autoOf(writes("B", "auto")[0]);
    expect([out.at, out.duration]).toEqual([18, 32]);
    expect([inn.eq.hi[0], inn.eq.mid[0], inn.eq.lo[0]]).toEqual([-1, -1, -1]);
    expect([inn.eq.hi.at(-2), inn.eq.mid.at(-2), inn.eq.lo.at(-2), out.eq.lo.at(-2)]).toEqual([0, 0, -1, 0]);
    expect([inn.eq.lo.at(-1), out.eq.lo.at(-1), out.volume.at(-1)]).toEqual([0, -1, 0]);
    c.dispose();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// «Απλή αναπαραγωγή»: whole tracks at their own tempo, a 4-bar fade, no cues, no saved transitions.

const cue = (track_id: number, kind: TrackCue["kind"], seconds: number): TrackCue =>
  ({ id: track_id * 100 + seconds, track_id, position_ms: seconds * 1000, kind, label: null, created_at: "", updated_at: "" });

describe("plain play", () => {
  test("reducer: a plain start carries no transition and reads «fade»; without plain the saved ones stay", () => {
    const idle = { ...getMixSession(), status: "idle" as const };
    const input = { type: "start" as const, id: 1, mode: "set" as const, setId: null, setTitle: "x", tracks: T, transitions: TR, startIndex: 0, restore };
    const plain = nextStep(idle, { ...input, plain: true });
    expect(plain.plain).toBe(true);
    expect(plain.queue[0].transition).toBeNull();
    expect(plain.transitionPreset).toBe("fade");
    const mixed = nextStep(idle, input);
    expect(mixed.plain).toBe(false);
    expect(mixed.queue[0].transition).toBe(TR[0]);
    const re = nextStep({ ...plain, status: "playing" }, { type: "setChanged", tracks: [T[0], T[2], T[1]], transitions: [blend(1, 3), blend(3, 2)] });
    expect(re.queue.every(q => q.transition === null)).toBe(true);
  });

  /** As startSet, but a list session with `plain`. */
  function startPlain() {
    slots = { A: { track: T[0], token: 5, autoPlay: true }, B: { track: T[1], token: 3, autoPlay: false } };
    startMixSession({ mode: "set", setId: null, setTitle: "x", tracks: T, transitions: TR, startIndex: 0, restore, plain: true });
  }

  test("conductor: cues, structure, intro and tempo are ignored; the incoming pitch goes to 0; a 4-bar fade from 0:00", () => {
    decks.A.cues = [cue(1, "exit", 180)];
    decks.B.cues = [cue(2, "entry", 30)];
    decks.B.grid = { ...grid120, period: 60 / 126 };
    mixer.fx.B.pitch = 0.5;
    const asked: number[] = [];
    const introAsked: number[] = [];
    const sections = { sections: [{ start_s: 0, beats: 64, bass: false, level: 1 }, { start_s: 32, beats: 64, bass: true, level: 1 }] };
    const c = conduct({ ...makeDeps(), structure: id => { asked.push(id); return sections; }, intro: id => { introAsked.push(id); return 32; } });
    startPlain();
    at(10);
    expect(getMixSession().plain).toBe(true);
    expect(getMixSession().transitionAt).toBe(30); // outStartS 190 (200 − 4 bars − 1) from 170 at ctx 10
    expect(log).toContainEqual(["mixer", "rangePitch", "B", 0.16, 0]);
    expect(asked).toEqual([]);
    expect(introAsked).toEqual([]);
    at(26);
    expect(getMixSession().status).toBe("armed");
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 30, 0, 1]]);
    c.dispose();
  });

  test("conductor: without a grid on the incoming deck the plain hand-over is a cut at the outgoing track's end", () => {
    decks.B.grid = null;
    const c = conduct(makeDeps());
    startPlain();
    at(10);
    expect(getMixSession().transitionAt).toBe(40); // the track's end, 200 from 170
    at(32);
    expect(getMixSession().status).toBe("armed");
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 40, 0, 1]]);
    c.dispose();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// «Συνέχεια με προτάσεις»: only a live list session (no set) keeps going with suggestions.

describe("endless", () => {
  const listStart = (o: { setId?: number | null; mode?: "set" | "preview"; endless?: boolean; tracks?: Track[] } = {}) =>
    nextStep({ ...getMixSession(), status: "idle" }, {
      type: "start", id: 1, mode: o.mode ?? "set", setId: o.setId === undefined ? null : o.setId, setTitle: "x", tracks: o.tracks ?? T,
      transitions: [], startIndex: 0, restore, endless: o.endless,
    });

  test("setEndless flips the flag only on a live list session, and changes nothing else", () => {
    const list = listStart();
    expect(list.endless).toBe(false);
    const on = nextStep(list, { type: "setEndless", on: true });
    expect(on.endless).toBe(true);
    expect({ ...on, endless: false }).toEqual(list);
    expect(nextStep(on, { type: "setEndless", on: true })).toBe(on);
    const set = listStart({ setId: 7 });
    expect(nextStep(set, { type: "setEndless", on: true })).toBe(set);
    const preview = listStart({ mode: "preview" });
    expect(nextStep(preview, { type: "setEndless", on: true })).toBe(preview);
    const idle = { ...list, status: "idle" as const };
    expect(nextStep(idle, { type: "setEndless", on: true })).toBe(idle);
    const stopping = { ...list, status: "stopping" as const };
    expect(nextStep(stopping, { type: "setEndless", on: true })).toBe(stopping);
  });

  test("a start asks for it only on a list session", () => {
    expect(listStart({ endless: true }).endless).toBe(true);
    expect(listStart({ endless: true, setId: 7 }).endless).toBe(false);
    expect(listStart({ endless: true, mode: "preview" }).endless).toBe(false);
  });

  test("the last track's end still ends an endless list session", () => {
    const s = { ...listStart({ endless: true, tracks: [T[0]] }), status: "playing" as const };
    expect(s.endless).toBe(true);
    expect(nextStep(s, { type: "ended" }).status).toBe("idle");
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Live brackets: the session's override, the saved row patch, and an anchor the playhead has passed.

type OverrideEvent = Extract<MixEvent, { type: "override" }>;
const ov = (o: Partial<OverrideEvent> = {}): OverrideEvent =>
  ({ type: "override", session: 1, now: 10, from: 1, to: 2, outStartS: 184, inStartS: 8, bars: 4, ...o });
const OV = { from: 1, to: 2, outStartS: 184, inStartS: 8, bars: 4 };
/** A set mix playing 1 → 2 with its planned mix window 20 s ahead (transitionAt 30 at now 10). */
const live20 = () => nextStep(playing(), { type: "tick", now: 10, t0: 30, outEnd: 46, window: mixWindow });
const cutWindow: PlannedWindow = { kind: "cut", outStartS: 198, outEndS: 198, inStartS: 0, inEndS: 0, bars: 0, windowAudioS: 0, rateIn: null, provisional: false };
/** A list session (no set) playing 1 → 2 with the same window. */
function listLive(): MixSession {
  const s = nextStep({ ...getMixSession(), status: "idle" }, {
    type: "start", id: 1, mode: "set", setId: null, setTitle: "x", tracks: T, transitions: [], startIndex: 0, restore,
  });
  const ready = nextStep(nextStep(adopt(s), { type: "ready", deck: "A" }), { type: "ready", deck: "B" });
  return nextStep(ready, { type: "tick", now: 10, t0: 30, outEnd: 46, window: mixWindow });
}

describe("reducer: the live override", () => {
  test("LIVE_LOCK_S is the earliest arm, 8 s before the window", () => {
    expect(LIVE_LOCK_S).toBe(8);
  });

  test("accepted 20 s ahead while a set mix plays the pair; nothing else changes; equal values return the same state", () => {
    const s = live20();
    expect(s.override).toBeNull();
    const a = nextStep(s, ov());
    expect(a.override).toEqual(OV);
    expect({ ...a, override: null }).toEqual(s);
    expect(nextStep(a, ov())).toBe(a);
    expect(nextStep(a, ov({ now: 12 }))).toBe(a);
    expect(nextStep(a, ov({ outStartS: 186 })).override).toEqual({ ...OV, outStartS: 186 });
    // just over the lock, and anchors at 0:00
    expect(nextStep(s, ov({ now: 21.99 })).override).toEqual(OV);
    expect(nextStep(s, ov({ outStartS: 0, inStartS: 0, bars: 1 })).override).toEqual({ ...OV, outStartS: 0, inStartS: 0, bars: 1 });
    // a session built without the field (an older literal) still takes one
    const { override: _o, ...legacy } = s;
    expect(nextStep(legacy as MixSession, ov()).override).toEqual(OV);
  });

  test("refused unless every condition holds", () => {
    const s = live20();
    const cases: [string, MixSession, OverrideEvent][] = [
      ["preview", { ...s, mode: "preview" }, ov()],
      ["loading", { ...s, status: "loading" }, ov()],
      ["stopping", { ...s, status: "stopping" }, ov()],
      ["armed", { ...s, status: "armed" }, ov()],
      ["transitioning", { ...s, status: "transitioning" }, ov()],
      ["idle", { ...s, status: "idle" }, ov()],
      ["another session", s, ov({ session: 2 })],
      ["another outgoing track", s, ov({ from: 2 })],
      ["another incoming track", s, ov({ to: 3 })],
      ["the next pair", s, ov({ from: 2, to: 3 })],
      ["skipped", { ...s, skipped: true }, ov()],
      ["plain", { ...s, plain: true }, ov()],
      ["a forced cut", { ...s, forceCut: true }, ov()],
      ["a provisional window", { ...s, window: { ...mixWindow, provisional: true } }, ov()],
      ["a cut window", { ...s, window: cutWindow }, ov()],
      ["no window", { ...s, window: null }, ov()],
      ["transitionAt null", { ...s, transitionAt: null }, ov()],
      ["8 s ahead", s, ov({ now: 22 })],
      ["less than 8 s ahead", s, ov({ now: 25 })],
      ["past the window", s, ov({ now: 31 })],
      ["a NaN clock", s, ov({ now: NaN })],
      ["a negative outgoing anchor", s, ov({ outStartS: -0.001 })],
      ["a negative incoming anchor", s, ov({ inStartS: -1 })],
      ["a NaN outgoing anchor", s, ov({ outStartS: NaN })],
      ["an infinite incoming anchor", s, ov({ inStartS: Infinity })],
      ["bars 0", s, ov({ bars: 0 })],
      ["bars negative", s, ov({ bars: -4 })],
      ["bars not whole", s, ov({ bars: 2.5 })],
      ["bars NaN", s, ov({ bars: NaN })],
    ];
    for (const [name, base, e] of cases) expect([name, nextStep(base, e) === base]).toEqual([name, true]);
    // the next pair is refused while 1 → 2 plays, and accepted once it is the playing pair
    const armed = nextStep(nextStep(s, { type: "tick", now: 26, t0: 30, outEnd: 46 }), { type: "armed", t0: 30, window: mixWindow });
    const next = nextStep(nextStep(armed, { type: "transitionDone", result: "completed", reason: null }), { type: "tick", now: 40, t0: 60, outEnd: 76, window: mixWindow });
    expect(next).toMatchObject({ status: "playing", index: 1 });
    expect(nextStep(next, ov({ now: 40 })).override).toBeNull();
    expect(nextStep(next, ov({ now: 40, from: 2, to: 3 })).override).toEqual({ ...OV, from: 2, to: 3 });
  });

  test("ticks and a tempo re-plan before T0 keep it; the hand-over, a stop, a takeover and the last track's end clear it", () => {
    const o = nextStep(live20(), ov());
    const w: PlannedWindow = { ...mixWindow, outStartS: 184, outEndS: 192, inStartS: 8, inEndS: 16, bars: 4, windowAudioS: 8 };
    const ticked = nextStep(o, { type: "tick", now: 11, t0: 24, outEnd: 32, window: w });
    expect(ticked.override).toBe(o.override);
    const armed = nextStep(nextStep(ticked, { type: "tick", now: 20, t0: 24, outEnd: 32 }), { type: "armed", t0: 24, window: w });
    expect(armed.status).toBe("armed");
    expect(armed.override).toBe(o.override);
    expect(nextStep(armed, { type: "armFailed", error: "too-late" }).override).toBe(o.override);
    const replanned = nextStep(armed, { type: "transitionDone", result: "aborted", reason: "rate-changed", started: false });
    expect(replanned.status).toBe("playing");
    expect(replanned.override).toBe(o.override);
    const done = nextStep(armed, { type: "transitionDone", result: "completed", reason: null });
    expect(done.index).toBe(1);
    expect(done.override).toBeNull();
    expect(nextStep(armed, { type: "transitionDone", result: "aborted", reason: "rate-changed", started: true }).override).toBeNull();
    expect(nextStep(armed, { type: "transitionDone", result: "aborted", reason: "pause" }).override).toBeNull();
    const st = nextStep(o, { type: "stop", reason: "user" });
    expect(st.override).toBeNull();
    expect(nextStep({ ...st, override: OV }, { type: "stopped" }).override).toBeNull();
    expect(nextStep(o, { type: "ejected", deck: "B" }).override).toBeNull();
    expect(nextStep(o, { type: "ended" })).toMatchObject({ status: "stopping", override: null });
    const last = { ...done, index: 2, override: OV };
    expect(nextStep(last, { type: "ended" })).toMatchObject({ status: "idle", override: null });
  });

  test("setChanged keeps it for the pair's row with its window and for a list mix; a reset, other anchors and another pair clear it", () => {
    const o = nextStep(live20(), ov());
    const row = (x: Partial<SetTransition> = {}) => blend(1, 2, { out_anchor_s: 184, in_anchor_s: 8, bars: 4, persisted: true, ...x });
    const changed = (s: MixSession, tracks: Track[], transitions: SetTransition[]) => nextStep(s, { type: "setChanged", tracks, transitions });
    expect(changed(o, T, [row(), TR[1]]).override).toBe(o.override);
    expect(changed(o, T, [row({ out_anchor_s: 184.0009, in_anchor_s: 7.9991 }), TR[1]]).override).toBe(o.override);
    // The pair's row read again unchanged (another pair edited, its live save in flight or failed): the drag stays.
    expect(changed(o, T, [blend(1, 2), TR[1]]).override).toBe(o.override);
    expect(changed(o, [...T, track(4)], [blend(1, 2), TR[1], blend(3, 4)]).override).toBe(o.override);
    // «Επαναφορά σε Αυτόματο» of a saved row: no anchors, no saved time.
    const savedRow = row({ updated_at: "2026-12-14T21:00:00" });
    const held = changed(o, T, [savedRow, TR[1]]);
    expect(held.override).toBe(o.override);
    expect(changed(held, T, [blend(1, 2), TR[1]]).override).toBeNull();
    // An editor save of the pair with another window (a new saved time) wins.
    expect(changed(held, T, [{ ...savedRow, updated_at: "2026-12-14T21:01:00", out_anchor_s: 120 }, TR[1]]).override).toBeNull();
    expect(changed(o, T, [row({ out_anchor_s: 184.002 }), TR[1]]).override).toBeNull();
    expect(changed(o, T, [row({ in_anchor_s: 10 }), TR[1]]).override).toBeNull();
    expect(changed(o, T, [row({ in_anchor_s: null }), TR[1]]).override).toBeNull();
    expect(changed(o, T, [row({ bars: 8 }), TR[1]]).override).toBeNull();
    expect(changed(o, T, [TR[1]]).override).toBeNull(); // no row for the pair
    expect(changed(o, [T[0], T[2], T[1]], [blend(1, 3, { out_anchor_s: 184, in_anchor_s: 8, bars: 4 }), blend(3, 2)]).override).toBeNull();
    // a list mix keeps it for the same pair (Automix appending, a removal elsewhere), never for another pair
    const list = nextStep(listLive(), ov());
    expect(list.override).toEqual(OV);
    expect(changed(list, T, []).override).toBe(list.override);
    expect(changed(list, [...T, track(4)], []).override).toBe(list.override);
    expect(changed(list, [T[0], T[2], T[1]], []).override).toBeNull();
  });

  test("pairSaved patches every entry of the pair, takes the preset from the playing entry, and ignores another set", () => {
    const s = live20();
    const saved = blend(1, 2, { id: 11, preset: "long_blend", out_anchor_s: 184, in_anchor_s: 8, bars: 4, persisted: true });
    const p = nextStep(s, { type: "pairSaved", transition: saved });
    expect(p.queue[0].transition).toBe(saved);
    expect(p.queue[1].transition).toBe(TR[1]);
    expect(p.transitionPreset).toBe("long_blend");
    expect({ ...p, queue: s.queue, transitionPreset: s.transitionPreset }).toEqual(s);
    // at index 1: the playing pair 2 → 3, and a save of the pair that already played
    const armed = nextStep(nextStep(s, { type: "tick", now: 26, t0: 30, outEnd: 46 }), { type: "armed", t0: 30, window: mixWindow });
    const at1 = nextStep(armed, { type: "transitionDone", result: "completed", reason: null });
    expect(at1.index).toBe(1);
    const saved23 = blend(2, 3, { id: 12, preset: "echo_out", persisted: true });
    const q = nextStep(at1, { type: "pairSaved", transition: saved23 });
    expect(q.queue[1].transition).toBe(saved23);
    expect(q.transitionPreset).toBe("echo_out");
    const q2 = nextStep(at1, { type: "pairSaved", transition: saved });
    expect(q2.queue[0].transition).toBe(saved);
    expect(q2.queue[1].transition).toBe(TR[1]);
    expect(q2.transitionPreset).toBe("auto");
    // a twice-held pair: both entries
    let twice = nextStep({ ...getMixSession(), status: "idle" }, {
      type: "start", id: 1, mode: "set", setId: 7, setTitle: "x", tracks: [T[0], T[1], T[0], T[1]], transitions: [blend(1, 2), blend(2, 1)], startIndex: 0, restore,
    });
    twice = nextStep(nextStep(adopt(twice), { type: "ready", deck: "A" }), { type: "ready", deck: "B" });
    const t2 = nextStep(twice, { type: "pairSaved", transition: saved });
    expect(t2.queue.map(e => e.transition)).toEqual([saved, twice.queue[1].transition, saved, null]);
    // ignored: another set, another pair, a list mix, a stopped or idle session, a plain session
    expect(nextStep(s, { type: "pairSaved", transition: { ...saved, set_id: 8 } })).toBe(s);
    expect(nextStep(s, { type: "pairSaved", transition: blend(3, 1) })).toBe(s);
    expect(nextStep(s, { type: "pairSaved", transition: blend(1, 3) })).toBe(s);
    const list = listLive();
    expect(nextStep(list, { type: "pairSaved", transition: saved })).toBe(list);
    const stopping = nextStep(s, { type: "stop", reason: "user" });
    expect(nextStep(stopping, { type: "pairSaved", transition: saved })).toBe(stopping);
    const idle = { ...s, status: "idle" as const };
    expect(nextStep(idle, { type: "pairSaved", transition: saved })).toBe(idle);
    const plain = { ...s, plain: true };
    expect(nextStep(plain, { type: "pairSaved", transition: saved })).toBe(plain);
  });

  test("pairParams: plain, the playing pair's row, else the default fade", () => {
    const s = live20();
    expect(pairParams(s)).toBe(TR[0]);
    expect(pairParams({ ...s, plain: true })).toBe(PLAIN_PARAMS);
    const rowless = nextStep(s, { type: "setChanged", tracks: T, transitions: [] });
    expect(pairParams(rowless)).toMatchObject({ preset: "fade", out_anchor_s: null, in_anchor_s: null, tempo_match: true });
  });
});

describe("conductor: the live override and passed anchors", () => {
  /** As startSet, with the given transitions. */
  function startWith(transitions: SetTransition[], mode: "set" | "preview" = "set") {
    slots = { A: { track: T[0], token: 5, autoPlay: mode === "set" }, B: { track: T[1], token: 3, autoPlay: false } };
    startMixSession({ mode, setId: 7, setTitle: "Βράδυ", tracks: T, transitions, startIndex: 0, restore });
  }
  const anchored = (out_anchor_s: number) => [blend(1, 2, { out_anchor_s, persisted: true }), TR[1]];
  /** A on a 300 s track (120 BPM), playing from `from` at ctx 10. */
  const long = (from: number) => {
    decks.A.media = new FakeMedia("A");
    decks.A.media.duration = 300;
    decks.A.media.start(from);
  };
  const cutAt = (s: number): PlannedWindow => ({ kind: "cut", outStartS: s, outEndS: s, inStartS: 0, inEndS: 0, bars: 0, windowAudioS: 0, rateIn: null, provisional: false });
  const dragged: PlannedWindow = { ...mixWindow, outStartS: 184, outEndS: 192, inStartS: 8, inEndS: 16, bars: 4, windowAudioS: 8 };

  test("the next tick's window and the following arm's plan carry the override; the hand-over clears it", async () => {
    const c = conduct(makeDeps());
    startSet();
    at(10);
    const s = getMixSession();
    expect(s).toMatchObject({ status: "playing", transitionAt: 22, window: mixWindow, override: null });
    dispatchMix(ov({ session: s.id }));
    expect(getMixSession().override).toEqual(OV);
    at(10);
    expect(getMixSession()).toMatchObject({ status: "playing", transitionAt: 24, window: dragged });
    at(19.9);
    expect(getMixSession().status).toBe("playing");
    at(20);
    expect(getMixSession()).toMatchObject({ status: "armed", transitionAt: 24, window: dragged, override: OV });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 24, 8, 1]]);
    at(24);
    expect(getMixSession().status).toBe("transitioning");
    at(32.3);
    await flush();
    at(32.3);
    expect(getMixSession()).toMatchObject({ status: "playing", index: 1, currentDeck: "B", override: null, error: null });
    expect(toasts).toEqual([]);
    c.dispose();
  });

  test("a seek past a dragged window: its outgoing anchor is dropped, its entry and bars kept, and it still hands over", async () => {
    const c = conduct(makeDeps());
    startSet();
    at(10);
    dispatchMix(ov({ session: getMixSession().id }));
    at(10);
    expect(getMixSession().window).toEqual(dragged);
    at(12);
    decks.A.media.start(186); // the user seeks the playing deck past 184
    at(12);
    // the default 4-bar window: 190 → 198, from 186 at ctx 12
    expect(getMixSession()).toMatchObject({ status: "armed", transitionAt: 16, window: { ...dragged, outStartS: 190, outEndS: 198 }, override: OV });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 16, 8, 1]]);
    at(24.3);
    await flush();
    at(24.3);
    expect(getMixSession()).toMatchObject({ status: "playing", index: 1, currentDeck: "B", error: null });
    expect(toasts).toEqual([]);
    c.dispose();
  });

  test("a seek past a dragged window and the default one: a cut at the track's end", () => {
    const c = conduct(makeDeps());
    startSet();
    at(10);
    dispatchMix(ov({ session: getMixSession().id }));
    at(10);
    at(12);
    decks.A.media.start(195);
    at(12);
    expect(getMixSession()).toMatchObject({ status: "armed", transitionAt: 17, window: { ...cutAt(200), inStartS: 8, inEndS: 8 }, forceCut: false, replans: 0 });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 17, 8, 1]]);
    c.dispose();
  });

  test("a saved anchor 2 s behind the playhead plans the default window and arms on time", () => {
    const c = conduct(makeDeps());
    startWith(anchored(168));
    at(10);
    expect(getMixSession()).toMatchObject({ status: "playing", transitionAt: 22, window: mixWindow });
    at(18);
    expect(getMixSession()).toMatchObject({ status: "armed", replans: 0, forceCut: false, error: null });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 22, 0, 1]]);
    expect(toasts).toEqual([]);
    c.dispose();
  });

  test("a saved anchor and the exit cue both behind (anchor 230, cue 240, playhead 250 of 300): a cut at 300, no failed arm, no stop", async () => {
    long(250);
    decks.A.cues = [cue(1, "exit", 240)];
    const c = conduct(makeDeps());
    startWith(anchored(230));
    at(10);
    expect(getMixSession()).toMatchObject({ status: "playing", transitionAt: 60, window: cutAt(300) });
    at(51.9);
    expect(getMixSession().status).toBe("playing");
    at(52);
    expect(getMixSession()).toMatchObject({ status: "armed", replans: 0, forceCut: false, window: cutAt(300) });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 60, 0, 1]]);
    at(60.01);
    await flush();
    at(60.01);
    expect(getMixSession()).toMatchObject({ status: "playing", index: 1, currentDeck: "B", error: null });
    expect(toasts).toEqual([]);
    c.dispose();
  });

  test("a saved anchor behind and the default window in the past (playhead 290 of 300): a cut at 300, no failed arm, no stop", async () => {
    long(290);
    const c = conduct(makeDeps());
    startWith(anchored(230));
    at(10);
    expect(getMixSession()).toMatchObject({ status: "playing", transitionAt: 20, window: cutAt(300) });
    at(12);
    expect(getMixSession()).toMatchObject({ status: "armed", replans: 0, forceCut: false });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 20, 0, 1]]);
    at(20.01);
    await flush();
    at(20.01);
    expect(getMixSession()).toMatchObject({ status: "playing", index: 1, currentDeck: "B", error: null });
    expect(toasts).toEqual([]);
    c.dispose();
  });

  test("without a saved anchor nothing is dropped: a default window in the past takes today's failure path", () => {
    long(290);
    const c = conduct(makeDeps());
    startSet();
    at(10);
    // today's failure path: one re-plan, then a forced cut at the passed window's end (298)
    expect(getMixSession()).toMatchObject({ status: "armed", replans: 2, forceCut: true, transitionAt: 18, window: cutAt(298) });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 18, 0, 1]]);
    c.dispose();
  });

  test("a saved anchor behind plus «Παράλειψη» with the next bar 0.6 s ahead still arms a mix on that bar", () => {
    const c = conduct(makeDeps());
    startWith(anchored(168));
    at(10);
    at(11.4);
    skipToTransition();
    at(11.4);
    expect(getMixSession()).toMatchObject({ status: "armed", skipped: true, transitionAt: 12, window: { ...mixWindow, outStartS: 172, outEndS: 188 } });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 12, 0, 1]]); // 171.4 + 0.5 → bar 172
    c.dispose();
  });

  test.each([
    ["0.5 s ahead is treated as passed: the default window", 170.5, 282, 122],
    ["exactly 1 s ahead is used", 171, 171, 11],
    ["30 s ahead is used", 200, 200, 40],
  ])("a saved anchor %s", (_name, anchor, outStartS, transitionAt) => {
    long(170);
    const c = conduct(makeDeps());
    startWith(anchored(anchor));
    at(10);
    expect(getMixSession().window).toMatchObject({ kind: "mix", outStartS });
    expect(getMixSession().transitionAt).toBe(transitionAt);
    c.dispose();
  });

  test("a forced cut is unchanged: a saved anchor behind gives the cut at its window's end", () => {
    decks.B.ready = false;
    const c = conduct(makeDeps());
    startWith(anchored(168));
    at(10);
    expect(getMixSession().window).toEqual({ ...mixWindow, provisional: true }); // not forced yet: the default window
    at(18);
    expect(getMixSession().forceCut).toBe(true);
    at(19);
    expect(getMixSession().window).toEqual({ ...cutAt(184), provisional: true }); // 168 + 8 bars, as before
    decks.B.ready = true;
    at(20);
    expect(getMixSession()).toMatchObject({ status: "armed", transitionAt: 24, window: cutAt(184) });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 24, 0, 1]]);
    expect(toasts).toEqual([MIX_COPY.lateCut]);
    c.dispose();
  });

  test("a preview is unchanged: it seeks for a saved anchor behind the paused playhead", () => {
    decks.A.media = new FakeMedia("A");
    decks.A.media.held = 175;
    const c = conduct(makeDeps());
    startWith(anchored(168), "preview");
    at(10);
    expect(writes("A", "seekTo")).toEqual([["A", "seekTo", 160]]); // 168 − 4 bars
    decks.A.media.emit("seeked");
    decks.A.media.emit("playing");
    at(10);
    expect(getMixSession()).toMatchObject({ status: "armed", window: { ...mixWindow, outStartS: 168, outEndS: 184 } });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 18, 0, 1]]);
    c.dispose();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// A file that ends in silence: the hand-over comes at the sound's end, not at the file's.

describe("conductor: a silent ending", () => {
  const none = [blend(1, 2, { preset: "none", bars: 0 }), TR[1]];
  /** A on its 200 s file with the sound gone at `end`, playing from `from` at ctx 10. */
  function begin(from: number, o: { end?: number | null; transitions?: SetTransition[]; plain?: boolean; deps?: Partial<ConductorDeps> } = {}) {
    decks.A.media = new FakeMedia("A").start(from);
    slots = { A: { track: T[0], token: 5, autoPlay: true }, B: { track: T[1], token: 3, autoPlay: false } };
    const asked: number[] = [];
    const c = conduct({ ...makeDeps(), soundEnd: id => { asked.push(id); return o.end === undefined ? 190 : o.end; }, ...o.deps });
    startMixSession({ mode: "set", setId: 7, setTitle: "x", tracks: T, transitions: o.transitions ?? none, startIndex: 0, restore, plain: o.plain });
    at(10);
    return { c, asked };
  }
  const cut = (s: number): Partial<PlannedWindow> => ({ kind: "cut", outStartS: s, outEndS: s });

  test("«Χωρίς μίξη»: the cut at the sound end arms 8 s before it and really hands over there", async () => {
    const { asked } = begin(170);
    expect(new Set(asked)).toEqual(new Set([1]));   // the outgoing track's only
    expect(getMixSession()).toMatchObject({ status: "playing", transitionAt: 30, window: cut(190) });
    at(21.9);
    expect(getMixSession().status).toBe("playing");
    at(22);
    expect(getMixSession()).toMatchObject({ status: "armed", transitionAt: 30, window: cut(190), forceCut: false, replans: 0 });
    expect(writes("B", "playAt")).toEqual([["B", "playAt", 30, 0, 1]]);
    at(30.01);
    await flush();
    at(30.01);
    expect(getMixSession()).toMatchObject({ status: "playing", index: 1, currentDeck: "B", error: null });
    expect(decks.A.media.paused).toBe(true);
    expect(decks.A.media.currentTime).toBeLessThan(191);
    expect(toasts).toEqual([]);
  });

  test("an element deck hands over at the sound end too", async () => {
    const deps = makeDeps();
    begin(170, { deps: { transport: d => { const t = deps.transport(d); return t && { ...t, onEngine: false, engine: null }; } } });
    expect(getMixSession()).toMatchObject({ status: "playing", transitionAt: 30, window: cut(190) });
    at(22);
    expect(getMixSession()).toMatchObject({ status: "armed", window: cut(190) });
    at(29.8);
    await flush();
    at(29.8);
    expect(getMixSession()).toMatchObject({ status: "playing", index: 1, currentDeck: "B", error: null });
    expect(decks.A.media.paused).toBe(true);
    expect(decks.B.media.paused).toBe(false);
  });

  test("the default window ends before the silence, with structure timing off and in a plain session", () => {
    begin(150, { transitions: TR, deps: { structure: () => null } });
    expect(getMixSession()).toMatchObject({ transitionAt: 32, window: { kind: "mix", outStartS: 172, outEndS: 188, bars: 8 } });
    settle();
    clock = 10;
    begin(150, { plain: true });
    expect(getMixSession()).toMatchObject({ transitionAt: 40, window: { kind: "mix", outStartS: 180, outEndS: 188, bars: 4 } });
  });

  test("unknown (still loading, or an older row): today's plan at once, and the sound end as soon as it is there", () => {
    let known = false;
    begin(150, { transitions: TR, deps: { soundEnd: () => (known ? 190 : undefined) } });
    expect(getMixSession()).toMatchObject({ transitionAt: 42, window: { kind: "mix", outStartS: 182 } });
    known = true;
    at(11);
    expect(getMixSession()).toMatchObject({ transitionAt: 32, window: { kind: "mix", outStartS: 172 } });
    settle();
    clock = 10;
    begin(150, { transitions: TR, end: null });
    expect(getMixSession()).toMatchObject({ transitionAt: 42, window: { kind: "mix", outStartS: 182 } });
  });

  test("a saved window that ends inside the silent tail and a live override keep their place and bars", () => {
    begin(150, { transitions: [blend(1, 2, { out_anchor_s: 183, persisted: true }), TR[1]] });
    expect(getMixSession().window).toMatchObject({ kind: "mix", outStartS: 183, outEndS: 199, bars: 8 });
    dispatchMix({ ...OV, type: "override", session: getMixSession().id, now: 10, outStartS: 184 });
    at(10);
    expect(getMixSession().window).toMatchObject({ kind: "mix", outStartS: 184, outEndS: 184 + 2 * OV.bars, bars: OV.bars });
  });

  test("a passed saved window cuts at the sound end while that is 1 s ahead, else at the file's end", () => {
    const passed = [blend(1, 2, { out_anchor_s: 168, persisted: true }), TR[1]];
    begin(180, { transitions: passed });   // the default window (172) is behind too
    expect(getMixSession()).toMatchObject({ window: cut(190), transitionAt: 20, replans: 0, forceCut: false });
    settle();
    clock = 10;
    begin(189, { transitions: passed });
    expect(getMixSession()).toMatchObject({ window: cut(190), transitionAt: 11 });
    settle();
    clock = 10;
    begin(189.1, { transitions: passed });
    expect(getMixSession()).toMatchObject({ window: cut(200), replans: 0, forceCut: false });
  });

  test("a playhead inside the silence gets today's plan: «Χωρίς μίξη» still hands over at the file's end", () => {
    begin(191);
    expect(getMixSession()).toMatchObject({ window: cut(200), transitionAt: 19, error: null });
  });

  test("a seek between the default window's end and the sound end cuts at the sound end, without a failed arm", () => {
    begin(188.5, { transitions: TR });
    expect(getMixSession()).toMatchObject({ status: "armed", window: cut(190), transitionAt: 11.5, replans: 0, forceCut: false, error: null });
  });

  test("a next deck that is not ready keeps the file's end as its last chance", () => {
    decks.B.ready = false;
    begin(170);
    expect(getMixSession()).toMatchObject({ transitionAt: 40, window: { ...cut(200), provisional: true } });
    at(29);
    expect(getMixSession()).toMatchObject({ status: "loading", forceCut: false, error: null });
    decks.B.ready = true;
    at(29);
    expect(getMixSession()).toMatchObject({ status: "armed", window: cut(190), transitionAt: 30 });
  });

  test("preview: seeks for the window before the silence", () => {
    const c = conduct({ ...makeDeps(), soundEnd: () => 190 });
    decks.A.media = new FakeMedia("A");
    startSet("preview");
    at(10);
    expect(writes("A", "seekTo")).toEqual([["A", "seekTo", 164]]);   // 172 less 4 bars
    decks.A.media.emit("seeked");
    decks.A.media.emit("playing");
    at(10);
    expect(getMixSession()).toMatchObject({ status: "armed", window: { ...mixWindow, outStartS: 172, outEndS: 188 } });
    c.dispose();
  });
});
