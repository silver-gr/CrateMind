import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { swapBars } from "../src/lib/transitions/presets";

// The same file backend/tests/test_set_transitions_resolve.py feeds services/set_transitions.py swap_bars.
const VECTORS_PATH = fileURLToPath(new URL("../../backend/tests/fixtures/twins/swap_bars_vectors.json", import.meta.url));
if (!existsSync(VECTORS_PATH)) {
  throw new Error(`UNKNOWN: the shared vectors file is missing (${VECTORS_PATH}); the twin cannot be compared`);
}
type Vector = { bpm: number | string | null; bars: number };
const VECTORS: Vector[] = JSON.parse(readFileSync(VECTORS_PATH, "utf8")).vectors;

describe("the length of «Αλλαγή μπάσου» by tempo, against the backend's vectors", () => {
  test("there are vectors", () => expect(VECTORS.length).toBeGreaterThanOrEqual(10));
  for (const { bpm, bars } of VECTORS) {
    test(`${bpm} BPM: ${bars} bars`, () => {
      expect(swapBars(typeof bpm === "string" ? NaN : bpm)).toBe(bars);
    });
  }
});
