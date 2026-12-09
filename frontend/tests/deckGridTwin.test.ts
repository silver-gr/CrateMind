import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gridAnswer, slots } from "../../backend/tests/fixtures/twins/make_deck_grid_vectors";

// The same file backend/tests/test_export_rekordbox_twin.py feeds the Rekordbox export (`deck_grid`, `pad_slots`):
// the export writes the grid the decks build and the pads' cues as hot cues, so both must keep agreeing.
const VECTORS_PATH = fileURLToPath(new URL("../../backend/tests/fixtures/twins/deck_grid_vectors.json", import.meta.url));
if (!existsSync(VECTORS_PATH)) {
  throw new Error(`UNKNOWN: the shared vectors file is missing (${VECTORS_PATH}); the twin cannot be compared`);
}
const DATA = JSON.parse(readFileSync(VECTORS_PATH, "utf8"));

describe("the decks' grid and pads, against the export's vectors", () => {
  test("there are vectors", () => {
    expect(DATA.grids.length).toBeGreaterThanOrEqual(20);
    expect(DATA.pads.length).toBeGreaterThanOrEqual(8);
  });
  for (const c of DATA.grids) test(c.name, () => expect(gridAnswer(c)).toEqual(c.expected));
  for (const c of DATA.pads) test(c.name, () => expect(slots(c)).toEqual(c.expected));
});
