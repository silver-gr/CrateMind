import { afterEach, describe, expect, test } from "bun:test";
import { api } from "../src/lib/api";
import { setPref } from "../src/lib/prefs";

// The Markdown set report names roles and energy bands only in the DJ profile (backend api/export.py): a therapy
// library says so on that request alone, and a DJ library's requests are as they were.
describe("an export names a therapy library only on the set report", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    setPref("libraryProfile", "dj");
  });

  const capture = () => {
    const bodies: unknown[] = [];
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      bodies.push(init?.body ? JSON.parse(String(init.body)) : null);
      return new Response(JSON.stringify({ path: "/x" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    return bodies;
  };
  const all = async () => {
    for (const fmt of ["markdown", "csv", "m3u", "json-backup"] as const) {
      await api.exportArtifact(fmt, { set_id: 3, overwrite: true });
    }
  };

  test("a DJ library sends no profile", async () => {
    const bodies = capture();
    await all();
    expect(bodies).toEqual(Array(4).fill({ set_id: 3, overwrite: true }));
  });

  test("a therapy library says so on the set report only", async () => {
    setPref("libraryProfile", "therapy");
    const bodies = capture();
    await all();
    expect(bodies[0]).toEqual({ set_id: 3, overwrite: true, profile: "therapy" });
    expect(bodies.slice(1)).toEqual(Array(3).fill({ set_id: 3, overwrite: true }));
  });
});
