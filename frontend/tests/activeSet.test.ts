import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolveActiveSet } from "../src/lib/activeSet";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const sets = [{ id: 3, title: "Τρίτο" }, { id: 9, title: "Ένατο" }, { id: 5, title: "Πέμπτο" }];

describe("one active set: the set open last in «Χτίσιμο set», else the newest", () => {
  test("the stored set while it exists, else the highest id, else none", () => {
    expect(resolveActiveSet(sets, 5)?.id).toBe(5);
    expect(resolveActiveSet(sets, 42)?.id).toBe(9);
    expect(resolveActiveSet(sets, null)?.id).toBe(9);
    expect(resolveActiveSet([], 5)).toBeNull();
    expect(resolveActiveSet([], null)).toBeNull();
  });

  test("the module exposes the active set helpers and placeholder and keeps no state", () => {
    const source = read("lib/activeSet.ts");
    expect([...source.matchAll(/^export (?:async )?function (\w+)/gm)].map(m => m[1])).toEqual(["setsPlaceholder", "resolveActiveSet", "readActiveSet"]);
    expect(source).not.toMatch(/^let /m);
    expect(source).not.toContain("getActiveSet");
    expect(source).not.toContain("setActiveSet");
  });

  test("a deleted set stops being the active one: its id may be given to a later set", () => {
    const actions = read("lib/setActions.ts");
    const remove = actions.slice(actions.indexOf("export async function deleteSetAndCleanUp"));
    expect(remove).toContain('if (getPref("setsLastId") === id) setPref("setsLastId", null);');
  });

  test("the palette reads the set fresh, and the Library keeps no active set of its own", () => {
    const palette = read("components/CommandPalette.tsx");
    expect(palette).toContain("readActiveSet(");
    expect(palette).not.toContain("getActiveSet(");
    const library = read("pages/Library.tsx");
    expect(library).not.toMatch(/useState<number \| null>\(null\)/);
    expect(library).not.toContain("setActiveSet(");
    expect(library).not.toContain("setActiveSetId");
    // applySets heals the stored ID. A pick writes it directly, while creating a set leaves it alone.
    const fromList = [...library.matchAll(/setPref\("setsLastId", next\)/g)];
    expect(fromList).toHaveLength(1);
    const apply = library.slice(library.indexOf("const applySets = useCallback"), library.indexOf("const refreshSets = useCallback"));
    expect(apply).toContain('if (next !== getPref("setsLastId")) setPref("setsLastId", next);');
    expect(library).toContain('const chooseActiveSet = useCallback((id: number) => setPref("setsLastId", id), []);');
    expect(library.match(/setPref\("setsLastId"/g)).toHaveLength(2);
  });
});
