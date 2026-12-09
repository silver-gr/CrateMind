import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { Dialog as DialogPrimitive } from "radix-ui";
import { RecordingReviewView, ReviewReport, type RecordingReviewViewProps } from "../src/components/RecordingReviewDialog";
import {
  axisLabel, bands, chartScale, curvePath, inFilter, isFlag, KIND_LABEL, momentDetail, overlapping, peaksCutNote, shareText, signed,
  stamp, startNote, timeTicks, unjudged, verdict, type RecordingReview, type RecordingReviewFile, type ReviewMoment,
} from "../src/lib/recordingReview";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const file = (patch: Partial<RecordingReviewFile> = {}): RecordingReviewFile => ({
  file: "CrateMind-recording-2026-12-08_21-30.m4a", seconds: 3600, started_at: "2026-12-08T19:30:12.000Z",
  start_known: "file", audio: "aac", measured: true, ...patch,
});

function review(patch: Partial<RecordingReview> = {}): RecordingReview {
  return {
    file: "CrateMind-recording-2026-12-08_21-30.wav", audio: "wav", started_at: "2026-12-08T19:30:12.000Z", start_known: "exact",
    seconds: 300, integrated_lufs: -9.4, loudness_range_lu: 5.2, true_peak_dbtp: -0.6, sample_peak_dbfs: -1.0,
    seconds_at_ceiling: 15, seconds_over_ceiling: 0, seconds_clipped: 0, curve_step_s: 3,
    curve: Array.from({ length: 100 }, (_, i) => (i === 40 ? null : -10 - (i % 5))), ceiling_dbfs: -1, step_lu: 3,
    silence_count: 1, silence_seconds: 2,
    plays: [
      { play_id: 1, track_id: 1, deck: "A", start: -10, end: 130, label: "Test - Alpha", level_lufs: -10 },
      { play_id: 2, track_id: 2, deck: "B", start: 120, end: 300, label: "Test - Beta", level_lufs: -14.2 },
    ],
    transitions: [{ start: 120, end: 130, from_play: 1, to_play: 2, from: "Test - Alpha", to: "Test - Beta", before_lufs: -10,
      after_lufs: -14.2, lowest_lufs: -15, change_lu: -4.2, dip_lu: 1, gap_s: null, flags: ["drop"] }],
    moments: [
      { kind: "silence", start: 0, end: 1.5, value: 1.5, tracks: [], digital_zero: true, edge: "start" },
      { kind: "drop", start: 120, end: 130, value: -4.2, tracks: ["Test - Alpha", "Test - Beta"] },
      { kind: "silence", start: 200, end: 202, value: 2, tracks: ["Test - Beta"], digital_zero: false, edge: null },
      { kind: "pinned", start: 240, end: 255, value: 15, tracks: ["Test - Beta"] },
    ],
    peaks_cut: 0,
    ...patch,
  };
}

describe("which recordings a session has", () => {
  test("a recording overlaps a session when their times meet; a start known only to the minute gets a minute's slack", () => {
    const start = Date.parse("2026-12-08T19:30:12.000Z");
    expect(overlapping([file()], start + 600_000, start + 900_000)).toHaveLength(1);
    expect(overlapping([file()], start + 3_700_000, start + 3_800_000)).toHaveLength(0);
    expect(overlapping([file()], start - 600_000, start - 30_000)).toHaveLength(0);
    expect(overlapping([file({ start_known: "minute" })], start - 600_000, start - 30_000)).toHaveLength(1);
    expect(overlapping([file({ started_at: null }), file({ seconds: null })], start, start + 1)).toHaveLength(0);
  });
});

describe("numbers and words", () => {
  test("signed values carry a true minus, times read as m:ss or h:mm:ss, shares round", () => {
    expect([signed(-8.44), signed(3, true), signed(3), signed(-0.04)]).toEqual(["−8.4", "+3.0", "3.0", "0.0"]);
    expect([stamp(-3), stamp(65), stamp(3723)]).toEqual(["0:00", "1:05", "1:02:03"]);
    expect([shareText(0, 10), shareText(0.05, 10), shareText(3, 10)]).toEqual(["0%", "<1%", "30%"]);
  });

  test("every kind the backend writes has a Greek label", () => {
    const source = read("../../backend/app/services/recording_review.py");
    const kinds = new Set([...source.matchAll(/"kind": "(\w+)"/g)].map(m => m[1]));
    for (const flag of source.matchAll(/flags\.append\("(\w+)"(?: if [^"]+ else "(\w+)")?/g)) { kinds.add(flag[1]); if (flag[2]) kinds.add(flag[2]); }
    for (const [, a, b] of source.matchAll(/"kind": "(\w+)" if [^"]+ else "(\w+)"/g)) { kinds.add(a); kinds.add(b); }
    expect([...kinds].sort()).toEqual(Object.keys(KIND_LABEL).sort());
  });

  test("a moment says what it is in plain Greek", () => {
    const r = review();
    expect(momentDetail(r.moments[1], r)).toBe("Το επόμενο κομμάτι παίζει 4.2 LU πιο σιγανά από το προηγούμενο: −10.0 → −14.2 LUFS.");
    expect(momentDetail(r.moments[2], r)).toBe("Σχεδόν σιωπή (κάτω από −60 dBFS) για 2″.");
    expect(momentDetail(r.moments[0], r)).toContain("στην αρχή της εγγραφής");
    expect(momentDetail({ kind: "codec_peak", start: 1, end: 1.2, value: -0.05, tracks: [] }, r)).toContain("AAC");
    expect(isFlag(r.moments[0])).toBe(false);
    expect(r.moments.filter(m => inFilter(m, "transitions")).map(m => m.kind)).toEqual(["drop"]);
    expect(r.moments.filter(m => inFilter(m, "peaks")).map(m => m.kind)).toEqual(["pinned"]);
  });

  test("the verdict counts what to hear again and names a set pressed against the limiter", () => {
    expect(verdict(review())).toBe("3 σημεία για να τα ακούσεις ξανά.");
    expect(verdict(review({ moments: [], seconds_at_ceiling: 100 }))).toContain("Το 33% της εγγραφής είναι πατημένο");
    expect(verdict(review({ moments: [] }))).toContain("Δεν βρέθηκε τίποτα");
    expect(momentDetail(review().moments[3], review({ ceiling_dbfs: -2 }))).toContain("πατημένος στο −2.0 dBFS");
    expect(startNote({ start_known: "exact" })).toBeNull();
  });

  test("a hand-over with no level on a side is not judged, never counted as clean", () => {
    const blind = review({ moments: [], transitions: [{ ...review().transitions[0], before_lufs: null, change_lu: null, dip_lu: null, flags: [] }] });
    expect(unjudged(blind)).toBe(1);
    const text = verdict(blind);
    expect(text).toContain("Δεν βρέθηκε τίποτα να ελέγξεις: καμία σιωπή μέσα στο set, κανένα clipping.");
    expect(text).not.toContain("καμία μετάβαση");
    expect(text).toContain("1 μετάβαση δεν κρίθηκε");
    expect(renderToString(<ReviewReport review={blind} />)).toContain("1 δεν κρίθηκαν");
    expect(verdict(review({ moments: [] }))).not.toContain("δεν κρίθηκ");
  });

  test("peaks the backend did not list are said and, in a WAV, counted", () => {
    const peak: ReviewMoment = { kind: "clip", start: 5, end: 5.1, value: 0, tracks: [] };
    const many = review({ moments: [peak], peaks_cut: 40 });
    expect(peaksCutNote(many)).toBe("Δείχνονται οι πρώτες 1 κορυφές στο 0 dBFS· άλλες 40 μετά από αυτές δεν δείχνονται.");
    expect(verdict(many)).toBe("41 σημεία για να τα ακούσεις ξανά.");
    expect(verdict(review({ audio: "aac", moments: [{ ...peak, kind: "codec_peak" }], peaks_cut: 40 }))).toContain("Δεν βρέθηκε τίποτα");
    expect(peaksCutNote(review())).toBeNull();
    expect(renderToString(<ReviewReport review={many} />)).toContain("άλλες 40");
  });

  test("the window takes a review that ended while it was closed as measured", () => {
    const source = read("../src/components/RecordingReviewDialog.tsx");
    expect(source).toContain("useEffect(() => { api.recordingReviewJob().then(take, () => {}); }, []);");
    expect(source).toMatch(/setFailed\(null\);\n\s+setLoading\(false\);/);
    expect(startNote({ start_known: "minute" })).toContain("έως ένα λεπτό");
  });
});

describe("the chart", () => {
  test("the scale starts above the loudest value and spans 30 LU; a silence breaks the line", () => {
    expect(chartScale([-10, -7.2, null])).toEqual({ top: -5, bottom: -35 });
    expect([axisLabel(-25), axisLabel(0)]).toEqual(["−25", "0"]);
    expect(chartScale([-0.5])).toEqual({ top: 0, bottom: -30 });
    const path = curvePath([-10, -10, null, -20], 3, 12, 120, 30, { top: 0, bottom: -30 });
    expect(path).toBe("M15.0,10.0L45.0,10.0M105.0,20.0");
  });

  test("time ticks stay about six, and bands put deck A above, deck B below, clipped to the recording", () => {
    expect(timeTicks(3600)).toEqual([600, 1200, 1800, 2400, 3000]);
    expect(timeTicks(300)).toEqual([60, 120, 180, 240]);
    const lanes = bands(review().plays, 300);
    expect(lanes.map(b => [b.from, b.to, b.lane])).toEqual([[0, 130, 0], [120, 300, 1]]);
  });
});

const view = (patch: Partial<RecordingReviewViewProps> = {}) => renderToString(
  <DialogPrimitive.Root open>
    <RecordingReviewView files={[file({ measured: false, audio: "wav" })]} file="CrateMind-recording-2026-12-08_21-30.m4a"
      onFile={() => {}} review={null} loading={false} failed={null} job={{ state: "idle", file: null, progress: 0, error: null }}
      onStart={() => {}} onStop={() => {}} starting={false} {...patch} />
  </DialogPrimitive.Root>,
);

describe("the window", () => {
  test("a recording not measured yet offers the analysis; a running one shows its share and a stop", () => {
    const idle = view();
    expect(idle).toContain("Αναφορά ηχογράφησης");
    expect(idle).toContain("Ανάλυση εγγραφής");
    expect(idle).toContain("δεν το αλλάζει");
    const running = view({ job: { state: "running", file: "CrateMind-recording-2026-12-08_21-30.m4a", progress: 0.42, error: null } });
    expect(running).toContain("Ανάλυση εγγραφής… 42%");
    expect(running).toContain("Διακοπή");
    const failed = view({ job: { state: "failed", file: "CrateMind-recording-2026-12-08_21-30.m4a", progress: 0, error: "Η ανάλυση απέτυχε." } });
    expect(failed).toContain("Η ανάλυση απέτυχε.");
  });

  test("the report shows the totals, the chart with both lanes and the moments in time order", () => {
    const html = renderToString(<ReviewReport review={review()} />);
    for (const text of ["Συνολική ένταση", "−9.4 LUFS", "True peak", "Στο όριο του limiter", "Σιωπές μέσα στο set",
      "Πτώση έντασης", "Test - Alpha → Test - Beta", "Στο όριο του limiter", "Σημεία για έλεγχο"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain("var(--cm-deck-a)");
    expect(html).toContain("var(--cm-deck-b)");
    expect([...html.matchAll(/data-moment="(\w+)"/g)].map(m => m[1])).toEqual(["silence", "drop", "silence", "pinned"]);
    // A WAV gets no AAC note; an AAC recording does, and its full-scale peaks are never called clipping.
    expect(html).not.toContain("Η εγγραφή είναι AAC");
    expect(renderToString(<ReviewReport review={review({ audio: "aac" })} />)).toContain("Η εγγραφή είναι AAC");
  });

  test("Ιστορικό offers the report only for a session a recording overlaps", () => {
    const page = read("../src/pages/PlayHistory.tsx");
    expect(page).toContain("overlapping(recordings, selected.startMs, selected.endMs)");
    expect(page).toContain("{sessionRecordings.length > 0 && (");
  });

  test("a moment of the list is one of the window's own words", () => {
    const moments: ReviewMoment[] = review().moments;
    for (const moment of moments) expect(KIND_LABEL[moment.kind]).toBeTruthy();
  });
});
