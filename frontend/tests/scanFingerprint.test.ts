import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { api } from "../src/lib/api";
import { firstScanLine } from "../src/lib/firstRun";
import { translateJobMessage } from "../src/lib/labels";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import type { Job } from "../src/lib/types";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const backend = (path: string) => readFileSync(new URL(`../../backend/app/${path}`, import.meta.url), "utf8");
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

describe("«Fingerprint στα νέα tracks»", () => {
  test("is on by default, for a fresh install and for one whose saved preferences never held it", () => {
    expect(DEFAULT_PREFS.scanFingerprint).toBe(true);
    // A saved blob without the key reads the default: the defaults lie under what was saved.
    expect(source("lib/prefs.ts")).toContain("...DEFAULT_PREFS, ...stored,");
  });

  test("is a switch in Settings › «Σάρωση», off and locked while fpcalc is missing, and every scan start sends it", () => {
    const settings = source("pages/Settings.tsx");
    expect(settings).toContain('label="Fingerprint στα νέα tracks"');
    expect(settings).toContain('noFpcalc ? FPCALC_MISSING() : "Βρίσκει διπλότυπα και μετακινημένα αρχεία από τον ήχο τους. Η πρώτη σάρωση κρατά περισσότερο."');
    expect(settings).toContain("checked={scanFingerprint && !noFpcalc}");
    // A tool that is there says nothing (the owner, 2026-12-22).
    expect(settings).not.toContain("βρέθηκε\"");
    expect(settings).toContain("{noFpcalc && <SmartChip");
    expect(settings).toContain("disabled={busy || noFpcalc || settings === null}");
    expect(settings).toContain("fingerprintNew: scanFingerprint,");
    expect(source("lib/jobRun.ts")).toContain('fingerprintNew: getPref("scanFingerprint")');
    expect(source("lib/firstRun.ts")).toContain('fingerprintNew: getPref("scanFingerprint")');
  });

  test("travels as fingerprint_new only when on, so a scan with it off asks what it asked before", async () => {
    const bodies: unknown[] = [];
    globalThis.fetch = (async (_url, init) => {
      bodies.push(JSON.parse(init!.body as string));
      return Response.json({ id: 1, kind: "scan", status: "pending" });
    }) as typeof fetch;
    await api.startScan(undefined, "delta", { tempoRange: "psy", rootRanges: {}, fingerprintNew: true });
    await api.startScan(undefined, "delta", { tempoRange: "psy", rootRanges: {}, fingerprintNew: false });
    expect(bodies[0]).toEqual({ roots: null, mode: "delta", tempo_range: "psy", root_ranges: {}, fingerprint_new: true });
    expect(bodies[1]).toEqual({ roots: null, mode: "delta", tempo_range: "psy", root_ranges: {} });
    expect(backend("schemas.py")).toContain("    fingerprint_new: bool = False\n");
  });
});

describe("the scan job's words for its fingerprints", () => {
  test("its progress, its count and a stop there read in Greek", () => {
    expect(translateJobMessage("fingerprinting 12 new tracks")).toBe("Fingerprints για 12 νέα tracks");
    expect(translateJobMessage("added 2, updated 0, unchanged 5, missing 0, skipped duplicates 0, analyzed 2, analysis failed 0, beatgrids 2, fingerprints 2"))
      .toBe("Προστέθηκαν: 2, Ενημερώθηκαν: 0, Αμετάβλητα: 5, Λείπουν: 0, Παραλείφθηκαν διπλότυπα: 0, Αναλύθηκαν: 2, Αποτυχίες ανάλυσης: 0, Beatgrids: 2, Fingerprints: 2");
    const away = translateJobMessage("added 1, updated 0, unchanged 0, missing 0, skipped duplicates 0, analyzed 1, analysis failed 0, fingerprints 1; /Volumes/USB: ο φάκελος δεν είναι διαθέσιμος");
    expect(away).toBe("Προστέθηκαν: 1, Ενημερώθηκαν: 0, Αμετάβλητα: 0, Λείπουν: 0, Παραλείφθηκαν διπλότυπα: 0, Αναλύθηκαν: 1, Αποτυχίες ανάλυσης: 0, Fingerprints: 1; /Volumes/USB: ο φάκελος δεν είναι διαθέσιμος");
    const stopped = translateJobMessage("Διακόπηκε η σάρωση στα fingerprints των νέων κομματιών (βήμα 1 από 2). Η ανάλυσή τους ολοκληρώθηκε · added 2, updated 0, unchanged 0, missing 0, skipped duplicates 0, analyzed 2, analysis failed 0, fingerprints 1");
    expect(stopped).toEndWith("Αναλύθηκαν: 2, Αποτυχίες ανάλυσης: 0, Fingerprints: 1");
    expect(stopped).not.toMatch(/added|analyzed|unchanged|missing/);
  });

  test("the first-run screen counts the tracks while they are fingerprinted", () => {
    const job = { status: "running", processed: 3, total: 1200, message: "fingerprinting 1200 new tracks", error: null } as Pick<Job, "status" | "processed" | "total" | "message" | "error">;
    expect(firstScanLine(job)).toBe("Fingerprints: 3 από 1.200 κομμάτια");
  });

  test("the words are the backend's own (jobs/worker.py, services/fingerprint.py)", () => {
    expect(backend("services/fingerprint.py")).toContain('NEW_TRACKS_MESSAGE = "fingerprinting {} new tracks"');
    expect(backend("jobs/worker.py")).toContain('return f", fingerprints {result[\'fingerprints\']}" if result.get("fingerprints") else ""');
  });
});
