import { useSyncExternalStore } from "react";
import type { DeckId } from "./player";
// Types only: prefs registers a window listener when it loads, and the audio engine (so the desktop bootstrap) imports this file.
import type { CrossfaderCurve, StartPitchRange } from "./prefs";
import { clampKeyShift } from "./keyShift";

export type EqBand = "hi" | "mid" | "lo";
/** Per-deck tone and tempo. Knobs and the fader are -1..1 (0 = flat / 100 %); `bend.since` is the press time in ms. */
export type DeckFx = {
  eq: Record<EqBand, number>; filter: number; pitch: number;
  bend: { dir: -1 | 0 | 1; since: number }; keylock: boolean;
  /** Pre-EQ level trim, -1..1 (= -12..+12 dB). `range` is the pitch fader's +/- span (a PITCH_RANGES entry). */
  trim: number; range: number;
  /** «Μετατόπιση τονικότητας»: whole semitones, -2..+2 (lib/keyShift.ts), sounding on the stretch engine with key lock on.
   *  A non-zero shift turns key lock on; key lock off and every track load set it back to 0. */
  keyShift: number;
};
/** `master`: global attenuation 0..1 (squared taper), applied after the limiter. */
export type MixerState = { volume: Record<DeckId, number>; crossfader: number; midiConnected: boolean; fx: Record<DeckId, DeckFx>; master: number;
  /** Headphone knobs, 0..1 (`cueMix`: 0 = cue only, 1 = master only). Shown and stored only: there is no headphone output yet,
   *  so they feed no audio node, and deck rescue does not save them. */
  cueGain: number; cueMix: number;
  /** The deck whose Sync is on: it follows the other deck's tempo and beats (lib/deckSync.ts). One deck at a time. */
  syncLock: DeckId | null };

/** Shared by both decks until touched, and by single-deck mode, so neutral slices keep one identity. */
export const NEUTRAL_FX: DeckFx = { eq: { hi: 0, mid: 0, lo: 0 }, filter: 0, pitch: 0, bend: { dir: 0, since: 0 }, keylock: false, trim: 0, range: 0.08, keyShift: 0 };
const initialMixer = (): MixerState => ({ volume: { A: 1, B: 1 }, crossfader: 0, midiConnected: false, fx: { A: NEUTRAL_FX, B: NEUTRAL_FX }, master: 1,
  cueGain: 0.5, cueMix: 0.5, syncLock: null });

/** Fader range (the default), and how far (fraction) and how fast a held bend ramps; tune live. */
export const PITCH_RANGE = 0.08;
/** Selectable pitch-fader spans, narrowest first; the range button cycles through them. */
export const PITCH_RANGES = [0.08, 0.16, 0.5] as const;
export const BEND_MAX = 0.10;
export const BEND_RAMP_S = 5;
const BEND_TAP = 0.01;

let state: MixerState = initialMixer();
const listeners = new Set<() => void>();
const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo);
function update(next: MixerState) {
  state = next;
  listeners.forEach(listener => listener());
}

export const getMixer = () => state;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
/** For a host that reads the mixer imperatively (lib/fxRackHost.ts, «FILTER με εφέ»). */
export const subscribeMixer = subscribe;
export const useMixer = () => useSyncExternalStore(subscribe, getMixer, getMixer);
export const useMidiConnected = () => useSyncExternalStore(subscribe, () => state.midiConnected, () => state.midiConnected);
/** Immutable slice, replaced only when that deck's fx change. */
export const useDeckFx = (deck: DeckId) => useSyncExternalStore(subscribe, () => state.fx[deck], () => state.fx[deck]);
export const useSyncLock = () => useSyncExternalStore(subscribe, () => state.syncLock, () => state.syncLock);
export const useDeckGain = (deck: DeckId) => useSyncExternalStore(subscribe, () => deckGain(deck, state), () => deckGain(deck, state));

// «Crossfader» (Settings › Decks): set by main.tsx once the preferences load and by Settings on a change. Kept beside the
// store, not in MixerState, so the store's shape and deck rescue stay as they were; a change notifies like a store update.
let xfCurve: CrossfaderCurve = "smooth";
export const getCrossfaderCurve = () => xfCurve;
export function setCrossfaderCurve(curve: CrossfaderCurve) {
  if (curve === xfCurve) return;
  xfCurve = curve;
  listeners.forEach(listener => listener());
}

// «Μία οθόνη» shows both decks whatever is loaded, so it asks for two-deck mode by itself (lib/design.ts `useDecksFollow`, the one
// caller). Beside the store, as the curve above; false in today's design, where the answer stays `isTwoDeck`'s own.
let always = false;
export const alwaysTwoDecks = () => always;
export const useAlwaysTwoDecks = () => useSyncExternalStore(subscribe, alwaysTwoDecks, alwaysTwoDecks);
export function setAlwaysTwoDecks(on: boolean) {
  if (on === always) return;
  always = on;
  listeners.forEach(listener => listener());
}

export function setMixerVolume(deck: DeckId, value: number) {
  update({ ...state, volume: { ...state.volume, [deck]: clamp(value, 0, 1) } });
}
export function setCrossfader(value: number) {
  update({ ...state, crossfader: clamp(value, -1, 1) });
}
export function setMidiConnected(connected: boolean) {
  if (connected === state.midiConnected) return;
  update({ ...state, midiConnected: connected });
  if (!connected) { releaseBends(); resetPickup(); }
}
function patchFx(deck: DeckId, patch: Partial<DeckFx>) {
  const prev = state.fx[deck];
  if ((Object.keys(patch) as (keyof DeckFx)[]).every(k => prev[k] === patch[k])) return;
  update({ ...state, fx: { ...state.fx, [deck]: { ...prev, ...patch } } });
}
export function setDeckEq(deck: DeckId, band: EqBand, value: number) {
  const eq = state.fx[deck].eq;
  if (Number.isFinite(value) && eq[band] !== clamp(value, -1, 1)) patchFx(deck, { eq: { ...eq, [band]: clamp(value, -1, 1) } });
}
export function setDeckFilter(deck: DeckId, value: number) {
  if (Number.isFinite(value)) patchFx(deck, { filter: clamp(value, -1, 1) });
}
/** On-screen fader: always applies, and ends any pending controller pickup. */
export function setDeckPitch(deck: DeckId, value: number) {
  if (!Number.isFinite(value)) return;
  if (state.syncLock === deck) setSyncLock(null); // the DJ took the tempo back
  pickup[deck] = null;
  patchFx(deck, { pitch: clamp(value, -1, 1) });
}

// Soft takeover: after software moves a deck's pitch (range cycle, Sync), the physical fader is ignored until it
// reaches that value. `lastCtl` is the fader's last reported position, so a crossing between two reports counts.
const PICKUP_EPSILON = 0.02;
const pickup: Record<DeckId, number | null> = { A: null, B: null };
const lastCtl: Record<DeckId, number | null> = { A: null, B: null };
// Where the locked deck's physical fader stood when its Sync lock began (null until it reports).
let lockCtl: number | null = null;
/** Turns Sync lock on for `deck` (replacing a lock on the other deck) or off (null). */
export function setSyncLock(deck: DeckId | null) {
  const prev = state.syncLock;
  if (prev === deck) return;
  // Letting go must not hand the tempo to a physical fader that stands somewhere else: it has to reach it first.
  const stood = prev ? lastCtl[prev] : null;
  if (prev && stood !== null && Math.abs(stood - state.fx[prev].pitch) > PICKUP_EPSILON) pickup[prev] = state.fx[prev].pitch;
  lockCtl = deck ? lastCtl[deck] : null;
  update({ ...state, syncLock: deck });
}
/** True when the controller value `v` should be applied given the pickup target and its previous position. */
export function pickupCrossed(target: number, last: number | null, v: number): boolean {
  if (Math.abs(v - target) <= PICKUP_EPSILON) return true;
  return last !== null && Math.sign(last - target) !== Math.sign(v - target);
}
/**
 * The controller's centre detent as exactly 0, only while «Καθαρή αναπαραγωγή στο 0%» is on (lib/audio/purePlay.ts needs a
 * rate of exactly 1, and the 14-bit fader has no centre value: 8191 and 8192 read ±0.00006). Four raw steps around the
 * centre (8190-8193) read 0; off, the fader reads as it always has.
 */
export const PITCH_CENTRE = 0.0003;
let centreSnap = false;
export function setPitchCentreSnap(on: boolean) { centreSnap = on; }
/** Physical pitch fader (-1..1): applies unless a software move is waiting to be picked up. */
export function setDeckPitchFromController(deck: DeckId, value: number) {
  if (!Number.isFinite(value)) return;
  const raw = clamp(value, -1, 1);
  const v = centreSnap && Math.abs(raw) <= PITCH_CENTRE ? 0 : raw;
  const last = lastCtl[deck];
  lastCtl[deck] = v;
  if (state.syncLock === deck) {
    // A resting fader (or its jitter) leaves the lock alone; a real move takes the tempo back, through the pickup,
    // so the tempo holds until the fader reaches it.
    lockCtl ??= last ?? v;
    if (Math.abs(v - lockCtl) <= PICKUP_EPSILON) return;
    setSyncLock(null);
    pickup[deck] = state.fx[deck].pitch;
  }
  const target = pickup[deck];
  if (target !== null) {
    if (!pickupCrossed(target, last, v)) return;
    pickup[deck] = null;
  }
  patchFx(deck, { pitch: v });
}
/** «Μηδενισμός EQ, FILTER και FX στη φόρτωση» (lib/loadSettings.ts): HIGH, MID, LOW and FILTER to neutral. TRIM, the faders,
 *  the pitch fader and key lock stay. A controller knob is absolute: it takes over at its own position on its next move. */
export function resetDeckTone(deck: DeckId) {
  const { eq, filter } = state.fx[deck];
  if (filter !== 0 || eq.hi !== 0 || eq.mid !== 0 || eq.lo !== 0) patchFx(deck, { eq: NEUTRAL_FX.eq, filter: 0 });
}
export function setDeckTrim(deck: DeckId, value: number) {
  if (Number.isFinite(value)) patchFx(deck, { trim: clamp(value, -1, 1) });
}
export function setMasterGain(value: number) {
  if (Number.isFinite(value)) update({ ...state, master: clamp(value, 0, 1) });
}
export function setCueGain(value: number) {
  if (Number.isFinite(value)) update({ ...state, cueGain: clamp(value, 0, 1) });
}
export function setCueMix(value: number) {
  if (Number.isFinite(value)) update({ ...state, cueMix: clamp(value, 0, 1) });
}
/** Software pitch/range move (range cycle, Sync): the physical fader must cross the new value before it takes over. */
export function setDeckRangePitch(deck: DeckId, range: number, pitch: number) {
  if (!Number.isFinite(range) || !Number.isFinite(pitch)) return;
  const p = clamp(pitch, -1, 1);
  pickup[deck] = p;
  patchFx(deck, { range, pitch: p });
}
/** Re-pressing the held direction keeps the original `since` so the ramp is not restarted. */
export function setDeckBend(deck: DeckId, dir: -1 | 0 | 1, now: number) {
  const prev = state.fx[deck].bend;
  if (prev.dir === dir) return;
  patchFx(deck, { bend: dir === 0 ? NEUTRAL_FX.bend : { dir, since: now } });
}
/** Key lock off also ends a key shift: without key lock the pitch fader moves the key, so the shift would say nothing. */
export function toggleKeylock(deck: DeckId) {
  setDeckKeylock(deck, !state.fx[deck].keylock);
}
/** Mix sessions turn key lock on for both decks and restore the user's values afterwards. */
export function setDeckKeylock(deck: DeckId, keylock: boolean) {
  patchFx(deck, keylock ? { keylock } : { keylock, keyShift: 0 });
}
/**
 * «Μετατόπιση τονικότητας»: the deck's key moved by `semitones` (-2..+2, whole; lib/keyShift.ts clamps). A shift turns
 * key lock on, as DJ software does, so the key moves by exactly that much whatever the pitch fader says; 0 leaves key lock
 * as it is. Only the stretch engine plays it (the deck menu disables it on the element fallback).
 */
export function setDeckKeyShift(deck: DeckId, semitones: number) {
  const keyShift = clampKeyShift(semitones);
  patchFx(deck, keyShift === 0 ? { keyShift } : { keyShift, keylock: true });
}
/** Momentary bends must never outlive their button (disconnect, bridge teardown, unmount). */
export function releaseBends() {
  setDeckBend("A", 0, 0);
  setDeckBend("B", 0, 0);
}
/** Forget fader positions and pending pickups (a reconnect re-syncs the faders from the status dump). */
export function resetPickup() {
  for (const d of ["A", "B"] as const) { pickup[d] = null; lastCtl[d] = null; }
  lockCtl = null;
}
// The fx both decks share from the start until one is touched (any real change replaces a deck's object).
let untouched: DeckFx = NEUTRAL_FX;
/**
 * «Εύρος pitch fader» (Settings › Decks; main.tsx at start, Settings on a change): the pitch range of every deck nobody has
 * touched since the start. A deck whose fader, range, Sync or rescue changed anything keeps its own. An unknown value is ignored.
 */
export function setStartPitchRange(pct: StartPitchRange) {
  const range = PITCH_RANGES.find(r => Math.round(r * 100) === Number(pct));
  if (range === undefined || range === untouched.range) return;
  const start = range === NEUTRAL_FX.range ? NEUTRAL_FX : { ...NEUTRAL_FX, range };
  const fx = { A: state.fx.A === untouched ? start : state.fx.A, B: state.fx.B === untouched ? start : state.fx.B };
  untouched = start;
  if (fx.A !== state.fx.A || fx.B !== state.fx.B) update({ ...state, fx });
}
/** Test hook: restore the initial mixer. */
export function resetMixer() {
  resetPickup();
  untouched = NEUTRAL_FX;
  xfCurve = "smooth";
  always = false;
  update(initialMixer());
}

/** «Απότομο»: the share of the crossfader's -1..1 travel over which a deck comes up to full gain (a tenth). */
export const CUT_TRAVEL = 0.2;
/**
 * One deck's crossfader gain, 0..1, at position `xf` (-1 = Deck A's end, 1 = Deck B's). "smooth" (the default): both decks
 * at full gain in the centre, each fading linearly to silence over the half towards the other end. "cut": a deck is
 * silent only at the other deck's end and at full gain a tenth of the travel away from it. "off": always full gain.
 * Only the hand-moved crossfader goes through this: transitions shape the decks' own volume stage, never the crossfader.
 */
export function crossfaderGain(deck: DeckId, xf: number, curve: CrossfaderCurve): number {
  if (curve === "off") return 1;
  const x = deck === "A" ? 1 - xf : 1 + xf; // 0 at the deck's silent end, 2 at its own end
  return clamp(curve === "cut" ? x / CUT_TRAVEL : x, 0, 1);
}

/** How far off centre the crossfader may stand before a set mix asks to centre it: «Ομαλό» as before, «Απότομο» while
 *  both decks are still at full gain, «Ανενεργό» anywhere. */
export function mixCentreRoom(curve: CrossfaderCurve): number {
  return curve === "off" ? Infinity : curve === "cut" ? 1 - CUT_TRAVEL : 0.05;
}

/** Squared fader taper times the crossfader's gain under the «Crossfader» setting (the current one when not passed). */
export function deckGain(deck: DeckId, s: MixerState, curve: CrossfaderCurve = xfCurve): number {
  return s.volume[deck] ** 2 * s.master ** 2 * crossfaderGain(deck, s.crossfader, curve);
}

/** Trim knob -1..1 -> -12..+12 dB. */
export const trimDb = (v: number) => clamp(v, -1, 1) * 12;

const RATE_EPSILON = 1e-6;
/** Fader position (-1..1) holding `rate` at `range`, or null when the range can't reach it. */
function pitchFor(rate: number, range: number): number | null {
  const p = (rate - 1) / range;
  return Math.abs(p) <= 1 + RATE_EPSILON ? clamp(p, -1, 1) : null;
}
export type PitchPlan = { range: number; pitch: number };
/**
 * Next range in the cycle that can hold the current fader rate (rescaling `pitch` so the rate doesn't jump);
 * ranges that can't are skipped. Null when no other range can hold it.
 */
export function cycleRange(fx: DeckFx): PitchPlan | null {
  const rate = faderRate(fx);
  const at = PITCH_RANGES.findIndex(r => r === fx.range);
  for (let step = 1; step < PITCH_RANGES.length; step++) {
    const range = PITCH_RANGES[((at < 0 ? 0 : at) + step) % PITCH_RANGES.length];
    const pitch = pitchFor(rate, range);
    if (pitch !== null) return { range, pitch };
  }
  return null;
}
/** Range and fader position giving `rate`: the current range if it fits, else the next wider ones (8 -> 16 -> 50). Null if none. */
export function planRate(fx: DeckFx, rate: number): PitchPlan | null {
  if (!Number.isFinite(rate) || rate < 0.5 || rate > 1.5) return null;
  const at = Math.max(0, PITCH_RANGES.findIndex(r => r === fx.range));
  for (const range of PITCH_RANGES.slice(at)) {
    const pitch = pitchFor(rate, range);
    if (pitch !== null) return { range, pitch };
  }
  return null;
}

/** Two-deck dock: a controller is connected, Deck B holds a track, or «Μία οθόνη» is on. */
export function isTwoDeck(midiConnected: boolean, deckBTrack: unknown): boolean {
  return always || midiConnected || deckBTrack != null;
}

/** Controller CC 0..127 -> -1..1 with 64 at the exact centre. */
export const ccToBipolar = (v: number) => (v < 64 ? (v - 64) / 64 : (v - 64) / 63);

/** Held-bend offset: an immediate 1 % nudge, then a linear ramp to BEND_MAX over BEND_RAMP_S. */
export function bendAmount(bend: DeckFx["bend"], now: number): number {
  if (bend.dir === 0) return 0;
  const t = Math.max(0, (now - bend.since) / 1000);
  return bend.dir * Math.min(BEND_MAX, BEND_TAP + (BEND_MAX - BEND_TAP) * t / BEND_RAMP_S);
}
export function deckRate(fx: DeckFx, now: number): number {
  return Math.max(0.5, Math.min(1.5, 1 + fx.pitch * fx.range + bendAmount(fx.bend, now)));
}

/** Fader-only rate (no bend): what the pitch readout and the BPM badge show. */
export const faderRate = (fx: DeckFx) => deckRate({ ...fx, bend: NEUTRAL_FX.bend }, 0);
/** Signed one-decimal percent, e.g. "+2.4%"; "0.0%" at 100 %. */
export function formatPitchPercent(rate: number): string {
  const p = Math.round((rate - 1) * 1000) / 10;
  return p === 0 ? "0.0%" : `${p > 0 ? "+" : "-"}${Math.abs(p).toFixed(1)}%`;
}
/** BPM badge text at a deck rate: whole BPM at rate 1, one decimal otherwise. */
export const rateBpmText = (bpm: number, rate: number) => `${rate === 1 ? bpm.toFixed(0) : (bpm * rate).toFixed(1)} BPM`;

/** DJM-style EQ: down to -26 dB (near-kill), up to +6 dB. */
export const eqDb = (v: number) => { const x = clamp(v, -1, 1); return x < 0 ? x * 26 : x * 6; };

/** LOW kill zone starts here: the last 15 % of the left travel (controller CC 0-9). */
export const LOW_KILL_START = -0.85;
/** The kill zone's 24 dB/octave high-pass: two biquads at Q 0.7071 (Linkwitz-Riley, no overshoot), in dB as Web Audio reads them. */
export const LOW_KILL_Q_DB = [-3.0103, -3.0103] as const;
/**
 * Kill-zone high-pass cutoff for a LOW knob value, on top of the unchanged shelf: 0 Hz (neutral, flat like the
 * FILTER's parked high-pass) above LOW_KILL_START, then 20 Hz there rising logarithmically to 200 Hz fully left.
 */
export function lowKillHz(v: number): number {
  const x = clamp(v, -1, 1);
  return x > LOW_KILL_START ? 0 : 20 * 10 ** ((LOW_KILL_START - x) / (1 + LOW_KILL_START));
}

/** Web Audio reads Q of low-pass/high-pass as resonance in dB; -3.0103 dB is Butterworth. */
export const FILTER_Q_DB = -3.0103;
const FILTER_DEAD_ZONE = 0.03;
/** Neutral = low-pass at Nyquist + high-pass at 0 Hz (passed through flat by the spec). Left sweeps the low-pass, right the high-pass. */
export function filterParams(v: number, sampleRate: number) {
  const x = clamp(v, -1, 1);
  const lpHz = sampleRate / 2;
  if (Math.abs(x) < FILTER_DEAD_ZONE) return { neutral: true, lpHz, hpHz: 0 };
  const t = (Math.abs(x) - FILTER_DEAD_ZONE) / (1 - FILTER_DEAD_ZONE);
  return x < 0
    ? { neutral: false, lpHz: 20000 * (60 / 20000) ** t, hpHz: 0 }
    : { neutral: false, lpHz, hpHz: 20 * (8000 / 20) ** t };
}
