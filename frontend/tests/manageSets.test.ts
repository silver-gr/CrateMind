import { describe, expect, test } from "bun:test";
import {
  DEFAULT_PICKER_SORT, deleteSetsMessage, deleteSetsOneByOne, deleteSetsSummary, emptySetIds, nextPickerSort, nextSetSort,
  selectSetRow, submitSetRename, visibleSets,
} from "../src/lib/manageSets";
import type { SetSummary } from "../src/lib/types";

const set = (id: number, title: string, track_count: number, created_at: string, over: Partial<SetSummary> = {}): SetSummary =>
  ({ id, title, track_count, duration_seconds: track_count * 400, created_at, date: null, ...over });

const SETS = [
  set(1, "Goa night", 12, "2026-10-01T20:00:00", { duration_seconds: 900 }),
  set(2, "draft 2", 0, "2026-11-20T10:00:00"),
  set(3, "Draft 10", 0, "2026-11-21T10:00:00"),
  set(4, "Ψυχεδέλεια", 3, "2026-09-01T10:00:00", { date: "2026-11-25" }),
];
const ids = (list: SetSummary[]) => list.map(s => s.id);

describe("visibleSets", () => {
  test("rests in Greek name order, with numbers in order and case ignored", () => {
    expect(ids(visibleSets(SETS, "", null))).toEqual([4, 2, 3, 1]);
  });

  test("sorts using each set's own date before its creation date, in either direction", () => {
    expect(ids(visibleSets(SETS, "", { key: "date", desc: true }))).toEqual([4, 3, 2, 1]);
    expect(ids(visibleSets(SETS, "", { key: "date", desc: false }))).toEqual([1, 2, 3, 4]);
  });

  test("orders by duration first, then track count, and keeps equal values deterministic", () => {
    const sameLength = set(5, "Short tracks", 20, "2026-12-01T12:00:00", { duration_seconds: 900 });
    const sets = [...SETS, sameLength];
    expect(ids(visibleSets(sets, "", { key: "duration", desc: true }))).toEqual([4, 5, 1, 3, 2]);
    expect(ids(visibleSets(sets, "", { key: "duration", desc: false }))).toEqual([3, 2, 1, 5, 4]);
  });

  test("a sort cycles descending, ascending and off, and another key starts descending", () => {
    const descending = nextSetSort(null, "duration");
    expect(descending).toEqual({ key: "duration", desc: true });
    const ascending = nextSetSort(descending, "duration");
    expect(ascending).toEqual({ key: "duration", desc: false });
    expect(nextSetSort(ascending, "duration")).toBeNull();
    expect(nextSetSort(ascending, "date")).toEqual({ key: "date", desc: true });
  });

  test("the picker starts newest first and only toggles between directions", () => {
    expect(DEFAULT_PICKER_SORT).toEqual({ key: "date", desc: true });
    expect(ids(visibleSets(SETS, "", DEFAULT_PICKER_SORT))).toEqual([4, 3, 2, 1]);
    const oldestFirst = nextPickerSort(DEFAULT_PICKER_SORT, "date");
    expect(ids(visibleSets(SETS, "", oldestFirst))).toEqual([1, 2, 3, 4]);
    expect(nextPickerSort(oldestFirst, "date")).toEqual(DEFAULT_PICKER_SORT);
    const longestFirst = nextPickerSort(oldestFirst, "duration");
    expect(ids(visibleSets(SETS, "", longestFirst))).toEqual([4, 1, 3, 2]);
    const shortestFirst = nextPickerSort(longestFirst, "duration");
    expect(ids(visibleSets(SETS, "", shortestFirst))).toEqual([3, 2, 1, 4]);
    expect(nextPickerSort(shortestFirst, "duration")).toEqual(longestFirst);
    expect(nextPickerSort(shortestFirst, "date")).toEqual(DEFAULT_PICKER_SORT);
  });

  test("filters by name, ignoring case", () => {
    expect(ids(visibleSets(SETS, " DRAFT ", null))).toEqual([2, 3]);
    expect(ids(visibleSets(SETS, "ψυχ", null))).toEqual([4]);
  });

  test("the empty ones are the sets with no tracks among those shown", () => {
    expect(emptySetIds(SETS)).toEqual([2, 3]);
    expect(emptySetIds(visibleSets(SETS, "10", null))).toEqual([3]);
  });
});

describe("set row selection", () => {
  const rows = [4, 2, 3, 1];
  const plain = { shift: false, toggle: false };
  const toggle = { shift: false, toggle: true };
  const range = { shift: true, toggle: false };

  test("plain activation clears bulk selection in the panel and selects just one set in the dialog", () => {
    expect(selectSetRow(rows, new Set([1, 4]), 1, 3, plain, 2, true)).toEqual({ selected: new Set(), anchor: 3, open: true });
    expect(selectSetRow(rows, new Set([1, 4]), 1, 3, plain, 2, false)).toEqual({ selected: new Set([3]), anchor: 3, open: false });
  });

  test("toggle adds and removes only the clicked row, including when deliberately toggling the active set", () => {
    const first = selectSetRow(rows, new Set(), null, 3, toggle, 2, true);
    expect(first).toEqual({ selected: new Set([3]), anchor: 3, open: false });
    const next = selectSetRow(rows, first.selected, first.anchor, 2, toggle, 2, true);
    expect(next).toEqual({ selected: new Set([3, 2]), anchor: 2, open: false });
    expect(selectSetRow(rows, next.selected, next.anchor, 3, toggle, 2, true).selected).toEqual(new Set([2]));
  });

  test("Shift replaces selection in visible order and uses the last click or a visible active set", () => {
    const first = selectSetRow(rows, new Set([4]), null, 1, range, 2, true);
    expect(first).toEqual({ selected: new Set([2, 3, 1]), anchor: 1, open: false });
    expect(selectSetRow(rows, first.selected, first.anchor, 3, range, 2, true).selected).toEqual(new Set([3, 1]));
    expect(selectSetRow(rows, new Set(), 10, 4, range, 2, false).selected).toEqual(new Set([4, 2]));
    expect(selectSetRow(rows, new Set(), null, 3, range, 10, false).selected).toEqual(new Set([3]));
  });
});

describe("inline set rename", () => {
  test("Enter and blur send the trimmed name and return the saved set", async () => {
    const calls: [number, string][] = [];
    const result = await submitSetRename(SETS[0], "  Νέο όνομα  ", async (id, title) => {
      calls.push([id, title]);
      return { id, title };
    });
    expect(calls).toEqual([[1, "Νέο όνομα"]]);
    expect(result).toEqual({ status: "renamed", set: { id: 1, title: "Νέο όνομα" } });
  });

  test("Escape, an empty draft and an unchanged name cancel without an API request", async () => {
    let calls = 0;
    const rename = async (id: number, title: string) => {
      calls += 1;
      return { id, title };
    };
    for (const draft of [null, "", "  ", "  Goa night  "]) {
      expect(await submitSetRename(SETS[0], draft, rename)).toEqual({ status: "cancelled" });
    }
    expect(calls).toBe(0);
  });

  test("a failed request returns the Greek error and the same draft can be submitted again", async () => {
    const draft = "Νέο όνομα";
    const failure = await submitSetRename(SETS[0], draft, async () => { throw new Error("Το set δεν βρέθηκε"); });
    expect(failure).toEqual({ status: "failed", message: "Το set δεν βρέθηκε" });
    expect(await submitSetRename(SETS[0], draft, async (id, title) => ({ id, title })))
      .toEqual({ status: "renamed", set: { id: 1, title: draft } });
  });
});

describe("bulk delete", () => {
  test("goes one set at a time, keeps going after a failure and says which failed", async () => {
    const calls: number[] = [];
    const result = await deleteSetsOneByOne([{ id: 1, title: "A" }, { id: 2, title: "B" }, { id: 3, title: "C" }], async id => {
      calls.push(id);
      if (id === 2) throw new Error("Το set δεν βρέθηκε"); // `req` gives the server's message without its status
    });
    expect(calls).toEqual([1, 2, 3]);
    expect(result.deleted.map(s => s.id)).toEqual([1, 3]);
    expect(result.failed).toEqual([{ id: 2, title: "B", message: "Το set δεν βρέθηκε" }]);
    expect(deleteSetsSummary(result)).toEqual({ ok: false, title: "Διαγράφηκαν 2 sets· 1 δεν διαγράφηκε", description: "«B»: Το set δεν βρέθηκε" });
  });

  test("messages say the tracks stay in the library", () => {
    expect(deleteSetsMessage(1)).toBe("Το set θα διαγραφεί μαζί με τις μεταβάσεις του. Τα κομμάτια μένουν στη συλλογή.");
    expect(deleteSetsMessage(3)).toBe("Τα 3 sets θα διαγραφούν μαζί με τις μεταβάσεις τους. Τα κομμάτια μένουν στη συλλογή.");
    expect(deleteSetsSummary({ deleted: [{ id: 1, title: "A" }], failed: [] })).toEqual({ ok: true, title: "Διαγράφηκε 1 set" });
  });
});
