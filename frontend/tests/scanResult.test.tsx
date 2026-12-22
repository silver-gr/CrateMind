// The end of a scan: a window with its counts and what the analysis of its new tracks did, or a quiet toast when nothing
// changed (lib/scanResult.ts, components/ScanOutcome.tsx; the backend's side is backend/tests/test_scan_result.py).
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { toast } from "sonner";
import { ScanOutcome } from "../src/components/ScanOutcome";
import { analysisView, hasResult, resetAnalysisWindow } from "../src/lib/analysisWindow";
import { announceJobEnd } from "../src/lib/jobRun";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import { analysisLeft, isScan, quietScanText, scanHasNews, scanNotes, scanTiles, scanTitle, type ScanCounts, type ScanResult } from "../src/lib/scanResult";
import type { Job } from "../src/lib/types";

const scan = (over: Partial<ScanCounts> = {}, rest: Partial<Omit<ScanResult, "scan">> = {}): ScanResult => ({
  scan: { mode: "delta", scanned: 421, added: 0, updated: 0, unchanged: 356, missing: 0, duplicates: 65, moved: 0, seconds: 4, warnings: [], note: null, failed: [], ...over },
  parts: [], families: 0, unreachable: {}, unresolved: 0, stopped: false, fingerprints: null, ...rest,
});
// The numbers of the owner's own toast of 2026-12-22.
const OWNER = scan({ added: 355, unchanged: 1 }, {
  parts: [{ part: "tempo", asked: 355, done: 355, failed: 0, seconds: 320 }, { part: "structure", asked: 355, done: 354, failed: 1, seconds: 180 },
    { part: "sound", asked: 355, done: 355, failed: 0, seconds: 100 }],
  families: 12, fingerprints: { asked: 355, done: 355, failed: 0, seconds: 90 },
});

test("the counts and the words are the backend's", () => {
  const worker = readFileSync(new URL("../../backend/app/jobs/worker.py", import.meta.url), "utf8");
  const written = /def _scan_result[\s\S]*?\n\ndef /.exec(worker)![0];
  for (const key of Object.keys(scan().scan)) expect(written).toContain(`"${key}":`);
  for (const step of ["artists", "analysis"]) expect(worker).toContain(`broken.append("${step}")`);
});

test("the owner's scan as tiles and a table", () => {
  const html = renderToStaticMarkup(<ScanOutcome result={OWNER} />);
  expect(html.match(/data-scan-count=/g)).toHaveLength(6);
  for (const text of [">355<", ">65<", "Τα έχεις ήδη, δεν μπήκαν ξανά.", "Ανάλυση των νέων κομματιών", "12 οικογένειες ήχου", "Fingerprints", "Απέτυχαν"]) expect(html).toContain(text);
  expect(html).not.toContain("Περιμένουν");
  expect(scanTiles(OWNER.scan).map(tile => [tile.id, tile.value])).toEqual(
    [["added", 355], ["updated", 0], ["moved", 0], ["duplicates", 65], ["missing", 0], ["unchanged", 1]]);
});

test("a scan that added nothing has no analysis under its counts", () => {
  expect(renderToStaticMarkup(<ScanOutcome result={scan({ missing: 3 })} />)).not.toContain("Ανάλυση των νέων");
});

describe("what it says", () => {
  test("only a change is news: the duplicates it leaves out are the same every time", () => {
    expect(scanHasNews(scan())).toBe(false);
    for (const over of [{ added: 1 }, { updated: 1 }, { moved: 1 }, { missing: 1 }, { warnings: ["x"] }, { failed: ["artists" as const] }]) expect(scanHasNews(scan(over))).toBe(true);
    expect(scanHasNews(scan({}, { stopped: true }))).toBe(true);
    expect(quietScanText(scan({ unchanged: 4548 }))).toBe("Η σάρωση δεν βρήκε αλλαγές: 4.548 κομμάτια όπως ήταν, 65 διπλότυπα έμειναν έξω.");
    expect(quietScanText(scan({ unchanged: 1, duplicates: 0 }))).toBe("Η σάρωση δεν βρήκε αλλαγές: 1 κομμάτι όπως ήταν.");
  });
  test("a stop and a broken analysis are not good news, and «Συνέχεια…» shows when the analysis has work left", () => {
    const stopped = scan({ added: 2, note: "Διακόπηκε η σάρωση πριν από την ανάλυση των νέων κομματιών." }, { stopped: true });
    expect(scanTitle(stopped)).toEqual({ title: "Η σάρωση διακόπηκε", good: false });
    expect(scanNotes(stopped)).toEqual(["Διακόπηκε η σάρωση πριν από την ανάλυση των νέων κομματιών."]);
    const broken = scan({ added: 2, failed: ["analysis"] });
    expect(scanTitle(broken).good).toBe(false);
    expect([stopped, broken, OWNER, scan({}, { stopped: true })].map(analysisLeft)).toEqual([true, true, false, false]);
    // Stopped in the fingerprints: the analysis is whole.
    expect(analysisLeft({ ...OWNER, stopped: true })).toBe(false);
  });
  test("a scan warning is Greek, and a folder that was held back says where the permission is", () => {
    expect(scanNotes(scan({ warnings: ["/Volumes/X: missing-file detection skipped (root is not a mounted volume)"] }))[0]).toStartWith("/Volumes/X: δεν ελέγχθηκε για αρχεία που λείπουν");
    const held = scanNotes(scan({ warnings: ["/Volumes/X: λείπουν 90 από τα 100 κομμάτια του φακέλου, δεν σημειώθηκε κανένα ότι λείπει (έλεγξε)"] }));
    expect(held).toHaveLength(2);
    expect(held[1]).toContain("Ρυθμίσεις › «Συλλογή» › «Σάρωση»");
  });
});

describe("how it is announced", () => {
  const job = (id: number, result: ScanResult | null): Job => ({ id, kind: "scan", status: "done", processed: 1, total: 1, message: "added 0, updated 0, unchanged 3, missing 0", result });
  let toasts: { text: unknown; options: { action?: { onClick: () => void } } }[];
  let spies: { mockRestore: () => void }[];
  beforeEach(() => {
    toasts = [];
    const note = ((text: unknown, options: never) => { toasts.push({ text, options }); return 1; }) as never;
    spies = [spyOn(toast, "success").mockImplementation(note), spyOn(toast, "info").mockImplementation(note)];
    resetAnalysisWindow(); resetLastPlayingDeck();
  });
  afterEach(() => { for (const spy of spies) spy.mockRestore(); resetAnalysisWindow(); resetLastPlayingDeck(); });

  test("news opens the window once", () => {
    announceJobEnd(job(1, OWNER));
    const view = analysisView();
    expect(view?.kind === "result" && isScan(view.job.result)).toBe(true);
    expect(toasts).toEqual([]);
  });
  test("a toast with «Αποτέλεσμα» while a deck plays", () => {
    noteDeckPlaying("A", true);
    announceJobEnd(job(2, OWNER));
    expect(analysisView()).toBeNull();
    expect(toasts[0].text).toBe("Η σάρωση ολοκληρώθηκε · 355 νέα κομμάτια");
    toasts[0].options.action!.onClick();
    expect(analysisView()).toMatchObject({ kind: "result", job: { id: 2 } });
  });
  test("no change, or a scan from before this version, stays a toast", () => {
    expect(hasResult(job(3, scan()))).toBe(false);
    announceJobEnd(job(3, scan()));
    announceJobEnd(job(4, null));
    expect(analysisView()).toBeNull();
    expect(toasts).toHaveLength(2);
  });
});
