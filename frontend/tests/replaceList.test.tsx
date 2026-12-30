import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QUALITY_LABEL, claimText, qualityNumbers } from "../src/lib/fileQuality";
import {
  PRIORITY_LABEL, bestCopyNote, firstGroups, groupRows, listSummary, storeLinks, storeUrl, verdictText, visibleRows,
  withIgnored, lengthText, previewCount, previewReason, previewReasonTitle,
  type PreviewRow, type ReplaceRow, type ReplaceStore,
} from "../src/lib/replaceList";
import { PreviewRowView, ReplaceRowView } from "../src/pages/ReplaceList";

const root = `${import.meta.dir}/../..`;
const read = (path: string) => Bun.file(`${root}/${path}`).text();

const STORES: ReplaceStore[] = [
  { store: "bandcamp", name: "Bandcamp", base: "https://bandcamp.com/search?q=" },
  { store: "beatport", name: "Beatport", base: "https://www.beatport.com/search?q=" },
  { store: "juno", name: "Juno Download", base: "https://www.junodownload.com/search/?q%5Ball%5D%5B%5D=" },
  { store: "traxsource", name: "Traxsource", base: "https://www.traxsource.com/search?term=" },
  { store: "soundcloud", name: "SoundCloud", base: "https://soundcloud.com/search?q=" },
];

function row(id: number, over: Partial<ReplaceRow> = {}): ReplaceRow {
  return {
    id, artist: "Act", title: `Title ${id}`, folder: "lib/a", state: "replace", quality: "transcode", previous: null,
    cutoff_hz: 16_500, kbps: 320, clips: null, errors: 0, codec: "mp3", extension: "mp3", bitrate: 320_000,
    sample_rate: 44_100, status: null, play_count: 0, last_played_at: null, priority: 3, reasons: [],
    search: `Act Title ${id}`, ...over,
  };
}

test("the stores' addresses are the backend's, byte for byte (shared vectors)", async () => {
  // The backend's STORES table is what the page receives; its addresses for the same words must match.
  const backend = await read("backend/app/services/replace_list.py");
  for (const store of STORES) expect(backend).toContain(`("${store.store}", "${store.name}", "${store.base}")`);
  const vectors = JSON.parse(await read("backend/tests/fixtures/twins/store_links.json")) as
    { search: string; links: Record<string, string> }[];
  expect(vectors.length).toBeGreaterThan(5);
  for (const vector of vectors) {
    const links = Object.fromEntries(storeLinks(STORES, vector.search).map(link => [link.store, link.url]));
    expect(links).toEqual(vector.links);
  }
  // Greek is UTF-8, percent-encoded; spaces and reserved characters never stay bare.
  expect(storeUrl(STORES[0].base, "Δάσος & (VIP)!")).toBe("https://bandcamp.com/search?q=%CE%94%CE%AC%CF%83%CE%BF%CF%82%20%26%20%28VIP%29%21");
  expect(storeLinks(STORES, "  ")).toEqual([]);
});

test("the verdict labels the exports write are the page's", async () => {
  const backend = await read("backend/app/services/replace_list.py");
  const table = /VERDICT_LABEL = \{([^}]+)\}/.exec(backend)![1];
  const pairs = Object.fromEntries([...table.matchAll(/"([a-z]+)": "([^"]+)"/g)].map(m => [m[1], m[2]]));
  expect(pairs).toEqual({ ...QUALITY_LABEL });
});

test("the exports' priority words, groups, claims and numbers are the page's (twin vectors)", async () => {
  const vectors = JSON.parse(await read("backend/tests/fixtures/twins/replace_rows.json")) as {
    priority: Record<string, string>;
    rows: { id: number; artist: string | null; folder: string }[];
    groups: Record<"artist" | "folder", { key: string; label: string; ids: number[] }[]>;
    files: { codec: string | null; extension: string; kbps: number | null; bitrate: number | null; cutoff_hz: number | null;
      clips: number | null; errors: number | null; claim: string; numbers: string }[];
  };
  expect(Object.fromEntries(Object.entries(PRIORITY_LABEL).map(([tier, word]) => [tier, word]))).toEqual(vectors.priority);
  const rows = vectors.rows.map(r => row(r.id, { artist: r.artist, folder: r.folder }));
  for (const by of ["artist", "folder"] as const) {
    expect(groupRows(rows, by).map(g => ({ key: g.key, label: g.label, ids: g.rows.map(r => r.id) }))).toEqual(vectors.groups[by]);
  }
  for (const file of vectors.files) {
    const track = { codec: file.codec, extension: file.extension, quality_kbps: file.kbps, bitrate: file.bitrate,
      quality_cutoff_hz: file.cutoff_hz, quality_clips: file.clips, quality_errors: file.errors };
    expect([claimText(track) ?? "", qualityNumbers(track)]).toEqual([file.claim, file.numbers]);
  }
});

test("«Αγνόησε» and its undo move the rows and the counts as the backend would", () => {
  const list = {
    rows: [row(1), row(2, { quality: "clipped" }), row(3, { state: "pending", quality: null, previous: "transcode" })],
    counts: { replace: 2, pending: 1, ignored: 0, replaced: 0 },
    verdicts: { transcode: 1, damaged: 0, clipped: 1, low: 0 }, unmeasured: 0, measured: 2, stores: [],
  };
  const kept = withIgnored(list, [2, 3], true);                  // a waiting row never moves
  expect(kept.rows.map(r => r.state)).toEqual(["replace", "ignored", "pending"]);
  expect(kept.counts).toEqual({ replace: 1, pending: 1, ignored: 1, replaced: 0 });
  expect(kept.verdicts).toEqual({ transcode: 1, damaged: 0, clipped: 0, low: 0 });
  expect(withIgnored(kept, [2], false)).toEqual(list);
  expect(withIgnored(kept, [2], true)).toEqual(kept);            // already kept: nothing changes
});

test("filters: one state, the high priority alone, and any chosen verdicts", () => {
  const rows = [row(1, { priority: 1 }), row(2, { quality: "clipped" }), row(3, { state: "ignored" }),
    row(4, { state: "pending", quality: null, previous: "low", priority: 1 }), row(5, { state: "replaced", quality: "ok", previous: "transcode" })];
  const all = new Set<never>();
  expect(visibleRows(rows, { state: "replace", verdicts: all, usage: "all" }).map(r => r.id)).toEqual([1, 2]);
  expect(visibleRows(rows, { state: "replace", verdicts: all, usage: "high" }).map(r => r.id)).toEqual([1]);
  expect(visibleRows(rows, { state: "replace", verdicts: new Set(["clipped"] as const), usage: "all" }).map(r => r.id)).toEqual([2]);
  expect(visibleRows(rows, { state: "ignored", verdicts: all, usage: "all" }).map(r => r.id)).toEqual([3]);
  // A waiting file is filtered by the verdict it had.
  expect(visibleRows(rows, { state: "pending", verdicts: new Set(["low"] as const), usage: "all" }).map(r => r.id)).toEqual([4]);
  expect(visibleRows(rows, { state: "replaced", verdicts: all, usage: "all" }).map(r => r.id)).toEqual([5]);
  // A verdict chosen on another tab never empties «Αντικαταστάθηκαν», where no chip is shown to clear it.
  expect(visibleRows(rows, { state: "replaced", verdicts: new Set(["transcode"] as const), usage: "all" }).map(r => r.id)).toEqual([5]);
});

test("groups stand where their first row stands, and whole groups are drawn first", () => {
  const rows = [row(1, { artist: "Beta", folder: "x" }), row(2, { artist: "Alpha", folder: "y", priority: 1 }),
    row(3, { artist: "beta ", folder: "y" }), row(4, { artist: null, folder: "x" })];
  const byArtist = groupRows(rows, "artist");
  expect(byArtist.map(g => [g.label, g.rows.map(r => r.id), g.high])).toEqual([["Beta", [1, 3], 0], ["Alpha", [2], 1], ["Άγνωστος καλλιτέχνης", [4], 0]]);
  expect(groupRows(rows, "folder").map(g => [g.label, g.rows.map(r => r.id)])).toEqual([["x", [1, 4]], ["y", [2, 3]]]);
  expect(firstGroups(byArtist, 1).map(g => g.label)).toEqual(["Beta"]);
  expect(firstGroups(byArtist, 3).map(g => g.label)).toEqual(["Beta", "Alpha"]);
  expect(firstGroups(byArtist, 99)).toHaveLength(3);
});

test("a row: verdict, priority and its reasons, five store links that open outside the app, «Αγνόησε»", () => {
  const html = renderToStaticMarkup(<ReplaceRowView row={row(7, { priority: 1, reasons: ["banger", "παίχτηκε χθες"], search: "Δάσος Νύχτα" })}
    stores={STORES} byArtist busy={false} onOpen={() => {}} onIgnore={() => {}} />);
  expect(html).toContain("Ύποπτο transcode");
  expect(html).toContain("Προτεραιότητα: υψηλή");
  expect(html).toContain("banger, παίχτηκε χθες");
  expect(html.match(/target="_blank"/g)).toHaveLength(5);
  expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(5);
  expect(html).toContain('href="https://soundcloud.com/search?q=%CE%94%CE%AC%CF%83%CE%BF%CF%82%20%CE%9D%CF%8D%CF%87%CF%84%CE%B1"');
  expect(html).toContain("Αγνόησε");
  // In the folder grouping the row names its artist too.
  const folder = renderToStaticMarkup(<ReplaceRowView row={row(8)} stores={STORES} byArtist={false} busy={false} onOpen={() => {}} onIgnore={() => {}} />);
  expect(folder).toContain("Act — Title 8");
  const kept = renderToStaticMarkup(<ReplaceRowView row={row(9, { state: "ignored" })} stores={STORES} byArtist busy={false} onOpen={() => {}} onIgnore={() => {}} />);
  expect(kept).toContain("Επαναφορά");
  expect(kept).not.toContain("Αγνόησε");
});

test("a changed file says it waits for a new measurement, a measured one that it was replaced", () => {
  const pending = row(1, { state: "pending", quality: null, previous: "transcode" });
  expect(verdictText(pending)).toBe("Περιμένει νέα μέτρηση · ήταν Ύποπτο transcode");
  const html = renderToStaticMarkup(<ReplaceRowView row={pending} stores={STORES} byArtist busy={false} onOpen={() => {}} onIgnore={() => {}} />);
  expect(html).toContain("Περιμένει νέα μέτρηση");
  expect(html).not.toContain("Αγνόησε");
  expect(verdictText(row(2, { state: "replaced", quality: "ok", previous: "transcode" }))).toBe("Αντικαταστάθηκε · τώρα OK");
  expect(listSummary({ counts: { replace: 4058, pending: 2, ignored: 0, replaced: 1 }, unmeasured: 0 }))
    .toBe("4.058 για αντικατάσταση · 2 περιμένουν νέα μέτρηση · 1 αντικαταστάθηκαν");
});

test("the best copy in a duplicate group says why", () => {
  const copies = [{ track_id: 1, quality: "transcode" }, { track_id: 2, quality: "ok" }, { track_id: 3, quality: "damaged" }];
  expect(bestCopyNote(copies, [2], 2)).toBe("Καλύτερη ποιότητα: OK, τα άλλα αντίγραφα Ύποπτο transcode, Χαλασμένο");
  expect(bestCopyNote(copies, [2], 1)).toBeNull();
  expect(bestCopyNote(copies, [], 2)).toBeNull();
  expect(bestCopyNote(copies, undefined, 2)).toBeNull();
});

test("the view is listed, opens outside the app only through anchors, and leaves the files alone", async () => {
  const page = await read("frontend/src/pages/ReplaceList.tsx");
  expect(page).not.toMatch(/fetch\(|window\.open/);  // the app requests nothing from a store
  const privacy = await read("docs/PRIVACY.md");
  const privacyEn = await read("docs/PRIVACY.en.md");
  for (const text of [privacy, privacyEn]) for (const host of ["bandcamp.com", "beatport.com", "junodownload.com", "traxsource.com", "soundcloud.com/search"]) expect(text).toContain(host);
});

// ---- «Πιθανά previews» ------------------------------------------------------------------------------------------

function preview(id: number, over: Partial<PreviewRow> = {}): PreviewRow {
  return {
    id, artist: "Kelvaro", title: "Night Drift", folder: "Music/Kelvaro", duration: 150, kind: "source", other_seconds: 446,
    service: "spotify", other_id: null, status: null, play_count: 0, last_played_at: null, priority: 3, reasons: [],
    search: "Kelvaro Night Drift", ...over,
  };
}

test("a preview's reason in a few words and as a sentence", () => {
  expect([lengthText(446), lengthText(59.6), lengthText(0)]).toEqual(["7:26", "1:00", "0:00"]);
  expect(previewReason(preview(1))).toBe("Spotify: 7:26");
  expect(previewReason(preview(1, { service: "soundcloud" }))).toBe("SoundCloud: 7:26");
  expect(previewReason(preview(1, { service: "deezer" }))).toBe("Σε πηγή: 7:26");
  expect(previewReason(preview(1, { kind: "library", other_seconds: 460, other_id: 9 }))).toBe("Η πλήρης έκδοση είναι στη συλλογή · 7:40");
  expect(previewReason(preview(1, { kind: "word", other_seconds: null, service: null }))).toBe("Λέει preview στο όνομα");
  expect(previewReasonTitle(preview(1))).toBe("Στο Spotify το ίδιο κομμάτι διαρκεί 7:26· αυτό το αρχείο έχει 2:30.");
  expect(previewReasonTitle(preview(1, { kind: "library", other_seconds: 460 }))).toContain("«Αντικατάσταση αρχείου…»");
  expect([previewCount(1), previewCount(1234)]).toEqual(["1 πιθανό preview", "1.234 πιθανά previews"]);
});

test("a preview row: its length and reason, store searches, and the replacement only when the full version is here", () => {
  const source = renderToStaticMarkup(<PreviewRowView row={preview(7, { priority: 1, reasons: ["banger"] })} stores={STORES} onOpen={() => {}} onReplace={() => {}} />);
  expect(source).toContain('data-preview-row="7"');
  expect(source).toContain("Kelvaro — Night Drift");
  expect(source).toContain("2:30");
  expect(source).toContain("Spotify: 7:26");
  expect(source).toContain("Προτεραιότητα: υψηλή");
  expect(source).toContain("https://bandcamp.com/search?q=Kelvaro%20Night%20Drift");
  expect(source).not.toContain("Αντικατάσταση αρχείου…");

  const here = renderToStaticMarkup(<PreviewRowView row={preview(8, { kind: "library", other_seconds: 460, service: null, other_id: 9 })}
    stores={STORES} onOpen={() => {}} onReplace={() => {}} />);
  expect(here).toContain("Αντικατάσταση αρχείου…");
  expect(here).toContain("Η πλήρης έκδοση είναι στη συλλογή · 7:40");
  expect(here).not.toContain("bandcamp.com");   // nothing to look for: the full version is already in the collection
});

test("the view is centred with the shared rounded column, never by auto margins", async () => {
  const page = await read("frontend/src/pages/ReplaceList.tsx");
  expect(page).not.toContain("mx-auto");
  expect(page).toContain("className={VIEW_HEAD_COLUMN}");
  expect(page).toContain("className={`${VIEW_COLUMN} space-y-4`}");
});
