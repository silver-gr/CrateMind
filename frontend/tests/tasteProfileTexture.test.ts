import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { api } from "../src/lib/api";
import { setPref } from "../src/lib/prefs";
import { texturePair } from "../src/lib/tasteProfile";

// The same file backend/tests/test_taste_profile_texture.py feeds its side.
const VECTORS_PATH = fileURLToPath(new URL("../../backend/tests/melody_texture_vectors.json", import.meta.url));
if (!existsSync(VECTORS_PATH)) {
  throw new Error(`UNKNOWN: the shared vectors file is missing (${VECTORS_PATH}); the twin cannot be compared`);
}
const PAIRS = JSON.parse(readFileSync(VECTORS_PATH, "utf8")).pairs as [number | null, number | null, boolean][];

describe("texturePair, against the backend's vectors", () => {
  test("the vectors cover unrated sides, both answers and the band edge", () => {
    expect(PAIRS.length).toBeGreaterThanOrEqual(12);
    expect(new Set(PAIRS.map(([, , expected]) => expected))).toEqual(new Set([true, false]));
    expect(PAIRS.some(([a]) => a === null) && PAIRS.some(([, b]) => b === null)).toBe(true);
  });

  test("two melodies are a «υφή» pair only when both are rated «υφή»", () => {
    for (const [a, b, expected] of PAIRS) {
      expect([a, b, texturePair(a, b)]).toEqual([a, b, expected]);
      expect([b, a, texturePair(b, a)]).toEqual([b, a, expected]);
    }
    expect(texturePair(undefined, 2)).toBe(false);
  });
});

describe("the requests that reach a rating reader name a therapy library", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    setPref("libraryProfile", "dj");
  });

  const capture = () => {
    const calls: { url: string; body: unknown }[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify({ transitions: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    return calls;
  };
  const transition = { preset: "auto", bars: 8, volume_curve: "overlap", eq_curve: "three_band", filter_curve: "none",
    loop_beats: null, out_anchor_s: null, in_anchor_s: null, tempo_match: true, from_track_id: 1, to_track_id: 2 } as never;

  test("a DJ library's requests are what they were: no profile in the body or the address", async () => {
    setPref("libraryProfile", "dj");
    const calls = capture();
    await api.recommendNext(7, { after_track_id: 1, limit: 12 });
    await api.recommend({ after_track_id: 1, before_track_id: 2, limit: 12 });
    await api.getSetTransitions(7);
    await api.saveSetTransition(7, transition);
    expect(calls.map(call => call.url)).toEqual([
      "/api/sets/7/recommend-next", "/api/recommend", "/api/sets/7/transitions", "/api/sets/7/transitions",
    ]);
    expect(calls[0].body).toEqual({ after_track_id: 1, limit: 12 });
    expect(calls[1].body).toEqual({ after_track_id: 1, before_track_id: 2, limit: 12 });
    expect(calls[3].body).not.toHaveProperty("profile");
  });

  test("a therapy library says so on all four", async () => {
    setPref("libraryProfile", "therapy");
    const calls = capture();
    await api.recommendNext(7, { after_track_id: 1, limit: 12 });
    await api.recommend({ after_track_id: 1, limit: 12 });
    await api.getSetTransitions(7);
    await api.saveSetTransition(7, transition);
    expect(calls[0].body).toEqual({ after_track_id: 1, limit: 12, profile: "therapy" });
    expect(calls[1].body).toEqual({ after_track_id: 1, limit: 12, profile: "therapy" });
    expect(calls.slice(2).map(call => call.url)).toEqual(["/api/sets/7/transitions?profile=therapy", "/api/sets/7/transitions?profile=therapy"]);
    expect(calls[3].body).not.toHaveProperty("profile");
  });
});
