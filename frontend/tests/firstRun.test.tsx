import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { ChooseFolder, ScanProgress, WebHint } from "../src/components/FirstRun";
import { api } from "../src/lib/api";
import {
  analysingCount,
  armFirstRunScan,
  beginFirstRun,
  closeFirstRun,
  FIRST_RUN_KEY,
  FIRST_RUN_RANGE,
  firstRunOpen,
  firstRunRecord,
  firstRunView,
  firstScanLine,
  firstScanPhase,
  NoFolderConnected,
  openFirstRun,
  opensAtLaunch,
  parseFirstRun,
  rangesForFirstScan,
  scanAdded,
  resetFirstRunForTests,
  saveFirstFolders,
  settleFirstRun,
  startFirstScan,
} from "../src/lib/firstRun";
import { forgetLibraryState, libraryKind, readLibraryState, type LibraryState } from "../src/lib/libraryState";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { getPref, resetPrefs, setPref } from "../src/lib/prefs";
import { TEMPO_RANGE_LABELS } from "../src/lib/tempoRanges";
import type { Job } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const lib = (over: Partial<LibraryState> = {}): LibraryState => ({ configured: 0, connected: 0, tracks: 0, job: null, ...over });
const job = (over: Partial<Job> = {}): Job => ({ id: 7, kind: "scan", status: "running", processed: 0, ...over });

/** The per-device storage as one in-memory map (the desktop app's file, the web runner's localStorage). */
let stored: Map<string, string>;
let spies: ReturnType<typeof spyOn>[] = [];
beforeEach(() => {
  stored = new Map();
  spies = [
    spyOn(preferenceStorage, "getItem").mockImplementation(key => stored.get(key) ?? null),
    spyOn(preferenceStorage, "setItem").mockImplementation((key, value) => { stored.set(key, value); }),
    spyOn(preferenceStorage, "removeItem").mockImplementation(key => { stored.delete(key); }),
  ];
  resetFirstRunForTests();
  resetPrefs();
});
afterEach(async () => {
  for (const spy of spies) spy.mockRestore();
  forgetLibraryState();
  resetFirstRunForTests();
});

describe("the library's state", () => {
  test("empty needs no folder and no track; a folder or a track makes it something else", () => {
    expect(libraryKind(lib())).toBe("empty");
    expect(libraryKind(lib({ configured: 1 }))).toBe("unplugged");
    expect(libraryKind(lib({ configured: 1, connected: 1 }))).toBe("unscanned");
    expect(libraryKind(lib({ tracks: 1 }))).toBe("ready");
    expect(libraryKind(lib({ configured: 2, connected: 2, tracks: 4526 }))).toBe("ready");
  });

  test("desktop counts the folders of the app's config, the web runner the folders of the environment", async () => {
    const settings = spyOn(api, "settings").mockResolvedValue({ library_roots: [] });
    const config = spyOn(api, "desktopConfig").mockResolvedValue({ version: 1, revision: "r", library_roots: [
      { root_key: "k", logical_prefix: "/Volumes/Music", logical_flavor: "posix", local_prefix: "/Volumes/Music", enabled: true },
    ] });
    const count = spyOn(api, "trackCount").mockResolvedValue({ count: 0 });
    const status = spyOn(api, "scanStatus").mockResolvedValue(null);
    try {
      expect(await readLibraryState(true)).toEqual({ configured: 1, connected: 0, tracks: 0, job: null });
      expect(await readLibraryState(false)).toEqual({ configured: 0, connected: 0, tracks: 0, job: null });
      expect(config).toHaveBeenCalledTimes(1);
      // No folder can be read, so no job is asked for.
      expect(status).not.toHaveBeenCalled();
      settings.mockResolvedValue({ library_roots: ["/music"] });
      status.mockResolvedValue(job({ status: "running" }));
      expect((await readLibraryState(false)).job?.id).toBe(7);
      status.mockResolvedValue(job({ status: "done" }));
      expect((await readLibraryState(false)).job).toBeNull();
      // A library with tracks never asks for the job.
      status.mockClear();
      count.mockResolvedValue({ count: 3 });
      expect(await readLibraryState(false)).toEqual({ configured: 1, connected: 1, tracks: 3, job: null });
      expect(status).not.toHaveBeenCalled();
    } finally {
      for (const spy of [settings, config, count, status]) spy.mockRestore();
    }
  });

});

describe("the first-run step's stage", () => {
  test("an install that never had the key opens nothing and reads nothing", () => {
    const settings = spyOn(api, "settings");
    const count = spyOn(api, "trackCount");
    try {
      expect(firstRunRecord()).toBeNull();
      expect(firstRunOpen()).toBe(false);
      expect(settings).not.toHaveBeenCalled();
      expect(count).not.toHaveBeenCalled();
      expect(stored.has(FIRST_RUN_KEY)).toBe(false);
    } finally {
      settings.mockRestore(); count.mockRestore();
    }
  });

  test("stored values are read whole; anything else is no record", () => {
    expect(parseFirstRun(null)).toBeNull();
    expect(parseFirstRun("")).toBeNull();
    expect(parseFirstRun("{")).toBeNull();
    expect(parseFirstRun('{"stage":"later"}')).toBeNull();
    expect(parseFirstRun('{"stage":"ask"}')).toEqual({ stage: "ask" });
    expect(parseFirstRun('{"stage":"scan","range":"mixed"}')).toEqual({ stage: "scan", range: "mixed" });
    // The therapy window is never a folder's range.
    expect(parseFirstRun('{"stage":"scan","range":"therapy"}')).toEqual({ stage: "scan" });
    expect(opensAtLaunch(null)).toBe(false);
    expect(opensAtLaunch({ stage: "ask" })).toBe(true);
    expect(opensAtLaunch({ stage: "scan" })).toBe(true);
    expect(opensAtLaunch({ stage: "closed" })).toBe(false);
  });

  test("the first-launch question starts it; «Αργότερα» ends it for good and an empty page opens it again", () => {
    beginFirstRun();
    expect(firstRunOpen()).toBe(true);
    expect(JSON.parse(stored.get(FIRST_RUN_KEY)!)).toEqual({ stage: "ask" });
    closeFirstRun(true);
    expect(firstRunOpen()).toBe(false);
    expect(JSON.parse(stored.get(FIRST_RUN_KEY)!)).toEqual({ stage: "closed" });
    // The next launch reads the storage again: nothing opens by itself.
    resetFirstRunForTests();
    expect(firstRunOpen()).toBe(false);
    openFirstRun();
    expect(firstRunOpen()).toBe(true);
    expect(JSON.parse(stored.get(FIRST_RUN_KEY)!)).toEqual({ stage: "closed" });
  });

  test("leaving without «Αργότερα» keeps it for the next launch", () => {
    beginFirstRun();
    closeFirstRun();
    expect(firstRunOpen()).toBe(false);
    resetFirstRunForTests();
    expect(firstRunOpen()).toBe(true);
  });

  test("the scan asked for before the restart is still asked for after it", () => {
    beginFirstRun();
    armFirstRunScan("slow");
    expect(JSON.parse(stored.get(FIRST_RUN_KEY)!)).toEqual({ stage: "scan", range: "slow" });
    // The restart: a new page, the same per-device storage.
    resetFirstRunForTests();
    expect(firstRunRecord()).toEqual({ stage: "scan", range: "slow" });
    expect(firstRunOpen()).toBe(true);
    expect(firstRunView(true, undefined, true)).toBe("scan");
  });

  test("a range chosen before a start that failed is kept by «Σάρωση τώρα» and by «Αργότερα», and dropped once a scan was taken", () => {
    armFirstRunScan("mixed");
    // The automatic start failed and the user left; later an empty page's «Σάρωση τώρα» opens the step again.
    closeFirstRun();
    openFirstRun(true);
    expect(firstRunRecord()).toEqual({ stage: "scan", range: "mixed" });
    // «Αργότερα» on the error panel, then «Σάρωση τώρα» at a later launch.
    closeFirstRun(true);
    expect(JSON.parse(stored.get(FIRST_RUN_KEY)!)).toEqual({ stage: "closed", range: "mixed" });
    resetFirstRunForTests();
    expect(firstRunOpen()).toBe(false);
    openFirstRun(true);
    expect(firstRunRecord()).toEqual({ stage: "scan", range: "mixed" });
    // The backend took the scan (the range is on the folder by then): nothing is carried any more.
    settleFirstRun(true);
    expect(JSON.parse(stored.get(FIRST_RUN_KEY)!)).toEqual({ stage: "closed" });
    // Without a range «Σάρωση τώρα» stores none.
    openFirstRun(true);
    expect(firstRunRecord()).toEqual({ stage: "scan" });
  });

  test("the key is one the desktop preference file accepts", () => {
    // preferenceStorage.load() refuses any key outside this pattern, and the whole file with it.
    expect(FIRST_RUN_KEY).toMatch(/^(cratemind|cm:)/);
  });

  test("what the step shows", () => {
    expect(firstRunView(false, undefined, true)).toBe("loading");
    expect(firstRunView(false, null, true)).toBe("failed");
    expect(firstRunView(false, lib(), true)).toBe("choose");
    expect(firstRunView(false, lib(), false)).toBe("web");
    expect(firstRunView(false, lib({ configured: 1 }), true)).toBe("unplugged");
    expect(firstRunView(false, lib({ configured: 1, connected: 1 }), true)).toBe("scan");
    // An existing library: nothing, on desktop and in the web runner alike.
    expect(firstRunView(false, lib({ configured: 1, connected: 1, tracks: 4526 }), true)).toBe("none");
    expect(firstRunView(false, lib({ tracks: 1 }), false)).toBe("none");
    // A scan this page follows keeps its panel when the first tracks arrive.
    expect(firstRunView(true, lib({ configured: 1, connected: 1, tracks: 300 }), true)).toBe("scan");
  });
});

describe("starting the first scan", () => {
  test("the chosen range goes to the listed folders that have none, and never over a folder's own", () => {
    expect(FIRST_RUN_RANGE).toBe("mixed");
    const current = { "/a": "psy" as const };
    expect(rangesForFirstScan(["/a", "/b"], current, "mixed")).toEqual({ "/a": "psy", "/b": "mixed" });
    expect(rangesForFirstScan(["/a"], current, "mixed")).toBe(current);
    expect(rangesForFirstScan(["/a", "/b"], current, undefined)).toBe(current);
  });

  test("it writes the range, starts one scan for two callers, settles the stage and follows the job", async () => {
    setPref("libraryProfile", "dj");
    armFirstRunScan("mixed");
    const settings = spyOn(api, "settings").mockResolvedValue({ library_roots: ["/Users/x/Music"] });
    const started = spyOn(api, "startScan").mockResolvedValue(job({ status: "pending" }));
    const status = spyOn(api, "scanStatus").mockResolvedValue(job({ status: "done" }));
    // The job's follower announces its end on the window (lib/bpmUpdates.ts); bun has none.
    const events: string[] = [];
    (globalThis as { window?: unknown }).window = { dispatchEvent: (event: Event) => { events.push(event.type); return true; } };
    try {
      const [first, second] = await Promise.all([startFirstScan(), startFirstScan()]);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(events).toEqual(["cratemind:analysis-finished"]);
      expect(status).toHaveBeenCalledWith(7);
      expect(first).toBe(second);
      expect(started).toHaveBeenCalledTimes(1);
      // «Fingerprint στα νέα tracks» is on by default, so the first scan fingerprints what it adds.
      expect(started.mock.calls[0]).toEqual([undefined, "delta", { tempoRange: "psy", rootRanges: { "/Users/x/Music": "mixed" }, fingerprintNew: true }]);
      expect(getPref("tempoRangeByRoot")).toEqual({ "/Users/x/Music": "mixed" });
      // The app's default range is left alone: only the folder's own range is written.
      expect(getPref("djTempoRange")).toBe("psy");
      expect(firstRunRecord()).toEqual({ stage: "closed" });
    } finally {
      delete (globalThis as { window?: unknown }).window;
      for (const spy of [settings, started, status]) spy.mockRestore();
    }
  });

  test("therapy scans with its own window and writes no folder range", async () => {
    setPref("libraryProfile", "therapy");
    armFirstRunScan("mixed");
    const settings = spyOn(api, "settings").mockResolvedValue({ library_roots: ["/music"] });
    const started = spyOn(api, "startScan").mockResolvedValue(job({ status: "pending" }));
    const status = spyOn(api, "scanStatus").mockResolvedValue(job({ status: "done" }));
    try {
      await startFirstScan();
      expect(started.mock.calls[0]).toEqual([undefined, "delta", { tempoRange: "therapy", rootRanges: {}, fingerprintNew: true }]);
      expect(getPref("tempoRangeByRoot")).toEqual({});
    } finally {
      for (const spy of [settings, started, status]) spy.mockRestore();
    }
  });

  test("with no folder connected it starts nothing and stays armed for the next try", async () => {
    armFirstRunScan("mixed");
    const settings = spyOn(api, "settings").mockResolvedValue({ library_roots: [] });
    const started = spyOn(api, "startScan");
    try {
      await expect(startFirstScan()).rejects.toBeInstanceOf(NoFolderConnected);
      expect(started).not.toHaveBeenCalled();
      expect(firstRunRecord()).toEqual({ stage: "scan", range: "mixed" });
      expect(new NoFolderConnected().message).toMatch(/[α-ω]/);
    } finally {
      settings.mockRestore(); started.mockRestore();
    }
  });

  test("a scan the backend refused stays armed too", async () => {
    armFirstRunScan();
    const settings = spyOn(api, "settings").mockResolvedValue({ library_roots: ["/music"] });
    const started = spyOn(api, "startScan").mockRejectedValue(new Error("409: Εκτελείται ήδη άλλη εργασία (#3). Περίμενε να ολοκληρωθεί."));
    try {
      await expect(startFirstScan()).rejects.toThrow("Εκτελείται ήδη άλλη εργασία");
      expect(firstRunRecord()).toEqual({ stage: "scan" });
    } finally {
      settings.mockRestore(); started.mockRestore();
    }
  });
});

describe("saving the first folder", () => {
  const roots = [{ root_key: "k", logical_prefix: "/Users/x/Music", logical_flavor: "posix" as const, local_prefix: "/Users/x/Music", enabled: true }];

  test("the scan is asked for and on disk before playback stops and the folder is saved", async () => {
    const calls: string[] = [];
    const flush = spyOn(preferenceStorage, "flush").mockImplementation(async () => {
      // Awaited: the save must not start before this resolves.
      await new Promise(resolve => setTimeout(resolve, 5));
      calls.push(`flush ${stored.get(FIRST_RUN_KEY)}`);
    });
    const patch = spyOn(api, "patchDesktopConfig").mockImplementation(async sent => {
      calls.push("patch");
      return { version: 1, revision: "r", library_roots: sent };
    });
    try {
      await saveFirstFolders(roots, "slow", () => { calls.push("stop"); });
      expect(calls).toEqual(['flush {"stage":"scan","range":"slow"}', "stop", "patch"]);
      expect(patch.mock.calls[0]).toEqual([roots]);
      expect(firstRunRecord()).toEqual({ stage: "scan", range: "slow" });
    } finally {
      flush.mockRestore(); patch.mockRestore();
    }
  });

  test("a save the backend refused goes back to the question, and a failed flush never reaches the save", async () => {
    const flush = spyOn(preferenceStorage, "flush").mockResolvedValue(undefined);
    const patch = spyOn(api, "patchDesktopConfig").mockRejectedValue(new Error("409: Η ρύθμιση άλλαξε αλλού."));
    let stopped = 0;
    try {
      await expect(saveFirstFolders(roots, "mixed", () => { stopped += 1; })).rejects.toThrow("Η ρύθμιση άλλαξε αλλού");
      expect(JSON.parse(stored.get(FIRST_RUN_KEY)!)).toEqual({ stage: "ask" });
      patch.mockClear();
      flush.mockRejectedValue(new Error("Δεν ήταν δυνατή η αποθήκευση των προτιμήσεων."));
      await expect(saveFirstFolders(roots, "mixed", () => { stopped += 1; })).rejects.toThrow("αποθήκευση των προτιμήσεων");
      expect(patch).not.toHaveBeenCalled();
      expect(stopped).toBe(1);
      expect(firstRunRecord()).toEqual({ stage: "ask" });
    } finally {
      flush.mockRestore(); patch.mockRestore();
    }
  });
});

describe("where the scan stands, in plain Greek", () => {
  test("the walk through the folders, then the analysis, then the end", () => {
    expect(firstScanPhase(job({ status: "pending" }))).toBe("waiting");
    expect(firstScanPhase(job({ message: "checking file changes" }))).toBe("scanning");
    expect(firstScanPhase(job({ message: "scanning library" }))).toBe("scanning");
    expect(firstScanPhase(job({ message: null }))).toBe("scanning");
    expect(firstScanPhase(job({ message: "analyzing 4812 new tracks" }))).toBe("analysing");
    expect(firstScanPhase(job({ message: "analyzed 12, failed 0, essentia 0, validation failed 0" }))).toBe("analysing");
    expect(firstScanPhase(job({ status: "done" }))).toBe("done");
    expect(firstScanPhase(job({ status: "error" }))).toBe("failed");
    expect(analysingCount(job({ message: "analyzing 4812 new tracks" }))).toBe(4812);
    expect(analysingCount(job({ message: "analyzed 12, failed 0, essentia 0, validation failed 0" }))).toBeNull();
    expect(analysingCount(null)).toBeNull();
    // A scan that found nothing must not be told as «your tracks are in the Library».
    expect(scanAdded(job({ status: "done", message: "added 0, updated 0, unchanged 0, missing 0, skipped duplicates 0" }))).toBe(0);
    expect(scanAdded(job({ status: "done", message: "added 4812, updated 0, unchanged 0, missing 0, skipped duplicates 3, analyzed 4812, analysis failed 0" }))).toBe(4812);
    expect(scanAdded(job({ status: "running", message: "added 3, updated 0" }))).toBeNull();
    expect(scanAdded(job({ status: "done", message: null }))).toBeNull();
  });

  test("the scanning messages are the worker's own", () => {
    const worker = readFileSync(new URL("../../backend/app/jobs/worker.py", import.meta.url), "utf8");
    expect(worker).toContain('job.message = "checking file changes" if mode == "delta" else "scanning library"');
    expect(worker).toContain('job.message = f"analyzing {len(added_ids)} new tracks"');
    expect(worker).toContain("msg = (f\"added {stats['added']}, updated {stats['updated']}, \"");
  });

  test("every line is Greek and none carries the worker's English", () => {
    const lines = [
      firstScanLine(job({ status: "pending" })),
      firstScanLine(job({ message: "checking file changes", processed: 0 })),
      firstScanLine(job({ message: "checking file changes", processed: 1200 })),
      firstScanLine(job({ message: "analyzing 4812 new tracks", processed: 0, total: 4812 })),
      firstScanLine(job({ message: "analyzed 12, failed 0, essentia 0, validation failed 0", processed: 12, total: 14436 })),
      firstScanLine(job({ message: "Σε παύση όσο παίζει ένα deck", processed: 12, total: 14436 })),
      firstScanLine(job({ status: "done", message: "added 4812, updated 0, unchanged 0, missing 0, skipped duplicates 3, analyzed 4812, analysis failed 0" })),
      firstScanLine(job({ status: "error", error: null })),
    ];
    expect(lines).toEqual([
      "Σε αναμονή…",
      "Σάρωση του φακέλου…",
      "Σάρωση: 1.200 αρχεία ως τώρα",
      "Ανάλυση: 0 από 4.812 βήματα",
      "Ανάλυση: 12 από 14.436 βήματα",
      "Ανάλυση: σε παύση όσο παίζει ένα deck",
      "Προστέθηκαν: 4812, Ενημερώθηκαν: 0, Αμετάβλητα: 0, Λείπουν: 0, Παραλείφθηκαν διπλότυπα: 3, Αναλύθηκαν: 4812, Αποτυχίες ανάλυσης: 0",
      "Η σάρωση σταμάτησε με σφάλμα",
    ]);
    for (const line of lines) expect(line).not.toMatch(/analyz|scanning|checking|failed/i);
  });
});

describe("the step's screens", () => {
  const inRouter = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);

  test("a DJ chooses the folder and a BPM range that starts on «Μικτό», with the styles each range suits", () => {
    setPref("libraryProfile", "dj");
    const html = inRouter(<ChooseFolder />);
    expect(html).toContain("Πρόσθεσε τη μουσική σου");
    expect(html).toContain("δεν τα μετακινεί, δεν τα σβήνει και δεν αλλάζει τα tags τους");
    expect(html).toContain("Επιλογή φακέλου…");
    // Every range Settings offers, the proposed one pressed, and never the psytrance one by default.
    for (const key of ["mixed", "psy", "slow"] as const) expect(html).toContain(TEMPO_RANGE_LABELS[key]);
    expect(html).toMatch(new RegExp(`aria-pressed="true"[^>]*>${TEMPO_RANGE_LABELS.mixed.replace(/[()]/g, "\\$&")}<`));
    expect(html).toContain("House, techno, trance, drum &amp; bass");
    // What happens next, before the user commits: the restart, the scan, the hours of analysis, and that they can browse.
    expect(html).toContain("κλείνει για λίγα δευτερόλεπτα και ξανανοίγει με τον φάκελό σου");
    expect(html).toContain("σε μεγάλη συλλογή κρατά ώρες");
    expect(html).toContain("μπορείς ήδη να βλέπεις και να ακούς τα κομμάτια σου");
    expect(html).toContain(">Αργότερα</button>");
    // Nothing can start before a folder is picked.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Έναρξη σάρωσης<\/button>/);
  });

  test("therapy is not asked for a range (its window is fixed)", () => {
    setPref("libraryProfile", "therapy");
    const html = inRouter(<ChooseFolder />);
    expect(html).not.toContain("Εύρος BPM");
    expect(html).toContain("2 · Τι θα γίνει");
  });

  test("the range texts say what each range gets wrong, with numbers that match the ranges", () => {
    const source = read("components/FirstRun.tsx");
    const ranges = readFileSync(new URL("../../backend/app/services/tempo_ranges.py", import.meta.url), "utf8");
    expect(ranges).toContain('"psy": _multilag("psy", 133, 286)');
    expect(ranges).toContain('"mixed": _multilag("mixed", 118, 250)');
    expect(ranges).toContain('"slow": _multilag("slow", 70, 125)');
    expect(source).toContain("Κάτω από 118 BPM το tempo διαβάζεται διπλό.");
    expect(source).toContain("Ένα house κομμάτι στα 124 BPM θα διαβαζόταν 248.");
    expect(source).toContain("Ό,τι είναι πάνω από 125 BPM διαβάζεται στο μισό.");
  });

  test("the web runner gets an honest hint and no folder button", () => {
    const html = inRouter(<WebHint />);
    expect(html).toContain("έκδοση ανάπτυξης (web)");
    expect(html).toContain("CRATEMIND_LIBRARY_ROOTS");
    expect(html).toContain('href="/settings?section=folders"');
    expect(html).not.toContain("Επιλογή φακέλου");
  });

  test("the scan's panel says what happens next and that the user need not wait", () => {
    const html = inRouter(<ScanProgress autoStart={false} running={job({ message: "checking file changes", processed: 300 })} />);
    expect(html).toContain("Η σάρωση τρέχει");
    expect(html).toContain("Σάρωση: 300 αρχεία ως τώρα");
    expect(html).toContain("Πρώτα η σάρωση.");
    expect(html).toContain("Μετά η ανάλυση.");
    expect(html).toContain("Σε μεγάλη συλλογή κρατά ώρες");
    expect(html).toContain("Δεν χρειάζεται να περιμένεις.");
    expect(html).toContain("«Ανάλυση · μόνο νέα»");
    // A quit during the walk leaves files outside: the panel says how the rest come in.
    expect(html).toContain("τα υπόλοιπα του φακέλου μπαίνουν με το «Έλεγχος αλλαγών»");
    expect(html).toContain('href="/settings?section=scan"');
    expect(html).toContain("Τα αρχεία ήχου δεν τροποποιούνται.");
    expect(html).toContain(">Άνοιγμα των Αρχείων</button>");
    const none = inRouter(<ScanProgress autoStart={false} running={job({ status: "done", message: "added 0, updated 0, unchanged 0, missing 0, skipped duplicates 0" })} />);
    expect(none).toContain("Η σάρωση δεν βρήκε κομμάτια");
    expect(none).not.toContain("Τα κομμάτια σου είναι στα Αρχεία");
    // A folder that is there but was never scanned: the step offers the scan and starts nothing by itself.
    const idle = inRouter(<ScanProgress autoStart={false} running={null} />);
    expect(idle).toContain("Ο φάκελός σου είναι έτοιμος για σάρωση");
    expect(idle).toContain(">Έναρξη σάρωσης</button>");
  });

  test("the two buttons the panel names exist in Settings", () => {
    expect(read("pages/Settings.tsx")).toContain("Ανάλυση · μόνο νέα");
    expect(read("pages/Settings.tsx")).toContain('"Έλεγχος αλλαγών"');
  });

  test("the app shows the step in the pages' place, after the first-launch question", () => {
    const app = read("app/App.tsx");
    expect(app).toContain("{!profileChosen ? <ProfileChooser /> : firstRun ? <FirstRun /> : one || returning ? null : <PageTransition");
    const chooser = read("components/ProfileChooser.tsx");
    expect(chooser.indexOf("beginFirstRun();")).toBeGreaterThan(0);
    expect(chooser.indexOf("beginFirstRun();")).toBeLessThan(chooser.indexOf('setPref("profileChosen", true);'));
    // Only the question (and a click on an empty page) ever opens it.
    for (const file of ["lib/prefs.ts", "main.tsx", "components/layout/AppShell.tsx"]) expect(read(file)).not.toContain("beginFirstRun");
  });

  test("the folder is saved with the same record Settings writes, through the one armed save", () => {
    const step = read("components/FirstRun.tsx");
    const settings = read("components/DesktopLibrarySettings.tsx");
    expect(settings).toContain("await save(withPicked(config.library_roots, picked, counts));");
    expect(read("lib/musicFolders.ts")).toContain("newLibraryRoot(path)");
    expect(step).toContain("await saveFirstFolders([...config.library_roots, ...picked.map(newLibraryRoot)], dj ? range : undefined, stopMediaPlayback);");
    // Nothing else in the step saves the folders.
    expect(step).not.toContain("patchDesktopConfig");
  });

  test("a leftover scan stage waits for a fresh read, and a scan that already runs is never started again", () => {
    // No DOM here, so effects cannot run: these pin the two lines the behaviour hangs on (not the behaviour itself).
    const step = read("components/FirstRun.tsx");
    expect(step).toContain("const [fresh, setFresh] = useState(!autoStart);");
    expect(step).toContain("firstRunView(scanning, fresh ? library : undefined, desktop)");
    expect(step).toContain("const [auto] = useState(autoStart && !running);");
    expect(step).toContain("useEffect(() => { if (auto) start(); }, [auto, start]);");
    // On that fresh read a library with tracks shows nothing, and the step closes itself.
    expect(firstRunView(false, lib({ configured: 1, connected: 1, tracks: 2000 }), true)).toBe("none");
  });
});
