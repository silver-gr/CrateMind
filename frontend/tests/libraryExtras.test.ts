import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  LIBRARY_SIDE_BY_SIDE_MIN, deckMatchTerms, hasSortToken, librarySideBySide, playedAt, playedDay, playedWhen, sessionPlayedIds, termsActive, toggleTerms,
  totalDurationLabel,
} from "../src/lib/libraryExtras";
import { parseQueryChips } from "../src/lib/queryChips";
import type { PlayHistoryEntry, Track } from "../src/lib/types";

const track = (fields: Partial<Track>): Track => ({ id: 1, absolute_path: "/a.mp3", file_name: "a.mp3", extension: "mp3", ...fields }) as Track;

describe("deck match terms", () => {
  test("tempo within about 6 % and the compatible Camelot keys", () => {
    expect(deckMatchTerms(track({ bpm: 143, key_text: "Am" }))).toEqual(["bpm:134-152", "key:8A,9A,7A,8B"]);
  });

  const tex = ["bpm:134-152", "key:8A,9A,7A,8B OR melody:0-3"];

  test("a «υφή» deck track asks for a compatible key or a «υφή» track, as one term, in the DJ profile only", () => {
    expect(deckMatchTerms(track({ bpm: 143, key_text: "Am", melody: 2 }))).toEqual(tex);
    expect(deckMatchTerms(track({ bpm: 143, key_text: "Am", melody: 0 }))).toEqual(tex);
    for (const melody of [5, 8, null]) {
      expect(deckMatchTerms(track({ bpm: 143, key_text: "Am", melody }))).toEqual(["bpm:134-152", "key:8A,9A,7A,8B"]);
    }
    expect(deckMatchTerms(track({ bpm: 143, key_text: "Am", melody: 2 }), false)).toEqual(["bpm:134-152", "key:8A,9A,7A,8B"]);
    // Without a key there is nothing to widen.
    expect(deckMatchTerms(track({ bpm: 143, melody: 2 }))).toEqual(["bpm:134-152"]);
  });

  test("the «υφή» term is added, found and removed as a whole run", () => {
    const on = toggleTerms("energy:8-9", tex);
    expect(on).toBe("energy:8-9 bpm:134-152 key:8A,9A,7A,8B OR melody:0-3");
    expect(termsActive(on, tex)).toBe(true);
    expect(toggleTerms(on, tex)).toBe("energy:8-9");
    // The run's tokens apart, or in another order, are not the chip.
    expect(termsActive("bpm:134-152 key:8A,9A,7A,8B melody:0-3", tex)).toBe(false);
    expect(termsActive("bpm:134-152 melody:0-3 OR key:8A,9A,7A,8B", tex)).toBe(false);
    // The plain chip is not lit by the «υφή» one's query, whose key belongs to the run; its click replaces the run.
    const plain = ["bpm:134-152", "key:8A,9A,7A,8B"];
    expect(termsActive(on, plain)).toBe(false);
    expect(toggleTerms(on, plain)).toBe("energy:8-9 bpm:134-152 key:8A,9A,7A,8B");
  });

  test("another deck's chip takes an earlier «υφή» run out as a whole", () => {
    expect(toggleTerms("bpm:134-152 key:8A,9A,7A,8B OR melody:0-3", ["bpm:140-155", "key:1A,2A,12A,1B"]))
      .toBe("bpm:140-155 key:1A,2A,12A,1B");
    expect(toggleTerms("role:peak bpm:134-152 key:8A,9A,7A,8B OR melody:0-3 energy:8", ["bpm:140-155", "key:1A,2A,12A,1B OR melody:0-3"]))
      .toBe("role:peak energy:8 bpm:140-155 key:1A,2A,12A,1B OR melody:0-3");
  });

  test("a melody:0-3 typed elsewhere is never touched", () => {
    const on = toggleTerms("melody:0-3 role:bridge", tex);
    expect(on).toBe("melody:0-3 role:bridge bpm:134-152 key:8A,9A,7A,8B OR melody:0-3");
    expect(toggleTerms(on, tex)).toBe("melody:0-3 role:bridge");
    expect(toggleTerms("melody:0-3 role:bridge key:1A", ["key:2A"])).toBe("melody:0-3 role:bridge key:2A");
  });

  test("a run between two other OR terms leaves one OR behind", () => {
    expect(toggleTerms("role:peak OR key:8A,9A,7A,8B OR melody:0-3 OR energy:9 bpm:134-152", tex)).toBe("role:peak OR energy:9");
  });

  test("the fallback key and the wheel wrap", () => {
    expect(deckMatchTerms(track({ key_djay: "12B" }))).toEqual(["key:12B,1B,11B,12A"]);
  });

  test("nothing to match on", () => {
    expect(deckMatchTerms(track({}))).toEqual([]);
  });

  test("a click adds the terms in place of a bpm or key filter, a second click removes them", () => {
    const terms = ["bpm:134-152", "key:8A,9A,7A,8B"];
    const added = toggleTerms("energy:8-9 bpm:120-125 -key:1A", terms);
    expect(added).toBe("energy:8-9 -key:1A bpm:134-152 key:8A,9A,7A,8B");
    expect(termsActive(added, terms)).toBe(true);
    expect(toggleTerms(added, terms)).toBe("energy:8-9 -key:1A");
    expect(termsActive("bpm:134-152", terms)).toBe(false);
  });

  test("a removed term inside an OR group takes its OR along", () => {
    const terms = ["bpm:134-152", "key:8A,9A,7A,8B"];
    expect(toggleTerms("role:peak OR bpm:140-150 energy:8", terms))
      .toBe("role:peak energy:8 bpm:134-152 key:8A,9A,7A,8B");
    expect(toggleTerms("bpm:140-150 OR role:peak energy:8", terms))
      .toBe("role:peak energy:8 bpm:134-152 key:8A,9A,7A,8B");
    expect(toggleTerms("role:peak OR bpm:134-152 OR role:warmup key:8A,9A,7A,8B", terms))
      .toBe("role:peak OR role:warmup");
  });
});

test("only a known sort: field overrides the column sort", () => {
  expect(hasSortToken("energy:9 sort:-bpm")).toBe(true);
  expect(hasSortToken("-sort:Energy limit:5")).toBe(true);
  expect(hasSortToken("sort:colour")).toBe(false);
  expect(hasSortToken("sort bpm")).toBe(false);
});

test("total duration", () => {
  expect(totalDurationLabel(34 * 3600 + 12 * 60 + 20)).toBe("34 ώ 12 λ");
  expect(totalDurationLabel(12 * 60 + 40)).toBe("13 λ");
  expect(totalDurationLabel(0)).toBe("0 λ");
});

test("session plays start at or after the app's start", () => {
  const play = (id: number, trackId: number, at: string) => ({ id, track_id: trackId, played_at: at }) as PlayHistoryEntry;
  const since = Date.parse("2026-11-26T10:00:00Z");
  const ids = sessionPlayedIds([play(1, 5, "2026-11-26T10:05:00Z"), play(2, 6, "2026-11-26T09:59:00Z"), play(3, 7, "2026-11-26T10:00:00Z")], since);
  expect([...ids].sort()).toEqual([5, 7]);
});

test("chips for OR, plays, key lists, sort and limit", () => {
  const labels = parseQueryChips("energy:8-9 OR role:peak plays:5+ key:8A,9A sort:-bpm -sort:key limit:20 \"OR\"").map(c => c.label);
  expect(labels[1]).toBe("ή");
  expect(labels.slice(3)).toEqual([
    "≥ 5 παιξίματα", "κλειδί 8A, 9A",
    "ταξινόμηση: BPM ↓", "ταξινόμηση: κλειδί ↓", "πρώτα 20", "\"OR\"",
  ]);
});

test("the Library switches to side by side at the same page width whether or not the inspector is in the rail", () => {
  // Inspector in the page: the page's width is all of it.
  expect(librarySideBySide(LIBRARY_SIDE_BY_SIDE_MIN, 384, false)).toBe(true);
  expect(librarySideBySide(LIBRARY_SIDE_BY_SIDE_MIN - 1, 384, false)).toBe(false);
  // Inspector in the rail: the page leaves it out, so its width counts again and nothing flips back and forth.
  expect(librarySideBySide(LIBRARY_SIDE_BY_SIDE_MIN - 384, 384, true)).toBe(true);
  expect(librarySideBySide(LIBRARY_SIDE_BY_SIDE_MIN - 385, 384, true)).toBe(false);
  // 1,440 px window, 330 px sidebar, 384 px inspector: side by side.
  expect(librarySideBySide(1440 - 330 - 384, 384, true)).toBe(true);
});

test("the Library's inspector goes to the shell's rail only side by side", () => {
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  expect(library).toContain("<PageRail inline={!wide}>");
  expect(library).not.toContain("@min-[56rem]");
});

describe("the «Παίχτηκε» column's date", () => {
  test("a stored play time with no offset is UTC, and the day shown is the local one", () => {
    // 23:30 UTC on the 4th is 01:30 on the 5th in Athens: a set played after midnight belongs to the new day.
    expect(playedDay("2026-12-04T23:30:00", "Europe/Athens")).toBe("2026-12-05");
    expect(playedDay("2026-12-04T23:30:00.123456", "Europe/Athens")).toBe("2026-12-05");
    expect(playedDay("2026-12-04T23:30:00", "UTC")).toBe("2026-12-04");
    // A string that carries its own offset is taken as written.
    expect(playedAt("2026-12-04T23:30:00Z")?.getTime()).toBe(playedAt("2026-12-04T23:30:00")?.getTime());
    expect(playedAt("2026-12-05T01:30:00+02:00")?.getTime()).toBe(playedAt("2026-12-04T23:30:00")?.getTime());
  });

  test("never played, or an unreadable value, gives nothing to show", () => {
    for (const none of [null, undefined, "", "not a date"]) {
      expect(playedDay(none)).toBeNull();
      expect(playedWhen(none)).toBeUndefined();
    }
  });

  test("local play labels preserve their text without building formatters per row", () => {
    const plays = ["2026-12-04T23:30:00", "2026-07-04T00:00:00+03:00", "2026-11-18T12:09:00Z"];
    const labels = plays.map(iso => {
      const at = playedAt(iso)!;
      return [at.toLocaleDateString("sv-SE"),
        `${at.toLocaleDateString("el-GR", { day: "numeric", month: "short", year: "numeric" })}, ${at.toLocaleTimeString("el-GR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`];
    });
    const date = spyOn(Date.prototype, "toLocaleDateString");
    const time = spyOn(Date.prototype, "toLocaleTimeString");
    const formatter = spyOn(Intl, "DateTimeFormat");
    try {
      expect(plays.map(iso => [playedDay(iso), playedWhen(iso)])).toEqual(labels);
      expect(date).not.toHaveBeenCalled();
      expect(time).not.toHaveBeenCalled();
      expect(formatter).not.toHaveBeenCalled();
    } finally {
      formatter.mockRestore();
      time.mockRestore();
      date.mockRestore();
    }
  });

  test("the tooltip adds the time, and the table uses both", () => {
    expect(playedWhen("2026-12-04T23:30:00", "Europe/Athens")).toMatch(/5 Δεκ 2026.*01:30/);
    const table = readFileSync(new URL("../src/components/TrackTable.tsx", import.meta.url), "utf8");
    expect(table).toContain('id === "last" ? playedDay(t.last_played_at) ?? "ποτέ"');
    expect(table).toContain('id === "last" ? playedWhen(t.last_played_at) : undefined');
    const columns = readFileSync(new URL("../src/lib/tablePreferences.ts", import.meta.url), "utf8");
    expect(columns).toContain('{ id: "last", label: "Παίχτηκε", width: 97, sortKey: "last", hidden: true },');
    // The play count stands beside it, sorted by the same history-fed fields.
    expect(columns).toContain('{ id: "plays", label: "Plays", width: 56, sortKey: "plays", hidden: true },');
    expect(table).toContain('id === "plays" ? (t.play_count ? String(t.play_count) : "—")');
    const sort = readFileSync(new URL("../src/lib/trackSort.ts", import.meta.url), "utf8");
    expect(sort).toContain('case "plays":\n      return t.play_count || null;');
  });
});

// A stored time is UTC without an offset: cut at ten characters, or read through toISOString, it gives the UTC day,
// so what was added or played after midnight in Greece showed the day before.
test("the table and the tagging screen show the local day of a stored time", () => {
  expect(playedDay("2026-12-24T23:30:00", "Europe/Athens")).toBe("2026-12-25");
  const table = readFileSync(fileURLToPath(new URL("../src/components/TrackTable.tsx", import.meta.url)), "utf8");
  expect(table).toContain('id === "added" ? playedDay(t.imported_at) ?? "—"');
  expect(table).not.toContain("toISOString().slice(0, 10)");
  const tagging = readFileSync(fileURLToPath(new URL("../src/pages/TaggingQueue.tsx", import.meta.url)), "utf8");
  expect(tagging).toContain('value: playedDay(t.last_played_at) ?? "—"');
  expect(tagging).not.toContain("toLocaleDateString()");
});
