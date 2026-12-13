// Pioneer DJ DDJ-FLX4: its own decoder beside the Mixtrack's (lib/midi.ts), for the bytes the native shell forwards as
// "cratemind:midi-flx4". Mapping source: AlphaTheta's "DDJ-FLX4 List of MIDI messages" Ver 1.0 and Mixxx's mapping (bytes
// only); the byte table is backend/tests/fixtures/twins/flx4_midi.json. Untried on the hardware: every value marked
// provisional is settled by docs/CONTROLLER_HARDWARE_CHECKS.md. main.tsx hands createFlx4Decoder() to installMidiBridge.
import { toast } from "sonner";
import { FLX4 } from "./controllers";
import { BROWSE_SHIFT_MULTIPLIER, JOG_SHIFT_SECONDS_PER_TICK, LOAD_HOLD_MS, UNHANDLED, padBankOutputs, type ControllerDecoder, type MidiContext, type MidiOutput } from "./midi";
import { getPadBank, type PadBank } from "./padBank";
import type { DeckId } from "./player";
import { statusPadKeys, tagRoutePadKey } from "./tagKeys";

/** The window event the shell sends the FLX4's bytes in (native/src-tauri/src/midi.rs holds the same text). */
export const FLX4_MIDI_EVENT = "cratemind:midi-flx4";

/** Provisional: Mixxx's 720 a turn, inherited from its DDJ-400 script, never measured (hardware checks, part 1 step 7).
 * 1.8 s of audio a turn, the Mixtrack's feel. */
export const FLX4_JOG_TICKS_PER_TURN = 720;
export const FLX4_JOG_SECONDS_PER_TICK = 60 / (100 / 3) / FLX4_JOG_TICKS_PER_TURN;
/** Provisional: a knob within this many raw steps of 0x2000 reads 0 (the detent's value is unknown: hardware checks, part 1
 * step 6; 0 if it sends 0x2000 exactly). */
export const FLX4_KNOB_CENTRE_RAW = 64;
/** Provisional: TEMPO's raw 0 is its "−" end, slower (the official list; hardware checks, part 1 step 5). Flip if the unit disagrees. */
export const FLX4_TEMPO_RAW0_IS_SLOWER = true;
/** A 14-bit EQ, TRIM or CFX value, -1..1, with the centre's dead zone. */
export const cc14Bipolar = (v: number) => (Math.abs(v - 0x2000) <= FLX4_KNOB_CENTRE_RAW ? 0 : v < 0x2000 ? (v - 0x2000) / 0x2000 : (v - 0x2000) / 0x1fff);

/** The four plain pad-mode buttons (90/91), each a pad bank. Their SHIFT notes choose nothing (`FLX4_SHIFT_MODE_NOTES`). */
export const FLX4_MODE_NOTES: Record<number, PadBank> = { 0x1b: "cue", 0x1e: "tag", 0x20: "jump", 0x22: "status" };
/** SHIFT + HOT CUE, PAD FX1, SAMPLER, BEAT JUMP: the unit's KEYBOARD, PAD FX2, KEY SHIFT and BEAT LOOP modes. Known, unused. */
export const FLX4_SHIFT_MODE_NOTES: readonly number[] = [0x69, 0x6b, 0x6f, 0x6d];
/** The pad statuses per deck: [plain layer, SHIFT layer]. */
export const FLX4_PAD_STATUS = [[0x97, 0x98], [0x99, 0x9a]] as const;
/** A pad press in a SHIFT pad mode (KEYBOARD, PAD FX2, BEAT LOOP, KEY SHIFT): compared by identity, never mutated. */
export const FLX4_DARK_PAD: MidiOutput[] = Object.freeze([]) as unknown as MidiOutput[];
export const FLX4_PAD_MODE_TOAST = "Αυτή η λειτουργία pads δεν κάνει τίποτα στο CrateMind. Πάτησε HOT CUE, PAD FX1, BEAT JUMP ή SAMPLER.";

/**
 * `shiftDeck`: each deck's SHIFT button. `bank`: the deck's pad bank, from the store before each message. `loadPressedAt`: a
 * LOAD press time, decided on release (tap = load, hold = add to set). `msb`: the last coarse byte per 14-bit control
 * ((status << 8) | MSB cc), `last` the last 14-bit value emitted (a repeat emits nothing). `fxRoute`: the BEAT FX CH SELECT
 * flags (94 10, 95 11), null until seen.
 */
export type Flx4State = {
  shiftDeck: Record<DeckId, boolean>;
  bank: Record<DeckId, PadBank>;
  loadPressedAt: Record<DeckId, number | null>;
  msb: Map<number, number>;
  last: Map<number, number>;
  fxRoute: Record<DeckId, boolean | null>;
};
export const createFlx4State = (): Flx4State => ({
  shiftDeck: { A: false, B: false }, bank: { A: "cue", B: "cue" }, loadPressedAt: { A: null, B: null },
  msb: new Map(), last: new Map(), fxRoute: { A: null, B: null },
});

/** The deck CH SELECT names: one deck only, else none (CH1&CH2, or the switch not reported yet: the bridge's one-deck rule). */
export const fxTarget = (state: Flx4State): DeckId | undefined =>
  state.fxRoute.A === true && state.fxRoute.B === false ? "A" : state.fxRoute.B === true && state.fxRoute.A === false ? "B" : undefined;
const withDeck = (deck: DeckId | undefined) => (deck ? { deck } : {});

const delta7 = (v: number) => (v >= 64 ? v - 128 : v);
const deckOf = (ch: number): DeckId => (ch === 0 ? "A" : "B");
const deckCmd = (deck: DeckId, cmd: Extract<MidiOutput, { kind: "deck" }>["cmd"], value = 0): MidiOutput[] => [{ kind: "deck", deck, cmd, value }];
// Deck buttons (90/91) that act on a press, and the known ones that do nothing: SHIFT + PLAY is key lock (below); SHIFT +
// ◁/▷ (3E, 3D), SHIFT + IN/OUT (4C, 4E), SHIFT + 4 BEAT (50), jog touch (36, 67), CH CUE (54, 68), fader start (66, 52),
// BEAT SYNC's long press (5C), the SHIFT pad modes.
const DECK_PRESS: Record<number, Extract<MidiOutput, { kind: "deck" }>["cmd"]> = { 0x0b: "toggle", 0x10: "loop-in", 0x11: "loop-out", 0x4d: "loop-toggle", 0x51: "loop-half", 0x53: "loop-double" };
const DECK_NOTHING = new Set([0x3e, 0x3d, 0x4c, 0x4e, 0x50, 0x36, 0x67, 0x54, 0x68, 0x66, 0x52, 0x5c, ...FLX4_SHIFT_MODE_NOTES]);
// 14-bit controls per status: MSB cc -> what it drives. The LSB is MSB + 0x20.
type Cc14 = (v: number, deck: DeckId, state: Flx4State) => MidiOutput[];
const DECK_CC14: Record<number, Cc14> = {
  0x00: (v, deck) => { const raw = (v / 16383) * 2 - 1; return [{ kind: "mixer", control: "pitch", deck, value: FLX4_TEMPO_RAW0_IS_SLOWER ? raw : -raw }]; },
  0x04: (v, deck) => [{ kind: "mixer", control: "trim", deck, value: cc14Bipolar(v) }],
  0x07: (v, deck) => [{ kind: "mixer", control: "eq", deck, band: "hi", value: cc14Bipolar(v) }],
  0x0b: (v, deck) => [{ kind: "mixer", control: "eq", deck, band: "mid", value: cc14Bipolar(v) }],
  0x0f: (v, deck) => [{ kind: "mixer", control: "eq", deck, band: "lo", value: cc14Bipolar(v) }],
  0x13: (v, deck) => [{ kind: "mixer", control: "volume", deck, value: v / 16383 }],
};
// B6: CFX per deck, the crossfader, HEADPHONES MIX (shown only). MASTER LEVEL (08), HEADPHONES LEVEL (0D) and MIC LEVEL (05)
// act inside the unit itself, so applying them here too would attenuate twice: known, nothing.
const MIXER_CC14: Record<number, Cc14> = {
  0x17: v => [{ kind: "mixer", control: "filter", deck: "A", value: cc14Bipolar(v) }],
  0x18: v => [{ kind: "mixer", control: "filter", deck: "B", value: cc14Bipolar(v) }],
  0x1f: v => [{ kind: "mixer", control: "crossfader", value: (v / 16383) * 2 - 1 }],
  0x0c: v => [{ kind: "mixer", control: "cueMix", value: v / 16383 }],
  0x08: () => [], 0x0d: () => [], 0x05: () => [],
};
// B4 02/22: BEAT FX LEVEL/DEPTH, the WET of the deck CH SELECT names.
const FX_CC14: Record<number, Cc14> = { 0x02: (v, _deck, state) => [{ kind: "fxrack", control: "amount", value: v / 16383, ...withDeck(fxTarget(state)) }] };

/** 14-bit: the MSB is stored and emits nothing; the LSB emits (an LSB with no MSB yet is ignored), a repeat of the last value
 * emitted emits nothing (so a re-report of the positions can never snap a knob back or flash its pill). */
function cc14(status: number, d1: number, d2: number, table: Record<number, Cc14>, deck: DeckId, state: Flx4State): MidiOutput[] | null {
  const lsb = d1 >= 0x20;
  const cc = lsb ? d1 - 0x20 : d1;
  const drive = table[cc];
  if (!drive) return null;
  const key = (status << 8) | cc;
  if (!lsb) { state.msb.set(key, d2); return []; }
  const msb = state.msb.get(key);
  if (msb === undefined) return [];
  const v = (msb << 7) | d2;
  if (state.last.get(key) === v) return [];
  state.last.set(key, v);
  return drive(v, deck, state);
}

/** Pure decoder: one [status, data1, data2] triple -> outputs; mutates `state`. A Note Off (8n, which the official list never
 * names) reads as a release, so it can never strand a Cue preview. */
export function decodeFlx4([rawStatus, d1, rawD2]: [number, number, number], state: Flx4State, ctx: MidiContext = { tagRoute: false, now: 0 }): MidiOutput[] {
  const off = (rawStatus & 0xf0) === 0x80;
  const status = off ? rawStatus | 0x10 : rawStatus;
  const d2 = off ? 0 : rawD2;
  const type = status & 0xf0;
  const ch = status & 0x0f;
  const press = type === 0x90 && d2 > 0;

  // Deck buttons, 90 (deck A) / 91 (deck B).
  if (status === 0x90 || status === 0x91) {
    const deck = deckOf(ch);
    if (d1 === 0x3f) { state.shiftDeck[deck] = press; return []; }
    if (d1 === 0x0c || d1 === 0x48) return press ? deckCmd(deck, "cue", d1 === 0x48 ? 1 : 0) : deckCmd(deck, "cue-release");
    // BEAT SYNC (58) and SHIFT + BEAT SYNC (60) act on a non-zero value only: the unit sends them at release, with which
    // value is unknown (hardware checks, part 1 step 4); a lone 00 must not toggle a playing deck's Sync lock.
    if (d1 === 0x58 || d1 === 0x60) return d2 > 0 ? deckCmd(deck, d1 === 0x58 ? "sync" : "range") : [];
    if (d1 === 0x0e) return press ? [{ kind: "mixer", control: "keylock", deck }] : []; // SHIFT + PLAY: the unit has no key lock
    if (DECK_PRESS[d1]) return press ? deckCmd(deck, DECK_PRESS[d1]) : [];
    if (FLX4_MODE_NOTES[d1]) {
      if (!press) return [];
      state.bank[deck] = FLX4_MODE_NOTES[d1];
      return [{ kind: "bank", deck, bank: FLX4_MODE_NOTES[d1] }];
    }
    return DECK_NOTHING.has(d1) ? [] : UNHANDLED;
  }
  // Pads: 97/98 deck A, 99/9A deck B (98, 9A the SHIFT layer). data1 = the unit's own pad mode (high nibble) + pad.
  if (status >= 0x97 && status <= 0x9a) {
    if ((d1 & 0x0f) > 7) return UNHANDLED;
    if (!press) return [];
    const deck: DeckId = status <= 0x98 ? "A" : "B";
    const shifted = status === 0x98 || status === 0x9a;
    const pad = d1 & 7;
    if (ctx.tagRoute) {
      // /tag: the Mixtrack's layout through /tag's keys, whatever the unit's mode.
      if (deck === "A") { const k = tagRoutePadKey(pad + (shifted ? 8 : 0)); return [{ kind: "key", key: k.key, code: k.code, shiftKey: k.shiftKey }]; }
      const keys = statusPadKeys();
      return !shifted && pad < keys.length ? [{ kind: "key", key: keys[pad], code: `Key${keys[pad].toUpperCase()}`, shiftKey: false }] : [];
    }
    // The SHIFT pad modes would alias a rekordbox loop or key press onto a CrateMind bank: dark.
    if (d1 >> 4 >= 4) return FLX4_DARK_PAD;
    return padBankOutputs(deck, pad, shifted, state.bank[deck], state.shiftDeck[deck], !!(ctx.preTrigger && ctx.shiftPadQueue));
  }
  // Jog: B0/B1 22, 23 (platter top), 21 (side ring), 29 (platter top with SHIFT); 0x40 is standstill.
  if ((status === 0xb0 || status === 0xb1) && (d1 === 0x21 || d1 === 0x22 || d1 === 0x23 || d1 === 0x29)) {
    const deck = deckOf(ch);
    const delta = d2 - 0x40;
    if (delta === 0) return [];
    const shifted = d1 === 0x29 || (d1 === 0x21 && state.shiftDeck[deck]);
    if (!shifted && ctx.nudge?.(deck)) return [{ kind: "mixer", control: "nudge", deck, dir: delta > 0 ? 1 : -1 }];
    if (ctx.playing?.(deck)) return []; // a playing deck is never scrubbed
    return deckCmd(deck, "seek", delta * (shifted ? JOG_SHIFT_SECONDS_PER_TICK : FLX4_JOG_SECONDS_PER_TICK));
  }
  if (status === 0xb0 || status === 0xb1) return cc14(status, d1, d2, DECK_CC14, deckOf(ch), state) ?? UNHANDLED;
  if (status === 0xb6) {
    // BROWSE turn: 40, or 64 with SHIFT (x10); two's complement.
    if (d1 === 0x40 || d1 === 0x64) {
      const d = delta7(d2) * (d1 === 0x64 ? BROWSE_SHIFT_MULTIPLIER : 1);
      return d === 0 ? [] : [{ kind: "action", action: { type: "browse", delta: d } }];
    }
    return cc14(status, d1, d2, MIXER_CC14, "A", state) ?? UNHANDLED;
  }
  if (status === 0xb4) return cc14(status, d1, d2, FX_CC14, "A", state) ?? UNHANDLED;
  // BEAT FX: 94 (the CH1 / CH1&CH2 side of the switch), 95 (CH2).
  if (status === 0x94 || status === 0x95) {
    if (status === 0x94 && d1 === 0x10) { state.fxRoute.A = d2 > 0; return []; }
    if (status === 0x95 && d1 === 0x11) { state.fxRoute.B = d2 > 0; return []; }
    if (d1 === 0x47) {
      if (!press) return [];
      if (status === 0x95) { state.fxRoute = { A: false, B: true }; return [{ kind: "fxrack", control: "toggle", deck: "B" }]; }
      return [{ kind: "fxrack", control: "toggle", ...withDeck(state.fxRoute.B === false ? "A" : undefined) }];
    }
    if (status === 0x94 && (d1 === 0x63 || d1 === 0x64)) return press ? [{ kind: "fxrack", control: "step", value: d1 === 0x63 ? 1 : -1, ...withDeck(fxTarget(state)) }] : [];
    if (status === 0x94 && (d1 === 0x4a || d1 === 0x4b)) return press ? [{ kind: "fxrack", control: "beats", value: d1 === 0x4b ? 1 : -1, ...withDeck(fxTarget(state)) }] : [];
    // 94 11 and 95 10 (the other flags), SHIFT + ON/OFF (43), SHIFT + BEAT ◁ / ▷ (94 66, 94 6B).
    if ((status === 0x94 && (d1 === 0x11 || d1 === 0x43 || d1 === 0x66 || d1 === 0x6b)) || (status === 0x95 && (d1 === 0x10 || d1 === 0x43))) return [];
    return UNHANDLED;
  }
  // Browse press, LOAD and the mixer's buttons: 96.
  if (status === 0x96) {
    // BROWSE press changes the list, SHIFT + press plays the selection (rekordbox's habit; the Mixtrack's is the other way).
    if (d1 === 0x41) return press ? [{ kind: "action", action: { type: "cycle-focus" } }] : [];
    if (d1 === 0x42) return press ? [{ kind: "action", action: { type: "play" } }] : [];
    // LOAD 1/2 (46, 47), SHIFT + LOAD (68, 7A): a release of either note resolves the press (SHIFT pressed mid-hold changes it).
    if (d1 === 0x46 || d1 === 0x47 || d1 === 0x68 || d1 === 0x7a) {
      const deck: DeckId = d1 === 0x46 || d1 === 0x68 ? "A" : "B";
      if (press) {
        if (d1 === 0x68 || d1 === 0x7a) { state.loadPressedAt[deck] = null; return [{ kind: "action", action: { type: "eject", deck } }]; }
        state.loadPressedAt[deck] = ctx.now;
        return [];
      }
      const pressedAt = state.loadPressedAt[deck];
      state.loadPressedAt[deck] = null;
      if (pressedAt === null) return [];
      return [{ kind: "action", action: ctx.now - pressedAt >= LOAD_HOLD_MS ? { type: "add-to-set" } : { type: "load-deck", deck } }];
    }
    // SMART CFX (00, 08), SMART FADER (01, 09), MASTER CUE (63, 78), the rear MONO/STEREO switch (6D).
    return [0x00, 0x08, 0x01, 0x09, 0x63, 0x78, 0x6d].includes(d1) ? [] : UNHANDLED;
  }
  return UNHANDLED;
}

/** The raw log's name for a message that did nothing: SHIFT, a jog turn a playing deck dropped, a press in a SHIFT pad mode. */
export function flx4RawName([status, d1, d2]: [number, number, number], outputs: readonly MidiOutput[]): string | null {
  if (outputs === FLX4_DARK_PAD) return "Pad σε λειτουργία που δεν χρησιμοποιεί το CrateMind";
  if ((status === 0x90 || status === 0x91 || status === 0x80 || status === 0x81) && d1 === 0x3f) return status >= 0x90 && d2 > 0 ? "Shift πατημένο" : "Shift αφημένο";
  if ((status === 0xb0 || status === 0xb1) && (d1 === 0x21 || d1 === 0x22 || d1 === 0x23 || d1 === 0x29) && d2 !== 0x40 && outputs.length === 0) {
    return `Deck ${status === 0xb0 ? "A" : "B"} · Jog: το deck παίζει, χωρίς ενέργεια`;
  }
  return null;
}

/** The bridge's record for the DDJ-FLX4: its own state, the pad banks read from the store before each message, and one
 * toast for a pad pressed in a SHIFT pad mode. */
export function createFlx4Decoder(): ControllerDecoder {
  let state = createFlx4State();
  return {
    device: FLX4,
    event: FLX4_MIDI_EVENT,
    decode(msg, ctx) {
      state.bank.A = getPadBank("A"); state.bank.B = getPadBank("B");
      const outputs = decodeFlx4(msg, state, ctx);
      if (outputs === FLX4_DARK_PAD) toast.info(FLX4_PAD_MODE_TOAST, { id: "flx4-pad-mode" });
      return outputs;
    },
    shift: () => state.shiftDeck.A || state.shiftDeck.B,
    reset: () => { state = createFlx4State(); },
    rawName: flx4RawName,
  };
}
