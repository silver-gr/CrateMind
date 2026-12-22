import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { LikesStrip } from "../src/components/library/LikesStrip";
import {
  UNDATED, byYear, dayMonth, findLists, fullDay, inWhen, likesStrip, listRows, monthYear, whenLabel, type ImportedEntry, type ImportedList,
} from "../src/lib/importedLists";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const list = (id: string, day: string | null, extra: Partial<ImportedList> = {}): ImportedList =>
  ({ id, name: id, service: "soundcloud", day, made: true, count: 3, files: 1, older: false, ...extra });
const entry = (id: string, day: string | null, track_id: number | null, title = id): ImportedEntry =>
  ({ id, service: "soundcloud", title, artist: "Someone", day, duration_ms: 1000, track_id, link: null });

test("the lists stand under the year they were made, those without a date last", () => {
  expect(byYear([list("a", "2025-01-02"), list("b", "2024-06-12"), list("c", "2024-01-01"), list("d", null)]).map(g => [g.year, g.lists.map(l => l.id)]))
    .toEqual([["2025", ["a"]], ["2024", ["b", "c"]], [null, ["d"]]]);
  expect(byYear([])).toEqual([]);
});

test("a list is found by words in any order, without accents, and by its service", () => {
  const lists = [list("Καλοκαίρι Forest 24", "2024-06-12"), list("Dark forest", "2024-01-01", { service: "spotify" })];
  expect(findLists(lists, "forest καλοκαιρι", null).map(l => l.id)).toEqual(["Καλοκαίρι Forest 24"]);
  expect(findLists(lists, "FOREST", "spotify").map(l => l.id)).toEqual(["Dark forest"]);
  expect(findLists(lists, "  ", null)).toHaveLength(2);
  expect(findLists([list("x", null, { name: null })], "x", null)).toEqual([]);
});

test("the days read in Greek, whatever the computer's time zone", () => {
  expect(fullDay("2024-06-12")).toMatch(/^12 Ιουν\S* 2024$/);
  expect(dayMonth("2024-01-01")).toMatch(/^1 Ιαν\S*$/);
  expect(monthYear("2024-10")).toBe("Οκτώβριος 2024");
  expect([whenLabel("2024"), whenLabel("2024-10"), whenLabel(UNDATED)]).toEqual(["2024", "Οκτώβριος 2024", "Χωρίς ημερομηνία"]);
});

test("a year, a month or «no date» narrows the Likes", () => {
  expect([inWhen("2024-10-03", null), inWhen("2024-10-03", "2024"), inWhen("2024-10-03", "2024-10"), inWhen("2024-10-03", "2024-1"), inWhen(null, "2024"), inWhen(null, UNDATED), inWhen("2024-10-03", UNDATED)])
    .toEqual([true, true, true, true, false, true, false]);
});

describe("the rows of a list", () => {
  const entries = [entry("a", "2024-10-03", 1), entry("b", "2024-10-01", null), entry("c", "2024-09-09", null, "Κύμα"), entry("d", null, 4)];
  const ids = (rows: ReturnType<typeof listRows>["rows"]) => rows.map(row => ("head" in row ? `${row.head}:${row.count}` : row.entry.id));
  test("Likes stand under their months, and a filter counts only what it shows", () => {
    const all = listRows({ kind: "likes", entries }, { when: null, query: "", filter: "all" });
    expect(ids(all.rows)).toEqual(["2024-10:2", "a", "b", "2024-09:1", "c", `${UNDATED}:1`, "d"]);
    expect(all.counts).toEqual({ all: 4, file: 2, none: 2 });
    const without = listRows({ kind: "likes", entries }, { when: "2024", query: "", filter: "none" });
    expect(ids(without.rows)).toEqual(["2024-10:1", "b", "2024-09:1", "c"]);
    expect(without.counts).toEqual({ all: 3, file: 1, none: 2 });
    expect(ids(listRows({ kind: "likes", entries }, { when: null, query: "κυμα someone", filter: "all" }).rows)).toEqual(["2024-09:1", "c"]);
  });
  test("a playlist keeps its own order and has no month heads", () => {
    const { rows } = listRows({ kind: "list", entries: [...entries].reverse() }, { when: null, query: "", filter: "all" });
    expect(ids(rows)).toEqual(["d", "c", "b", "a"]);
    expect(rows.map(row => ("at" in row ? row.at : null))).toEqual([0, 1, 2, 3]);
  });
});

test("the strip has twelve months for each year with Likes, in whole pixels", () => {
  const months: [string, number, number][] = [["2022-01", 3, 0], ["2024-06", 200, 100], ["2024-07", 1, 1]];
  const { years, most } = likesStrip(months);
  expect(years.map(y => [y.year, y.count, y.months.length])).toEqual([["2022", 3, 12], ["2024", 201, 12]]);
  expect(most).toBe(200);
  const html = renderToStaticMarkup(<LikesStrip months={months} when="2024-06" onWhen={() => {}} />);
  const heights = [...html.matchAll(/style="height:([^"]+)"/g)].map(m => m[1]);
  expect(heights).toHaveLength(48);
  for (const height of heights) expect(height).toMatch(/^\d+(px)?$/);
  // The fullest month is 40 px with half of it lit; a single Like still shows.
  const bar = (key: string) => [...html.slice(html.indexOf(`data-likes-month="${key}"`)).matchAll(/height:(\d+)/g)].slice(0, 2).map(m => Number(m[1]));
  expect(bar("2024-06")).toEqual([20, 20]);
  expect(bar("2024-07")).toEqual([0, 2]);
  expect(bar("2022-01")).toEqual([2, 0]);
  expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  expect(html).toContain('title="Ιούνιος 2024 · 200 Likes, 100 με αρχείο"');
});

test("a pick keeps the search and opens the view; the set beside it takes a row", () => {
  const library = read("../src/pages/Library.tsx"), view = read("../src/pages/ImportedLists.tsx");
  const open = library.slice(library.indexOf("const openList = useCallback"), library.indexOf("// An artist row swaps"));
  expect(open).toContain('next.set("view", "lists")');
  expect(open).not.toContain('"q"');
  expect(library).toContain("onAddToSet={activeSetId === null ? undefined : dropOnSet}");
  expect(library).toContain('({ kind: "track", track })), [trackMenu]);');
  expect(view).toContain("startTrackDrag(event, track)");
  // Nothing of a live connection comes here (live-connections.md).
  for (const file of [view, read("../src/lib/importedLists.ts"), read("../src/components/library/LibraryLists.tsx")]) expect(file).not.toMatch(/liveLists|streaming\/live/);
});
