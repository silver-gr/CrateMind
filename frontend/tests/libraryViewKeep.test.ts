// Library views stay alive between visits (the owner, 2026-12-12: every view loaded again each time it was opened).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { NO_VIEWS, VIEW_KEEP_MS, VIEW_STALE_EVENTS, keepViews, viewStale, type ViewFacts } from "../src/lib/libraryViewKeep";

const rows: unknown[] = [];
const at = (time: number, revision = 0, list: unknown = rows): ViewFacts => ({ revision, rows: list, time });

describe("keepViews", () => {
  test("a first visit mounts the view; the same view again is the same state", () => {
    const first = keepViews(NO_VIEWS, "energy", at(0));
    expect(first).toEqual({ shown: "energy", kept: [{ id: "energy", key: 0, revision: 0, rows, leftAt: null }] });
    expect(keepViews(first, "energy", at(5, 3, []))).toBe(first);
    expect(keepViews(NO_VIEWS, null, at(0))).toBe(NO_VIEWS);
  });

  test("leaving keeps the view mounted, and a return with nothing changed shows it as it was", () => {
    let state = keepViews(NO_VIEWS, "energy", at(0));
    state = keepViews(state, null, at(1_000));
    expect(state.kept).toEqual([{ id: "energy", key: 0, revision: 0, rows, leftAt: 1_000 }]);
    state = keepViews(state, "key", at(2_000));
    state = keepViews(state, "energy", at(3_000));
    expect(state.shown).toBe("energy");
    expect(state.kept.map(view => [view.id, view.key, view.leftAt])).toEqual([["energy", 0, null], ["key", 0, 2_000 + 1_000]]);
  });

  test("an announcement, other rows or a long absence starts the view again under a new key", () => {
    const left = keepViews(keepViews(NO_VIEWS, "stats", at(0)), null, at(10));
    const key = (now: ViewFacts) => keepViews(left, "stats", now).kept[0].key;
    expect(key(at(20))).toBe(0);
    expect(key(at(20, 1))).toBe(1);                       // something was announced since it started
    expect(key(at(20, 0, [])).valueOf()).toBe(1);          // the Library's rows are another array
    expect(key(at(10 + VIEW_KEEP_MS))).toBe(0);
    expect(key(at(11 + VIEW_KEEP_MS))).toBe(1);
    // An announcement heard while the view was on screen counts too: it never handled it.
    const seen = keepViews(keepViews(NO_VIEWS, "stats", at(0, 4)), null, at(10, 5));
    expect(keepViews(seen, "stats", at(20, 5)).kept[0]).toEqual({ id: "stats", key: 1, revision: 5, rows, leftAt: null });
  });

  test("rows that changed while the view was on screen are the ones it is compared with", () => {
    const other: unknown[] = [];
    const left = keepViews(keepViews(NO_VIEWS, "key", at(0)), null, at(10, 0, other));
    expect(left.kept[0].rows).toBe(other);
    expect(keepViews(left, "key", at(20, 0, other)).kept[0].key).toBe(0);
    expect(viewStale(left.kept[0], at(20, 0, rows))).toBe(true);
  });
});

test("every announcement the kept views follow is one the app really makes", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  expect(new Set(VIEW_STALE_EVENTS).size).toBe(VIEW_STALE_EVENTS.length);
  for (const name of VIEW_STALE_EVENTS) expect(name).toMatch(/^cratemind:[a-z-]+$/);
  expect(read("../src/lib/setPads.ts")).toContain('"cratemind:pair-note"');
  // No view listens to the window's keys or runs a timer of its own, so one out of sight does nothing.
  for (const page of ["EnergyMaps", "KeyHarmony", "CollectionGaps", "TagCloud", "SoundFamilies", "DjStats", "Names", "Duplicates", "ReplaceList"]) {
    const source = read(`../src/pages/${page}.tsx`);
    expect(source).not.toMatch(/addEventListener\("key/);
    expect(source).not.toContain("setInterval(");
  }
});
