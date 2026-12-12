import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { apiError } from "../src/lib/labels";
import { DECK_HISTORY_CAP, collectDeckTracks, recordDeckLoad, relativeTime, RECENT_PLAYS_QUERY, recentPlays, type DeckLoad } from "../src/lib/deckHistory";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import { dealColumns } from "../src/lib/masonry";
import type { Track } from "../src/lib/types";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("recordDeckLoad", () => {
  test("defaults to an empty list in the prefs blob", () => {
    expect(DEFAULT_PREFS.recentDeckLoads).toEqual([]);
  });

  test("newest first", () => {
    let list: DeckLoad[] = [];
    list = recordDeckLoad(list, 1, "A", 100);
    list = recordDeckLoad(list, 2, "B", 200);
    list = recordDeckLoad(list, 3, "A", 300);
    expect(list.map((e) => e.id)).toEqual([3, 2, 1]);
    expect(list[0]).toEqual({ id: 3, deck: "A", at: 300 });
  });

  test("keeps only the newest entry per track", () => {
    let list: DeckLoad[] = [];
    list = recordDeckLoad(list, 1, "A", 100);
    list = recordDeckLoad(list, 2, "A", 200);
    list = recordDeckLoad(list, 1, "B", 300);
    expect(list).toEqual([{ id: 1, deck: "B", at: 300 }, { id: 2, deck: "A", at: 200 }]);
  });

  test("caps the list at 20 and leaves the input untouched", () => {
    let list: DeckLoad[] = [];
    for (let i = 1; i <= 25; i++) list = recordDeckLoad(list, i, "A", i);
    expect(DECK_HISTORY_CAP).toBe(20);
    expect(list).toHaveLength(20);
    expect(list[0].id).toBe(25);
    expect(list[19].id).toBe(6);
    const before = [...list];
    recordDeckLoad(list, 99, "B", 99);
    expect(list).toEqual(before);
  });

  test("relative time in Greek", () => {
    const now = 10_000_000;
    expect(relativeTime(now - 20_000, now)).toBe("μόλις τώρα");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("πριν 5 λ.");
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe("πριν 3 ώ.");
    expect(relativeTime(now - 2 * 86_400_000, now)).toBe("πριν 2 ημ.");
  });
});

describe("collectDeckTracks", () => {
  const ok = (id: number): PromiseSettledResult<{ track: { id: number } }> => ({ status: "fulfilled", value: { track: { id } } });
  const fail = (reason: Error): PromiseSettledResult<{ track: { id: number } }> => ({ status: "rejected", reason });

  test("skips deleted tracks (404) without an error", () => {
    const { found, failed } = collectDeckTracks([ok(1), fail(apiError(404, "Δεν βρέθηκε")), ok(3)]);
    expect([...found.keys()]).toEqual([1, 3]);
    expect(failed).toBe(false);
  });

  test("any other failure is an error, not «nothing loaded yet»", () => {
    expect(collectDeckTracks([fail(apiError(500, "Σφάλμα της υπηρεσίας"))]).failed).toBe(true);
    expect(collectDeckTracks([ok(1), fail(new Error("Failed to fetch"))]).failed).toBe(true);
  });
});

describe("recent plays", () => {
  const track = (id: number, last_played_at: string | null): Track =>
    ({ id, absolute_path: `/t${id}.wav`, file_name: `t${id}.wav`, last_played_at } as Track);

  test("recent plays: newest first, never-played dropped, top 8", () => {
    const rows = [
      track(1, "2026-10-01T10:00:00"),
      track(2, null),
      track(3, "2026-11-02T22:15:00"),
      track(4, "2026-10-20T09:00:00"),
      ...Array.from({ length: 8 }, (_, i) => track(10 + i, `2026-09-0${i + 1}T00:00:00`)),
    ];
    const out = recentPlays(rows);
    expect(out).toHaveLength(8);
    expect(out.slice(0, 3).map((t) => t.id)).toEqual([3, 4, 1]);
    expect(out.some((t) => t.id === 2)).toBe(false);
    expect(rows[0].id).toBe(1); // input untouched
  });

  test("the recent-play query is a real search field, not free text", () => {
    expect(RECENT_PLAYS_QUERY).toBe("played_recently:30");
  });
});

describe("masonry", () => {
  test("deals items left to right into column stacks", () => {
    expect(dealColumns(["a", "b", "c"], 2)).toEqual([["a", "c"], ["b"]]);
    expect(dealColumns(["a", "b", "c"], 1)).toEqual([["a", "b", "c"]]);
    expect(source("pages/Artists.tsx")).toContain('import { dealColumns } from "../lib/masonry"');
  });
});

describe("deck history source contracts", () => {
  const player = source("lib/player.tsx");
  const panel = source("components/library/ContinuePanel.tsx");

  test("PlayerProvider's load records every committed deck load", () => {
    const load = player.slice(player.indexOf("const load = ("), player.indexOf("const playRouted"));
    expect(load).toMatch(/commit\(next\);\s*rememberDeckLoad\(track\.id, deck\);\s*afterLoad\(deck, track, opts\.placed\);\s*if \(deck === "B"[^\n]*moveDeckAToEngine\(\);[^\n]*\s*return true;/);
    // Moving a paused Deck A to the engine is not a new load: nothing is recorded for it.
    const move = player.slice(player.indexOf("const moveDeckAToEngine"), player.indexOf("const load = ("));
    expect(move).toContain("commit(next);");
    expect(move).not.toContain("rememberDeckLoad");
  });

  test("MiniPlayer does not record loads itself", () => {
    const mini = source("components/MiniPlayer.tsx");
    expect(mini).not.toContain("rememberDeckLoad");
    expect(mini).not.toContain("recentDeckLoads");
  });

  test("«Συνέχεια» shows deck loads and logged plays", () => {
    expect(panel).toContain("Φορτώθηκαν πρόσφατα");
    expect(panel).toContain("Σημειωμένα ως παιγμένα · 30 ημέρες");
    expect(panel).toContain('usePref("recentDeckLoads")');
    expect(panel).toMatch(/api\.getTrack\(/);
    expect(panel).toContain("relativeTime(");
  });

  test("«Συνέχεια» rows colour tempo and key like the Library", () => {
    const row = panel.slice(panel.indexOf("function ContinueRow"));
    expect(row).toContain("const bpm = effectiveBpm(t);");
    expect(row).toContain("bpmColor(bpm)");
    expect(row).toContain("keyColor(");
    expect(row).toContain("<KeyLabel track={t} format={keyFormat} />");
    expect(row).toMatch(/\} BPM`/);
    expect(row).toContain('aria-label="Φόρτωση στο Deck A"');
    expect(row).toContain('aria-label="Φόρτωση στο Deck B"');
    expect(panel.match(/<ContinueRow\b/g)?.length).toBe(2);
  });

  test("the deck/time meta stands whole and the artist truncates, never spilling into BPM (the owner, 2026-12-12)", () => {
    const row = panel.slice(panel.indexOf("function ContinueRow"));
    expect(row).toContain('"min-w-0 flex-1 overflow-hidden"');
    expect(row).toContain('"min-w-0 truncate"');
    expect(row).toContain('"shrink-0 whitespace-nowrap text-cm-faint"');
    // The two lists stand side by side once the drawer is wide enough.
    expect(panel).toContain('"grid min-w-0 items-start gap-3 @min-[720px]/continue:grid-cols-2"');
    expect(panel).toContain("export const CONTINUE_DRAWER_WIDTH = 960;");
  });

  test("«Συνέχεια» patches BPM fixes, refetches after analysis and shows a load error", () => {
    expect(panel).toContain("window.addEventListener(BPM_UPDATED, onBpmUpdated)");
    expect(panel).toContain("window.addEventListener(ANALYSIS_FINISHED, onAnalysisFinished)");
    expect(panel).toContain("[deckLoadIds, analysisTick]");
    expect(panel).toContain("Δεν ήταν δυνατή η φόρτωση των πρόσφατων φορτώσεων.");
  });

  test("prefs drop the per-tab cache when another tab writes the blob", () => {
    const prefs = source("lib/prefs.ts");
    expect(prefs).toMatch(/addEventListener\("storage"[\s\S]*?cache = null;/);
  });
});

test("the recent-plays copy names the 30-day window of logged plays", () => {
  const panel = source("components/library/ContinuePanel.tsx");
  expect(panel).not.toContain("Δεν έχεις παίξει κάτι ακόμη");
  expect(panel).toContain("Κανένα καταγεγραμμένο play τις τελευταίες 30 ημέρες.");
});
