import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { toggleMainCrate } from "../src/lib/mainCrate";
import { DEFAULT_PREFS } from "../src/lib/prefs";

test("defaults to no main crate in the prefs blob", () => {
  expect(DEFAULT_PREFS.mainCrateId).toBeNull();
});

test("the star sets a crate and clicking the active star clears it", () => {
  expect(toggleMainCrate(null, 3)).toBe(3);
  expect(toggleMainCrate(2, 3)).toBe(3);
  expect(toggleMainCrate(3, 3)).toBeNull();
});

test("the Library crate star names and exposes the toggle", () => {
  const crates = readFileSync(new URL("../src/components/library/LibraryCrates.tsx", import.meta.url), "utf8");
  expect(crates).toMatch(/aria-pressed=\{[^}]*mainCrateId/);
  expect(crates).toContain("Ορισμός ως κύριο crate");
  expect(crates).toContain("toggleMainCrate(");
});
