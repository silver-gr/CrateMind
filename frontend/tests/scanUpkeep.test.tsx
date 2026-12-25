import { afterEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";

// As tests/topBar.test.ts: Vite supplies these emitted module URLs in-app, and the Maximizer flag and stand-in engine
// match tests/masterHost.test.ts, which shares this process.
mock.module("../src/lib/audio/peak-limiter.worklet.js?worker&url", () => ({ default: "/test/peak-limiter.worklet.js" }));
mock.module("../src/lib/audio/master-tap.worklet.js?worker&url", () => ({ default: "/test/master-tap.worklet.js" }));
mock.module("../src/lib/audio/masterTap.worker.ts?worker&url", () => ({ default: "/test/masterTap.worker.js" }));
(globalThis as { __MAXIMIZER__?: boolean }).__MAXIMIZER__ = true;
mock.module("virtual:maximizer-engine", () => ({ loadMaximizer: async () => new ArrayBuffer(8), createMaximizer: () => { throw new Error("not stubbed"); } }));

const { ScanChip, scanChipText, scanState, analysisChipText } = await import("../src/components/layout/TopBar");
const { ScanStopRow, scanProgressText } = await import("../src/components/AnalysisRunControls");
const { ScanMusicFab } = await import("../src/components/library/LibraryActionFabs");
const { canStopScan, scanPhase, wasStopped } = await import("../src/lib/analysisRun");
const { jobMark } = await import("../src/lib/jobMark");
const { translateJobMessage } = await import("../src/lib/labels");
const {
  DECK_PAUSE, ESTIMATE_MIN_MS, jobSecondsLeft, jobToastId, observeJob, oneAtATime, runningJob, setRunningJob, timeLeftText, waitingText,
} = await import("../src/lib/jobRun");
const { scanMissingCount } = await import("../src/lib/relink");

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const walk = { id: 7, kind: "scan", status: "running", processed: 1240, total: 0, message: "checking file changes" };
const analysing = { id: 7, kind: "scan", status: "running", processed: 41, total: 100, message: "analyzed 20, failed 0, essentia 0, validation failed 0" };

afterEach(() => { setRunningJob(null); observeJob(null); });

describe("the scan chip in the top bar", () => {
  test("a walk shows the files read and no percent; the analysis of the new tracks shows its share", () => {
    expect(scanState(walk)).toEqual({ files: 1240, percent: null, waiting: false });
    expect(scanState(analysing)).toEqual({ files: 0, percent: 41, waiting: false });
    expect(scanState({ ...analysing, message: DECK_PAUSE })?.waiting).toBe(true);
    expect(scanState({ ...walk, status: "pending", processed: 0 })).toEqual({ files: 0, percent: null, waiting: false });
    expect(scanState({ ...walk, status: "done" })).toBeNull();
    expect(scanState({ ...walk, kind: "analyze" })).toBeNull();
    expect(scanState(null)).toBeNull();
  });

  test("its words are Greek and say where the stop is; an estimate shows only when one was given", () => {
    expect(scanChipText({ files: 1240, percent: null, waiting: false }).value).toBe("1.240");
    expect(scanChipText({ files: 1240, percent: null, waiting: false }).label).toContain("1.240 αρχεία ως τώρα");
    expect(scanChipText({ files: 0, percent: null, waiting: false }).value).toBe("…");
    expect(scanChipText({ files: 0, percent: 41, waiting: false }).value).toBe("41%");
    expect(scanChipText({ files: 0, percent: 41, waiting: false }).label).not.toContain("απομέν");
    expect(scanChipText({ files: 0, percent: 41, waiting: false, left: "απομένουν περίπου 25 λεπτά" }).label)
      .toContain("41%, απομένουν περίπου 25 λεπτά. Άνοιγμα της σάρωσης στις Ρυθμίσεις, όπου μπορείς και να τη σταματήσεις");
    expect(scanChipText({ files: 0, percent: 41, waiting: true, left: "x" }).value).toBe("41% · παύση");
    expect(scanChipText({ files: 0, percent: 41, waiting: true, left: "x" }).label).not.toContain("x.");
    expect(analysisChipText({ percent: 18, waiting: false, left: "απομένουν περίπου 5 λεπτά" }).label).toContain("18%, απομένουν περίπου 5 λεπτά.");
  });

  test("it is the analysis chip's shape: a 12 px ring, the word, the number; it turns only while the walk has no total", () => {
    const chip = (state: Parameters<typeof ScanChip>[0]["state"]) => renderToString(createElement(ScanChip, { state }));
    const walking = chip({ files: 1240, percent: null, waiting: false });
    expect(walking).toContain("Σάρωση");
    expect(walking).toContain("1.240");
    expect(walking).toContain("data-spinning");
    const sharing = chip({ files: 0, percent: 41, waiting: false });
    expect(sharing).toContain("41%");
    expect(sharing).not.toContain("data-spinning");
    const bar = read("../src/components/layout/TopBar.tsx");
    expect(bar).toContain("{scan !== null && <ScanChip state={scan} />}");       // gone with the job
    expect(bar).toContain('onClick={() => openSettings("scan")}');               // never navigates
  });
});

describe("«Διακοπή» on a scan", () => {
  test("only a running scan can be stopped, and the row says what stays", () => {
    expect(canStopScan(walk)).toBe(true);
    expect(canStopScan({ ...walk, status: "pending" })).toBe(false);
    expect(canStopScan({ kind: "analyze", status: "running" })).toBe(false);
    expect(scanPhase(walk)).toBe("walk");
    expect(scanPhase(analysing)).toBe("analysis");
    expect(scanProgressText(walk)).toBe("Διαβάζει τους φακέλους: 1.240 αρχεία ως τώρα.");
    expect(scanProgressText({ ...walk, processed: 0 })).toBe("Διαβάζει τους φακέλους.");
    expect(scanProgressText(analysing, "απομένουν περίπου 25 λεπτά")).toBe("Αναλύει τα νέα κομμάτια: 41 από 100 βήματα, απομένουν περίπου 25 λεπτά.");
    expect(scanProgressText({ ...analysing, message: DECK_PAUSE }, "x")).toBe("Η ανάλυση των νέων κομματιών περιμένει όσο παίζουν τα decks (41 από 100 βήματα).");
    const row = renderToStaticMarkup(createElement(ScanStopRow, { job: walk }));
    expect(row).toContain("Σάρωση σε εξέλιξη");
    expect(row).toContain("Διακοπή");
    expect(row).toContain("κανένα κομμάτι δεν σημειώνεται ότι λείπει");
    expect(renderToStaticMarkup(createElement(ScanStopRow, { job: { ...walk, status: "done" } }))).toBe("");
    expect(renderToStaticMarkup(createElement(ScanStopRow, { job: { ...walk, kind: "analyze" } }))).toBe("");
    expect(read("../src/pages/Settings.tsx")).toContain("<ScanStopRow job={job} />");
  });

  test("a stopped scan's message reads as stopped, keeps its Greek head and has its counts translated", () => {
    const worker = read("../../backend/app/jobs/worker.py");
    expect(worker).toContain('SCAN_STOPPED = "Διακόπηκε η σάρωση"');
    const message = "Διακόπηκε η σάρωση στην ανάλυση των νέων κομματιών (βήμα 3 από 8). Όσα αναλύθηκαν κρατήθηκαν. Ό,τι έμεινε από την ανάλυση το συμπληρώνει το «Ανάλυση · μόνο νέα» · added 2, updated 0, unchanged 5, missing 0, skipped duplicates 0, analyzed 1, analysis failed 0; /Volumes/X: missing-file detection skipped (library volume is not mounted: /Volumes/X)";
    expect(wasStopped({ status: "done", message })).toBe(true);
    expect(jobMark({ status: "done", processed: 3, total: 8, message }).status).toBe("cancelled");
    expect(scanMissingCount(message)).toBe(0);
    expect(translateJobMessage(message)).toBe(
      "Διακόπηκε η σάρωση στην ανάλυση των νέων κομματιών (βήμα 3 από 8). Όσα αναλύθηκαν κρατήθηκαν. Ό,τι έμεινε από την ανάλυση το συμπληρώνει το «Ανάλυση · μόνο νέα» · Προστέθηκαν: 2, Ενημερώθηκαν: 0, Αμετάβλητα: 5, Λείπουν: 0, Παραλείφθηκαν διπλότυπα: 0, Αναλύθηκαν: 1, Αποτυχίες ανάλυσης: 0; /Volumes/X: δεν ελέγχθηκε για αρχεία που λείπουν (ο φάκελος ή ο δίσκος δεν είναι συνδεδεμένος)");
    const walked = "Διακόπηκε η σάρωση στα 300 αρχεία. Όσα διαβάστηκαν κρατήθηκαν και κανένα κομμάτι δεν σημειώθηκε ότι λείπει. Τρέξε ξανά τη σάρωση για τα υπόλοιπα. Ό,τι έμεινε από την ανάλυση το συμπληρώνει το «Ανάλυση · μόνο νέα» · added 4, updated 0, unchanged 296, missing 0, skipped duplicates 0";
    expect(translateJobMessage(walked)).toEndWith("το «Ανάλυση · μόνο νέα» · Προστέθηκαν: 4, Ενημερώθηκαν: 0, Αμετάβλητα: 296, Λείπουν: 0, Παραλείφθηκαν διπλότυπα: 0");
  });
});

describe("a music folder that is away", () => {
  test("the scan's own warnings name the cause in Greek, also when the cause holds brackets", () => {
    const head = "added 0, updated 0, unchanged 3, missing 0";
    const greek = "Προστέθηκαν: 0, Ενημερώθηκαν: 0, Αμετάβλητα: 3, Λείπουν: 0";
    expect(translateJobMessage(`${head}; /Volumes/X/Music: missing-file detection skipped (library volume is not mounted: /Volumes/X)`))
      .toBe(`${greek}; /Volumes/X/Music: δεν ελέγχθηκε για αρχεία που λείπουν (ο φάκελος ή ο δίσκος δεν είναι συνδεδεμένος)`);
    expect(translateJobMessage(`${head}; /m: missing-file detection skipped (root unavailable or not a directory)`))
      .toBe(`${greek}; /m: δεν ελέγχθηκε για αρχεία που λείπουν (ο φάκελος ή ο δίσκος δεν είναι συνδεδεμένος)`);
    expect(translateJobMessage(`${head}; /a: missing-file detection skipped (Μη διαθέσιμη διαδρομή (disconnected): /a); /b: missing-file detection skipped (Μη διαθέσιμη διαδρομή (unmapped): /b)`))
      .toBe(`${greek}; /a: δεν ελέγχθηκε για αρχεία που λείπουν (ο φάκελος ή ο δίσκος δεν είναι συνδεδεμένος); /b: δεν ελέγχθηκε για αρχεία που λείπουν (δεν έχει οριστεί φάκελος σε αυτή τη συσκευή)`);
  });

  test("the backend's Greek parts pass through whole", () => {
    const away = "; /Volumes/USB: ο φάκελος δεν είναι διαθέσιμος και 12 κομμάτια έμειναν χωρίς ανάλυση (σύνδεσε τον δίσκο και τρέξε «Ανάλυση · μόνο νέα»)";
    expect(translateJobMessage(`analyzed 3, failed 12, loudness 3${away}`)).toBe(`Αναλύθηκαν: 3, Απέτυχαν: 12, Μέτρηση LUFS: 3${away}`);
    const odd = "; 3 κομμάτια έμειναν χωρίς ανάλυση γιατί η διαδρομή του αρχείου δεν βρέθηκε μέσα στους φακέλους μουσικής (δες τους στις Ρυθμίσεις)";
    expect(translateJobMessage(`analyzed 3, failed 0${away}${odd}`)).toBe(`Αναλύθηκαν: 3, Απέτυχαν: 0${away}${odd}`);
    const scan = "; /Volumes/USB: ο φάκελος δεν είναι συνδεδεμένος και δεν σαρώθηκε";
    expect(translateJobMessage(`added 0, updated 0, unchanged 3, missing 0, skipped duplicates 0${scan}`)).toEndWith(scan);
    const worker = read("../../backend/app/jobs/worker.py");
    expect(worker).toContain("ο φάκελος δεν είναι διαθέσιμος και ");
    expect(worker).toContain("ο φάκελος δεν είναι συνδεδεμένος και δεν σαρώθηκε");
  });
});

describe("time left", () => {
  const job = { id: 3, status: "running", processed: 100, total: 1100, message: "analyzed 100, failed 0" };

  test("no estimate before the job was watched long enough, then one from its own pace", () => {
    expect(observeJob(job, 0)).toBeNull();
    expect(observeJob({ ...job, processed: 105 }, ESTIMATE_MIN_MS)).toBeNull();           // long enough, too few steps
    expect(observeJob({ ...job, processed: 150 }, ESTIMATE_MIN_MS - 1)).toBeNull();       // steps enough, too soon
    const left = observeJob({ ...job, processed: 200 }, 100_000);                        // 100 steps in 100 s: 1 s a step
    expect(left).toBe(900);
    expect(jobSecondsLeft(3)).toBe(900);
    expect(jobSecondsLeft(4)).toBeNull();
  });

  test("a job that waits for the decks, has no total, or is not running gets none, and the watch starts over", () => {
    observeJob(job, 0);
    expect(observeJob({ ...job, processed: 200 }, 100_000)).toBe(900);
    expect(observeJob({ ...job, processed: 200, message: DECK_PAUSE }, 110_000)).toBeNull();
    expect(observeJob({ ...job, processed: 201 }, 120_000)).toBeNull();                   // watched again from here
    expect(observeJob({ ...job, total: 0 }, 300_000)).toBeNull();
    expect(observeJob({ ...job, status: "done" }, 300_000)).toBeNull();
    observeJob(job, 0);
    expect(observeJob({ ...job, total: 2200, processed: 400 }, 200_000)).toBeNull();      // a new total (the analysis took over): over again
    expect(observeJob(null, 0)).toBeNull();
  });

  test("the text is rough on purpose", () => {
    expect(timeLeftText(null)).toBeNull();
    expect(timeLeftText(60)).toBe("απομένουν λιγότερο από 2 λεπτά");
    expect(timeLeftText(7 * 60)).toBe("απομένουν περίπου 7 λεπτά");
    expect(timeLeftText(27 * 60)).toBe("απομένουν περίπου 25 λεπτά");
    expect(timeLeftText(60 * 60)).toBe("απομένουν περίπου 60 λεπτά");
    expect(timeLeftText(95 * 60)).toBe("απομένουν περίπου 1,5 ώρες");
    expect(timeLeftText(65 * 90)).toBe("απομένουν περίπου 1,5 ώρες");
    expect(timeLeftText(3 * 3600)).toBe("απομένουν περίπου 3 ώρες");
  });
});

describe("the Library", () => {
  test("the sentence about waiting tracks is one sentence, and none when nothing waits", () => {
    expect(waitingText({ new: 0, outdated: 0 })).toBeNull();
    expect(waitingText({ new: 1, outdated: 0 })).toBe("Περιμένει ανάλυση: 1 νέο κομμάτι.");
    expect(waitingText({ new: 1200, outdated: 0 })).toBe("Περιμένουν ανάλυση: 1.200 νέα κομμάτια.");
    expect(waitingText({ new: 0, outdated: 1 })).toBe("Περιμένει ανάλυση: 1 κομμάτι με ελλιπή ή παλιότερη ανάλυση.");
    expect(waitingText({ new: 3, outdated: 4278 })).toBe("Περιμένουν ανάλυση: 3 νέα κομμάτια και 4.278 κομμάτια με ελλιπή ή παλιότερη ανάλυση.");
  });

  test("the count is asked once when the top bar mounts and after a job or a removal ends, its button hides while a job runs, and a failed read never claims", () => {
    // Since 2026-12-11 (the owner's) the sentence is the tooltip of «Ανάλυση · μόνο νέα» in the top bar, where a running
    // analysis shows; the Library has no line any more.
    const bar = read("../src/components/layout/TopBar.tsx");
    const hook = bar.slice(bar.indexOf("function useAnalysisWaiting("), bar.indexOf("function useClock("));
    expect(hook).toContain("window.addEventListener(ANALYSIS_FINISHED, read);");
    expect(hook).toContain("window.addEventListener(TRACKS_REMOVED, read);");
    expect(hook).toContain("}, [enabled]);");                                     // not on a page, a query or a keystroke
    expect(hook).toContain("() => { if (alive) setPending(null); }");             // unknown is not "none wait"
    expect(hook).toContain("return pending && waitingText(pending);");
    expect(bar).toContain("const pendingText = useAnalysisWaiting(useCapabilities().analysis);");
    expect(bar).toContain("const waiting = analysis === null && scan === null && runningJob === null ? pendingText : null;");
    expect(bar).toContain("{waiting !== null && <AnalysisWaitingChip text={waiting} />}");
    expect(read("../src/pages/Library.tsx")).not.toContain("AnalysisWaiting");
    expect(read("../../backend/app/api/scan.py")).toContain('@router.get("/analysis-pending")');
  });

  test("«Σάρωση για νέα μουσική» is a Library FAB and palette action, and the FAB is off while a job runs", () => {
    const html = renderToStaticMarkup(createElement(ScanMusicFab));
    expect(html).toMatch(/<button(?![^>]*\sdisabled="")[^>]*aria-label="Σάρωση για νέα μουσική"[^>]*>/);
    expect(html).toContain('data-tip="Βρίσκει νέα, αλλαγμένα και μετακινημένα αρχεία στους φακέλους μουσικής. Τα αρχεία ήχου δεν αλλάζουν"');
    const fabs = read("../src/components/library/LibraryActionFabs.tsx");
    expect(fabs).toContain("const job = useRunningJob();");
    expect(fabs).toContain('disabledReason={job !== null ? "Τρέχει ήδη μια εργασία· περίμενε να τελειώσει" : undefined}');
    expect(fabs).toContain("disabled={disabledReason !== undefined} title={disabledReason}");
    expect(fabs).toContain("onClick={() => void scanForNewMusic()}");
    const palette = read("../src/components/CommandPalette.tsx");
    expect(palette).toContain('<CommandItem value="Σάρωση για νέα μουσική"');
    expect(palette).toContain("void scanForNewMusic();");
    const run = read("../src/lib/jobRun.ts");
    expect(run).toContain('api.startScan(undefined, "delta", {');                // Settings' «Μόνο αλλαγές», every connected folder
  });

  test("the running-job store keeps only a pending or running job and tells listeners of real changes", () => {
    setRunningJob({ ...walk, status: "done" });
    expect(runningJob()).toBeNull();
    setRunningJob(walk);
    const seen = runningJob();
    expect(seen).toEqual({ id: 7, kind: "scan", status: "running", processed: 1240, total: 0, message: "checking file changes" });
    setRunningJob({ ...walk });
    expect(runningJob()).toBe(seen);                                              // same facts: the same object, no re-render
    setRunningJob({ ...walk, processed: 1300 });
    expect(runningJob()?.processed).toBe(1300);
    setRunningJob(null);
    expect(runningJob()).toBeNull();
    expect(jobToastId(7)).toBe("job-7");
    expect(read("../src/pages/Settings.tsx")).toContain("announceJobEnd(terminal);");   // one toast id for both starters
  });
});

describe("the top bar's status poll", () => {
  const turn = async () => { await Promise.resolve(); await Promise.resolve(); };

  test("asks one at a time, and once more for what was asked meanwhile", async () => {
    const answers: Array<() => void> = [];
    const ask = oneAtATime(() => new Promise<void>(done => { answers.push(done); }));
    ask(); ask(); ask();
    expect(answers.length).toBe(1);   // a status that waits holds one connection, not one more at every poll
    answers[0]();
    await turn();
    expect(answers.length).toBe(2);   // the asks made meanwhile, as one
    answers[1]();
    await turn();
    expect(answers.length).toBe(2);
    ask();
    expect(answers.length).toBe(3);
  });

  test("an ask that fails frees the next one", async () => {
    let calls = 0;
    const ask = oneAtATime(() => { calls += 1; return Promise.reject(new Error("dropped")); });
    ask();
    await turn();
    ask();
    expect(calls).toBe(2);
  });

  test("the top bar's poll is made through it", () => {
    expect(read("../src/components/layout/TopBar.tsx")).toContain("const ask = oneAtATime(() => !alive ? Promise.resolve() : api.scanStatus().then(");
  });
});
