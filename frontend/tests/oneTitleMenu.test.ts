// What the column titles of «Μία οθόνη» write into the address (src/one/list/titleMenu.ts, filters.ts): today's own search text, so that
// «Αρχεία» reads the same filter, and nothing of what he wrote himself is lost.
import { beforeEach, expect, test } from "bun:test";
import type { MenuEntry } from "../src/lib/menus/entries";
import { resetPrefs } from "../src/lib/prefs";
import { bandsFromQuery, keyMarks } from "../src/lib/tasteFilters";
import type { Track } from "../src/lib/types";
import { readListAddress, type ListAddress } from "../src/one/address";
import type { ColumnKey } from "../src/one/layout";
import { isFiltered, splitSearch, withoutFilter } from "../src/one/list/filters";
import { sortedBy, sortTitle, titleMenu, toggleFit } from "../src/one/list/titleMenu";
import { currentStep, openStep, resetStepsForTests } from "../src/one/steps";

const deck = (bpm: number, key_text: string | null, melody: number | null = null) => ({ deck: "A" as const, track: { id: 1, bpm, key_text, melody } as unknown as Track });
const here = (): ListAddress => { const [path, search = ""] = currentStep().split("?"); return readListAddress(path, search)!; };
const all = (entries: MenuEntry[]): MenuEntry[] => entries.flatMap(entry => (entry.type === "sub" ? [entry, ...all(entry.entries)] : [entry]));
const entry = (key: ColumnKey, label: string, decks = [deck(140, "8A")]) => {
  const found = all(titleMenu(key, here(), decks)).find(one => "label" in one && one.label === label);
  if (!found) throw new Error(`«${key}» has no «${label}»: ${labels(key, decks).join(", ")}`);
  return found as Extract<MenuEntry, { type: "check" }>;
};
const labels = (key: ColumnKey, decks = [deck(140, "8A")]) => titleMenu(key, here(), decks).map(one => ("label" in one ? one.label : one.type));
const stand = (q: string) => openStep(`/library?q=${encodeURIComponent(q)}`);

beforeEach(() => { resetPrefs(); resetStepsForTests(); openStep("/library"); });

test("each choice writes today's token beside what stands, shows that it filters, and takes it back", () => {
  for (const [key, label, token] of [
    ["e", "Ώθηση", "energy:7-8"], ["d", "Βαθύ σκοτάδι", "darkness:9-10"], ["m", "Υφή", "melody:0-3"], ["status", "BANGER", "status:weapon"], ["role", "Γέφυρα", "role:bridge"],
    ["sub", "Forest", "substyle:forest"], ["bpm", "Γύρω από το A", "bpm:131-149"], ["key", "Όσα ταιριάζουν με το A", "key:8A,9A,7A,8B"], ["key", "5B", "key:5B"],
  ] as [ColumnKey, string, string][]) {
    stand("kova");
    expect([isFiltered(here().q, key), labels(key).includes("Χωρίς φίλτρο")]).toEqual([false, false]);
    entry(key, label).onSelect();
    expect([here().q, isFiltered(here().q, key), entry(key, label).checked]).toEqual([`kova ${token}`, true, true]);
    entry(key, label).onSelect();
    expect([here().q, entry(key, label).checked]).toEqual(["kova", false]);
    entry(key, label).onSelect(); entry(key, "Χωρίς φίλτρο").onSelect();
    expect(here().q).toBe("kova");
  }
});

test("a second choice joins the first; the key of a deck leaves the BPM alone", () => {
  entry("e", "Ροή").onSelect(); entry("e", "Αιχμή").onSelect(); entry("status", "Δοκιμή").onSelect(); entry("status", "Εγκεκριμένο").onSelect();
  expect([here().q, bandsFromQuery(here().q, "energy")]).toEqual(["energy:5-6 OR energy:9-10 status:testing,approved", [3, 5]]);
  stand("bpm:100-110");
  entry("key", "Όσα ταιριάζουν με το A").onSelect(); entry("key", "3A").onSelect();
  expect([here().q.startsWith("bpm:100-110 "), keyMarks(here().q)]).toEqual([true, { "3A": "in", "7A": "in", "8A": "in", "8B": "in", "9A": "in" }]);
  // A track of texture mixes by its key or with another of texture: one term, which comes and goes whole.
  const soft = [deck(140, "8A", 2)];
  stand("kova"); entry("key", "Όσα ταιριάζουν με το A", soft).onSelect();
  expect(here().q).toContain(" OR melody:0-3");
  entry("key", "Όσα ταιριάζουν με το A", soft).onSelect();
  expect(here().q).toBe("kova");
  // A deck without a key, or no deck at all, offers nothing.
  expect([labels("key", [deck(140, null)]), labels("bpm", [])]).toEqual([["Αύξουσα", "Φθίνουσα", "separator", "Key"], ["Αύξουσα", "Φθίνουσα"]]);
});

test("order: both ways, none, ⇧ and a press; a `sort:` he brought along gives way", () => {
  entry("bpm", "Φθίνουσα").onSelect();
  expect([currentStep(), sortedBy("bpm", here()), sortedBy("key", here()), labels("bpm").slice(0, 3)]).toEqual(["/library?sort=-bpm", -1, undefined, ["Αύξουσα", "Φθίνουσα", "Χωρίς σειρά"]]);
  entry("bpm", "Χωρίς σειρά").onSelect();
  expect(currentStep()).toBe("/library");
  sortTitle("played", here()); expect(currentStep()).toBe("/library?sort=last");
  sortTitle("played", here()); expect(currentStep()).toBe("/library?sort=-last");
  sortTitle("dur", here()); expect(currentStep()).toBe("/library?sort=duration");
  openStep("/library?q=plays%3A3%2B+sort%3A-plays&sort=bpm");
  expect(sortedBy("bpm", here())).toBeUndefined();
  sortTitle("bpm", here());
  expect([here().q, here().order]).toEqual(["plays:3+", { key: "bpm", dir: "asc" }]);
});

test("«Μετά» is best first or off, and gives back the order it took the place of", () => {
  openStep("/library?sort=-bpm");
  entry("fit", "Σειρά: τι μπαίνει μετά").onSelect();
  expect(here().order).toEqual({ key: "fit", dir: "desc" });
  entry("fit", "Χωρίς σειρά").onSelect();
  expect(here().order).toEqual({ key: "bpm", dir: "desc" });
  openStep("/library"); toggleFit(here()); toggleFit(here());
  expect(here().order).toBeNull();
});

test("«Track» groups the list", () => {
  entry("track", "Κατάσταση").onSelect();
  expect([currentStep(), entry("track", "Κατάσταση").checked]).toEqual(["/library?group=status", true]);
  entry("track", "Καμία").onSelect();
  expect(currentStep()).toBe("/library");
});

test("the mark knows the words that stand for a filter, and taking one off leaves the rest as it was", () => {
  expect((["status", "played", "bpm", "e"] as const).map(key => isFiltered('approved never_played "bpm" energy', key))).toEqual([true, true, false, false]);
  expect(isFiltered('"approved"', "status")).toBe(false);
  expect(withoutFilter("energy:9+ OR role:peak kova", "e")).toBe("role:peak kova");
  expect(withoutFilter('"a b" -key:5A key:8A,9A bpm:140', "key")).toBe('"a b" bpm:140');
});

test("the field shows filters as chips in Greek and the words he looks for as words", () => {
  expect(splitSearch('night status:approved "a b" energy:5-6 OR energy:9-10 -kova approved')).toEqual({
    chips: [{ text: "status:approved", label: "Εγκεκριμένο" }, { text: "energy:5-6 OR energy:9-10", label: "Ενέργεια ροή ή ενέργεια αιχμή" }, { text: "-kova", label: 'Όχι "kova"' }, { text: "approved", label: "Εγκεκριμένα" }],
    words: 'night "a b"',
  });
  expect(splitSearch("kova OR melu")).toEqual({ chips: [], words: "kova OR melu" });
});
