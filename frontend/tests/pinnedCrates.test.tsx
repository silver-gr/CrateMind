// Pinned crates as chips in the Library's «Έτοιμα φίλτρα» bar: which crates, in which order, the chip that is on, and the
// Library's wiring (read from the source: the page does not load under bun test).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { PinnedCrateChipsView, pinnedCrates } from "../src/components/library/PinnedCrateChips";
import type { SavedSearch } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const crate = (id: number, name: string, query: string, pinned: boolean, sort_order = 0): SavedSearch =>
  ({ id, name, query, pinned, sort_order, count: 0 });

test("only the pinned crates, by sort_order then name", () => {
  const list = [crate(1, "Zeta", "a", true, 0), crate(2, "Alpha", "b", false, 0), crate(3, "Beta", "c", true, 0),
    crate(4, "Omega", "d", true, -1), crate(5, "Beta", "e", true, 0)];
  expect(pinnedCrates(list).map(c => c.id)).toEqual([4, 3, 5, 1]);
  expect(list.map(c => c.id)).toEqual([1, 2, 3, 4, 5]);
});

test("the chips alone request the pinned projection", () => {
  const chips = read("../src/components/library/PinnedCrateChips.tsx");
  const api = read("../src/lib/api.ts");
  const crates = read("../src/components/library/LibraryCrates.tsx");
  expect(chips).toContain("api.listPinnedSearches()");
  expect(api).toContain('"/searches?pinned=true"');
  expect(crates).toContain("api.listSearches()");
});

test("one chip per crate, the one whose query is the search is on, none for an empty list", () => {
  const html = renderToStaticMarkup(
    <PinnedCrateChipsView crates={[crate(1, "Πρωινά", " darkness:0-2 ", true), crate(2, "Ρίσκο", "risky", true)]} query="darkness:0-2  " onApply={() => {}} />);
  expect(html).toContain("Πρωινά");
  expect(html).toContain("Ρίσκο");
  expect(html).toContain("data-pinned-divider");
  expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
  expect(html.indexOf('aria-pressed="true"')).toBeLessThan(html.indexOf("Πρωινά"));
  expect(html.indexOf('aria-pressed="false"')).toBeGreaterThan(html.indexOf("Πρωινά"));
  expect(renderToStaticMarkup(<PinnedCrateChipsView crates={[]} query="" onApply={() => {}} />)).toBe("");
});

test("the wrapper takes only the latest read; the Library mounts it in the bar and bumps it from crate list changes", () => {
  const chips = read("../src/components/library/PinnedCrateChips.tsx");
  expect(chips).toContain("let live = true;");
  expect(chips).toContain("}, [revision]);");
  const library = read("../src/pages/Library.tsx");
  const names = library.indexOf("<NamesQuickFilters query={query} onApply={runQuery} />");
  const pinned = library.indexOf("<PinnedCrateChips query={query} onApply={runQuery} revision={pinRevision} />");
  const end = library.indexOf("</section>", names);
  expect(names).toBeGreaterThan(-1);
  expect(pinned).toBeGreaterThan(names);
  expect(pinned).toBeLessThan(end);
  const save = library.slice(library.indexOf("async function saveNamedAction("));
  const body = save.slice(0, save.indexOf("\n  }\n"));
  expect(body).toContain("setCrateRevision");   // the slice is the whole function
  expect(body).not.toContain("setPinRevision");
  expect(library).toMatch(/const crateProps = useMemo\(\(\) => \(\{[^}]*onChanged: \(\) => \{ bumpMembership\(\); setPinRevision\(r => r \+ 1\); \}/);
  expect(library).not.toMatch(/cratesSets=|LibraryCratesSets/);
  expect(library.match(/<LibraryCrates\b/g)).toHaveLength(1);
  expect(library).toContain('<LibraryCrates bare active={paneDrawer === "crates"} {...crateProps} />');
  expect(library).toContain("onImportedSet: (id: number) => { chooseActiveSet(id); refreshSets(); }");
});
