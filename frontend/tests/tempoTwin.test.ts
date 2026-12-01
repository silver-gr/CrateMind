import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bpmSource, effectiveBpm } from "../src/lib/tempo";

// The same file backend/tests/test_tempo_twin.py feeds services/tempo.py.
const VECTORS_PATH = fileURLToPath(new URL("../../backend/tests/fixtures/twins/tempo_vectors.json", import.meta.url));
if (!existsSync(VECTORS_PATH)) {
  throw new Error(`UNKNOWN: the shared vectors file is missing (${VECTORS_PATH}); the twin cannot be compared`);
}
type Vector = { track: Record<string, number | string>; bpm: number | null; source: string | null };
const VECTORS: Vector[] = JSON.parse(readFileSync(VECTORS_PATH, "utf8")).vectors;
const SPECIAL: Record<string, number> = { nan: NaN, inf: Infinity, "-inf": -Infinity };

function track(fields: Vector["track"]) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (key === "hint") continue;
    out[key] = typeof value === "string" && key !== "bpm_consensus_sources" ? SPECIAL[value] : value;
  }
  if (fields.hint === "title") Object.assign(out, { display_bpm_hint: 146, metadata_provenance: { bpm: { basis: "title_annotation" } } });
  return out;
}

describe("tempo resolution, against the backend's vectors", () => {
  test("there are vectors", () => expect(VECTORS.length).toBeGreaterThanOrEqual(20));
  for (const vector of VECTORS) {
    test(JSON.stringify(vector.track), () => {
      const t = track(vector.track);
      expect(effectiveBpm(t)).toBe(vector.bpm);
      expect(bpmSource(t)).toBe(vector.source);
    });
  }
});
