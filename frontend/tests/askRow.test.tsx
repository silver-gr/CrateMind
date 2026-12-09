import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { SuggestionListbox } from "../src/components/SearchSuggestions";
import type { Suggestion } from "../src/lib/searchSuggest";

const none = () => {};
const OPTIONS: Suggestion[] = [
  { kind: "ask", query: "darkness:5+ bpm:146-150 key:8A not_recent:30", needle: "", from: 0, to: 40 },
  { kind: "artist", name: "Astrix", count: 44, needle: "astr", from: 0, to: 4 },
  { kind: "track", id: 7, title: "Dark Astral Journey", artist: "Someone", needle: "astr", from: 0, to: 4 },
];
const list = (grouped: boolean, active: number) => renderToStaticMarkup(
  <SuggestionListbox id="l" label="Προτάσεις αναζήτησης" grouped={grouped} options={OPTIONS} active={active} onActive={none} onLeave={none} onPick={none} />,
);

test("«Κατάλαβα» is the first option, outside the groups, with the query as the search bar's chips", () => {
  const html = list(true, 0);
  const first = html.indexOf('id="l-0"');
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThan(html.indexOf('role="group"'));
  expect(html).toMatch(/role="option" id="l-0" aria-selected="true"/);
  const row = html.slice(first, html.indexOf('role="group"'));
  expect(row).toContain("Κατάλαβα:");
  // The DJ profile's band words, as the bar names them.
  for (const words of ["σκοτεινότητα αρκετό και πάνω", "146–150 BPM", "κλειδί 8A", "όχι παιγμένο 30"]) {
    expect(row.replace(/<[^>]+>/g, "")).toContain(words);
  }
  // The other options keep their order and indexes after it.
  expect([...html.matchAll(/role="option" id="(l-\d)"/g)].map(m => m[1])).toEqual(["l-0", "l-1", "l-2"]);
});

test("ungrouped, the row is still first", () => {
  const html = list(false, -1);
  expect(html.indexOf("Κατάλαβα:")).toBeGreaterThan(0);
  expect(html.indexOf("Κατάλαβα:")).toBeLessThan(html.indexOf('id="l-1"'));
});

test("only the Library offers the row, and only in the DJ profile", () => {
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  expect(library).toContain("isDj ? askSuggestion(value, artistNames.entries) : null");
  for (const page of ["../src/pages/Artists.tsx", "../src/components/library/LibraryArtists.tsx"]) {
    expect(readFileSync(new URL(page, import.meta.url), "utf8")).not.toContain("askSuggestion");
  }
});
