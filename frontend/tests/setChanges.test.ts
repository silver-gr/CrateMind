import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("api.ts announces SET_CHANGED after exactly the three row writes", () => {
  const api = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
  const calls = [...api.matchAll(/announceSetChanged\(setId\)/g)];
  expect(calls).toHaveLength(3);
  for (const name of ["addSetTrack", "reorderSet", "removeSetTrack"]) {
    const start = api.indexOf(`  ${name}: (`);
    expect(start).toBeGreaterThan(-1);
    const rest = api.slice(start + 1);
    const next = rest.search(/\n  (\/\/|\/\*\*|\w+: )/);
    const body = rest.slice(0, next);
    expect(body).toContain("announceSetChanged(setId)");
  }
});

test("the event says which set changed, and does nothing without a window", async () => {
  const { SET_CHANGED, announceSetChanged } = await import("../src/lib/setChanges");
  expect(SET_CHANGED).toBe("cratemind:set-changed");
  const original = globalThis.window;
  // @ts-expect-error: no window, as in a worker or a server render
  delete globalThis.window;
  expect(() => announceSetChanged(4)).not.toThrow();
  globalThis.window = original;
});

test("set catalog writes announce separately from the three row writes", () => {
  const api = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
  expect([...api.matchAll(/\.then\(announceSetCatalogChanged\)/g)]).toHaveLength(6);
  for (const name of ["createSet", "deleteSet", "renameSet", "saveOrderAsNewSet", "createSetFromPlan", "historySaveSet"]) {
    const body = api.split(`  ${name}: (`)[1]?.split(/\n  (?:\/\/|\/\*\*|\w+: )/)[0];
    expect(body, name).toContain(".then(announceSetCatalogChanged)");
  }
});
