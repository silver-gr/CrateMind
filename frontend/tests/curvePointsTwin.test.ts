import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pointsError } from "../src/lib/transitions/curvePoints";

// The same file backend/tests/test_set_transitions_points.py feeds set_transitions.curve_points_error.
const VECTORS_PATH = fileURLToPath(new URL("../../backend/tests/fixtures/twins/curve_points_vectors.json", import.meta.url));
if (!existsSync(VECTORS_PATH)) {
  throw new Error(`UNKNOWN: the shared vectors file is missing (${VECTORS_PATH}); the twin cannot be compared`);
}
type Vector = { name: string; value: unknown; preset: string; anchors: [number | null, number | null]; valid: boolean };
const VECTORS: Vector[] = JSON.parse(readFileSync(VECTORS_PATH, "utf8")).vectors ?? [];
if (!VECTORS.length) throw new Error(`UNKNOWN: ${VECTORS_PATH} holds no vectors; the twin cannot be compared`);

const SPECIAL: Record<string, number> = { nan: NaN, inf: Infinity, "-inf": -Infinity };
/** JSON has no NaN or infinity: inside a point the file writes them as strings. */
function decode(value: unknown, inPoint = false): unknown {
  if (typeof value === "string") return inPoint && value in SPECIAL ? SPECIAL[value] : value;
  if (Array.isArray(value)) {
    const point = value.every(v => typeof v !== "object" || v === null);
    return value.map(v => decode(v, point));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decode(v)]));
  }
  return value;
}

describe("a hand-shaped line is valid on both sides alike, against the backend's vectors", () => {
  test("the file holds valid and invalid cases", () => {
    expect(VECTORS.some(v => v.valid)).toBe(true);
    expect(VECTORS.some(v => !v.valid)).toBe(true);
  });
  for (const v of VECTORS) {
    test(`${v.name} is ${v.valid ? "valid" : "invalid"}`, () => {
      expect(pointsError(decode(v.value), v.preset, v.anchors) === null).toBe(v.valid);
    });
  }
});
