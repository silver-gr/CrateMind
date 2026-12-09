import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { CollectionGapsReport, moreText } from "../src/pages/CollectionGaps";
import { queryFollowsUpdate, queryHasBpmFilter } from "../src/lib/bpmUpdates";
import { toggleTerms } from "../src/lib/libraryExtras";
import {
  cellQuery, cellText, energyColLabel, heat, keyRowsInOrder, rankedGaps, shownTempoCols, sinceText, tempoLabel,
} from "../src/lib/collectionGaps";
import { groupSessions } from "../src/lib/playHistory";
import { libraryPresets } from "../src/lib/profileCopy";
import type { CollectionGaps, GapCell, PlayHistoryEntry } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("sessions follow the vectors the backend reads too", () => {
  const data = JSON.parse(read("../../backend/tests/fixtures/twins/play_session_gaps.json")) as {
    gap_minutes: number;
    cases: { name: string; plays: PlayHistoryEntry[]; sessions: number[][] }[];
  };
  expect(data.cases.length).toBeGreaterThan(0);
  for (const item of data.cases) {
    // With the default gap, the one the history page uses (usePlayHistoryList calls groupSessions without one).
    const sessions = groupSessions(item.plays).reverse().map(s => s.plays.map(p => p.id));
    expect(sessions, item.name).toEqual(item.sessions);
  }
  // The backend's gap is the same 30 minutes.
  expect(read("../../backend/app/services/collection_gaps.py")).toContain(`SESSION_GAP_S = ${data.gap_minutes} * 60`);
});

test("the gems ready filter is the backend's GEM_QUERY", () => {
  const source = read("../../backend/app/services/collection_gaps.py");
  const days = source.match(/^GEM_DAYS = (\d+)$/m)?.[1];
  const query = source.match(/^GEM_QUERY = f"([^"]+)"$/m)?.[1];
  expect(days && query).toBeTruthy();
  const gems = libraryPresets("dj").find(preset => preset.label === "Ξεχασμένα διαμάντια");
  expect(gems?.q).toBe(query!.replace("{GEM_DAYS}", days!));
  expect(libraryPresets("therapy").some(preset => preset.label === "Ξεχασμένα διαμάντια")).toBe(false);
});

const band = (id: number, lo: number | null, hi: number | null) => ({
  id, lo, hi, term: lo === null ? `tempo:${hi}-` : hi === null ? `tempo:${lo}+` : `tempo:${lo}-${hi}`,
});
const COLS = [band(0, null, 129), ...Array.from({ length: 18 }, (_, i) => band(i + 1, 130 + 5 * i, 134 + 5 * i)), band(19, 220, null)];

test("tempo columns run from the first that holds a cell to the last, labelled as the search reads them", () => {
  const cells: GapCell[] = [
    { row: "8A", col: 11, count: 9, plays: 0, core: false },
    { row: "9A", col: 14, count: 0, plays: 0, core: false, gap: { row: "8A", col: 14, count: 8 } },
  ];
  expect(shownTempoCols({ cols: COLS, cells }).map(col => col.id)).toEqual([11, 12, 13, 14]);
  expect(shownTempoCols({ cols: COLS, cells: [] })).toEqual([]);
  expect(tempoLabel(COLS[0])).toBe("<130");
  expect(tempoLabel(COLS[11])).toBe("180–184");
  expect(tempoLabel(COLS[19])).toBe("220+");
});

test("keys run minor then major, energy columns carry the band names", () => {
  const rows = ["1A", "1B", "2A", "2B", "10A", "12B"].map(id => ({ id, term: `key:${id}` }));
  expect(keyRowsInOrder(rows).map(row => row.id)).toEqual(["1A", "2A", "10A", "1B", "2B", "12B"]);
  expect([1, 2, 3, 4, 5, "none"].map(energyColLabel)).toEqual(["ηρεμία", "ζέσταμα", "ροή", "ώθηση", "αιχμή", "χωρίς ενέργεια"]);
});

test("heat, the ranked gaps, a cell's words and its search", () => {
  expect(heat(0, 10)).toBe(0);
  expect(heat(10, 10)).toBe(1);
  expect(heat(1, 16)).toBe(0.25);
  const gaps: GapCell[] = [
    { row: "1A", col: 3, count: 1, plays: 0, core: false, gap: { row: "2A", col: 3, count: 7 } },
    { row: "4A", col: 3, count: 0, plays: 0, core: false, gap: { row: "5A", col: 3, count: 12 } },
    { row: "6A", col: 3, count: 5, plays: 9, core: true },
  ];
  expect(rankedGaps({ cells: gaps }).map(cell => cell.row)).toEqual(["4A", "1A"]);
  expect(rankedGaps({ cells: gaps }, 1)).toHaveLength(1);
  expect(cellText("8A · 180–184 BPM", gaps[2])).toBe("8A · 180–184 BPM: 5 κομμάτια · εδώ παίζεις πολύ (9 παιξίματα)");
  expect(cellText("4A · x", gaps[1], "5A · x")).toBe("4A · x: κανένα κομμάτι · λίγα κομμάτια εδώ, δίπλα σε 5A · x με 12 κομμάτια");
  expect(cellQuery({ query: "status:approved,weapon,testing -missing" }, "key:8A", "tempo:180-184"))
    .toBe("status:approved,weapon,testing -missing key:8A tempo:180-184");
});

test("how long ago, in Greek", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  expect(sinceText(null, now)).toBe("ποτέ");
  expect(sinceText("2026-12-09 08:00:00", now)).toBe("σήμερα");
  expect(sinceText("2026-12-08T08:00:00Z", now)).toBe("πριν 1 μέρα");
  expect(sinceText("2026-11-01T12:00:00Z", now)).toBe("πριν 38 μέρες");
  expect(sinceText("2026-06-01T12:00:00Z", now)).toBe("πριν 6 μήνες");
  expect(sinceText("2023-01-01T00:00:00Z", now)).toBe("πριν 3 χρόνια");
  // Never «1 μήνες» or «1 χρόνια», and never back in time from one day to the next.
  const ago = (days: number) => sinceText(new Date(now - days * 86_400_000).toISOString(), now);
  expect([59, 60, 61, 729, 730, 731].map(ago)).toEqual(
    ["πριν 59 μέρες", "πριν 2 μήνες", "πριν 2 μήνες", "πριν 23 μήνες", "πριν 2 χρόνια", "πριν 2 χρόνια"]);
});

test("a tempo: filter follows a BPM change, and a deck chip replaces it", () => {
  expect(queryHasBpmFilter("status:approved tempo:180-184")).toBe(true);
  expect(queryFollowsUpdate("key:8A tempo:180-184", { bpm: 182 })).toBe(true);
  expect(queryFollowsUpdate("tempo:180-184", { key_manual: "8A" })).toBe(false);
  expect(toggleTerms("key:8A tempo:180-184", ["bpm:144-150", "key:8A,9A,8B"])).toBe("bpm:144-150 key:8A,9A,8B");
});

test("a capped list says it holds the first ones", () => {
  expect(moreText(30, 30)).toBe("Όλα τα 30");
  expect(moreText(60, 240)).toBe("Τα πρώτα 60 από 240");
});

const REPORT: CollectionGaps = {
  total: 21,
  query: "status:approved,weapon,testing -missing",
  key_map: {
    rows: ["1A", "1B", "8A", "8B", "9A", "7A"].map(id => ({ id, term: `key:${id}` })),
    cols: COLS,
    busy: 7,
    thin: 1,
    no_key: 2,
    no_tempo: 1,
    cells: [
      { row: "8A", col: 11, count: 9, plays: 16, core: true },
      { row: "9A", col: 11, count: 1, plays: 0, core: false, gap: { row: "8A", col: 11, count: 9 } },
      { row: "7A", col: 11, count: 0, plays: 0, core: false, gap: { row: "8A", col: 11, count: 9 } },
      { row: "8B", col: 12, count: 3, plays: 1, core: false },
    ],
  },
  energy_map: {
    rows: [{ id: "hi-tech", term: "substyle:hi-tech" }, { id: "full-on", term: "substyle:full-on -substyle:morning-full-on -substyle:night-full-on" }],
    cols: [1, 2, 3, 4, 5, "none"].map(id => ({ id, term: id === "none" ? "no_energy" : `energy:${id}` })),
    busy: 4,
    thin: 1,
    no_substyle: 3,
    other_substyle: 0,
    cells: [
      { row: "hi-tech", col: 4, count: 8, plays: 16, core: true },
      { row: "hi-tech", col: 5, count: 0, plays: 0, core: false, gap: { row: "hi-tech", col: 4, count: 8 } },
      { row: "full-on", col: "none", count: 2, plays: 0, core: false },
    ],
  },
  played_days: 180,
  gems: {
    total: 2, days: 90, query: "status:approved,weapon not_recent:90 -missing",
    tracks: [
      { id: 41, artist: "Act One", title: "Old Banger", status: "weapon", play_count: 4, last_played_at: "2026-06-01T12:00:00" },
      { id: 42, artist: null, title: "Never Played", status: "approved", play_count: 0, last_played_at: null },
    ],
  },
  most_played: {
    total: 1, days: 90, min_sessions: 2,
    tracks: [{ id: 7, artist: "Act Two", title: "Favourite", status: "weapon", play_count: 6, last_played_at: "2026-12-07T20:00:00", sessions: 5, recent_plays: 6 }],
  },
  elapsed_ms: 12,
};

test("the report draws both maps, the gaps and the two lists", () => {
  const html = renderToStaticMarkup(
    <CollectionGapsReport report={REPORT} query="" onQuery={() => {}} onOpenTrack={() => {}} now={Date.parse("2026-12-09T12:00:00Z")} />);
  // Only the tempo bands that hold something: 180–184 and 185–189.
  expect(html).toContain(">180–184<");
  expect(html).toContain(">185–189<");
  expect(html).not.toContain(">175–179<");
  // A cell with tracks is a button named by what it holds; the played-most one is outlined, a gap is marked.
  expect(html).toContain('aria-label="8A · 180–184 BPM: 9 κομμάτια · εδώ παίζεις πολύ (16 παιξίματα)"');
  expect(html).toContain('aria-label="9A · 180–184 BPM: 1 κομμάτι · λίγα κομμάτια εδώ, δίπλα σε 8A · 180–184 BPM με 9 κομμάτια"');
  expect(html).toContain('role="img" title="7A · 180–184 BPM: κανένα κομμάτι');
  expect(html.match(/data-core-cell=""/g)).toHaveLength(2);
  expect(html.match(/data-gap-cell=""/g)).toHaveLength(3);
  // The minor keys come before the major ones.
  expect(html.indexOf(">9A<")).toBeLessThan(html.indexOf(">1B<"));
  expect(html).toContain("Εκτός χάρτη: 2 χωρίς key, 1 χωρίς BPM.");
  // The energy map names its bands and sub-genres.
  expect(html).toContain(">ώθηση<");
  expect(html).toContain(">χωρίς ενέργεια<");
  expect(html).toContain("Hi-Tech");
  expect(html).toContain('data-substyle-icon="hi-tech"');
  expect(html).toContain("Εκτός χάρτη: 3 χωρίς υποείδος.");
  // The gaps in words.
  expect(html).toContain("Τα μεγαλύτερα κενά");
  expect(html).toContain("7A · 180–184 BPM");
  // The two lists open their tracks.
  expect(html).toContain('data-gap-track="41"');
  expect(html).toContain("Old Banger");
  expect(html).toContain("Άγνωστος καλλιτέχνης");
  expect(html).toContain("πριν 6 μήνες");
  expect(html).toContain(">ποτέ<");
  expect(html).toContain("5 sessions");
  expect(html).toContain("Όλα στα Αρχεία");
  // Greek copy only: no English words of the code reach the page.
  for (const raw of ["no_energy", "hi-tech<", "weapon<", "core", "undefined", "NaN"]) expect(html.includes(`>${raw}`)).toBe(false);
});

test("the view reads the Library's search and says when a limit: is in it", () => {
  const source = read("../src/pages/CollectionGaps.tsx");
  expect(source).toContain("api.collectionGaps(controller.signal, query)");
  expect(source).toContain("queryHasLimit(query)");
  expect(source).toContain("narrowQuery(query, cellQuery(report, row.term, col.term))");
  // It follows a removal and a profile or BPM write (a retired gem leaves the list), and an empty library gets the
  // first-run notices.
  expect(source).toContain("[TRACKS_REMOVED, PROFILE_UPDATED, BPM_UPDATED]");
  expect(source).toContain("window.addEventListener(name, again)");
  expect(source).toContain("<EmptyLibraryGate>");
  expect(read("../src/lib/api.ts")).toContain("/tracks/collection-gaps");
});
