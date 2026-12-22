// MIDI bridge: the Tauri host forwards raw MIDI as window "cratemind:midi" events.
// Pads on /tag become synthetic keydown events so the single keyboard map stays
// the source of truth (every guard in keyboardGuard.ts keeps applying); deck
// transport goes to the MiniPlayers via "cratemind:deck", faders to lib/mixer.ts and the FX paddles/knobs to lib/fxRack.ts.
// Mapping source: Mixxx's "Numark Mixtrack Platinum FX" mapping.
import { noteMidiInput } from "./deckEventLog";
import { controllerPick, controllerStep, controllerStore, stepDeck, type DeckTempo } from "./fxButtons";
import { controllerAmount, controllerBeats, controllerDisconnected, controllerToggle, getFxRack, getLastFxDeck, paddle } from "./fxRack";
import { hasOpenSurface } from "./keyboardGuard";
import { createKnobMoves } from "./knobFlash";
import { setFxPickerPeek } from "./fxPickerPeek";
import { deckLayerWarningDue, describeMidiOutputs, noteRawMidi, noteUnhandledMidi, rawMidiLogOn } from "./midiDiagnostics";
import { deckTransportOf, transportOwnerOf } from "./mix/deckTransport";
import { ccToBipolar, getMixer, releaseBends, resetPickup, setCrossfader, setDeckBend, setDeckEq, setDeckFilter, setDeckPitchFromController, setDeckTrim, setCueGain, setCueMix, setMasterGain, setMidiConnected, setMixerVolume, toggleKeylock, type EqBand } from "./mixer";
import { pressJumpPad } from "./jumpPadActions";
import { FLX4, MIXTRACK, setControllerDevice, type ControllerId } from "./controllers";
import { phraseSyncPress } from "./phraseSyncActions";
import { queuePad, queueToggle } from "./preTriggerStore";
import { getPadBank, resetPadBanks, setPadBank, setPadShift, type PadBank } from "./padBank";
import { lastPlayingDeck } from "./lastPlayingDeck";
import type { DeckId } from "./player";
import { getPref } from "./prefs";
import { addDeckTrackToActiveSet, ratePreviousTransition } from "./setPads";
import { STATUS_PAD_KEYS, statusPadKeys, tagRoutePadKey } from "./tagKeys";
import { taggingShown } from "./taggingMode";
import { toast } from "sonner";

export type MidiAction =
  | { type: "play" | "cycle-focus" | "add-to-set" }
  | { type: "browse"; delta: number }
  | { type: "load-deck" | "eject"; deck: DeckId };
/**
 * `cue`: value 0 = Cue, 1 = Shift + Cue. `cue-release`: either button let go. `pad-delete`: Shift + pad (value = pad).
 * `sync`: one-shot tempo match. `range`: Shift + bend -, cycles the pitch range.
 * `tag`: rating bank pad 0..15 (8..15 = Shift + pad), written as `ratingBankPad` in lib/tagKeys.ts says. `status`: status bank
 * pad 0..6, the keys of `statusPadKeys` there.
 * `note`: transition note from FX select 1..3 (value 0..2 = good / ok / clash; the deck is only the unit it came from).
 * `loop-*`: Auto Loop row on/off, 1/2, x2, and Shift + 1/2 / x2 = loop in / out.
 */
export type DeckCommand = {
  deck: DeckId;
  cmd: "toggle" | "seek" | "pad" | "pad-delete" | "cue" | "cue-release" | "sync" | "range" | "tag" | "status" | "note"
    | "loop-toggle" | "loop-half" | "loop-double" | "loop-in" | "loop-out" | "loop-section"
    /** The Mac menu bar's (lib/menus/appMenus.ts): a new cue at the playhead (`MARK_KINDS` index), a jump to a stored cue (seconds). */
    | "mark" | "jump";
  value: number;
};

/** What a `mark` command's value stands for: the kinds the I, O and C keys write. */
export const MARK_KINDS = ["entry", "exit", "cue"] as const;

/**
 * Deck commands that write or start something: dropped while a dialog/menu is open, so the
 * controller can't act behind it. Tag-bank writes and transition notes are listed too. Never `cue-release`: it must always get
 * through, so a preview can't stay stuck behind a dialog. A `pad` press is not listed because it may be
 * a plain jump; MiniPlayer's empty-pad create checks hasOpenSurface() itself.
 */
export const GUARDED_DECK_COMMANDS: ReadonlySet<DeckCommand["cmd"]> = new Set(["cue", "pad-delete", "tag", "status", "note", "mark"]);
export const isDeckCommandBlocked = (cmd: DeckCommand["cmd"], surfaceOpen: boolean) => surfaceOpen && GUARDED_DECK_COMMANDS.has(cmd);

/** Seconds of seek per jog tick: vinyl feel, so beats can be lined up by hand. Mixxx scratches this wheel at
 * 1024 ticks a turn at 33⅓ rpm, so one turn moves 1.8 s of audio. */
export const JOG_SECONDS_PER_TICK = 60 / (100 / 3) / 1024;
/** Seconds of seek per jog tick with Shift held: fast seeking through the track. */
export const JOG_SHIFT_SECONDS_PER_TICK = 0.05;
/** Jog seeks are summed across events and flushed at most this often. */
export const JOG_FLUSH_MS = 30;
/** «Jog nudge» lets go of the bend this long (ms) after the wheel's last tick (Open DJ's starting value; tune live). */
export const JOG_NUDGE_RELEASE_MS = 80;

/** Pitch fader polarity: the raw 14-bit value rises towards the bottom, so the top is slower. Flip if the live check disagrees. */
export const PITCH_TOP_IS_SLOWER = true;

export type MidiOutput =
  | { kind: "key"; key: string; code: string; shiftKey: boolean }
  | { kind: "action"; action: MidiAction }
  | ({ kind: "deck" } & DeckCommand)
  | { kind: "bank"; deck: DeckId; bank: PadBank }
  /** A jump-bank pad (0..7): whole bars (`JUMP_BARS`), or with Shift a measured part of the track (lib/jumpPads.ts). */
  | { kind: "jump"; deck: DeckId; pad: number; shifted: boolean }
  /** Status bank, Shift + pad 1-5: rates (1..5) the transition into the deck's track from the track played before it. */
  | { kind: "pair"; deck: DeckId; rating: number }
  /** Status bank, Shift + pad 6: the deck's track goes to the Library's active set. */
  | { kind: "set-add"; deck: DeckId }
  /** Shift + Sync: «Sync φράσης» (lib/phraseSyncActions.ts). */
  | { kind: "phrase-sync"; deck: DeckId }
  /** «Ενέργειες στο τέλος του μέρους» (lib/preTriggerStore.ts): Shift + Play queues a pause (a start on a paused deck), and
   * with «Shift + cue pad: άλμα στο τέλος του μέρους» on, Shift + a cue pad queues the jump to its cue. */
  | { kind: "pretrigger"; deck: DeckId; action: "toggle" }
  | { kind: "pretrigger"; deck: DeckId; action: "pad"; pad: number }
  | { kind: "mixer"; control: "volume"; deck: DeckId; value: number }
  | { kind: "mixer"; control: "crossfader"; value: number }
  | { kind: "mixer"; control: "eq"; deck: DeckId; band: EqBand; value: number }
  | { kind: "mixer"; control: "filter" | "pitch" | "trim"; deck: DeckId; value: number }
  | { kind: "mixer"; control: "master"; value: number }
  | { kind: "mixer"; control: "cueGain"; value: number }
  | { kind: "mixer"; control: "cueMix"; value: number }
  | { kind: "mixer"; control: "bend"; deck: DeckId; dir: -1 | 0 | 1 }
  | { kind: "mixer"; control: "nudge"; deck: DeckId; dir: -1 | 1 }
  | { kind: "mixer"; control: "keylock"; deck: DeckId }
  | { kind: "fxrack"; control: "paddle"; deck: DeckId; value: PaddlePosition }
  /** `deck` (DDJ-FLX4's CH SELECT only): the deck it acts on; absent, the one deck `stepDeck` gives (the key is then left out). */
  | { kind: "fxrack"; control: "amount"; value: number; deck?: DeckId }
  | { kind: "fxrack"; control: "beats"; value: -1 | 1; deck?: DeckId }
  /** Shift + BEATS: the previous or next effect, on one deck (`stepDeck`). */
  | { kind: "fxrack"; control: "step"; value: -1 | 1; deck?: DeckId }
  /** DDJ-FLX4 BEAT FX ON/OFF: that deck's effect on or off (`controllerToggle`). */
  | { kind: "fxrack"; control: "toggle"; deck?: DeckId }
  /** An FX button (0..5, `FX_SELECT_NOTES`) with «Τα κουμπιά FX διαλέγουν εφέ» on: its effect on one deck (`stepDeck`), or with Shift,
   * the current effect stored on it. */
  | { kind: "fxrack"; control: "pick"; button: number }
  | { kind: "fxrack"; control: "store"; button: number };
/**
 * `loadPressedAt`: press time per Load button, decided on release (tap = load, hold = add to set).
 * `pitchMsb`: last coarse byte of the 14-bit pitch fader per deck; null until seen and after disconnect.
 * `paddle`: last FX paddle position per deck; null until seen and after disconnect (the first value is only a baseline).
 * `cuts`: the controller's own pad mode is FADER CUTS on that deck, as far as its mode buttons have said. `cutPads`: the
 * pads held there (one bit each), `cutPressedAt` the last press and `cutGuardUntil` the tail after the last release (ms clock).
 */
export type MidiState = {
  shift: boolean; loadPressedAt: Record<DeckId, number | null>; pitchMsb: Record<DeckId, number | null>; bank: Record<DeckId, PadBank>;
  paddle: Record<DeckId, PaddlePosition | null>;
  cuts: Record<DeckId, boolean>; cutPads: Record<DeckId, number>; cutPressedAt: number; cutGuardUntil: number;
};
/**
 * `tagRoute`: on /tag the pads keep their v1 meaning (digits / tagging letters). `now`: ms clock.
 * `nudge`: whether an unshifted jog turn on that deck bends its tempo instead of moving the playhead («Jog nudge»);
 * absent means never.
 * `playing`: whether that deck plays now. A jog turn that does not nudge does nothing on a playing deck, with Shift or
 * without: a scrub would stop it and start it again. Absent means never playing, so the jog seeks.
 * `fxPick`: «Τα κουμπιά FX διαλέγουν εφέ» is on, so the six FX buttons pick effects; absent or false, they are transition notes.
 * `preTrigger`: «Ενέργειες στο τέλος του μέρους» is on, so Shift + Play queues. `shiftPadQueue`: «Shift + cue pad: άλμα στο
 * τέλος του μέρους» is on too, so Shift + a cue pad queues its jump instead of deleting the cue. Absent means off.
 */
export type MidiContext = {
  tagRoute: boolean; now: number; nudge?: (deck: DeckId) => boolean; playing?: (deck: DeckId) => boolean; fxPick?: boolean;
  preTrigger?: boolean; shiftPadQueue?: boolean;
};
export const createMidiState = (): MidiState => ({
  shift: false, loadPressedAt: { A: null, B: null }, pitchMsb: { A: null, B: null }, bank: { A: "cue", B: "cue" }, paddle: { A: null, B: null },
  cuts: { A: false, B: false }, cutPads: { A: 0, B: 0 }, cutPressedAt: 0, cutGuardUntil: 0,
});
const EQ_CC: Record<number, EqBand> = { 0x17: "hi", 0x18: "mid", 0x19: "lo" };
/** Load held at least this long (ms) adds to the set instead of loading the deck. */
export const LOAD_HOLD_MS = 800;

/** Browse turns reported as BF 01 (Shift held) move this many rows per tick. */
export const BROWSE_SHIFT_MULTIPLIER = 10;

/**
 * FX paddles (Mixxx's map, unconfirmed on the hardware): B8 03 = deck A, B9 03 = deck B, value 0 = middle (release),
 * 1 = up (latch), 2 = down (hold). Shared FX knobs on B8: 04 Wet/Dry (absolute), 05 Beats (relative); each drives ONE deck, the one `stepDeck` gives (the last playing deck, else the last FX deck).
 */
export const PADDLE_CC = 0x03;
export const PADDLE_RELEASE = 0;
export const PADDLE_LATCH = 1;
export const PADDLE_HOLD = 2;
export type PaddlePosition = typeof PADDLE_RELEASE | typeof PADDLE_LATCH | typeof PADDLE_HOLD;
export const FX_WET_DRY_CC = 0x04;
/** BEATS sends B8 05 and, beside it on every turn, B9 05 (the owner's raw log, 2026-11-27, with and without Shift: the two
 * always come as a pair). Only B8 05 is read: the beat length (or, on an effect with a slider in BEATS' place, that slider:
 * the store decides, `controllerBeats`), or with the decoder's Shift state (90/91 20) on, the next or previous effect.
 * B9 05 is known and unused, or every turn would act twice. */
export const FX_BEATS_CC = 0x05;
/**
 * The six FX buttons as [status, note], in printed order HPF, LPF, FLANGER, ECHO, REVERB, PHASER (fxButtons.ts labels).
 * The bytes are a hardware capture; which printed name each note is follows Mixxx's map (unconfirmed). Shift + button sends
 * the same note (Mixxx's map has no shifted note for them; unconfirmed). Correct a byte here and nowhere else.
 */
export const FX_SELECT_NOTES: readonly (readonly [number, number])[] = [
  [0x98, 0x00], [0x98, 0x01], [0x98, 0x02], [0x99, 0x03], [0x99, 0x04], [0x99, 0x05],
];
const fxButtonOf = (status: number, d1: number) => FX_SELECT_NOTES.findIndex(([s, n]) => s === status && n === d1);
/** Headphone knobs on BF, 7-bit absolute (hardware capture 2026-11-24). Which is which follows Mixxx's map and is not
 * confirmed on the hardware: swap the two numbers if the knobs turn out the other way round. */
export const CUE_GAIN_CC = 0x0c;
export const CUE_MIX_CC = 0x0d;

const delta7 = (v: number) => (v >= 64 ? v - 128 : v);
const key = (k: string, code: string, shiftKey = false): MidiOutput => ({ kind: "key", key: k, code, shiftKey });
const deckOf = (ch: number): DeckId => (ch === 0 ? "A" : "B");
/** Pad mode buttons (9(4+n)): Cue 00 / Shift 02, Auto Loop 0D (tag bank), Fader Cuts 07 (jump bank), Sampler 0B / Shift 0F
 * (status bank). Auto Loop and Fader Cuts send the same note with Shift (Mixxx's script: "The mixer doesn't consider these
 * to have shift"). */
const PAD_MODE_NOTES: Record<number, PadBank> = { 0x00: "cue", 0x02: "cue", 0x0d: "tag", 0x07: "jump", 0x0b: "status", 0x0f: "status" };
export const FADER_CUTS_NOTE = 0x07;
/**
 * In its FADER CUTS mode the controller itself does something with the pads: Mixxx's script says "fadercut pads are
 * controlled by hardware of firmware in this mode" and "they rapidly move the crossfader ... releasing it causes the GUI
 * crossfader to return to the position of physical crossfader". Whether those moves arrive here as crossfader messages
 * (BF 08) is unconfirmed on the hardware; in case they do, crossfader messages are dropped while a pad is held in that mode
 * (for at most CUT_GUARD_HOLD_MS after the last press, so a missed release cannot switch the crossfader off) and for
 * CUT_GUARD_TAIL_MS after the last pad is let go.
 */
export const CUT_GUARD_HOLD_MS = 5000;
export const CUT_GUARD_TAIL_MS = 300;
const cutGuarded = (state: MidiState, now: number) =>
  now < state.cutGuardUntil || ((state.cutPads.A | state.cutPads.B) !== 0 && now - state.cutPressedAt < CUT_GUARD_HOLD_MS);
/** Auto Loop row (9(4+n)), Shift variants after the slash: 40 on/off / 41 loop over the part at the playhead («Loop στο
 * μέρος», value 0; Mixxx's map, unconfirmed on the hardware), 34 half / 36 loop in, 35 double / 37 loop out. */
const LOOP_NOTES: Record<number, DeckCommand["cmd"]> = { 0x40: "loop-toggle", 0x41: "loop-section", 0x34: "loop-half", 0x35: "loop-double", 0x36: "loop-in", 0x37: "loop-out" };

/** A pad press off /tag (pad 0..7, `shifted`: its Shift layer): what it does depends on the deck's pad bank. In the jump
 * bank the Shift button's own state counts too: whether the pads change their notes with Shift in FADER CUTS mode is
 * unconfirmed. `queue`: Shift + cue pad puts the jump in the deck's queue (lib/preTriggerStore.ts) in place of deleting
 * the cue. The DDJ-FLX4's decoder (lib/midiFlx4.ts) calls it too. */
export function padBankOutputs(deck: DeckId, pad: number, shifted: boolean, bank: PadBank, shiftHeld: boolean, queue: boolean): MidiOutput[] {
  if (bank === "jump") return [{ kind: "jump", deck, pad, shifted: shifted || shiftHeld }];
  if (bank === "tag") return [{ kind: "deck", deck, cmd: "tag", value: pad + (shifted ? 8 : 0) }];
  if (bank === "status" && shifted) return pad < 5 ? [{ kind: "pair", deck, rating: pad + 1 }] : pad === 5 ? [{ kind: "set-add", deck }] : [];
  if (bank === "status") return pad < STATUS_PAD_KEYS.length ? [{ kind: "deck", deck, cmd: "status", value: pad }] : [];
  if (shifted && queue) return [{ kind: "pretrigger", deck, action: "pad", pad }];
  return [{ kind: "deck", deck, cmd: shifted ? "pad-delete" : "pad", value: pad }];
}
/** The Mixtrack's pads: Shift + pad is d1 >= 0x1C. */
function padOutputs(deck: DeckId, d1: number, bank: PadBank, shiftHeld: boolean, queue: boolean): MidiOutput[] {
  return padBankOutputs(deck, (d1 - 0x14) % 8, d1 >= 0x1c, bank, shiftHeld, queue);
}

/** decodeMidi's result when no mapping matched: compared by identity, so a handled message that yields nothing (a pitch MSB, a jog
 * standstill, a Load press) is never mistaken for an unknown one. Never mutated. */
export const UNHANDLED: MidiOutput[] = [];
export const isUnhandled = (outputs: MidiOutput[]) => outputs === UNHANDLED;

/** Pure decoder: one [status, data1, data2] triple -> outputs; mutates `state`. */
export function decodeMidi(
  [status, d1, d2]: [number, number, number],
  state: MidiState,
  ctx: MidiContext = { tagRoute: false, now: 0 },
): MidiOutput[] {
  const type = status & 0xf0;
  const ch = status & 0x0f;
  const press = type === 0x90 && d2 > 0;

  if ((status === 0x90 || status === 0x91 || status === 0x80 || status === 0x81) && d1 === 0x20) {
    state.shift = press;
    return [];
  }
  if (press && (status === 0x90 || status === 0x91) && d1 === 0x00) {
    return [{ kind: "deck", deck: deckOf(ch), cmd: "toggle", value: 0 }];
  }
  // Pads in the controller's FADER CUTS mode: which are held (see cutGuarded). A release there is handled and does nothing.
  if ((status === 0x94 || status === 0x95 || status === 0x84 || status === 0x85) && d1 >= 0x14 && d1 <= 0x23 && state.cuts[deckOf(ch - 4)]) {
    const bit = 1 << ((d1 - 0x14) % 8);
    if (press) { state.cutPads[deckOf(ch - 4)] |= bit; state.cutPressedAt = ctx.now; }
    else {
      state.cutPads[deckOf(ch - 4)] &= ~bit;
      if ((state.cutPads.A | state.cutPads.B) === 0) state.cutGuardUntil = ctx.now + CUT_GUARD_TAIL_MS;
      return [];
    }
  }
  if (press && status === 0x94 && d1 >= 0x14 && d1 <= 0x23) {
    if (!ctx.tagRoute) return padOutputs("A", d1, state.bank.A, state.shift, !!(ctx.preTrigger && ctx.shiftPadQueue));
    // The rating bank's layout through /tag's keys (a DJ's Shift + pads 6-8 are A, W, X).
    const pad = tagRoutePadKey(d1 - 0x14);
    return [key(pad.key, pad.code, pad.shiftKey)];
  }
  if (press && status === 0x95 && d1 >= 0x14 && d1 <= (ctx.tagRoute ? 0x1a : 0x23)) {
    if (!ctx.tagRoute) return padOutputs("B", d1, state.bank.B, state.shift, !!(ctx.preTrigger && ctx.shiftPadQueue));
    // The profile's own list (both hold seven keys), so therapy keeps «M» on pad 7.
    const k = statusPadKeys()[d1 - 0x14];
    return [key(k, `Key${k.toUpperCase()}`)];
  }
  if (press && (status === 0x94 || status === 0x95) && PAD_MODE_NOTES[d1]) {
    state.bank[deckOf(ch - 4)] = PAD_MODE_NOTES[d1];
    state.cuts[deckOf(ch - 4)] = d1 === FADER_CUTS_NOTE;
    state.cutPads[deckOf(ch - 4)] = 0;
    return [{ kind: "bank", deck: deckOf(ch - 4), bank: PAD_MODE_NOTES[d1] }];
  }
  if (press && (status === 0x94 || status === 0x95) && LOOP_NOTES[d1]) return [{ kind: "deck", deck: deckOf(ch - 4), cmd: LOOP_NOTES[d1], value: 0 }];
  // FX buttons: by default a transition note, unit 1 (the first three) for deck A and unit 2 for deck B: 1 good, 2 ok,
  // 3 clash. With «Τα κουμπιά FX διαλέγουν εφέ» on: the button's effect on both decks, Shift + button stores it.
  const fxButton = press ? fxButtonOf(status, d1) : -1;
  if (fxButton >= 0) {
    if (ctx.fxPick) return [state.shift ? { kind: "fxrack", control: "store", button: fxButton } : { kind: "fxrack", control: "pick", button: fxButton }];
    return [{ kind: "deck", deck: fxButton < 3 ? "A" : "B", cmd: "note", value: fxButton % 3 }];
  }
  // Browse turn: BF 00, or BF 01 with Shift held on the controller (fast scroll, x10).
  if (status === 0xbf && (d1 === 0x00 || d1 === 0x01)) {
    const d = delta7(d2) * (d1 === 0x01 ? BROWSE_SHIFT_MULTIPLIER : 1);
    return d === 0 ? [] : [{ kind: "action", action: { type: "browse", delta: d } }];
  }
  if (type === 0xb0 && (ch === 0 || ch === 1) && d1 === 0x06) {
    const d = delta7(d2);
    if (d === 0) return [];
    if (!state.shift && ctx.nudge?.(deckOf(ch))) return [{ kind: "mixer", control: "nudge", deck: deckOf(ch), dir: d > 0 ? 1 : -1 }];
    if (ctx.playing?.(deckOf(ch))) return []; // a playing deck is never scrubbed: one stray tick cost it a stop and a restart
    return [{ kind: "deck", deck: deckOf(ch), cmd: "seek", value: d * (state.shift ? JOG_SHIFT_SECONDS_PER_TICK : JOG_SECONDS_PER_TICK) }];
  }
  if (type === 0xb0 && (ch === 0 || ch === 1) && d1 === 0x1c) {
    return [{ kind: "mixer", control: "volume", deck: deckOf(ch), value: d2 / 127 }];
  }
  if (type === 0xb0 && (ch === 0 || ch === 1) && EQ_CC[d1]) {
    return [{ kind: "mixer", control: "eq", deck: deckOf(ch), band: EQ_CC[d1], value: ccToBipolar(d2) }];
  }
  // Trim knob (Bn 16) and master gain (BE 23, 0..1), from the hardware capture.
  if (type === 0xb0 && (ch === 0 || ch === 1) && d1 === 0x16) {
    return [{ kind: "mixer", control: "trim", deck: deckOf(ch), value: ccToBipolar(d2) }];
  }
  if (status === 0xbe && d1 === 0x23) return [{ kind: "mixer", control: "master", value: d2 / 127 }];
  if (type === 0xb0 && (ch === 0 || ch === 1) && d1 === 0x1a) {
    return [{ kind: "mixer", control: "filter", deck: deckOf(ch), value: ccToBipolar(d2) }];
  }
  if (type === 0xb0 && (ch === 0 || ch === 1) && d1 === 0x09) {
    state.pitchMsb[deckOf(ch)] = d2;
    return [];
  }
  if (type === 0xb0 && (ch === 0 || ch === 1) && d1 === 0x29) {
    const msb = state.pitchMsb[deckOf(ch)];
    if (msb === null) return [];
    const raw = (((msb << 7) | d2) / 16383) * 2 - 1;
    return [{ kind: "mixer", control: "pitch", deck: deckOf(ch), value: PITCH_TOP_IS_SLOWER ? raw : -raw }];
  }
  if ((type === 0x90 || type === 0x80) && (ch === 0 || ch === 1) && (d1 === 0x0b || d1 === 0x0c || d1 === 0x2b || d1 === 0x2c)) {
    // Any release clears the bend, including Shift being pressed mid-hold (the pad then reports 0x2B/0x2C).
    if (!press) return [{ kind: "mixer", control: "bend", deck: deckOf(ch), dir: 0 }];
    if (d1 === 0x2b) return [{ kind: "mixer", control: "keylock", deck: deckOf(ch) }];
    if (d1 === 0x2c) return [{ kind: "deck", deck: deckOf(ch), cmd: "range", value: 0 }];
    if (d1 === 0x0b || d1 === 0x0c) return [{ kind: "mixer", control: "bend", deck: deckOf(ch), dir: d1 === 0x0b ? 1 : -1 }];
    return [];
  }
  if (status === 0xbf && d1 === 0x08) {
    if (cutGuarded(state, ctx.now)) return [];
    return [{ kind: "mixer", control: "crossfader", value: d2 / 63.5 - 1 }];
  }
  // Cue: 01, or 05 with Shift (hardware capture). Either release ends a preview, so Shift pressed mid-hold can't strand it.
  if ((status === 0x90 || status === 0x91 || status === 0x80 || status === 0x81) && (d1 === 0x01 || d1 === 0x05)) {
    return press ? [{ kind: "deck", deck: deckOf(ch), cmd: "cue", value: d1 === 0x05 ? 1 : 0 }]
      : [{ kind: "deck", deck: deckOf(ch), cmd: "cue-release", value: 0 }];
  }
  // Sync: 02 (one-shot). Shift + Sync (03): «Sync φράσης». Shift + Play (04), with «Ενέργειες στο τέλος του μέρους» on: a
  // pause at the end of the part (a start on a paused deck). Both bytes are Mixxx's map, unconfirmed on the hardware.
  if (press && (status === 0x90 || status === 0x91) && d1 === 0x02) return [{ kind: "deck", deck: deckOf(ch), cmd: "sync", value: 0 }];
  if (press && (status === 0x90 || status === 0x91) && d1 === 0x03) return [{ kind: "phrase-sync", deck: deckOf(ch) }];
  if (press && (status === 0x90 || status === 0x91) && d1 === 0x04 && ctx.preTrigger) return [{ kind: "pretrigger", deck: deckOf(ch), action: "toggle" }];
  // Browse push: 07 unshifted = play the selection, 06 with Shift = cycle list focus (hardware capture; the Mixxx map has them swapped).
  if (press && status === 0x9f && d1 === 0x07) return [{ kind: "action", action: { type: "play" } }];
  if (press && status === 0x9f && d1 === 0x06) return [{ kind: "action", action: { type: "cycle-focus" } }];
  if ((status === 0x9f || status === 0x8f) && (d1 === 0x02 || d1 === 0x03)) {
    const loadDeck = d1 === 0x02 ? "A" : "B";
    if (press) {
      // Shift is decided at press (the notes are the same with Shift); Load tap/hold itself resolves on release.
      if (state.shift) { state.loadPressedAt[loadDeck] = null; return [{ kind: "action", action: { type: "eject", deck: loadDeck } }]; }
      state.loadPressedAt[loadDeck] = ctx.now;
      return [];
    }
    const pressedAt = state.loadPressedAt[loadDeck];
    state.loadPressedAt[loadDeck] = null;
    if (pressedAt === null) return [];
    return [{ kind: "action", action: ctx.now - pressedAt >= LOAD_HOLD_MS ? { type: "add-to-set" } : { type: "load-deck", deck: loadDeck } }];
  }
  // FX paddle: only a change acts; the first value after a connect (the position dump) is the baseline. Other values are ignored.
  if ((status === 0xb8 || status === 0xb9) && d1 === PADDLE_CC) {
    if (d2 !== PADDLE_RELEASE && d2 !== PADDLE_LATCH && d2 !== PADDLE_HOLD) return [];
    const paddleDeck = status === 0xb8 ? "A" : "B";
    const prev = state.paddle[paddleDeck];
    state.paddle[paddleDeck] = d2;
    return prev === null || prev === d2 ? [] : [{ kind: "fxrack", control: "paddle", deck: paddleDeck, value: d2 }];
  }
  if (status === 0xb8 && d1 === FX_WET_DRY_CC) return [{ kind: "fxrack", control: "amount", value: d2 / 127 }];
  if (status === 0xb8 && d1 === FX_BEATS_CC) {
    const d = delta7(d2);
    return d === 0 ? [] : [{ kind: "fxrack", control: state.shift ? "step" : "beats", value: d > 0 ? 1 : -1 }];
  }
  // Headphone knobs, 0..1: shown in the mixer, no sound yet (there is no headphone output).
  if (status === 0xbf && d1 === CUE_GAIN_CC) return [{ kind: "mixer", control: "cueGain", value: d2 / 127 }];
  if (status === 0xbf && d1 === CUE_MIX_CC) return [{ kind: "mixer", control: "cueMix", value: d2 / 127 }];
  // Known and unused on purpose, so not logged: B9 04, which the position dump sends beside the one Wet/Dry knob (B8 04),
  // and B9 05, which every BEATS turn sends beside B8 05.
  if (status === 0xb9 && (d1 === FX_WET_DRY_CC || d1 === FX_BEATS_CC)) return [];
  // Everything else is ignored (the bridge logs it for Settings).
  return UNHANDLED;
}

type Timers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

/**
 * Sums jog seeks per deck across events and emits one seek per deck per interval.
 * Any other deck command flushes pending seeks first, so ordering is preserved.
 */
export function createDeckBus(
  emit: (command: DeckCommand) => void,
  timers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: h => clearTimeout(h as ReturnType<typeof setTimeout>) },
  delay = JOG_FLUSH_MS,
) {
  const pending: Record<DeckId, number> = { A: 0, B: 0 };
  let handle: unknown = null;
  function flush() {
    if (handle !== null) { timers.clear(handle); handle = null; }
    for (const deck of ["A", "B"] as const) {
      const value = pending[deck];
      pending[deck] = 0;
      if (value !== 0) emit({ deck, cmd: "seek", value });
    }
  }
  return {
    flush,
    send(command: DeckCommand) {
      if (command.cmd !== "seek") { flush(); emit(command); return; }
      pending[command.deck] += command.value;
      handle ??= timers.set(() => { handle = null; flush(); }, delay);
    },
  };
}

/**
 * «Jog nudge»: each tick holds the deck's bend in the turn's direction (the bend buttons' own bend, with their ramp and
 * their place in the Sync lock), and the bend lets go `releaseMs` after the last tick. `active`: the deck's bend is the
 * nudge's, so the jog may go on driving it.
 */
export function createJogNudge(
  setBend: (deck: DeckId, dir: -1 | 0 | 1, now: number) => void,
  timers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: h => clearTimeout(h as ReturnType<typeof setTimeout>) },
  releaseMs = JOG_NUDGE_RELEASE_MS,
) {
  const handles: Record<DeckId, unknown> = { A: null, B: null };
  /** Forget the nudge and leave the bend as it is: a bend button took over. */
  function cancel(deck: DeckId) {
    if (handles[deck] !== null) { timers.clear(handles[deck]); handles[deck] = null; }
  }
  return {
    active: (deck: DeckId) => handles[deck] !== null,
    cancel,
    /** Let go of the bend now if the nudge holds it (disconnect, teardown); a bend the nudge does not hold is left alone. */
    release(deck: DeckId) {
      if (handles[deck] === null) return;
      cancel(deck);
      setBend(deck, 0, 0);
    },
    tick(deck: DeckId, dir: -1 | 1, now: number) {
      cancel(deck);
      setBend(deck, dir, now);
      handles[deck] = timers.set(() => { handles[deck] = null; setBend(deck, 0, 0); }, releaseMs);
    },
  };
}

/**
 * With «Jog nudge» on, whether an unshifted jog turn nudges the deck: it plays on the stretch engine (an element deck is
 * pinned at 1x, so a bend would do nothing there), no transition owns it, and its bend is free or already the nudge's
 * (a held bend button wins). Otherwise the turn does nothing on a playing deck and moves the playhead of a paused one.
 */
export function nudgeAllowed(deck: { playing: boolean; onEngine: boolean } | null, owned: boolean, bendDir: number, nudging: boolean): boolean {
  return deck !== null && deck.playing && deck.onEngine && !owned && (bendDir === 0 || nudging);
}

/** The controller's Shift combinations, for the Settings list (Controller › «Συντομεύσεις με Shift»). */
export const SHIFT_SHORTCUT_HELP: readonly { keys: string; text: string }[] = [
  { keys: "Shift + Sync", text: "Sync φράσης" },
  { keys: "Shift + AUTO LOOP", text: "Loop στο μέρος που παίζει" },
  { keys: "Shift + Play", text: "Play ή παύση στο τέλος του μέρους, με ανοιχτό το «Ενέργειες στο τέλος του μέρους»" },
  { keys: "Shift + cue pad", text: "Άλμα στο cue στο τέλος του μέρους, με ανοιχτό τον διακόπτη από πάνω· αλλιώς σβήνει το cue" },
];

/** A mixer or FX move cannot stop or start a deck, so the deck log (lib/deckEventLog.ts) does not count it as an input. */
const reachesDeck = (o: MidiOutput) => o.kind !== "mixer" && o.kind !== "fxrack";

/** Whether the bridge drops this output while a menu, list or dialog is open: the writes and the library actions
 * (never the transport, a jump, the mixer or the FX, which must always answer). The raw log and the notice read it. */
export const heldBack = (o: MidiOutput, surfaceOpen: boolean): boolean =>
  surfaceOpen && (o.kind === "deck" ? GUARDED_DECK_COMMANDS.has(o.cmd) : o.kind === "pair" || o.kind === "set-add" || o.kind === "action");
/** The notice for a held-back press: one toast, replaced by the next, so a row of presses is one line on screen.
 * The browse knob is left out (a turn is dozens of messages, and the list it scrolls is plainly covered). */
export const HELD_BACK_TOAST = "Ο controller δεν έκανε τίποτα: κλείσε πρώτα το ανοιχτό μενού ή παράθυρο.";
export const announcesHeldBack = (o: MidiOutput) => !(o.kind === "action" && o.action.type === "browse");

/** A second controller's decoder (lib/midiFlx4.ts), handed in by main.tsx so that this module never imports it. */
export type ControllerDecoder = {
  device: ControllerId;
  /** The window event that carries its bytes ("cratemind:midi-flx4"), the same bare-array detail as "cratemind:midi". */
  event: string;
  /** Keeps its own state and reads the pad banks itself. */
  decode: (msg: [number, number, number], ctx: MidiContext) => MidiOutput[];
  /** Either deck's SHIFT: the pad layer's lights and the deck log. */
  shift: () => boolean;
  /** On a disconnect or a device change. */
  reset: () => void;
  /** The raw log's name for a message that did nothing (SHIFT, a dropped jog turn), else null. */
  rawName: (msg: [number, number, number], outputs: readonly MidiOutput[]) => string | null;
};
/** A DDJ-FLX4 ON/OFF or FX SELECT with no deck to act on (the Mixtrack's own toast names its BEATS knob). */
export const FLX4_BEAT_FX_TOAST = "Beat FX: παίξε πρώτα ένα deck ή άναψε το FX του.";

export function installMidiBridge(extra?: ControllerDecoder): () => void {
  const state = createMidiState();
  // The Mixtrack Platinum FX: today's state and decoder, as a decoder record.
  const mixtrack: ControllerDecoder = {
    device: MIXTRACK,
    event: "cratemind:midi",
    decode: (msg, ctx) => {
      // The on-screen switch may have changed a bank since the last message.
      state.bank.A = getPadBank("A"); state.bank.B = getPadBank("B");
      return decodeMidi(msg, state, ctx);
    },
    shift: () => state.shift,
    reset: () => {
      state.pitchMsb = { A: null, B: null }; state.bank = { A: "cue", B: "cue" }; state.paddle = { A: null, B: null };
      state.shift = false; state.cuts = { A: false, B: false }; state.cutPads = { A: 0, B: 0 }; state.cutGuardUntil = 0;
    },
    rawName: () => null,
  };
  const bus = createDeckBus(detail => window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail })));
  const nudge = createJogNudge(setDeckBend);
  // The one deck the controller's shared FX controls act on (Wet/Dry, BEATS, Shift + BEATS, the FX buttons).
  const fxDeck = () => stepDeck(lastPlayingDeck(), getLastFxDeck());
  const knobs = createKnobMoves(undefined, fxDeck);
  const canNudge = (deck: DeckId) => getPref("jogNudge")
    && nudgeAllowed(deckTransportOf(deck), transportOwnerOf(deck) !== null, getMixer().fx[deck].bend.dir, nudge.active(deck));
  const isPlaying = (deck: DeckId) => deckTransportOf(deck)?.playing === true;
  let deckLayerWarnedAt: number | null = null;
  // What each deck's FX picker reads: no track (no picker), or whether the track has a BPM.
  const deckTempo = (deck: DeckId): DeckTempo => {
    const t = deckTransportOf(deck);
    return !t || t.trackId === null ? "empty" : t.trackBpm != null ? "bpm" : "none";
  };
  // A DDJ-FLX4 ON/OFF or FX SELECT that finds no deck says so (only while the rack can act at all).
  const noFxDeck = () => { if (getFxRack().available) toast.info(FLX4_BEAT_FX_TOAST, { id: "flx4-beat-fx" }); };

  // Whether a controller has been heard since the last disconnect (a connected status, or a message: after a page
  // reload messages can come before any status). The shell reports "not connected" every 2 s while none is plugged in.
  let heard = false;
  // The controller the last connected status named; null before one and after a disconnect.
  let activeDevice: ControllerId | null = null;
  function onMessages(e: Event, dec: ControllerDecoder) {
    const detail = (e as CustomEvent).detail;
    if (!Array.isArray(detail)) return;
    heard = true;
    const ctx: MidiContext = {
      tagRoute: window.location.pathname === "/tag" || taggingShown(), now: performance.now(), nudge: canNudge, playing: isPlaying, fxPick: getPref("fxButtonsPickEffect"),
      preTrigger: getPref("preTrigger"), shiftPadQueue: getPref("preTriggerShiftPad"),
    };
    const other = dec === mixtrack ? undefined : dec; // the raw log and the deck log name the Mixtrack's bytes by default
    for (const m of detail) {
      if (!Array.isArray(m) || m.length !== 3 || !m.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) continue;
      const msg = m as [number, number, number];
      const outputs = dec.decode(msg, ctx);
      setPadShift(dec.shift());
      // The FX pickers a Shift + BEATS step opened close as soon as Shift is up (a no-op while they are closed). Mixtrack only.
      if (dec === mixtrack && !state.shift) setFxPickerPeek(null);
      // Asked once per message that could be held back, and before the outputs run (a dispatched key may close a surface).
      const surfaceOpen = outputs.some(o => heldBack(o, true)) && hasOpenSurface();
      if (rawMidiLogOn()) noteRawMidi(msg, describeMidiOutputs(outputs, isUnhandled(outputs), msg, o => heldBack(o, surfaceOpen), other));
      if (surfaceOpen && outputs.some(o => heldBack(o, true) && announcesHeldBack(o))) toast.info(HELD_BACK_TOAST, { id: "midi-held-back" });
      if (outputs.some(reachesDeck)) noteMidiInput(msg, dec.shift(), outputs, ctx.now, dec === mixtrack ? undefined : dec); // the deck log's "last input": one slot
      if (isUnhandled(outputs)) {
        noteUnhandledMidi(msg);
        if (dec === mixtrack && deckLayerWarningDue(msg, deckLayerWarnedAt, ctx.now)) {
          deckLayerWarnedAt = ctx.now;
          toast.warning("Ο controller είναι στο layer Deck 3/4. Πάτησε το κουμπί deck για να γυρίσεις στο Deck 1/2.");
        }
      }
      for (const o of outputs) {
        if (o.kind === "key") {
          bus.flush();
          document.body.dispatchEvent(new KeyboardEvent("keydown", { key: o.key, code: o.code, shiftKey: o.shiftKey, bubbles: true, cancelable: true }));
        } else if (o.kind === "deck") {
          if (!isDeckCommandBlocked(o.cmd, hasOpenSurface())) bus.send(o);
        } else if (o.kind === "mixer") {
          if (o.control === "volume") setMixerVolume(o.deck, o.value);
          else if (o.control === "crossfader") setCrossfader(o.value);
          else if (o.control === "eq") setDeckEq(o.deck, o.band, o.value);
          else if (o.control === "filter") setDeckFilter(o.deck, o.value);
          else if (o.control === "pitch") setDeckPitchFromController(o.deck, o.value);
          else if (o.control === "trim") setDeckTrim(o.deck, o.value);
          else if (o.control === "master") setMasterGain(o.value);
          else if (o.control === "cueGain") setCueGain(o.value);
          else if (o.control === "cueMix") setCueMix(o.value);
          else if (o.control === "bend") { nudge.cancel(o.deck); setDeckBend(o.deck, o.dir, ctx.now); }
          else if (o.control === "nudge") nudge.tick(o.deck, o.dir, ctx.now);
          else toggleKeylock(o.deck);
        } else if (o.kind === "bank") {
          setPadBank(o.deck, o.bank);
        } else if (o.kind === "pair" || o.kind === "set-add") {
          // Writes, so never behind a dialog (as the tag and status pads).
          if (!hasOpenSurface()) {
            bus.flush();
            if (o.kind === "pair") void ratePreviousTransition(o.deck, o.rating);
            else void addDeckTrackToActiveSet(o.deck);
          }
        } else if (o.kind === "jump") {
          // As a cue pad's jump: not guarded by hasOpenSurface. Refused inside while a transition owns the deck.
          bus.flush();
          pressJumpPad(o.deck, o.pad, o.shifted);
        } else if (o.kind === "fxrack") {
          // Not guarded by hasOpenSurface: a held effect must always be able to end. A DDJ-FLX4 output may name its deck.
          if (o.control === "paddle") paddle(o.deck, o.value);
          else if (o.control === "amount") controllerAmount(o.value, o.deck ?? fxDeck());
          else if (o.control === "beats") controllerBeats(o.value, o.deck ?? fxDeck());
          else if (o.control === "step" && dec === mixtrack) { const on = controllerStep(o.value, deckTempo, fxDeck()); if (on) setFxPickerPeek(on); }
          else if (o.control === "step") { const d = o.deck ?? fxDeck(); if (d) controllerStep(o.value, deckTempo, d); else noFxDeck(); }
          else if (o.control === "toggle") { const d = o.deck ?? fxDeck(); if (d) controllerToggle(d); else noFxDeck(); }
          else if (o.control === "pick") controllerPick(o.button, deckTempo, fxDeck());
          else controllerStore(o.button, fxDeck());
        } else if (o.kind === "phrase-sync") {
          // Transport, as a jump: not guarded by hasOpenSurface.
          bus.flush();
          phraseSyncPress(o.deck);
        } else if (o.kind === "pretrigger") {
          bus.flush();
          if (o.action === "toggle") queueToggle(o.deck);
          else queuePad(o.deck, o.pad);
        } else if (!hasOpenSurface()) {
          bus.flush();
          window.dispatchEvent(new CustomEvent<MidiAction>("cratemind:midi-action", { detail: o.action }));
        }
        knobs.note(o); // after the store has the value: shows the turned knob's pill
      }
    }
  }
  const onMixtrack = (e: Event) => onMessages(e, mixtrack);
  const onExtra = (e: Event) => { if (extra) onMessages(e, extra); };
  function onStatus(e: Event) {
    const detail = (e as CustomEvent).detail;
    const connected = detail?.connected;
    if (typeof connected !== "boolean") return;
    // No device named: the Mixtrack (the shell names only the DDJ-FLX4).
    const device: ControllerId | null = connected ? (detail.device === FLX4 ? FLX4 : MIXTRACK) : null;
    // One controller unplugged and another plugged in within one scan: the page never sees connected: false.
    const changed = connected && activeDevice !== null && activeDevice !== device;
    if (!connected || changed) {
      // A held nudge goes now, even when setMidiConnected(false) below finds the controller already counted as gone.
      nudge.release("A"); nudge.release("B");
      mixtrack.reset();
      extra?.reset();
      // Only when a controller goes: without one, a pad bank chosen on screen must stay.
      if (heard) resetPadBanks();
      knobs.reset();
      controllerDisconnected();
      setFxPickerPeek(null);
      if (changed) {
        // setMidiConnected(false) does these on a disconnect; a device change keeps the two decks, so done here.
        releaseBends();
        resetPickup();
        bus.send({ deck: "A", cmd: "cue-release", value: 0 });
        bus.send({ deck: "B", cmd: "cue-release", value: 0 });
      }
    }
    activeDevice = device;
    setControllerDevice(device);
    heard = connected;
    setMidiConnected(connected);
  }

  window.addEventListener("cratemind:midi", onMixtrack);
  if (extra) window.addEventListener(extra.event, onExtra);
  window.addEventListener("cratemind:midi-status", onStatus);
  return () => {
    bus.flush();
    nudge.cancel("A"); nudge.cancel("B");
    releaseBends();
    window.removeEventListener("cratemind:midi", onMixtrack);
    if (extra) window.removeEventListener(extra.event, onExtra);
    window.removeEventListener("cratemind:midi-status", onStatus);
  };
}
