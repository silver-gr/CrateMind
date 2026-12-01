import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { emptyLibraryCopy, EmptyLibraryGate, EmptyLibraryNotice } from "../src/components/EmptyLibrary";
import { forgetLibraryState, peekLibraryState, refreshLibraryState, subscribeLibraryState, type LibraryState } from "../src/lib/libraryState";
import type { Job } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const lib = (over: Partial<LibraryState> = {}): LibraryState => ({ configured: 0, connected: 0, tracks: 0, job: null, ...over });
const job = (over: Partial<Job> = {}): Job => ({ id: 7, kind: "scan", status: "running", processed: 0, ...over });

afterEach(() => forgetLibraryState());

describe("what an empty page says", () => {
  test("a read that fails is unknown, never an empty library", async () => {
    expect(await refreshLibraryState(async () => { throw new Error("offline"); })).toBeNull();
    expect(peekLibraryState()).toBeNull();
    const html = renderToStaticMarkup(<EmptyLibraryGate><p>δικό μου κείμενο</p></EmptyLibraryGate>);
    expect(html).toBe("<p>δικό μου κείμενο</p>");
  });

  test("an empty library offers the first-run step; a library with tracks says nothing here", () => {
    expect(emptyLibraryCopy(lib({ tracks: 5 }))).toBeNull();
    expect(emptyLibraryCopy(lib())).toMatchObject({ action: "add", title: "Η βιβλιοθήκη σου είναι άδεια", label: "Πρόσθεσε τη μουσική σου" });
    expect(emptyLibraryCopy(lib({ configured: 1 }))).toMatchObject({ action: "folders", title: "Ο φάκελος μουσικής δεν είναι συνδεδεμένος" });
    expect(emptyLibraryCopy(lib({ configured: 1, connected: 1 }))).toMatchObject({ action: "scan", label: "Σάρωση τώρα" });
    expect(emptyLibraryCopy(lib({ configured: 1, connected: 1, job: job() }))).toMatchObject({ action: "progress", title: "Η σάρωση τρέχει" });
  });

  test("the notice is Greek, says the files stay as they are, and never shows a key", () => {
    const html = renderToStaticMarkup(<MemoryRouter><EmptyLibraryNotice library={lib()} /></MemoryRouter>);
    expect(html).toContain("Η βιβλιοθήκη σου είναι άδεια");
    expect(html).toContain("Τα αρχεία σου μένουν στη θέση τους και δεν αλλάζουν.");
    expect(html).toContain(">Πρόσθεσε τη μουσική σου</button>");
    expect(html).not.toMatch(/unscanned|unplugged|library_roots|scan\b/);
    // A folder that cannot be read leads to the folders in Settings, as a link of the app (never a page load).
    const unplugged = renderToStaticMarkup(<MemoryRouter><EmptyLibraryNotice library={lib({ configured: 1 })} /></MemoryRouter>);
    expect(unplugged).toContain('href="/settings?section=folders"');
  });

  test("the gate waits while the state is unknown, shows the notice for an empty library and the page's own words otherwise", async () => {
    const own = <p>Κανένα track δεν ταιριάζει</p>;
    const render = () => renderToStaticMarkup(<MemoryRouter><EmptyLibraryGate>{own}</EmptyLibraryGate></MemoryRouter>);
    expect(render()).toContain('role="status"');
    expect(render()).not.toContain("Κανένα track δεν ταιριάζει");
    await refreshLibraryState(async () => lib());
    expect(render()).toContain("Η βιβλιοθήκη σου είναι άδεια");
    expect(render()).not.toContain("Κανένα track δεν ταιριάζει");
    await refreshLibraryState(async () => lib({ configured: 1, connected: 1, tracks: 12 }));
    expect(render()).toBe("<p>Κανένα track δεν ταιριάζει</p>");
  });

  test("every page that can be empty asks the gate, and the Library table no longer says «Τρέξε scan»", () => {
    for (const file of ["components/TrackTable.tsx", "pages/Dashboard.tsx", "pages/Artists.tsx", "pages/TaggingQueue.tsx", "pages/PhraseFinder.tsx",
      "pages/Duplicates.tsx", "pages/EnergyMaps.tsx", "pages/KeyHarmony.tsx", "pages/PlayHistory.tsx", "pages/Names.tsx"]) {
      expect([file, read(file).includes("<EmptyLibraryGate")]).toEqual([file, true]);
    }
    const table = read("components/TrackTable.tsx");
    expect(table).not.toContain("Τρέξε scan");
    expect(table).toContain("Κανένα track δεν ταιριάζει εδώ. Χαλάρωσε το φίλτρο ή άλλαξε την αναζήτηση.");
    expect(read("pages/Duplicates.tsx")).not.toContain("για scan της βιβλιοθήκης");
    // «Άδεια ουρά» stays for a library with tracks; a queue confirmed empty asks the gate first.
    expect(read("pages/TaggingQueue.tsx")).toContain("queueTotal === 0 ? (");
  });

  test("the Dashboard's tiles show «…» only while loading, and it reloads its counts when a scan ends", () => {
    const page = read("pages/Dashboard.tsx");
    expect(page).toContain('value: stats["tracks"] !== undefined ? total - untaggedCt : "…"');
    expect(page).toContain('value: cratesLoaded ? crates.length : "…"');
    expect(page).not.toContain('crates.length > 0 ? crates.length : "…"');
    expect(page).toContain('{stats["tracks"] === 0 && <EmptyLibraryGate>{null}</EmptyLibraryGate>}');
    // Only a library that read empty reloads its counts at a scan's end; one with tracks keeps today's cost.
    expect(page).toContain("readEmpty.current = stats[\"tracks\"] === 0;");
    expect(page).toContain("if (analysisTick > 0 && readEmpty.current) load();");
    expect(page).not.toContain("}, [load, analysisTick]);");
  });

  test("a page that shows the state keeps the last answer while it is read again; with no page it is forgotten", async () => {
    const api = await import("../src/lib/api");
    const known = lib({ configured: 1, connected: 1, tracks: 12 });
    await refreshLibraryState(async () => known);
    // The re-read a mounted page triggers (never answered here, so the kept value is what a page would show meanwhile).
    const settings = spyOn(api.api, "settings").mockReturnValue(new Promise(() => {}));
    const count = spyOn(api.api, "trackCount").mockReturnValue(new Promise(() => {}));
    let told = 0;
    const off = subscribeLibraryState(() => { told += 1; });
    try {
      forgetLibraryState();
      expect(peekLibraryState()).toBe(known);
      expect(told).toBe(0);
      expect(settings).toHaveBeenCalledTimes(1);
    } finally {
      off();
      settings.mockRestore(); count.mockRestore();
    }
    forgetLibraryState();
    expect(peekLibraryState()).toBeUndefined();
  });

  test("the Duplicates button is Greek while it runs", () => {
    expect(read("pages/Duplicates.tsx")).not.toContain("Scan…");
    expect(read("pages/Duplicates.tsx")).toContain('{scanning ? "Εντοπισμός…" : "Εντοπισμός"}');
  });
});
