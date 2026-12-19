import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { QUEUE_PAGE, appendPage, hasMorePages, patchQueueRow, progressLine, queueRowFields, queueCounts, queueFilters, queueQuery, queryableFolder, rememberedQueue, shouldFetchNextPage } from "../src/lib/queuePaging";
import type { Facet, Track } from "../src/lib/types";

const purpose: Facet = { id: 1, key: "purpose", label: "Θεραπευτικός στόχος", multi: true, sort_order: 0, values: [] };
const mood: Facet = { id: 2, key: "mood", label: "Διάθεση", multi: true, sort_order: 1, values: [] };
const track = (id: number): Track => ({ id, file_name: `${id}.mp3`, absolute_path: `/${id}.mp3`, extension: "mp3", play_count: 0, missing: false });

describe("queue filters", () => {
  test("the DJ can audition recent imports, including rated tracks, within a folder", () => {
    const recent = queueFilters([], "dj").find(f => f.q === "added:7d");
    expect(recent?.label).toBe("Προσθήκες 7 ημερών");
    expect(queueFilters([], "dj")[0].q).toBe("");
    expect(queueFilters([], "therapy").some(f => f.q === "added:7d")).toBe(false);
    expect(queueQuery(recent!.q, "New tracks")).toBe('added:7d folder:"New tracks/"');
  });

  test("therapy filters are built from the vocabularies", () => {
    expect(queueFilters([purpose, mood], "therapy")).toEqual([
      { label: "Όλα", q: "" },
      { label: "Χωρίς χαρακτηρισμό", q: "untagged" },
      { label: "Υπό δοκιμή", q: "testing" },
      { label: "Για έλεγχο", q: "status:unknown" },
      { label: "Χωρίς Θεραπευτικός στόχος", q: "-purpose:*" },
      { label: "Χωρίς Διάθεση", q: "-mood:*" },
    ]);
  });

  test("DJ keeps its bridge queue and its wording; «Μεγάλο blend» read a retired field and is gone", () => {
    const dj = queueFilters([purpose], "dj");
    expect(dj).toContainEqual({ label: "Δοκιμή", q: "testing" });
    expect(dj).toContainEqual({ label: "Υποψήφιες γέφυρες", q: "role:bridge" });
    expect(dj.map(f => f.label)).not.toContain("Μεγάλο blend");
    // «Χρειάζονται downbeat» stands after the fast-rating catch-up, in the DJ profile only; it is not a progress queue.
    expect(dj.map(f => f.q).slice(4, 7)).toEqual(["role:bridge", "no_energy -never_played", "needs_downbeat"]);
    expect(dj).toContainEqual({ label: "Χρειάζονται downbeat", q: "needs_downbeat" });
    expect(queueFilters([purpose], "therapy").map(f => f.q)).not.toContain("needs_downbeat");
    const page = readFileSync(new URL("../src/pages/TaggingQueue.tsx", import.meta.url), "utf8");
    expect(page).toContain("needs_downbeat: AudioWaveform,");
    expect(page).toContain("const PROGRESS_QUEUE = /^(untagged|-[a-z][a-z0-9_]*:\\*)$/;");
    expect(/^(untagged|-[a-z][a-z0-9_]*:\*)$/.test("needs_downbeat")).toBe(false);
    expect(dj.map(f => f.q).join(" ")).not.toContain("tolerance");
    expect(dj).toContainEqual({ label: "Χωρίς Θεραπευτικός στόχος", q: "-purpose:*" });
    expect(queueFilters([], "therapy").map(f => f.q)).toEqual(["", "untagged", "testing", "status:unknown"]);
  });

  test("the folder picker leaves out paths the grammar cannot quote", () => {
    expect(queryableFolder('/Users/u/Music/12" Vinyl')).toBe(false);
    expect(queryableFolder("/Users/u/Music/12 Inch")).toBe(true);
    const queue = readFileSync(new URL("../src/pages/TaggingQueue.tsx", import.meta.url), "utf8");
    expect(queue.includes("const usable = list.filter(f => queryableFolder(f.path));")).toBe(true);
    expect(queue.includes("setFolders(usable);")).toBe(true);
  });

  test("queueQuery scopes a filter to a folder, never matching a sibling prefix", () => {
    expect(queueQuery("-purpose:*", "C:/Music/A")).toBe('-purpose:* folder:"C:/Music/A/"');
    expect(queueQuery("", "C:/Music/A/")).toBe('folder:"C:/Music/A/"');
    expect(queueQuery("untagged", "")).toBe("untagged");
    expect(queueQuery("", "")).toBe("");
  });
});

describe("paging", () => {
  test("appendPage keeps order and drops ids already loaded", () => {
    expect(appendPage([1, 2, 3].map(track), [3, 4].map(track)).map(t => t.id)).toEqual([1, 2, 3, 4]);
  });

  test("a short page means the queue is exhausted", () => {
    expect(QUEUE_PAGE).toBe(500);
    expect(hasMorePages(Array.from({ length: 500 }, (_, i) => track(i)))).toBe(true);
    expect(hasMorePages(Array.from({ length: 499 }, (_, i) => track(i)))).toBe(false);
    expect(hasMorePages([])).toBe(false);
  });

  test("the next page is fetched 25 rows before the end, once, and never in shuffle", () => {
    const at = (idx: number, over: Partial<Parameters<typeof shouldFetchNextPage>[0]> = {}) =>
      shouldFetchNextPage({ idx, loaded: 500, hasMore: true, inFlight: false, shuffle: false, ...over });
    expect(at(500 - 26)).toBe(false);
    expect(at(500 - 25)).toBe(true);
    expect(at(499)).toBe(true);
    expect(at(499, { inFlight: true })).toBe(false);
    expect(at(499, { shuffle: true })).toBe(false);
    expect(at(499, { hasMore: false })).toBe(false);
    expect(at(0, { loaded: 0 })).toBe(false);
  });

  test("the header counts the whole queue, not only the loaded pages", () => {
    expect(queueCounts({ idx: 0, loaded: 500, total: 1800, hasMore: true })).toEqual({ remaining: "1800", position: "1 / 1800" });
    expect(queueCounts({ idx: 10, loaded: 500, total: 1800, hasMore: true })).toEqual({ remaining: "1790", position: "11 / 1800" });
    // Tracks that joined the queue after the count was taken still fit.
    expect(queueCounts({ idx: 0, loaded: 510, total: 500, hasMore: false })).toEqual({ remaining: "510", position: "1 / 510" });
    // Before the count arrives (or when it fails) the paged count shows with a "+".
    expect(queueCounts({ idx: 0, loaded: 500, total: null, hasMore: true })).toEqual({ remaining: "500+", position: "1 / 500+" });
    expect(queueCounts({ idx: 0, loaded: 0, total: 0, hasMore: false })).toEqual({ remaining: "0", position: "—" });
  });

  test("progressLine uses Greek digit grouping", () => {
    expect(progressLine(1240, 6800)).toBe("Χαρακτηρισμένα 1.240 / 6.800");
    expect(progressLine(1, 2)).toStartWith("Χαρακτηρισμένα");
  });
});

describe("TaggingQueue wiring", () => {
  const source = readFileSync(new URL("../src/pages/TaggingQueue.tsx", import.meta.url), "utf8");

  // Booleans keep a failure readable (toContain would print the whole page source).
  const has = (text: string) => source.includes(text);

  test("pages by keyset with one in-flight guard and no whole-library request", () => {
    for (const text of ["queueQuery(queue, folder)", "hasMorePages(", "appendPage(", "inFlight: pageInFlight.current", "shouldFetchNextPage({"]) {
      expect([text, has(text)]).toEqual([text, true]);
    }
    // Every request is one page: QUEUE_PAGE is always the limit, never 0 (whole library).
    const calls = source.match(/listTracks\(/g) ?? [];
    const paged = source.match(/listTracks\([^,]*,\s*QUEUE_PAGE,/g) ?? [];
    expect(calls.length).toBeGreaterThan(0);
    expect(paged.length).toBe(calls.length);
  });

  test("the header uses the queue size from trackCount", () => {
    for (const text of ["api.trackCount(q)", "queueCounts({"]) {
      expect([text, has(text)]).toEqual([text, true]);
    }
  });

  test("queue chips are keyed by their unique query, since facet labels can repeat", () => {
    const keys = [...source.matchAll(/filters\.map\([\s\S]{0,200}?key=\{(f\.\w+)\}/g)].map(m => m[1]);
    expect(keys).toEqual(["f.q", "f.q"]);
  });

  test("filters, folders and the preset come from the API", () => {
    for (const text of ["queueFilters(", "listFolders()", 'loadFacetPreset("therapy")', "Φόρτωση προτεινόμενου λεξιλογίου"]) {
      expect([text, has(text)]).toEqual([text, true]);
    }
  });
});

describe("queue row after a profile write", () => {
  test("the saved status replaces the row's loaded status, other rows stay", () => {
    const rows = [{ ...track(1), personal_status: "weapon" }, { ...track(2), personal_status: "weapon" }];
    const next = patchQueueRow(rows, 1, { personal_status: "avoid" });
    expect(next.map(r => r.personal_status)).toEqual(["avoid", "weapon"]);
    expect(rows[0].personal_status).toBe("weapon");
  });

  test("BPM fields patch the queue row too", () => {
    const rows = [{ ...track(1), bpm: 145 }, track(2)];
    const next = patchQueueRow(rows, 1, { bpm_consensus: 72.5, bpm_consensus_sources: "manual:octave" });
    expect(next[0]).toMatchObject({ bpm: 145, bpm_consensus: 72.5, bpm_consensus_sources: "manual:octave" });
    expect(next[1]).toBe(rows[1]);
  });

  test("/tag patches the queue row when a profile write succeeds", () => {
    const page = readFileSync(new URL("../src/pages/TaggingQueue.tsx", import.meta.url), "utf8");
    expect(page).toMatch(/await api\.updateProfile\(current\.id, patch\);\s*setTracks\(rows => patchQueueRow\(rows, current\.id, patch\)\);/);
  });

  test("a stored profile maps onto the row's list fields, a missing one clears them", () => {
    const fields = queueRowFields({ track_id: 1, personal_status: "avoid", energy: 3, notes: "x" });
    expect(fields).toEqual({ personal_status: "avoid", energy: 3, darkness: null, valence: null, melody: null, weirdness: null, set_role: null, psy_substyle: null });
    expect(patchQueueRow([{ ...track(1), personal_status: "weapon" }], 1, fields)[0].personal_status).toBe("avoid");
    expect(queueRowFields(null).personal_status).toBeNull();
  });

  test("/tag patches the row for a controller pad write to any queued track, not only the current one", () => {
    const page = readFileSync(new URL("../src/pages/TaggingQueue.tsx", import.meta.url), "utf8");
    const handler = page.slice(page.indexOf("function onProfileUpdated"), page.indexOf('window.addEventListener("cratemind:profile-updated"'));
    expect(handler).toContain("setTracks(rows => patchQueueRow(rows, trackId, queueRowFields(d.profile)))");
    expect(handler).not.toContain("trackId !== currentIdRef.current) return");
  });

  test("/tag announces its own writes, and a write that names its fields is applied without a read back", () => {
    const page = readFileSync(new URL("../src/pages/TaggingQueue.tsx", import.meta.url), "utf8");
    expect(page).toMatch(/setFlash\(`\$\{current\.title \|\| current\.file_name\}: \$\{label\}`\);\s*\/\/[^\n]*\n\s*announceProfile\(current\.id, patch\);/);
    const handler = page.slice(page.indexOf("function onProfileUpdated"), page.indexOf('window.addEventListener("cratemind:profile-updated"'));
    const patchBranch = handler.slice(handler.indexOf("if (patch) {"), handler.indexOf("api.getTrack(trackId)"));
    expect(patchBranch).toContain("setTracks(rows => patchQueueRow(rows, trackId, patch));");
    expect(patchBranch).toContain("return;");
  });
});

describe("the pages open as they were left", () => {
  test("the tagging page's choices come back for the profile they were made in, and nothing else does", () => {
    const kept = { profile: "dj", queue: "no_energy", folder: "Sets/2026", shuffle: true };
    expect(rememberedQueue(kept, "dj")).toEqual({ queue: "no_energy", folder: "Sets/2026", shuffle: true });
    expect(rememberedQueue(kept, "therapy")).toBeNull();                 // another profile's queues differ
    expect(rememberedQueue(null, "dj")).toBeNull();                      // never chosen: the Settings default
    expect(rememberedQueue({ ...kept, shuffle: "yes" }, "dj")).toBeNull();
    expect(rememberedQueue({ ...kept, folder: 'a"b' }, "dj")?.folder).toBe("");   // a folder the query cannot name
  });
  test("TaggingQueue reads them once, writes them on a change only, and drops a folder that is gone", () => {
    const page = readFileSync(new URL("../src/pages/TaggingQueue.tsx", import.meta.url), "utf8");
    expect(page).toContain('const [remembered] = useState(() => rememberedQueue(getPref("tagQueue"), getPref("libraryProfile")));');
    expect(page).toContain('useState<string>(() => remembered?.queue ?? getPref("defaultQueue"));');
    expect(page).toContain("if (!choicesMounted.current) { choicesMounted.current = true; return; }");
    expect(page).toContain('setPref("tagQueue", { profile: getPref("libraryProfile"), queue, folder, shuffle });');
    expect(page).toContain('setFolder(current => (current && !usable.some(f => f.path === current) ? "" : current));');
    // A new Settings default reaches the remembered record, or it would never show.
    expect(readFileSync(new URL("../src/pages/Settings.tsx", import.meta.url), "utf8"))
      .toContain('if (kept) setPref("tagQueue", { ...kept, queue: value });');
  });
  test("Set Builder opens the set that was open last when the address names none", () => {
    const page = readFileSync(new URL("../src/pages/SetBuilder.tsx", import.meta.url), "utf8");
    expect(page).toContain('const wanted = params.get("id") ? Number(params.get("id")) : getPref("setsLastId");');
    expect(page).toContain('if (setId !== null && getPref("setsLastId") !== setId) setPref("setsLastId", setId);');
    const prefs = readFileSync(new URL("../src/lib/prefs.ts", import.meta.url), "utf8");
    expect(prefs).toContain("setsLastId: null,");
    expect(prefs).toContain("tagQueue: null,");
  });
});
