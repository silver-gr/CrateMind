import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { StatsBody } from "../src/pages/DjStats";
import {
  MIN_CURVE_SESSIONS, MOST_PLAYED, NEVER_PLAYED_APPROVED, artistQuery, curveRange, curveRuns, hoursText, jumpLabel,
  minuteLabel, minuteTicks, monthLabel, positionShares, ratedPlays, share, substyleQuery, trackText,
  type DjStats, type DjStatsCurvePoint,
} from "../src/lib/djStats";
import { groupSessions } from "../src/lib/playHistory";
import type { PlayHistoryEntry } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

type Vector = { name: string; plays: { id: number; start: string; end: string | null; seconds: number | null }[]; sessions: number[][] };

test("the history page's sessions follow the vectors the backend's statistics read", () => {
  const { cases } = JSON.parse(read("../../backend/tests/fixtures/twins/play_sessions.json")) as { cases: Vector[] };
  expect(cases.length).toBeGreaterThanOrEqual(5);
  for (const vector of cases) {
    const plays = vector.plays.map(play => ({
      id: play.id, track_id: play.id, set_id: null, deck: "A", context: null,
      played_at: play.start, ended_at: play.end, played_seconds: play.seconds,
    }) as unknown as PlayHistoryEntry);
    // groupSessions lists sessions newest first; the vectors list them oldest first.
    const got = groupSessions(plays).reverse().map(session => session.plays.map(play => play.id));
    expect(got, vector.name).toEqual(vector.sessions);
  }
});

test("month, hour, jump and minute labels", () => {
  expect(monthLabel("2026-11")).toBe("Νοέ 26");
  expect(monthLabel("2027-01")).toBe("Ιαν 27");
  expect(hoursText(0)).toBe("0");
  expect(hoursText(79.21)).toBe("79");
  expect(hoursText(1.46)).toBe("1,5");
  expect(jumpLabel(0, 20)).toBe("0");
  expect(jumpLabel(4, 20)).toBe("+4");
  expect(jumpLabel(-6, 20)).toBe("−6");
  expect(jumpLabel(20, 20)).toBe("≥+20");
  expect(jumpLabel(-20, 20)).toBe("≤−20");
  expect(minuteLabel(0)).toBe("0′");
  expect(minuteLabel(30)).toBe("30′");
  expect(minuteLabel(60)).toBe("1ω");
  expect(minuteLabel(90)).toBe("1ω 30′");
  expect(minuteTicks(100)).toEqual([0, 30, 60, 90]);
  expect(minuteTicks(300)).toEqual([0, 60, 120, 180, 240, 300]);
  expect(share(1, 3)).toBe("33%");
  expect(share(1, 0)).toBe("0%");
});

const point = (minute: number, median: number, sessions: number, low = median - 2, high = median + 2): DjStatsCurvePoint =>
  ({ minute, median, low, high, sessions });

test("the curve keeps only minutes enough sessions reached, split where a minute is missing", () => {
  expect(MIN_CURVE_SESSIONS).toBe(3);
  const runs = curveRuns([point(0, 140, 5), point(1, 141, 4), point(2, 150, 2), point(3, 142, 3), point(5, 143, 3)]);
  expect(runs.map(run => run.map(p => p.minute))).toEqual([[0, 1], [3], [5]]);
  expect(curveRange(runs)).toEqual([135, 145]);
  expect(curveRange([[point(0, 180, 3, 179, 181)]])).toEqual([175, 185]);
  expect(curveRange([])).toBeNull();
});

test("energy shares per tenth, and how much of it is rated", () => {
  expect(positionShares([[1, 1, 0, 0, 2, 0], [0, 0, 0, 0, 0, 0]])).toEqual([[0.25, 0.25, 0, 0, 0.5, 0], [0, 0, 0, 0, 0, 0]]);
  expect(ratedPlays([[3, 1, 0, 0, 0, 0], [1, 0, 0, 0, 0, 5]])).toEqual({ rated: 6, total: 10 });
});

test("names open searches the language reads", () => {
  expect(artistQuery("Dark Artist")).toBe('artist:"Dark Artist"');
  expect(artistQuery('A "B" Long')).toBe('artist:"Long"');
  expect(artistQuery('""')).toBeNull();
  expect(substyleQuery("hi-tech")).toBe("substyle:hi-tech");
  expect(NEVER_PLAYED_APPROVED).toBe("status:approved,weapon never_played");
  expect(MOST_PLAYED).toBe("plays:5+ sort:-plays");
  expect(trackText({ id: 1, artist: "A", title: "T" })).toBe("A — T");
  expect(trackText({ id: 1, artist: "", title: "T" })).toBe("T");
});

const top = (plays: number) => ({
  plays,
  tracks: plays ? [{ id: 7, artist: "Artist One", title: "Song", plays: 4 }] : [],
  artists: plays ? [{ artist: "Artist One", plays: 4 }] : [],
  substyles: plays ? [{ substyle: "forest", plays: 3 }, { substyle: null, plays: 1 }] : [],
});

const STATS: DjStats = {
  totals: { plays: 12, without_deck: 3, sessions: 2, hours: 3.5, longest_minutes: 150, median_minutes: 105, tracks: 9, first: 1, last: 2 },
  months: [{ month: "2026-11", sessions: 1, hours: 2.5, plays: 8 }, { month: "2026-12", sessions: 1, hours: 1, plays: 4 }],
  top: { "30": top(12), "365": top(12), all: top(12) },
  bpm_curve: [point(0, 145, 3), point(1, 146, 3), point(2, 147, 2)],
  key_steps: { same: 2, adjacent: 4, relative: 1, other: 2, unknown: 1 },
  bpm_jumps: { bins: [-4, -2, 0, 2, 4].map(delta => ({ delta, count: delta === 0 ? 3 : 1 })), step: 2, clip: 4, unknown: 1, in_pitch_range: 6, median_abs: 2 },
  energy_by_position: Array.from({ length: 10 }, (_, i) => [1, 0, 0, i % 5, 0, 0]),
  pairs: [{ from: { id: 7, artist: "Artist One", title: "Song" }, to: { id: 8, artist: "Artist Two", title: "Other" }, count: 3 }],
};

const render = (stats: DjStats, period: "30" | "365" | "all" = "30") => renderToStaticMarkup(
  <StatsBody stats={stats} period={period} onPeriod={() => {}} listCounts={{ never: 41, most: null }} onQuery={() => {}} onOpenTrack={() => {}} />,
);

test("the view draws every section in Greek, from the numbers it is given", () => {
  const html = render(STATS);
  for (const head of ["Ώρες ανά μήνα", "BPM μέσα στο session", "Τα πιο παιγμένα", "Αλλαγές key", "Άλματα BPM",
    "Ενέργεια μέσα στο session", "Ζευγάρια που παίζεις συχνά", "Λίστες"]) expect(html).toContain(head);
  expect(html).toContain("Ώρες στα decks");
  expect(html).toContain("Νοέ 26");
  expect(html).toContain("Artist One — Song");
  expect(html).toContain('data-substyle="forest"');
  expect(html).toContain("Χωρίς υποείδος");
  expect(html).toContain("±1 στον τροχό");
  expect(html).toContain("40%");                       // 4 of 10 moves are one step round the wheel
  expect(html).toContain("ροή");                       // an energy band's name in the legend
  expect(html).toContain("×3");
  expect(html).toContain(NEVER_PLAYED_APPROVED);
  expect(html).toContain(">41<");
  // The curve draws only the two minutes three sessions reached.
  expect(html).toContain("<polyline");
  expect(html).toContain("Διάμεσο BPM ανά λεπτό session");
  // A count of plays reads in Greek.
  expect(html).toContain("Αναπαραγωγές");
  expect(html).not.toMatch(/\d plays?\b/);
});

test("a period without plays says so, and so does a curve without three sessions", () => {
  const quiet = { ...STATS, top: { ...STATS.top, "30": top(0) }, bpm_curve: [point(0, 145, 2)] };
  const html = render(quiet);
  expect(html).toContain("Καμία αναπαραγωγή σε αυτή την περίοδο.");
  expect(html).toContain("Χρειάζονται τουλάχιστον τρία sessions");
  expect(html).not.toContain("<polyline");
});

test("the view is the Library's: its own head and scroller, one read-only request, no search of its own", () => {
  const page = read("../src/pages/DjStats.tsx");
  expect(page).toContain("<ViewHead ");
  expect(page).toContain("scroll-fade-y");
  expect(page).toContain("api.djStats()");
  expect(page).not.toContain("<a ");
  expect(read("../src/lib/api.ts")).toContain('djStats: () => req<DjStats>("/history/stats"),');
});
