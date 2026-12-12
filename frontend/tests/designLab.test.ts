import { expect, test } from "bun:test";
import { tracks } from "../design-lab/fixtures";
import { crates, presets, results } from "../design-lab/search";
import { deckMatchTerms, toggleTerms } from "../src/lib/libraryExtras";
import { toggleBand, toggleValue } from "../src/lib/tasteFilters";
import { ROLE_VALUES } from "../src/lib/tasteProfile";

test("every lab preset and pinned crate finds fixture tracks", () => {
  expect(results("")).toEqual(tracks);
  expect(results("ληδα")).toEqual([tracks[12]]);
  for (const { q } of presets) expect(results(q).length).toBeGreaterThan(0);
  for (const c of crates) expect(results(c.query).length).toBe(c.count);
});

test("Library's role alternatives stay combined with the selected status and band", () => {
  const query = toggleValue("status:approved role:opener", "role", "bridge", ROLE_VALUES);
  expect(results(query).map(t => t.id)).toEqual([1, 4, 19]);
  expect(results(toggleBand(query, "energy", 4)).map(t => t.id)).toEqual([4]);
});

test("the fixture deck match uses tempo and key and can be removed without losing text", () => {
  const terms = deckMatchTerms(tracks[2]);
  const query = toggleTerms("Vela", terms);
  expect(results(query).map(t => t.id)).toEqual([3, 10]);
  expect(toggleTerms(query, terms)).toBe("Vela");
});
