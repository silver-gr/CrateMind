import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { translateJobMessage } from "../src/lib/labels";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the worker names the list waveforms the analysis made", () => {
  const worker = read("../../backend/app/jobs/worker.py");
  expect(worker).toContain('(f", waveforms {strips}" if strips else "")');
});

test("the job end says how many list waveforms were made, after the families", () => {
  expect(translateJobMessage("analyzed 3, failed 0, sounds 12, families 18, waveforms 240"))
    .toBe("Αναλύθηκαν: 3, Απέτυχαν: 0, Ανάλυση ήχου: 12, Οικογένειες ήχου: 18, Κυματομορφές λίστας: 240");
});

test("a scan's message reads the list waveforms before the phase failures and the fingerprints", () => {
  const text = translateJobMessage(
    "added 2, updated 0, unchanged 5, missing 0, analyzed 2, analysis failed 0, loudness 2, waveforms 2, phase failures 1, fingerprints 2",
  );
  expect(text).toBe(
    "Προστέθηκαν: 2, Ενημερώθηκαν: 0, Αμετάβλητα: 5, Λείπουν: 0, Αναλύθηκαν: 2, Αποτυχίες ανάλυσης: 0, Μέτρηση LUFS: 2, Κυματομορφές λίστας: 2, Αποτυχίες σε beatgrid/key/LUFS/ποιότητα/ήχο/κυματομορφή: 1, Fingerprints: 2",
  );
  expect(text).not.toMatch(/waveforms|phase failures/);
});
