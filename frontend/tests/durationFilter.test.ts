import { describe, expect, test } from "bun:test";
import { fmtDuration } from "../src/components/TrackTable";
import { hasSortToken } from "../src/lib/libraryExtras";
import { parseQueryChips } from "../src/lib/queryChips";
import { LIBRARY_COLUMNS, readTablePreferences } from "../src/lib/tablePreferences";
import { sortTracks } from "../src/lib/trackSort";
import type { Track } from "../src/lib/types";

function track(id: number, duration?: number | null): Track {
  return { id, file_name: `${id}.mp3`, absolute_path: `/${id}.mp3`, play_count: 0, missing: false, duration };
}

describe("track duration filter, chips, formatting and column", () => {
  test("fmtDuration formats M:SS / H:MM:SS and handles missing or non-positive values", () => {
    expect(fmtDuration(null)).toBe("—");
    expect(fmtDuration(undefined)).toBe("—");
    expect(fmtDuration(0)).toBe("—");
    expect(fmtDuration(-5)).toBe("—");
    expect(fmtDuration(59.6)).toBe("1:00");
    expect(fmtDuration(65)).toBe("1:05");
    expect(fmtDuration(600)).toBe("10:00");
    expect(fmtDuration(3665)).toBe("1:01:05");
  });

  test("sorts by duration ascending/descending with missing or zero durations always last", () => {
    const tracks = [track(1, 330), track(2, null), track(3, 754), track(4, 0), track(5, 3900)];
    expect(sortTracks(tracks, { key: "duration", dir: "asc" }).map(t => t.id)).toEqual([1, 3, 5, 2, 4]);
    expect(sortTracks(tracks, { key: "duration", dir: "desc" }).map(t => t.id)).toEqual([5, 3, 1, 2, 4]);
  });

  test("parseQueryChips renders duration filters and sort:-duration in Greek", () => {
    expect(parseQueryChips("duration:10m+ duration:10m- duration:5m-10m duration:1h+ duration:10:00+ -duration:10m+ sort:-duration").map(c => c.label)).toEqual([
      "διάρκεια ≥ 10 λ",
      "διάρκεια ≤ 10 λ",
      "διάρκεια 5 λ–10 λ",
      "διάρκεια ≥ 1 ώ",
      "διάρκεια ≥ 10:00",
      "όχι διάρκεια ≥ 10 λ",
      "ταξινόμηση: διάρκεια ↓",
    ]);
  });

  test("hasSortToken recognizes sort:duration and sort:-duration", () => {
    expect(hasSortToken("sort:duration")).toBe(true);
    expect(hasSortToken("duration:10m+ sort:-duration")).toBe(true);
  });

  test("LIBRARY_COLUMNS includes duration and shows it by default", () => {
    const col = LIBRARY_COLUMNS.find(c => c.id === "duration");
    expect(col).toBeDefined();
    expect(col?.sortKey).toBe("duration");
    expect(readTablePreferences(null).visibility.duration).toBe(true);
  });
});
