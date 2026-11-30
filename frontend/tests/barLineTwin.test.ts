import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { BAR_LINE_CONFIDENCE_MIN } from "../src/lib/beatGrid";

// The bar line is a guess below one number on both sides: the deck's «?» and the «Mix» row read the frontend's,
// the search token `needs_downbeat` (the queue «Χρειάζονται downbeat») the backend's.
test("the backend's BAR_LINE_SURE is the frontend's BAR_LINE_CONFIDENCE_MIN", () => {
  const python = readFileSync(new URL("../../backend/app/services/beatgrid_detect.py", import.meta.url), "utf8");
  const found = python.match(/^BAR_LINE_SURE = ([0-9.]+)\s*$/m);
  if (!found) throw new Error("UNKNOWN: BAR_LINE_SURE was not found in beatgrid_detect.py, so the two values were not compared");
  expect(Number(found[1])).toBe(BAR_LINE_CONFIDENCE_MIN);
  // The token must use the constant, not a number of its own.
  const search = readFileSync(new URL("../../backend/app/services/search.py", import.meta.url), "utf8");
  expect(search).toContain("grid.downbeat_confidence < beatgrid_detect.BAR_LINE_SURE");
});
