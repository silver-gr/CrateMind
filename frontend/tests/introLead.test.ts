import { describe, expect, test } from "bun:test";
import { INTRO_LEADS_MAX, introFor, withIntro, withoutTracks, type IntroLeadEntry } from "../src/lib/transitions/introLead";

describe("per-track intro choices", () => {
  test("only a valid positive track id and a complete 16/32-bar tuple are read", () => {
    const stored = [null, {}, [1, "16"], [1, 8], [1, 16, 32], [0, 16], [-2, 32], [3.5, 16], [Infinity, 16], [1, 32], [2, 16]];
    expect(introFor(stored, 1)).toBe(32);
    expect(introFor(stored, 2)).toBe(16);
    expect(introFor(stored, 3)).toBeNull();
    for (const id of [0, -2, 3.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) expect(introFor(stored, id)).toBeNull();
    for (const list of [null, undefined, {}, "bad"]) expect(introFor(list, 1)).toBeNull();
  });

  test("writing sanitises, keeps the newest tuple per track and puts the changed track first", () => {
    const stored = [null, [3, 32], [1, 16], [3, 16], [2, 8], [0, 32], [4, 16]];
    expect(withIntro(stored, 1, 32)).toEqual([[1, 32], [3, 32], [4, 16]]);
    expect(withIntro(stored, 1, null)).toEqual([[3, 32], [4, 16]]);
    expect(withIntro(stored, -1, 16)).toEqual([[3, 32], [1, 16], [4, 16]]);
    expect(withIntro(null, 1, 16)).toEqual([[1, 16]]);
    expect(stored).toEqual([null, [3, 32], [1, 16], [3, 16], [2, 8], [0, 32], [4, 16]]);
  });

  test("the cap drops the oldest choices while an existing choice moves first", () => {
    const stored = Array.from({ length: INTRO_LEADS_MAX + 20 }, (_, i): IntroLeadEntry => [i + 1, 16]);
    const changed = withIntro(stored, INTRO_LEADS_MAX + 20, 32);
    expect(changed).toHaveLength(INTRO_LEADS_MAX);
    expect(changed[0]).toEqual([INTRO_LEADS_MAX + 20, 32]);
    expect(changed.at(-1)).toEqual([INTRO_LEADS_MAX - 1, 16]);
    expect(withIntro(stored, 1, null)).toHaveLength(INTRO_LEADS_MAX);
    expect(stored).toHaveLength(INTRO_LEADS_MAX + 20);
  });

  test("forgetting removes only the named tracks and preserves identity when nothing changes", () => {
    const stored: IntroLeadEntry[] = [[1, 16], [2, 32], [3, 16]];
    expect(withoutTracks(stored, [])).toBe(stored);
    expect(withoutTracks(stored, [7])).toBe(stored);
    expect(withoutTracks(stored, [1, 3])).toEqual([[2, 32]]);
    expect(withoutTracks(stored, [1, 2, 3])).toEqual([]);
    expect(stored).toEqual([[1, 16], [2, 32], [3, 16]]);
  });
});
