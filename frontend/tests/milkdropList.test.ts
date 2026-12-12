import { expect, test } from "bun:test";
import {
  ancestorsOf, foldPresetSearch, indexPresetList, nextPresetFocus, presetFocusRemoved, presetRowKey, presetRows,
  printablePresetKey, samePresetCatalog,
} from "../src/lib/milkdropList";
import { folderOrder, type MilkdropCatalog } from "../src/lib/projectm";

const categories = new Map([
  ["Pulse 2.milk", "Dancer"], ["Pulse 10.milk", "Dancer"],
  ["Άνοιξη.milk", "Dancer/Auróra"], ["Beat.milk", "Rhythm"],
]);
const names = folderOrder(["Pulse 10.milk", "Solo.milk", "Beat.milk", "Άνοιξη.milk", "Pulse 2.milk"], categories);
const catalog = { names, categories };
const favourites = new Set(["Άνοιξη.milk", "Solo.milk", "Gone.milk"]);
const index = indexPresetList(catalog);
const build = (over: Partial<Parameters<typeof presetRows>[0]> = {}) => presetRows({
  ...catalog, index, favourites, favouritesOnly: false, query: "", isOpen: () => true, current: "Άνοιξη.milk", ...over,
});

test("the nested tree follows playback folder order and tracks counts, current, and sibling positions", () => {
  const { rows, matched, eligibleFavourites } = build();
  expect(rows.map(row => [row.label, row.depth, row.posInSet, row.setSize])).toEqual([
    ["Dancer", 0, 1, 3], ["Pulse 2", 1, 1, 3], ["Pulse 10", 1, 2, 3], ["Auróra", 1, 3, 3], ["Άνοιξη", 2, 1, 1],
    ["Rhythm", 0, 2, 3], ["Beat", 1, 1, 1], ["Χωρίς κατηγορία", 0, 3, 3], ["Solo", 1, 1, 1],
  ]);
  expect(rows.filter(row => row.kind === "group").map(row => row.count)).toEqual([3, 1, 1, 1]);
  expect(rows[4]).toMatchObject({ kind: "preset", favourite: true, current: true });
  expect(rows[8]).toMatchObject({ kind: "preset", favourite: true, current: false });
  expect([matched, eligibleFavourites]).toEqual([5, 2]);
  expect(ancestorsOf("Άνοιξη.milk", index)).toEqual([rows[0].key, rows[3].key]);
  expect(ancestorsOf("Gone.milk", index)).toEqual([]);
});

test("with no categories the list is flat, and the fallback group has its own identity when grouped", () => {
  const flat = { names: ["Solo.milk", "Beat.milk"], categories: new Map<string, string>() };
  expect(build({ ...flat, index: indexPresetList(flat) }).rows.map(row => [row.kind, row.depth])).toEqual([["preset", 0], ["preset", 0]]);
  const duplicateLabel = { ...flat, categories: new Map([["Solo.milk", "Χωρίς κατηγορία"]]) };
  const groups = build({ ...duplicateLabel, index: indexPresetList(duplicateLabel) }).rows.filter(row => row.kind === "group");
  expect(groups.map(row => row.label)).toEqual(["Χωρίς κατηγορία", "Χωρίς κατηγορία"]);
  expect(groups[0].key).not.toBe(groups[1].key);
});

test("the search folds case and accents and matches every word across name and category", () => {
  expect(foldPresetSearch("ΑΝΟΊΞΗ Äuróra")).toBe("ανοιξη aurora");
  const result = build({ query: "  ΑΝΟΙΞΗ aurora DANCER " });
  expect(result.rows.map(row => row.label)).toEqual(["Dancer", "Auróra", "Άνοιξη"]);
  expect(result.matched).toBe(1);
  expect(build({ query: "dancer missing" }).rows).toEqual([]);
});

test("favourites and search compose; closing a group keeps its count and the status total", () => {
  expect(build({ favouritesOnly: true }).rows.map(row => row.label)).toEqual(["Dancer", "Auróra", "Άνοιξη", "Χωρίς κατηγορία", "Solo"]);
  const { rows, matched } = build({ favouritesOnly: true, query: "Dancer", isOpen: () => false });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ kind: "group", label: "Dancer", count: 1, open: false });
  expect(matched).toBe(1);
});

test("arrows enter from search, travel by visible row key and stop at either end", () => {
  const { rows } = build();
  const selected = presetRowKey("Άνοιξη.milk");
  expect(nextPresetFocus(rows, null, 1)).toBe(0);
  expect(nextPresetFocus(rows, null, -1)).toBe(rows.length - 1);
  expect(nextPresetFocus(rows, selected, 1)).toBe(5);
  expect(nextPresetFocus(rows, selected, -1)).toBe(3);
  expect(nextPresetFocus(rows, rows[0].key, -1)).toBe(0);
  expect(nextPresetFocus(rows, rows[8].key, 1)).toBe(8);
  expect(nextPresetFocus([], null, 1)).toBeNull();
  expect(presetFocusRemoved(rows, selected)).toBe(false);
  expect(presetFocusRemoved(build({ query: "Rhythm" }).rows, selected)).toBe(true);
  expect(presetFocusRemoved(build({ isOpen: () => false }).rows, selected)).toBe(true);
  expect(presetFocusRemoved([], null)).toBe(false);
});

test("printable keys go to search; Space, Enter, shortcuts and composition remain with their controls", () => {
  const key = (key: string, over = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, ...over });
  for (const letter of ["b", "Ά", "7", "?"]) expect(printablePresetKey(key(letter))).toBe(true);
  for (const ch of [" ", "Enter", "ArrowDown", "Dead"]) expect(printablePresetKey(key(ch))).toBe(false);
  expect(printablePresetKey(key("b", { ctrlKey: true }))).toBe(false);
  expect(printablePresetKey(key("b", { isComposing: true }))).toBe(false);
});

test("a repeat catalog read can reorder names; added names and category-only edits are changes", () => {
  const withNames = (names: string[]): MilkdropCatalog => ({ names, categories });
  expect(samePresetCatalog(null, catalog)).toBe(false);
  expect(samePresetCatalog(catalog, withNames([...names].reverse()))).toBe(true);
  expect(samePresetCatalog(catalog, withNames([...names, "New.milk"]))).toBe(false);
  expect(samePresetCatalog(catalog, { names, categories: new Map(categories).set("Beat.milk", "Drums") })).toBe(false);
});
