import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { readEnergyMap, retainEnergyMap } from "../src/lib/energyMapCounts";
import { loadCapped } from "../src/lib/libraryLimit";
import { readWithTimeout, verifiedCount, verifiedList } from "../src/lib/readWithTimeout";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("the energy map only gives empty guidance for a verified zero", () => {
  const page = source("pages/EnergyMaps.tsx");
  expect(page).not.toContain(".catch(() => 0)");
  expect(page).toContain("!failed && total === 0");
});

test("duplicates distinguish failure from an empty list and wait for an explicit outcome", () => {
  const page = source("pages/Duplicates.tsx");
  expect(page).not.toContain("setGroups(g => g ?? [])");
  expect(page).toContain('result.status === "done"');
  expect(page).toContain("Ο έλεγχος διπλοτύπων συνεχίζεται.");
});

test("sets gate empty guidance on the set list read", () => {
  const page = source("pages/SetBuilder.tsx");
  expect(page).toContain('setsState === "failed"');
  expect(page).toContain('setsState === "loading"');
  expect(page).toContain("Τα sets δεν φορτώθηκαν.");
});

test("the Library gives its table permission to show a verified empty result", () => {
  expect(source("pages/Library.tsx")).toContain("showEmpty={");
  expect(source("components/TrackTable.tsx")).toContain("rowCount === 0 && showEmpty");
});

test("Sources keep the count and choose-list prompt behind successful reads", () => {
  const page = source("pages/Collections.tsx");
  expect(page).not.toContain("{ items: [], total: 0 }");
  expect(page).toMatch(/listFailed[\s\S]*?detailFailed[\s\S]*?Διάλεξε λίστα/);
});

test("energy counts distinguish verified zero from all requests failing", async () => {
  const zero = await readEnergyMap("dj", "", async () => ({ count: 0 }));
  const failed = await readEnergyMap("dj", "", async () => { throw new Error("offline"); });
  expect(zero.total.value).toBe(0);
  expect(zero.grid.value?.flat()).toEqual(Array(25).fill(0));
  expect(Object.values(failed).every(reading => reading.value === null)).toBe(true);
});

test("partial energy counts preserve independent results and label retained measurements until retry", async () => {
  const previous = await readEnergyMap("dj", "limit:20", async () => ({ count: 2 }));
  const partial = await readEnergyMap("dj", "limit:20", async (q, scope) => {
    expect(scope).toBe(q === "limit:20" ? "" : "limit:20");
    if (q === "energy:0-2") throw new Error("offline");
    if (q === "energy:0-2 darkness:0-2") return {} as { count: number };
    return { count: 3 };
  });
  expect(partial.energy.value).toBeNull();
  expect(partial.energyCoverage.value).toBeNull();
  expect(partial.grid.value).toBeNull();
  expect(partial.second.value).toEqual([3, 3, 3, 3, 3]);
  expect(partial.total.value).toBe(3);
  const retained = retainEnergyMap(previous, partial);
  expect(retained.energy).toEqual({ value: [2, 2, 2, 2, 2], stale: true });
  expect(retained.grid).toEqual({ value: previous.grid.value, stale: true });
  expect(retained.total).toEqual({ value: 3, stale: false });
  expect(retainEnergyMap(retained, previous)).toEqual(previous);
});

test("a successful empty list and a rejected or incomplete list have different outcomes", async () => {
  const count = async () => ({ count: 0 });
  expect(await loadCapped("", async () => [], count)).toEqual({ rows: [], total: 0 });
  await expect(loadCapped("", async () => { throw new Error("offline"); }, count)).rejects.toThrow("offline");
  expect(() => verifiedList(undefined as never)).toThrow();
  expect(() => verifiedCount({ count: null as never })).toThrow();
});

test("timeout and departure cancel the read and a local retry gets its own signal", async () => {
  const waitForAbort = (signal: AbortSignal) => new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  await expect(readWithTimeout(waitForAbort, undefined, 0)).rejects.toHaveProperty("name", "TimeoutError");
  const route = new AbortController();
  const pending = readWithTimeout(waitForAbort, route.signal);
  route.abort();
  await expect(pending).rejects.toHaveProperty("name", "AbortError");
  expect(await readWithTimeout(async signal => signal.aborted ? null : [])).toEqual([]);
});

test("a failed energy chart releases unfinished requests after the other charts settle", async () => {
  let abandoned = false;
  const result = await readWithTimeout(signal => readEnergyMap("dj", "", async q => {
    if (q === "energy:0-2") throw new Error("offline");
    if (q === "energy:3-4") return new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => {
        abandoned = true;
        reject(signal.reason);
      }, { once: true });
    });
    return { count: 6 };
  }));
  expect(result.energy.value).toBeNull();
  expect(result.total.value).toBe(6);
  expect(abandoned).toBe(true);
});
