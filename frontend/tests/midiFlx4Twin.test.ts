import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FLX4 } from "../src/lib/controllers";
import { padBankOutputs } from "../src/lib/midi";
import { FLX4_MODE_NOTES, FLX4_PAD_STATUS, FLX4_SHIFT_MODE_NOTES, createFlx4Decoder } from "../src/lib/midiFlx4";
import { PAD_BANK_CODE, PAD_BANKS } from "../src/lib/padBank";

// The DDJ-FLX4's lights (native/src-tauri/src/midi.rs) and its decoder (lib/midiFlx4.ts) name the same notes and events
// twice. This reads the Rust constants as text and compares them with the TS side, so a change to one fails until the
// other follows.
const MIDI_RS = fileURLToPath(new URL("../../native/src-tauri/src/midi.rs", import.meta.url));
if (!existsSync(MIDI_RS)) throw new Error(`UNKNOWN: ${MIDI_RS} is missing; the FLX4 constants cannot be compared`);
const source = readFileSync(MIDI_RS, "utf8");

/** The numbers of a `const NAME: [..] = [..];` written on one line (hex or decimal; nested arrays flattened). */
function rustConst(name: string): number[] {
  const body = source.match(new RegExp(`const ${name}: [^=]+= (\\[[^;]*\\]);`))?.[1];
  if (!body) throw new Error(`UNKNOWN: const ${name} not found in midi.rs`);
  return [...body.matchAll(/0x[0-9A-Fa-f]+|\d+/g)].map(m => Number(m[0]));
}
function literal(text: string): string {
  if (!source.includes(text)) throw new Error(`UNKNOWN: ${text} not found in midi.rs`);
  return text;
}
const lit = (shifted: boolean, bank: "status" | "tag") => Array.from({ length: 8 }, (_, pad) => padBankOutputs("A", pad, shifted, bank, false)).filter(o => o.length > 0).length;

describe("the DDJ-FLX4's Rust and TS sides agree", () => {
  test("mode notes, indexed by the bank code", () => {
    const notes = rustConst("FLX4_MODE_NOTES");
    expect(notes.length).toBe(4);
    for (const bank of PAD_BANKS) expect(FLX4_MODE_NOTES[notes[PAD_BANK_CODE[bank]]]).toBe(bank);
    expect(Object.keys(FLX4_MODE_NOTES).length).toBe(4);
  });
  test("SHIFT mode notes", () => expect(rustConst("FLX4_SHIFT_MODE_NOTES")).toEqual([...FLX4_SHIFT_MODE_NOTES]));
  test("pad statuses per deck and layer", () => expect(rustConst("FLX4_PAD_STATUS")).toEqual(FLX4_PAD_STATUS.flat()));
  test("the status bank lights the pads that act, the tag bank all eight", () => {
    expect(rustConst("FLX4_STATUS_LIT")).toEqual([lit(false, "status"), lit(true, "status")]);
    expect([lit(false, "tag"), lit(true, "tag")]).toEqual([8, 8]);
  });
  test("the events", () => {
    const event = literal('CustomEvent(\\"cratemind:midi-flx4\\"').match(/"([^"\\]+)\\"/)![1];
    const device = literal('detail:{connected:true,device:\\"ddj-flx4\\"}').match(/device:\\"([^"\\]+)\\"/)![1];
    const decoder = createFlx4Decoder();
    expect(decoder.event).toBe(event);
    expect(decoder.device).toBe(FLX4);
    expect(FLX4).toBe(device);
  });
});
