import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerDeck, snapshot } from "../src/lib/deckTelemetry";

// The desktop shell parses this snapshot with serde's deny_unknown_fields (RawSnapshot / RawDeck in
// native/src-tauri/src/midi.rs): a key the page adds, drops or renames makes every parse fail, and the
// controller's lights stop with no error. This reads the Rust structs and compares their keys.
const MIDI_RS = fileURLToPath(new URL("../../native/src-tauri/src/midi.rs", import.meta.url));
if (!existsSync(MIDI_RS)) throw new Error(`UNKNOWN: ${MIDI_RS} is missing; the telemetry keys cannot be compared`);
const source = readFileSync(MIDI_RS, "utf8");

/** The JSON keys of a `#[serde(rename_all = "camelCase")]` struct written on one line. */
function serdeKeys(name: string): string[] {
  const body = source.match(new RegExp(`struct ${name} \\{([^}]*)\\}`))?.[1];
  if (!body) throw new Error(`UNKNOWN: struct ${name} not found in midi.rs`);
  return body.split(",").map(field => field.trim()).filter(Boolean).map(field => {
    const renamed = field.match(/#\[serde\(rename = "([^"]+)"\)\]/)?.[1];
    if (renamed) return renamed;
    const name = field.split(":")[0].trim();
    return name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  }).sort();
}

describe("deck telemetry keys match what the shell parses", () => {
  test("the structs are the camelCase, deny-unknown-fields ones", () => {
    expect(source).toMatch(/#\[serde\(deny_unknown_fields, rename_all = "camelCase"\)\]\s*struct RawDeck/);
    expect(source).toMatch(/#\[serde\(deny_unknown_fields, rename_all = "camelCase"\)\]\s*struct RawSnapshot/);
  });
  test("a deck", () => {
    const off = registerDeck("A", () => ({ playing: true, bpm: 128, positionMs: 0, durationMs: 1, pads: Array(8).fill(false), level: 0, barPhase: 0, rate: 1, keylock: false, cueSet: false, rangePct: 8, loop: false }));
    try {
      expect(Object.keys(snapshot().A!).sort()).toEqual(serdeKeys("RawDeck"));
    } finally { off(); }
  });
  test("the snapshot", () => expect(Object.keys(snapshot()).sort()).toEqual(serdeKeys("RawSnapshot")));
});
