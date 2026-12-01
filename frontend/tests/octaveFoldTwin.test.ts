import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildBeatGrid } from "../src/lib/beatGrid";
import type { BeatGridDto } from "../src/lib/types";

// The same file backend/tests/test_octave_fold_twin.py feeds track_structure.tempo_factor.
const VECTORS_PATH = fileURLToPath(new URL("../../backend/tests/fixtures/twins/octave_fold_vectors.json", import.meta.url));
if (!existsSync(VECTORS_PATH)) {
  throw new Error(`UNKNOWN: the shared vectors file is missing (${VECTORS_PATH}); the twin cannot be compared`);
}
type Vector = { grid_bpm: number; bpm: number | string | null; structure_tempo: number; deck_tempo: number };
const VECTORS: Vector[] = JSON.parse(readFileSync(VECTORS_PATH, "utf8")).vectors;
const SPECIAL: Record<string, number> = { nan: NaN, inf: Infinity };

describe("the deck's octave fold, against the backend's vectors", () => {
  for (const v of VECTORS) {
    test(`grid ${v.grid_bpm} on a ${v.bpm} BPM deck plays at ${v.deck_tempo}`, () => {
      const bpm = typeof v.bpm === "string" ? SPECIAL[v.bpm] : v.bpm;
      const grid = buildBeatGrid({ bpm: v.grid_bpm, straight: true, anchor_s: 0.2, source: "cratemind" } as BeatGridDto, bpm, null);
      expect(grid?.kind).toBe("straight");
      expect(60 / (grid as { period: number }).period).toBeCloseTo(v.deck_tempo, 9);
    });
  }
});
