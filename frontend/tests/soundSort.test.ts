// «Ταξινόμηση κατά ήχο»: the list's order from the server's ids, its head note, why a seed cannot order the list, the
// «Track» column's menu sub, and the Library's wiring (read from the sources).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { SOUND_SORT_FAILED, sortBySound, soundOrderNote, unsortableText, type SimilarOrder } from "../src/lib/soundSort";
import { columnMenuEntries, type ColumnMenuContext } from "../src/lib/menus/columnMenu";
import type { MenuEntry } from "../src/lib/menus/entries";
import { readTablePreferences } from "../src/lib/tablePreferences";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("sortBySound", () => {
  test("the seed first, the ranked rows in the server's order, the rest after in their order", () => {
    const rows = [1, 2, 3, 4, 5, 6].map(id => ({ id }));
    const before = rows.map(r => r.id);
    const out = sortBySound(rows, 4, [5, 9, 2, 1]);
    expect(out.map(r => r.id)).toEqual([4, 5, 2, 1, 3, 6]);   // 9 is no row: ignored
    expect(out).not.toBe(rows);
    expect(rows.map(r => r.id)).toEqual(before);
    expect(sortBySound(rows, 99, []).map(r => r.id)).toEqual(before);
  });
});

test("the head note, both forms", () => {
  expect(soundOrderNote({ label: "Τίτλος", deck: null })).toBe("σειρά: παρόμοιος ήχος με «Τίτλος»");
  expect(soundOrderNote({ label: "Τίτλος", deck: "A" })).toBe("σειρά: παρόμοιος ήχος με το Deck A · «Τίτλος»");
  expect(SOUND_SORT_FAILED).toBe("Δεν ήταν δυνατή η ταξινόμηση κατά ήχο");
});

describe("unsortableText", () => {
  const answer = (o: Partial<SimilarOrder>): SimilarOrder => ({ track_id: 1, measured: false, library_measured: 40, ids: [], ...o });
  test("null when measured", () => { expect(unsortableText(answer({ measured: true, ids: [2] }))).toBeNull(); });
  test("an unmeasurable track never sends the DJ to run the analysis", () => {
    const why = unsortableText(answer({ unmeasurable: true }))!;
    expect(why.title).toBe("Ο ήχος αυτού του κομματιού δεν μετριέται");
    expect(why.body).not.toContain("μόνο νέα");
  });
  test("a missing file", () => {
    expect(unsortableText(answer({ missing: true }))!.title).toBe("Το αρχείο αυτού του κομματιού λείπει");
  });
  test("not measured yet names «BPM + Key · μόνο νέα»", () => {
    expect(unsortableText(answer({}))!.body).toContain("BPM + Key · μόνο νέα");
    expect(unsortableText(answer({ library_measured: 1 }))!.body).toContain("BPM + Key · μόνο νέα");
  });
});

describe("the «Track» column's menu", () => {
  const visibility = readTablePreferences(null, null, "dj").visibility;
  const base = (o: Partial<ColumnMenuContext> = {}): ColumnMenuContext => ({
    sort: null, setSort: () => {}, visibility, setVisible: () => {}, resetWidth: () => {}, resetWidths: () => {}, ...o,
  });
  const playing = { checked: true, disabled: false, onSelect: () => {} };
  const selected = { checked: false, disabled: true, reason: "διάλεξε πρώτα ένα track", onSelect: () => {} };
  const sub = (entries: MenuEntry[]) => entries.find(e => e.type === "sub" && e.label === "Ταξινόμηση κατά ήχο") as Extract<MenuEntry, { type: "sub" }> | undefined;

  test("the sub with both choices, «Κανονική σειρά» only with clear", () => {
    const withClear = sub(columnMenuEntries("track", base({ sound: { playing, selected, clear: () => {} } })))!;
    expect(withClear.entries.map(e => ("label" in e ? e.label : e.type))).toEqual([
      "Παρόμοιος ήχος με το deck που παίζει", "Παρόμοιος ήχος με το επιλεγμένο track", "separator", "Κανονική σειρά",
    ]);
    const [p, s] = withClear.entries as Array<Extract<MenuEntry, { type: "check" }>>;
    expect([p.checked, p.disabled]).toEqual([true, false]);
    expect([s.checked, s.disabled, s.reason]).toEqual([false, true, "διάλεξε πρώτα ένα track"]);
    const without = sub(columnMenuEntries("track", base({ sound: { playing, selected } })))!;
    expect(without.entries.map(e => e.type)).toEqual(["check", "check"]);
  });

  test("only on «Track», only with ctx.sound, and also while a sort: token rules", () => {
    expect(sub(columnMenuEntries("bpm", base({ sound: { playing, selected } })))).toBeUndefined();
    expect(sub(columnMenuEntries("track", base()))).toBeUndefined();
    expect(sub(columnMenuEntries("track", base({ setSort: undefined, sound: { playing, selected } })))).toBeDefined();
  });
});

test("the Library's wiring, the hook's listeners and the route", () => {
  const library = read("../src/pages/Library.tsx");
  expect(library).toContain("sortKey={serverSorted || soundOrder ? undefined : sort?.key}");
  expect(library).toContain("sort: soundOrder ? null : sort");
  const toggle = library.slice(library.indexOf("function toggleSort("), library.indexOf("function applySort("));
  expect(toggle).toContain("soundSort.clear()");
  const hook = read("../src/lib/useSoundSort.ts");
  for (const part of ["subscribeDeckPlayState", "ANALYSIS_FINISHED", "TRACKS_REMOVED"]) expect(hook).toContain(part);
  const route = read("../../backend/app/api/tracks.py");
  const at = route.indexOf('@router.get("/{track_id}/similar-order")');
  expect(at).toBeGreaterThan(-1);
  expect(route.indexOf('"ids": ids or []', at)).toBeGreaterThan(at);
});
