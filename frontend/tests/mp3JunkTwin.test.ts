import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { junkBeforeAudio } from "../src/lib/audio/mp3Junk";

// The same file backend/tests/test_mp3_timing_twin.py feeds mp3_timing.lead_in_shift.
const VECTORS_PATH = fileURLToPath(new URL("../../backend/tests/fixtures/twins/mp3_head_vectors.json", import.meta.url));
if (!existsSync(VECTORS_PATH)) {
  throw new Error(`UNKNOWN: the shared vectors file is missing (${VECTORS_PATH}); the twin cannot be compared`);
}
type Part = { hex: string } | { zeros: number };
type Vector = { name: string; parts: Part[]; junk_before_audio: boolean };
const VECTORS: Vector[] = JSON.parse(readFileSync(VECTORS_PATH, "utf8")).vectors;

function head(parts: Part[]): Uint8Array {
  const bytes: number[] = [];
  for (const part of parts) {
    if ("hex" in part) for (let i = 0; i < part.hex.length; i += 2) bytes.push(parseInt(part.hex.slice(i, i + 2), 16));
    else for (let i = 0; i < part.zeros; i++) bytes.push(0);
  }
  return new Uint8Array(bytes);
}

describe("stray bytes before the audio, against the backend's file heads", () => {
  test("there are vectors", () => expect(VECTORS.length).toBeGreaterThanOrEqual(8));
  for (const v of VECTORS) {
    test(v.name, () => expect(junkBeforeAudio(head(v.parts))).toBe(v.junk_before_audio));
  }
});
