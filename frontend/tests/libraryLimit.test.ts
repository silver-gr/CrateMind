import { beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { blankList, clearBlankList, storeBlankList } from "../src/lib/libraryListCache";
import { LIBRARY_LIST_CAP, RECENT_LIST_CAP, countLabel, cutNotice, firstRowsNote, isCut, loadCapped } from "../src/lib/libraryLimit";
import type { Track } from "../src/lib/types";

const track = (id: number): Track => ({
  id, file_name: `t${id}.mp3`, absolute_path: `/fixture/t${id}.mp3`, extension: ".mp3", title: `T${id}`, play_count: 0, missing: false,
});
const rows = (n: number) => Array.from({ length: n }, (_, i) => track(i + 1));
const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const backend = (path: string) => readFileSync(new URL(`../../backend/app/${path}`, import.meta.url), "utf8");

beforeEach(() => clearBlankList());

test("the page's cap is the server's own bound", () => {
  const found = backend("api/tracks.py").match(/^LIST_LIMIT_MAX = (\d+)$/m);
  expect(found).not.toBeNull();
  expect(Number(found![1])).toBe(LIBRARY_LIST_CAP);
  expect(backend("api/tracks.py")).toContain("limit: int = Query(200, le=LIST_LIMIT_MAX),\n    offset: int = 0,\n    after:");
});

test("a library under the cap is counted from its rows, with no second request", async () => {
  let counted = 0;
  const got = await loadCapped("", async (_q, limit) => { expect(limit).toBe(5); return rows(4); }, async () => { counted += 1; return { count: 99 }; }, 5);
  expect(got.total).toBe(4);
  expect(counted).toBe(0);
  expect(isCut(got.rows.length, got.total)).toBe(false);
});

test("a list that fills the cap asks for the true count of the same query", async () => {
  const asked: string[] = [];
  const got = await loadCapped("energy:7-9", async () => rows(5), async q => { asked.push(q); return { count: 23412 }; }, 5);
  expect(asked).toEqual(["energy:7-9"]);
  expect(got).toMatchObject({ total: 23412 });
  expect(isCut(5, got.total)).toBe(true);
  // Exactly the cap and no more: not cut.
  const exact = await loadCapped("", async () => rows(5), async () => ({ count: 5 }), 5);
  expect(isCut(5, exact.total)).toBe(false);
});

test("a count that cannot be read is unknown, never the number of rows", async () => {
  const got = await loadCapped("", async () => rows(5), async () => { throw new Error("offline"); }, 5);
  expect(got.total).toBeNull();
  expect(isCut(5, got.total)).toBe(true);
  expect(countLabel(5, null)).toBe("τα πρώτα 5 κομμάτια");
  expect(cutNotice(5, null, "")).toContain("το σύνολο δεν μπόρεσε να μετρηθεί");
});

test("the count line and the note say how many are missing and how to reach them", () => {
  expect(countLabel(4500, 4500)).toBe("4.500 κομμάτια");
  expect(countLabel(20000, 23412)).toBe("20.000 από 23.412 κομμάτια");
  const blank = cutNotice(20000, 23412, "");
  expect(blank).toStartWith("Η λίστα δείχνει τα πρώτα 20.000 από 23.412 κομμάτια. Γράψε στην αναζήτηση");
  expect(blank).toContain("αφορούν μόνο όσα φαίνονται");
  expect(cutNotice(20000, 23412, "bpm:140+")).toContain("Στένεψε την αναζήτηση");
});

test("a short pick list says when it stopped at its limit", () => {
  expect(firstRowsNote(299, 300)).toBeNull();
  expect(firstRowsNote(300, 300)).toBe("Φαίνονται τα πρώτα 300. Γράψε στην αναζήτηση για να βρεις τα υπόλοιπα.");
});

test("the cached blank list keeps its total, so a return to the page is as honest as the first visit", () => {
  storeBlankList(rows(3), undefined, 60000);
  expect(blankList()).toMatchObject({ total: 60000 });
  storeBlankList(rows(3));
  expect(blankList()!.total).toBeUndefined();
});

test("the pages ask through the cap, and the artist lists ask for every artist", () => {
  const library = source("pages/Library.tsx");
  expect(library).toContain("await loadCapped(q, api.listTracks, api.trackCount)");
  expect(library).toContain("storeBlankList(fetched.rows, ticket, fetched.total)");
  expect(library).toContain("{countLabel(tracks.length, total)}");
  expect(library).toContain("{cutNotice(tracks.length, total, appliedQuery)}");
  expect(library).not.toMatch(/listTracks\([^)]*\d{4,}/);
  const artists = source("lib/useArtists.ts");
  expect(artists).toContain("const ALL_ARTISTS = 0;");
  expect(artists).not.toMatch(/limit: \d/);
  // The Dashboard's «Πρόσφατα» never asks for a whole library scanned this month.
  const dashboard = source("pages/Dashboard.tsx");
  expect(dashboard).toContain('const RECENT_QUERY = "added:30 sort:-added";');
  expect(dashboard.match(/api\.listTracks\(RECENT_QUERY, RECENT_LIST_CAP\)/g)).toHaveLength(2);
  expect(dashboard).not.toContain('listTracks("added:30", 0)');
  expect(RECENT_LIST_CAP).toBeLessThanOrEqual(LIBRARY_LIST_CAP);
  expect(source("pages/SetBuilder.tsx")).toContain("firstRowsNote(candidates.length, CANDIDATES_LIMIT)");
  expect(source("pages/PhraseFinder.tsx")).toContain("firstRowsNote(tracks.length, LIST_SIZE)");
});
