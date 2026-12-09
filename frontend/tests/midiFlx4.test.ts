import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { toast } from "sonner";
import { bankPadPress } from "../src/lib/bankPads";
import { FLX4 } from "../src/lib/controllers";
import { BROWSE_SHIFT_MULTIPLIER, JOG_SHIFT_SECONDS_PER_TICK, LOAD_HOLD_MS, isUnhandled, padBankOutputs, type MidiContext, type MidiOutput } from "../src/lib/midi";
import {
  FLX4_DARK_PAD, FLX4_JOG_SECONDS_PER_TICK, FLX4_KNOB_CENTRE_RAW, FLX4_MIDI_EVENT, FLX4_MODE_NOTES, FLX4_PAD_MODE_TOAST, FLX4_PAD_STATUS,
  FLX4_SHIFT_MODE_NOTES, cc14Bipolar, createFlx4Decoder, createFlx4State, decodeFlx4, flx4RawName, type Flx4State,
} from "../src/lib/midiFlx4";
import { PITCH_CENTRE } from "../src/lib/mixer";
import { PAD_BANKS, resetPadBanks, setPadBank, type PadBank } from "../src/lib/padBank";
import type { DeckId } from "../src/lib/player";
import { statusPadKeys, tagRoutePadKey } from "../src/lib/tagKeys";

type Row = { name: string; section: string; deck: 1 | 2 | null; shift: boolean; in: [number, number] | null; encoding: string; out: [number, number] | null; agreement: string };
const FIXTURE = new URL("../../backend/tests/fixtures/twins/flx4_midi.json", import.meta.url);
function rows(): Row[] {
  if (!existsSync(FIXTURE)) throw new Error("UNKNOWN: backend/tests/fixtures/twins/flx4_midi.json is missing, so the FLX4 decoder cannot be checked");
  return (JSON.parse(readFileSync(FIXTURE, "utf8")) as { rows: Row[] }).rows;
}
const ROWS = rows();
const IN_ROWS = ROWS.filter(r => r.in !== null);
const isPad = (r: Row) => r.section === "PERFORMANCE PAD";
const keyOf = (r: Row) => `${r.name}|${r.deck}|${r.shift}`;
const PAUSED: MidiContext = { tagRoute: false, now: 0 };
const TAG: MidiContext = { tagRoute: true, now: 0 };
const T = 16383; // MSB 7F, LSB 7F: the top of every 14-bit control

/** One row's messages as its encoding implies, each decoded; a SHIFT row that shares its bytes with a plain row gets its deck's
 * SHIFT pressed first. */
function feed(r: Row, state: Flx4State = createFlx4State(), ctx: MidiContext = PAUSED): MidiOutput[][] {
  const [status, d1] = r.in!;
  const shares = r.shift && IN_ROWS.some(p => !p.shift && p.in![0] === status && p.in![1] === d1);
  if (shares) decodeFlx4([r.deck === 2 ? 0x91 : 0x90, 0x3f, 0x7f], state, ctx);
  const msgs: [number, number, number][] =
    r.encoding === "cc14-msb" ? [[status, d1, 0x7f], [status, d1 + 0x20, 0x7f]]
    : r.encoding === "cc14-lsb" ? [[status, d1, 0x7f]]
    : r.encoding === "rel-0x40" ? [[status, d1, 0x41], [status, d1, 0x3f]]
    : r.encoding === "rel-2c" ? [[status, d1, 0x01], [status, d1, 0x7f]]
    : [[status, d1, 0x7f], [status, d1, 0x00]]; // button, button-release, button-long, fader-start, switch-flag, switch
  return msgs.map(m => decodeFlx4(m, state, ctx));
}
const all = (r: Row, state?: Flx4State, ctx?: MidiContext) => feed(r, state, ctx).flat();

const deckCmd = (deck: DeckId, cmd: string, value = 0) => ({ kind: "deck", deck, cmd, value });
const mixer = (o: object) => ({ kind: "mixer", ...o });
const fx = (o: object) => ({ kind: "fxrack", ...o });
const action = (o: object) => ({ kind: "action", action: o });
const tick = FLX4_JOG_SECONDS_PER_TICK;
const fast = JOG_SHIFT_SECONDS_PER_TICK;

/** The exact outputs of every acting row (pads apart); every other row gives nothing. */
const EXPECT: Record<string, object[]> = {};
for (const [n, d] of [[1, "A"], [2, "B"]] as const) {
  Object.assign(EXPECT, {
    [`PLAY/PAUSE|${n}|false`]: [deckCmd(d, "toggle")],
    [`PLAY/PAUSE|${n}|true`]: [mixer({ control: "keylock", deck: d })],
    [`CUE|${n}|false`]: [deckCmd(d, "cue", 0), deckCmd(d, "cue-release")],
    [`CUE|${n}|true`]: [deckCmd(d, "cue", 1), deckCmd(d, "cue-release")],
    [`JOG DIAL platter top, turn, vinyl mode ON|${n}|false`]: [deckCmd(d, "seek", tick), deckCmd(d, "seek", -tick)],
    [`JOG DIAL platter top, turn, vinyl mode OFF|${n}|false`]: [deckCmd(d, "seek", tick), deckCmd(d, "seek", -tick)],
    [`JOG DIAL platter top, turn|${n}|true`]: [deckCmd(d, "seek", fast), deckCmd(d, "seek", -fast)],
    [`JOG DIAL wheel side, turn|${n}|false`]: [deckCmd(d, "seek", tick), deckCmd(d, "seek", -tick)],
    [`JOG DIAL wheel side, turn|${n}|true`]: [deckCmd(d, "seek", fast), deckCmd(d, "seek", -fast)],
    [`IN|${n}|false`]: [deckCmd(d, "loop-in")],
    [`OUT|${n}|false`]: [deckCmd(d, "loop-out")],
    [`4 BEAT/EXIT|${n}|false`]: [deckCmd(d, "loop-toggle")],
    [`CUE/LOOP CALL ◁|${n}|false`]: [deckCmd(d, "loop-half")],
    [`CUE/LOOP CALL ▷|${n}|false`]: [deckCmd(d, "loop-double")],
    [`BEAT SYNC|${n}|false`]: [deckCmd(d, "sync")],
    [`BEAT SYNC|${n}|true`]: [deckCmd(d, "range")],
    [`TEMPO (MSB)|${n}|false`]: [mixer({ control: "pitch", deck: d, value: 1 })],
    [`TEMPO (MSB)|${n}|true`]: [mixer({ control: "pitch", deck: d, value: 1 })],
    [`HOT CUE mode|${n}|false`]: [{ kind: "bank", deck: d, bank: "cue" }],
    [`PAD FX1 mode|${n}|false`]: [{ kind: "bank", deck: d, bank: "tag" }],
    [`BEAT JUMP mode|${n}|false`]: [{ kind: "bank", deck: d, bank: "jump" }],
    [`SAMPLER mode|${n}|false`]: [{ kind: "bank", deck: d, bank: "status" }],
    [`TRIM (MSB)|${n}|false`]: [mixer({ control: "trim", deck: d, value: 1 })],
    [`EQ HI (MSB)|${n}|false`]: [mixer({ control: "eq", deck: d, band: "hi", value: 1 })],
    [`EQ MID (MSB)|${n}|false`]: [mixer({ control: "eq", deck: d, band: "mid", value: 1 })],
    [`EQ LOW (MSB)|${n}|false`]: [mixer({ control: "eq", deck: d, band: "lo", value: 1 })],
    [`CFX (MSB)|${n}|false`]: [mixer({ control: "filter", deck: d, value: 1 })],
    [`CH FADER (MSB)|${n}|false`]: [mixer({ control: "volume", deck: d, value: 1 })],
    [`LOAD|${n}|false`]: [action({ type: "load-deck", deck: d })],
    [`LOAD|${n}|true`]: [action({ type: "eject", deck: d })],
  });
}
Object.assign(EXPECT, {
  "CROSSFADER (MSB)|null|false": [mixer({ control: "crossfader", value: 1 })],
  "HEADPHONE MIX (MSB)|null|false": [mixer({ control: "cueMix", value: 1 })],
  "BEAT FX SELECT|null|false": [fx({ control: "step", value: 1 })],
  "BEAT FX SELECT|null|true": [fx({ control: "step", value: -1 })],
  "BEAT ◁|null|false": [fx({ control: "beats", value: -1 })],
  "BEAT ▷|null|false": [fx({ control: "beats", value: 1 })],
  "BEAT FX LEVEL/DEPTH (MSB)|null|false": [fx({ control: "amount", value: 1 })],
  "BEAT FX ON/OFF (switch at CH1 or CH1&CH2)|null|false": [fx({ control: "toggle" })],
  "BEAT FX ON/OFF (switch at CH2)|null|false": [fx({ control: "toggle", deck: "B" })],
  "BROWSE rotary, turn|null|false": [action({ type: "browse", delta: 1 }), action({ type: "browse", delta: -1 })],
  "BROWSE rotary, turn|null|true": [action({ type: "browse", delta: BROWSE_SHIFT_MULTIPLIER }), action({ type: "browse", delta: -BROWSE_SHIFT_MULTIPLIER })],
  "BROWSE rotary, press|null|false": [action({ type: "cycle-focus" })],
  "BROWSE rotary, press|null|true": [action({ type: "play" })],
});

afterEach(() => { resetPadBanks(); toast.dismiss(); });

describe("the DDJ-FLX4 decoder against the byte table", () => {
  test("the fixture has the table's 413 rows, each name|deck|shift once among the rows that send", () => {
    expect(ROWS).toHaveLength(413);
    const keys = IN_ROWS.map(keyOf);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test("every IN row of the table is a known message, pressed and let go", () => {
    for (const r of IN_ROWS) for (const out of feed(r)) expect(isUnhandled(out), keyOf(r)).toBe(false);
    for (const r of IN_ROWS.filter(isPad)) for (const out of feed(r, createFlx4State(), TAG)) expect(isUnhandled(out), keyOf(r)).toBe(false);
  });

  test("bytes outside the table are unhandled; a Note Off of a table note is known", () => {
    const known = new Set(IN_ROWS.map(r => (r.in![0] << 8) | r.in![1]));
    for (let status = 0x80; status <= 0xbf; status++) for (let d1 = 0; d1 < 128; d1++) {
      const asNote = (status & 0xf0) === 0x80 ? status | 0x10 : status;
      const out = decodeFlx4([status, d1, (status & 0xf0) === 0x80 ? 0 : 0x7f], createFlx4State());
      expect(isUnhandled(out), `${status.toString(16)} ${d1.toString(16)}`).toBe(!known.has((asNote << 8) | d1));
    }
  });

  test("the mapping: every acting row gives exactly its outputs, every other row nothing", () => {
    const names = new Set(IN_ROWS.map(keyOf));
    for (const key of Object.keys(EXPECT)) expect(names.has(key), key).toBe(true);
    for (const r of IN_ROWS.filter(r => !isPad(r))) {
      const outs = feed(r);
      const expected = EXPECT[keyOf(r)];
      if (expected) { expect(outs.flat() as unknown, keyOf(r)).toEqual(expected); continue; }
      for (const out of outs) {
        expect(out, keyOf(r)).toEqual([]);
        expect(isUnhandled(out)).toBe(false);
        expect(out).not.toBe(FLX4_DARK_PAD);
      }
    }
  });

  test("a deck-less Beat FX output leaves the key out (the bridge then uses its one-deck rule)", () => {
    const toggle = decodeFlx4([0x94, 0x47, 0x7f], createFlx4State());
    expect("deck" in toggle[0]).toBe(false);
    expect("deck" in decodeFlx4([0x94, 0x63, 0x7f], createFlx4State())[0]).toBe(false);
  });
});

describe("DDJ-FLX4 pads", () => {
  const padRows = IN_ROWS.filter(isPad);
  const deckOf = (r: Row): DeckId => (r.in![0] <= 0x98 ? "A" : "B");
  const shiftedOf = (r: Row) => r.in![0] === 0x98 || r.in![0] === 0x9a;

  test("256 pad rows: the four statuses, data1 = the unit's mode (bases 00 to 70) + pad", () => {
    expect(padRows).toHaveLength(256);
    expect(new Set(padRows.map(r => r.in![0]))).toEqual(new Set(FLX4_PAD_STATUS.flat()));
    for (const r of padRows) expect(r.in![1] & 0x0f).toBeLessThanOrEqual(7);
  });

  test("modes HOT CUE, PAD FX1, BEAT JUMP, SAMPLER: the store's bank decides, whatever the unit's mode", () => {
    const decoder = createFlx4Decoder();
    const plainModes = padRows.filter(r => r.in![1] >> 4 < 4);
    expect(plainModes).toHaveLength(128);
    for (const bank of PAD_BANKS) {
      setPadBank("A", bank); setPadBank("B", bank);
      for (const r of plainModes) {
        const pad = r.in![1] & 7;
        const out = decoder.decode([r.in![0], r.in![1], 0x7f], PAUSED);
        expect(out as unknown, `${bank} ${keyOf(r)}`).toEqual(padBankOutputs(deckOf(r), pad, shiftedOf(r), bank, false));
        const release = decoder.decode([r.in![0], r.in![1], 0x00], PAUSED);
        expect(release).toEqual([]);
        expect(isUnhandled(release) || release === FLX4_DARK_PAD).toBe(false);
      }
    }
  });

  test("modes KEYBOARD, PAD FX2, BEAT LOOP, KEY SHIFT: a press is dark in every bank, a release nothing", () => {
    const darkModes = padRows.filter(r => r.in![1] >> 4 >= 4);
    expect(darkModes).toHaveLength(128);
    for (const bank of PAD_BANKS) {
      const state = createFlx4State();
      state.bank = { A: bank, B: bank };
      for (const r of darkModes) {
        expect(decodeFlx4([r.in![0], r.in![1], 0x7f], state)).toBe(FLX4_DARK_PAD);
        const release = decodeFlx4([r.in![0], r.in![1], 0x00], state);
        expect(release).toEqual([]);
        expect(release).not.toBe(FLX4_DARK_PAD);
      }
    }
    expect(Object.isFrozen(FLX4_DARK_PAD)).toBe(true);
    expect(isUnhandled(FLX4_DARK_PAD)).toBe(false);
  });

  test("/tag: deck A's 16 pads press tagRoutePadKey, deck B's plain pads 1-7 the status keys, in every unit mode", () => {
    for (const r of padRows) {
      const pad = r.in![1] & 7;
      const out = decodeFlx4([r.in![0], r.in![1], 0x7f], createFlx4State(), TAG);
      if (deckOf(r) === "A") {
        const k = tagRoutePadKey(pad + (shiftedOf(r) ? 8 : 0));
        expect(out as unknown).toEqual([{ kind: "key", key: k.key, code: k.code, shiftKey: k.shiftKey }]);
      } else if (!shiftedOf(r) && pad < statusPadKeys().length) {
        const k = statusPadKeys()[pad];
        expect(out as unknown).toEqual([{ kind: "key", key: k, code: `Key${k.toUpperCase()}`, shiftKey: false }]);
      } else expect(out).toEqual([]);
    }
  });

  test("a low nibble 8 to F is unhandled", () => {
    for (const status of FLX4_PAD_STATUS.flat()) for (const d1 of [0x08, 0x0f, 0x1a, 0x7f]) {
      expect(isUnhandled(decodeFlx4([status, d1, 0x7f], createFlx4State()))).toBe(true);
    }
  });

  test("a click on a bank pad sends exactly what the hardware pad sends", () => {
    for (const bank of ["tag", "jump", "status"] as const) for (const shifted of [false, true]) for (let pad = 0; pad < 8; pad++) {
      const s = createFlx4State();
      decodeFlx4([0x90, Number(Object.entries(FLX4_MODE_NOTES).find(([, b]) => b === bank)![0]), 0x7f], s);
      const [out] = decodeFlx4([shifted ? 0x98 : 0x97, pad, 0x7f], s) as Record<string, unknown>[];
      const press = bankPadPress(bank, pad, shifted, "dj");
      const sent = !out ? null : out.kind === "jump" ? { kind: "jump", pad: out.pad, shifted: out.shifted }
        : out.kind === "pair" ? { kind: "pair", rating: out.rating } : out.kind === "set-add" ? { kind: "set-add" } : { kind: "deck", cmd: out.cmd, value: out.value };
      expect(press as unknown, `${bank} ${shifted} ${pad}`).toEqual(sent);
    }
  });

  test("the four plain mode buttons choose a bank (the decoder keeps it); their SHIFT notes do nothing", () => {
    const s = createFlx4State();
    expect(Object.values(FLX4_MODE_NOTES).sort()).toEqual([...PAD_BANKS].sort() as PadBank[]);
    decodeFlx4([0x91, 0x22, 0x7f], s);
    expect(s.bank.B).toBe("status");
    for (const d1 of FLX4_SHIFT_MODE_NOTES) {
      const out = decodeFlx4([0x90, d1, 0x7f], s);
      expect(out).toEqual([]);
      expect(isUnhandled(out)).toBe(false);
    }
    expect(s.bank).toEqual({ A: "cue", B: "status" });
  });
});

describe("DDJ-FLX4 controls", () => {
  test("14-bit: the MSB alone emits nothing, the LSB emits, an orphan LSB is ignored, a repeat emits nothing, a reset forgets", () => {
    const decoder = createFlx4Decoder();
    expect(decoder.decode([0xb0, 0x27, 0x10], PAUSED)).toEqual([]); // orphan LSB
    expect(decoder.decode([0xb0, 0x07, 0x7f], PAUSED)).toEqual([]);
    expect(decoder.decode([0xb0, 0x27, 0x7f], PAUSED) as unknown).toEqual([mixer({ control: "eq", deck: "A", band: "hi", value: 1 })]);
    expect(decoder.decode([0xb0, 0x07, 0x7f], PAUSED)).toEqual([]);
    expect(decoder.decode([0xb0, 0x27, 0x7f], PAUSED)).toEqual([]); // a repeat of the last value
    expect(decoder.decode([0xb1, 0x27, 0x7f], PAUSED)).toEqual([]); // deck B has its own MSB
    decoder.reset();
    expect(decoder.decode([0xb0, 0x27, 0x7f], PAUSED)).toEqual([]);
  });

  test("TEMPO: raw 0 is −1 (slower), 0x3FFF is +1, 8190 to 8193 lie inside the pitch fader's centre snap", () => {
    const tempo = (v: number) => {
      const s = createFlx4State();
      decodeFlx4([0xb1, 0x00, v >> 7], s);
      return (decodeFlx4([0xb1, 0x20, v & 0x7f], s)[0] as { value: number }).value;
    };
    expect(tempo(0)).toBe(-1);
    expect(tempo(T)).toBe(1);
    for (const v of [8190, 8191, 8192, 8193]) expect(Math.abs(tempo(v))).toBeLessThanOrEqual(PITCH_CENTRE);
    expect(Math.abs(tempo(8194))).toBeGreaterThan(PITCH_CENTRE);
  });

  test("EQ, TRIM, CFX: 0x2000 ± FLX4_KNOB_CENTRE_RAW is 0, the ends are ±1", () => {
    expect(cc14Bipolar(0)).toBe(-1);
    expect(cc14Bipolar(T)).toBe(1);
    expect(cc14Bipolar(0x2000)).toBe(0);
    expect(cc14Bipolar(0x2000 - FLX4_KNOB_CENTRE_RAW)).toBe(0);
    expect(cc14Bipolar(0x2000 + FLX4_KNOB_CENTRE_RAW)).toBe(0);
    expect(cc14Bipolar(0x2000 + FLX4_KNOB_CENTRE_RAW + 1)).toBeGreaterThan(0);
  });

  test("jog: a paused deck seeks; SHIFT (29, or the side with SHIFT) seeks fast; a playing deck nudges or does nothing", () => {
    const s = createFlx4State();
    expect(decodeFlx4([0xb0, 0x23, 0x42], s) as unknown).toEqual([deckCmd("A", "seek", 2 * tick)]);
    expect(decodeFlx4([0xb0, 0x22, 0x40], s)).toEqual([]);
    expect(decodeFlx4([0xb1, 0x29, 0x3f], s) as unknown).toEqual([deckCmd("B", "seek", -fast)]);
    decodeFlx4([0x91, 0x3f, 0x7f], s);
    expect(decodeFlx4([0xb1, 0x21, 0x41], s) as unknown).toEqual([deckCmd("B", "seek", fast)]);
    const nudgeB: MidiContext = { tagRoute: false, now: 0, nudge: d => d === "B", playing: () => true };
    expect(decodeFlx4([0xb1, 0x21, 0x41], s, nudgeB)).toEqual([]); // SHIFT on a playing deck: nothing
    expect(decodeFlx4([0xb1, 0x22, 0x41], s, nudgeB) as unknown).toEqual([mixer({ control: "nudge", deck: "B", dir: 1 })]);
    expect(decodeFlx4([0xb0, 0x22, 0x3e], s, nudgeB)).toEqual([]); // A plays and may not nudge: never scrubbed
    decodeFlx4([0x81, 0x3f, 0x00], s);
    expect(decodeFlx4([0xb1, 0x21, 0x3f], s, nudgeB) as unknown).toEqual([mixer({ control: "nudge", deck: "B", dir: -1 })]);
  });

  test("Beat FX: CH SELECT names the deck; CH1&CH2 and an unseen switch leave it to the bridge; 95 47 is deck B", () => {
    const s = createFlx4State();
    const level = () => { decodeFlx4([0xb4, 0x02, 0x40], s); return decodeFlx4([0xb4, 0x22, 0x10], s); };
    expect("deck" in (level()[0] ?? {})).toBe(false); // not reported yet
    decodeFlx4([0x94, 0x10, 0x7f], s); decodeFlx4([0x95, 0x11, 0x00], s); // CH1
    expect(decodeFlx4([0x94, 0x63, 0x7f], s) as unknown).toEqual([fx({ control: "step", value: 1, deck: "A" })]);
    expect(decodeFlx4([0x94, 0x4b, 0x7f], s) as unknown).toEqual([fx({ control: "beats", value: 1, deck: "A" })]);
    expect(decodeFlx4([0x94, 0x47, 0x7f], s) as unknown).toEqual([fx({ control: "toggle", deck: "A" })]);
    decodeFlx4([0x95, 0x11, 0x7f], s); // CH1&CH2: both flags
    expect("deck" in decodeFlx4([0x94, 0x64, 0x7f], s)[0]).toBe(false);
    expect("deck" in decodeFlx4([0x94, 0x47, 0x7f], s)[0]).toBe(false);
    expect(decodeFlx4([0x95, 0x47, 0x7f], s) as unknown).toEqual([fx({ control: "toggle", deck: "B" })]);
    expect(s.fxRoute).toEqual({ A: false, B: true });
    expect(decodeFlx4([0x94, 0x4a, 0x7f], s) as unknown).toEqual([fx({ control: "beats", value: -1, deck: "B" })]);
    expect(decodeFlx4([0x94, 0x47, 0x00], s)).toEqual([]);
  });

  test("LOAD: a tap loads, a hold adds to the set, SHIFT + LOAD ejects, a release on the other note resolves the press", () => {
    const s = createFlx4State();
    const at = (now: number): MidiContext => ({ tagRoute: false, now });
    expect(decodeFlx4([0x96, 0x47, 0x7f], s, at(0))).toEqual([]);
    expect(decodeFlx4([0x96, 0x47, 0x00], s, at(100)) as unknown).toEqual([action({ type: "load-deck", deck: "B" })]);
    decodeFlx4([0x96, 0x46, 0x7f], s, at(0));
    expect(decodeFlx4([0x96, 0x68, 0x00], s, at(LOAD_HOLD_MS)) as unknown).toEqual([action({ type: "add-to-set" })]); // SHIFT pressed mid-hold
    expect(decodeFlx4([0x96, 0x46, 0x00], s, at(LOAD_HOLD_MS))).toEqual([]);
    expect(decodeFlx4([0x96, 0x7a, 0x7f], s, at(0)) as unknown).toEqual([action({ type: "eject", deck: "B" })]);
    expect(decodeFlx4([0x96, 0x47, 0x00], s, at(10))).toEqual([]);
  });

  test("BEAT SYNC acts on a non-zero value only, once, and its long press does nothing", () => {
    const run = (...msgs: [number, number, number][]) => { const s = createFlx4State(); return msgs.flatMap(m => decodeFlx4(m, s)); };
    expect(run([0x90, 0x58, 0x7f], [0x90, 0x58, 0x00]) as unknown).toEqual([deckCmd("A", "sync")]);
    expect(run([0x90, 0x58, 0x7f]) as unknown).toEqual([deckCmd("A", "sync")]);
    expect(run([0x90, 0x58, 0x00])).toEqual([]);
    expect(run([0x91, 0x60, 0x7f], [0x91, 0x58, 0x00]) as unknown).toEqual([deckCmd("B", "range")]);
    expect(run([0x90, 0x5c, 0x7f], [0x90, 0x5c, 0x00])).toEqual([]);
  });

  test("a Note Off reads as a release (no stuck Cue preview)", () => {
    const s = createFlx4State();
    expect(decodeFlx4([0x80, 0x0c, 0x00], s) as unknown).toEqual([deckCmd("A", "cue-release")]);
    expect(decodeFlx4([0x81, 0x48, 0x40], s) as unknown).toEqual([deckCmd("B", "cue-release")]);
    decodeFlx4([0x90, 0x3f, 0x7f], s);
    decodeFlx4([0x80, 0x3f, 0x40], s);
    expect(s.shiftDeck.A).toBe(false);
  });
});

describe("the DDJ-FLX4 decoder record", () => {
  test("its event and device, SHIFT of either deck, and a reset", () => {
    const decoder = createFlx4Decoder();
    expect(decoder.event).toBe(FLX4_MIDI_EVENT);
    expect(decoder.event).toBe("cratemind:midi-flx4");
    expect(decoder.device).toBe(FLX4);
    expect(decoder.shift()).toBe(false);
    decoder.decode([0x91, 0x3f, 0x7f], PAUSED);
    expect(decoder.shift()).toBe(true);
    decoder.reset();
    expect(decoder.shift()).toBe(false);
  });

  test("it reads the pad banks from the store before each message", () => {
    const decoder = createFlx4Decoder();
    setPadBank("B", "jump");
    expect(decoder.decode([0x99, 0x03, 0x7f], PAUSED) as unknown).toEqual([{ kind: "jump", deck: "B", pad: 3, shifted: false }]);
  });

  test("a press in a SHIFT pad mode shows one toast and returns the dark sentinel unchanged", () => {
    const decoder = createFlx4Decoder();
    expect(decoder.decode([0x97, 0x40, 0x7f], PAUSED)).toBe(FLX4_DARK_PAD);
    const shown = toast.getToasts().filter(t => t.id === "flx4-pad-mode");
    expect(shown).toHaveLength(1);
    expect((shown[0] as { title?: unknown }).title).toBe(FLX4_PAD_MODE_TOAST);
    expect(FLX4_PAD_MODE_TOAST).toBe("Αυτή η λειτουργία pads δεν κάνει τίποτα στο CrateMind. Πάτησε HOT CUE, PAD FX1, BEAT JUMP ή SAMPLER.");
  });

  test("the raw log's names: SHIFT, a dropped jog turn, a dark pad; else none", () => {
    expect(flx4RawName([0x90, 0x3f, 0x7f], [])).toBe("Shift πατημένο");
    expect(flx4RawName([0x91, 0x3f, 0x00], [])).toBe("Shift αφημένο");
    expect(flx4RawName([0x81, 0x3f, 0x00], [])).toBe("Shift αφημένο");
    expect(flx4RawName([0xb1, 0x22, 0x41], [])).toBe("Deck B · Jog: το deck παίζει, χωρίς ενέργεια");
    expect(flx4RawName([0xb0, 0x29, 0x3f], [])).toBe("Deck A · Jog: το deck παίζει, χωρίς ενέργεια");
    expect(flx4RawName([0xb0, 0x22, 0x40], [])).toBeNull();
    expect(flx4RawName([0x97, 0x40, 0x7f], FLX4_DARK_PAD)).toBe("Pad σε λειτουργία που δεν χρησιμοποιεί το CrateMind");
    expect(flx4RawName([0x97, 0x40, 0x7f], [])).toBeNull();
    expect(flx4RawName([0x90, 0x20, 0x7f], [])).toBeNull(); // BEAT JUMP mode, never the Mixtrack's Shift
  });
});
