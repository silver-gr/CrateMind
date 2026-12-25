import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { Dialog as DialogPrimitive } from "radix-ui";
import { SHIFT_DELAY_MS, SetVideoView, useSetVideo, type SetVideoViewProps } from "../src/components/SetVideoDialog";
import { api } from "../src/lib/api";
import {
  MIN_CHAPTER_S, MIN_CHAPTERS, audioNote, chapterProblems, coverDate, filterRecordings, isRenamedRecording, lengthText, lineSeconds,
  parseShift, recordingLabel, savedActions, shiftProblem, sizeText, videoStatusText,
} from "../src/lib/setVideo";
import {
  COVER_H, COVER_W, SET_VIDEO_DEFAULTS, coverScene, effectiveChoices, planFor, type CoverChoices,
} from "../src/lib/setVideoCovers";
import type {
  RecordingEnvelope, RecordingFile, RecordingTracklist, RecordingVideoStatus, SetVideoArtItem, SetVideoArtList,
} from "../src/lib/types";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(repo + path, "utf8");

// The vectors the backend's own test feeds services/set_video.py (stamp, chapters, chapter_text).
const TWINS = JSON.parse(read("backend/tests/fixtures/twins/set_video_chapters.json")) as {
  stamps: [number, string][];
  rejected_lines: string[];
  chapters: { about: string; length: number; text: string; youtube_ready: boolean }[];
};

// What the backend's tracklist route answers (backend/tests/test_set_video.py builds the same text from plays).
const TEXT = "0:00 A - One\n6:00 Two\n1:05:03 C - Three";
const NAME = "CrateMind-recording-2026-12-01_21-00.wav";
const FILE: RecordingFile = { file: NAME, seconds: 7200, started_at: "2026-12-01T19:00:00+00:00", approximate: false, audio: "wav", bytes: 1,
  start_source: "sidecar" };
const LIST: RecordingTracklist = { file: NAME, seconds: 7200, started_at: "2026-12-01T19:00:00+00:00", approximate: false, chapters: [],
  text: TEXT, youtube_ready: true, notes: [] };

const noop = () => {};

describe("the chapters' text, as YouTube reads it", () => {
  test("stamps: m:ss and h:mm:ss at the start of a line", () => {
    expect(["0:00 A", "6:00 B", "1:05:03 C", "12:5 x", "no stamp", "1:75 x", "  3:07 trimmed"].map(lineSeconds))
      .toEqual([0, 360, 3903, null, null, null, 187]);
  });

  test("the backend's text passes; each YouTube rule is named in Greek when broken", () => {
    // Twins of the backend's rules (services/set_video.py), which build the text this page re-checks.
    const backend = read("backend/app/services/set_video.py");
    expect(backend).toContain(`MIN_CHAPTER_S = ${MIN_CHAPTER_S}  #`);
    expect(backend).toContain(`MIN_CHAPTERS = ${MIN_CHAPTERS}  #`);
    expect(chapterProblems(TEXT)).toEqual([]);
    expect(chapterProblems("0:00 A\n1:00 B")).toEqual(["Το YouTube φτιάχνει κεφάλαια μόνο με τρεις ή περισσότερους χρόνους."]);
    expect(chapterProblems("0:05 A\n1:00 B\n2:00 C")).toEqual(["Ο πρώτος χρόνος πρέπει να είναι 0:00."]);
    expect(chapterProblems("0:00 A\n2:00 B\n1:00 C")).toEqual(["Οι χρόνοι πρέπει να ανεβαίνουν από γραμμή σε γραμμή."]);
    expect(chapterProblems("0:00 A\n0:05 B\n2:00 C")).toEqual(["Κάθε κεφάλαιο πρέπει να κρατά τουλάχιστον 10 δευτερόλεπτα."]);
    // Lines without a stamp (a heading he added) are left alone.
    expect(chapterProblems(`Tracklist:\n${TEXT}\n\nRecorded with CrateMind`)).toEqual([]);
  });

  test("twins: every stamp the backend writes is read back; its chapters pass exactly when it calls them ready", () => {
    for (const [seconds, text] of TWINS.stamps) expect(lineSeconds(`${text} Artist - Title`)).toBe(Math.floor(seconds));
    for (const line of TWINS.rejected_lines) expect(lineSeconds(line)).toBeNull();
    for (const vector of TWINS.chapters) {
      expect({ about: vector.about, ok: chapterProblems(vector.text, vector.length).length === 0 })
        .toEqual({ about: vector.about, ok: vector.youtube_ready });
    }
  });

  test("the last chapter must leave 10 seconds before the recording's end", () => {
    expect(chapterProblems("0:00 A\n1:00 B\n2:00 C", 125)).toEqual([
      "Το τελευταίο κεφάλαιο πρέπει να αρχίζει τουλάχιστον 10 δευτερόλεπτα πριν από το τέλος της εγγραφής."]);
    expect(chapterProblems("0:00 A\n1:00 B\n2:00 C", 130)).toEqual([]);
    expect(chapterProblems("0:00 A\n1:00 B\n2:00 C", null)).toEqual([]);
  });

  test("twins: the picture's size and the video's states are the backend's", () => {
    const backend = read("backend/app/services/set_video.py");
    expect(backend).toContain(`VIDEO_W, VIDEO_H = ${COVER_W}, ${COVER_H}\n`);
    const states = /state: str = "running"  # (.+)\n/.exec(backend)?.[1].split(", ") ?? [];
    expect(states).toEqual(["running", "done", "failed", "stopped"]);
    const base = { id: "1", source: "a", output: "b", seconds: 1, done_seconds: 0, share: null, copy_audio: true, message: null };
    for (const state of states) expect(videoStatusText({ ...base, state } as RecordingVideoStatus)).not.toBe("");
  });

  test("lengths and the recording's line: a renamed file always by its own name", () => {
    expect([lengthText(59.6), lengthText(4530), lengthText(null)]).toEqual(["1:00", "1:15:30", ""]);
    const label = recordingLabel({ file: "x", seconds: 5400, started_at: "2026-12-01T19:00:00+00:00", audio: "aac" });
    expect(label).toMatch(/^x · .+ · 1:30:00 · AAC$/);
    expect(recordingLabel({ file: "CrateMind-recording-x.wav", seconds: null, started_at: null, audio: "wav" })).toBe("CrateMind-recording-x.wav · WAV");
    // A recorder's name with a known start says only the day and time; his own name stays even when the start is known.
    const own = recordingLabel({ file: "CrateMind-recording-2026-12-01_21-00.m4a", seconds: 60, started_at: "2026-12-01T19:00:00+00:00", audio: "aac" });
    expect(own).not.toContain("CrateMind-recording");
    expect(recordingLabel({ file: "17.12 - 01.M4A", seconds: 60, started_at: "2026-12-17T19:00:00+00:00", audio: "aac" })).toMatch(/^17\.12 - 01\.M4A · /);
    expect(["CrateMind-recording-2026-12-01_21-00-2.wav", "CrateMind-recording-2026-12-01_21-00.m4a", "Σετ Παρασκευής.wav", "x-cut.m4a",
      "CrateMind-recording-2026-12-01_21-00.WAV"].map(isRenamedRecording)).toEqual([false, false, true, true, true]);
  });

  test("the filter above the picker: file-name words in any case, the chosen recording always kept", () => {
    const files = ["Σετ Παρασκευής.m4a", "17.12 - 01.m4a", NAME].map(file => ({ ...FILE, file }));
    expect(filterRecordings(files, "  σετ ", null).map(entry => entry.file)).toEqual(["Σετ Παρασκευής.m4a"]);
    expect(filterRecordings(files, "17.12 01", NAME).map(entry => entry.file)).toEqual(["17.12 - 01.m4a", NAME]);
    expect(filterRecordings(files, "", null)).toBe(files);
  });

  test("«Μετατόπιση (δευτ.)»: seconds within an hour either way, a comma or «−» allowed", () => {
    expect(["", "12", "-12", "−4,5", "+3.5", "3600", "-3600"].map(parseShift)).toEqual([0, 12, -12, -4.5, 3.5, 3600, -3600]);
    expect(["3601", "abc", "1e3", "--1", "1:00"].map(parseShift)).toEqual([null, null, null, null, null]);
    expect(shiftProblem("x")).toBe("Γράψε δευτερόλεπτα, από −3600 έως 3600 (π.χ. −12 ή 4,5).");
    expect(shiftProblem("-30")).toBeNull();
  });

  test("the cover's date, the phases and the expected size; an M4A is copied only when it holds AAC", () => {
    expect(coverDate("2026-12-17T10:00:00")).toBe("17.12.2026");
    expect(coverDate(null)).toBe("");
    const base = { id: "1", source: "a", output: "b", seconds: 1, done_seconds: 0, copy_audio: true, message: null } as const;
    expect(videoStatusText({ ...base, state: "running", share: 0.4, phase: "pieces", expected_bytes: null }))
      .toBe("Φτιάχνονται τα κομμάτια της κίνησης… 40%");
    expect(videoStatusText({ ...base, state: "running", share: 0.12, phase: "video", expected_bytes: 8e8 })).toBe("Φτιάχνεται το βίντεο… 12%");
    expect([sizeText(8e8), sizeText(1.15e9), sizeText(4.8e8)]).toEqual(["800 MB", "1,2 GB", "480 MB"]);
    expect(audioNote("aac")).toContain("Αν ο ήχος της εγγραφής είναι AAC");
  });
});

const ART: SetVideoArtItem[] = [
  { id: "bbbbbbbbbbbbbbbb", kind: "loop", label: "loop.mp4", width: 1920, height: 1080, alpha: false, seconds: 9.6, fps: 60, frames: 576,
    bytes: 25_500_000, sha256: "0".repeat(64), added_at: "2026-12-17T10:00:00Z" },
  { id: "cccccccccccccccc", kind: "image", label: "back.png", width: 2560, height: 1440, alpha: false, seconds: null, fps: null, frames: null,
    bytes: 3_000_000, sha256: "1".repeat(64), added_at: "2026-12-17T10:00:00Z" },
];

function props(over: Partial<SetVideoViewProps> & { cover?: CoverChoices; art?: SetVideoArtList | null } = {}): SetVideoViewProps {
  const art = over.art === undefined ? { items: [], bytes: 0, limit: 2e9 } : over.art;
  const cover = over.cover ?? effectiveChoices(SET_VIDEO_DEFAULTS, art?.items ?? []);
  const items = art?.items ?? [];
  return {
    files: [FILE], failed: null, file: NAME, onFile: noop, filter: "", onFilter: noop, missing: null,
    tracklist: LIST, listFailed: null, text: TEXT, onText: noop, offer: null, onTakeOffer: noop, shift: "", onShift: noop,
    title: "Set · 1 Δεκεμβρίου 2026", onTitle: noop, cover, onCover: noop,
    art, artView: "list", onArtView: noop, artFailed: null, artError: null, adding: false, onAddArt: noop, removing: null, onRemoveArt: noop,
    scene: coverScene({ cover, items, title: "Set", date: "01.12.2026", length: "2:00:00", envelope: null, pictures: new Map(), emblem: null, preview: true }),
    plan: planFor(cover, items), envelope: { state: "idle" }, onVideoTouch: noop,
    video: { state: "idle" }, starting: false, onMake: noop, stopping: false, onStop: noop, desktop: true,
    ...over,
  };
}
const render = (over: Parameters<typeof props>[0] = {}) => renderToStaticMarkup(
  <MemoryRouter><DialogPrimitive.Root open><SetVideoView {...props(over)} /></DialogPrimitive.Root></MemoryRouter>);
/** The recording picker's trigger (Radix Select renders a button with its aria-label). */
const picker = (html: string) => /<button[^>]*aria-label="Εγγραφή"[^>]*>/.exec(html)?.[0] ?? "";

const RUNNING: RecordingVideoStatus = { state: "running", id: "1", source: NAME, output: "x.mp4", seconds: 100, done_seconds: 42, share: 0.42,
  copy_audio: false, message: null, phase: "video", expected_bytes: 8e8 };

describe("the window", () => {
  test("the list that «Αντιγραφή» copies, with its shift; the video with its styles, art and summary", () => {
    const html = render();
    expect(html).toContain("Πακέτο για YouTube");
    expect(html).toContain("Αντιγραφή");
    expect(html).toContain("Μετατόπιση (δευτ.)");
    expect(html).toContain(">0:00 A - One\n6:00 Two\n1:05:03 C - Three</textarea>");
    expect(html).toContain(audioNote("wav"));
    expect(html).toContain("Δημιουργία βίντεο");
    expect(html).not.toContain("Εμφάνιση στον φάκελο");
    for (const label of ["Στυλ εξωφύλλου", ">CrateMind<", ">Κυματομορφή<", ">Δικά μου γραφικά<", "Τα αρχεία μου", "Φόντο", "Κινούμενο κουτί",
      "Ακίνητη εικόνα · 2560 × 1440 · 30 fps", "Προεπισκόπηση εξωφύλλου"]) {
      expect(html).toContain(label);
    }
    // The default «CrateMind» shows the title only: the DJ name field is held with its reason.
    expect(html).toContain("Το εξώφυλλο «CrateMind» δείχνει μόνο τον τίτλο.");
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*maxLength="60"|<input[^>]*maxLength="60"[^>]*disabled=""/);
    expect(html).not.toContain("Λογότυπο");
    expect(html).toContain("@3xl:grid-cols-");
    // The button copies what the field shows, edits included.
    expect(read("frontend/src/components/SetVideoDialog.tsx")).toContain("copyText(props.text)");
    expect(read("frontend/src/components/SetVideoDialog.tsx")).toContain("sm:max-w-[min(112rem,calc(100vw-2rem))]");
    // «Τα αρχεία μου» stands in a column of its own, right of the preview, on a wide window.
    expect(html).toContain("@7xl:col-start-3");
  });

  test("his files: thumbnails with «Αφαίρεση», a loop as background brings «Κίνηση φόντου» (5 minutes by default)", () => {
    const art = { items: ART, bytes: 28_500_000, limit: 2e9 };
    const cover = effectiveChoices({ ...SET_VIDEO_DEFAULTS, setVideoGround: ART[0].id }, ART);
    const html = render({ art, cover });
    expect(html).toContain("Αφαίρεση");
    expect(html).toContain(">κίνηση<");
    // «Αφαίρεση» shows on the row's hover, on its keyboard focus and where there is no hover.
    expect(html).toContain("sr-only shrink-0 group-hover/art:not-sr-only has-focus-visible:not-sr-only [@media(hover:none)]:not-sr-only");
    // (Radix renders a Select's chosen text only in the browser; the default interval shows in the summary line.)
    expect(html).toContain("Κίνηση φόντου");
    expect(html).toContain("Κινούμενο · 2560 × 1440 · 30 fps · το φόντο κινείται στο πρώτο λεπτό και κάθε 5 λεπτά");
    expect(html).toContain("29 MB από 2 GB");
    expect(html).toContain(`accept="image/png,image/jpeg,image/gif,video/mp4,video/quicktime,video/webm"`);
    // A still background keeps it a still; «Δικά μου γραφικά» offers the logo, and «Θέση» comes with a box.
    const still = render({ art, cover: { ...cover, ground: ART[1].id, style: "own", box: ART[1].id } });
    expect(still).not.toContain("Κίνηση φόντου");
    expect(still).toContain("Ακίνητη εικόνα");
    expect(still).toContain("Λογότυπο");
    for (const label of ["Θέση κουτιού", "Μέγεθος κουτιού"]) expect(still).toContain(label);
    // «CrateMind» has a place and a size only where it is a small mark.
    expect(still).not.toContain("Θέση CrateMind");
    const wave = render({ art, cover: { ...cover, style: "waveform" } });
    for (const label of ["Θέση CrateMind", "Μέγεθος CrateMind"]) expect(wave).toContain(label);
    expect(wave).not.toContain("Μέγεθος κουτιού");
    // The grid shows thumbnails alone, eight a row; names stay for the tooltip and the screen reader.
    const grid = render({ art, cover, artView: "grid" });
    expect(grid).toContain("grid-cols-8");
    expect(grid).toContain('<span class="sr-only top-0">loop.mp4</span>');
    expect(grid).toContain('aria-label="Αφαίρεση: loop.mp4"');
    // Removal is refused while a video is made.
    expect(render({ art, cover, video: RUNNING })).toContain('title="Δεν αφαιρείται τίποτα όσο φτιάχνεται βίντεο."');
  });

  test("an AAC recording's audio is copied, and a finished video can be shown in its folder on desktop only", () => {
    const done: RecordingVideoStatus = { state: "done", id: "1", source: NAME, output: "CrateMind-recording-2026-12-01_21-00-youtube.mp4",
      seconds: 7200, done_seconds: 7200, share: 1, copy_audio: true, message: null };
    const files = [{ ...FILE, audio: "aac" as const }];
    const html = render({ files, video: done });
    expect(html).toContain(audioNote("aac"));
    expect(html).toContain("Έτοιμο: CrateMind-recording-2026-12-01_21-00-youtube.mp4");
    expect(html).toContain("Εμφάνιση στον φάκελο");
    expect(render({ files, video: done, desktop: false })).not.toContain("Εμφάνιση στον φάκελο");
    // Another recording's finished video is never shown from this one's picker.
    const otherFiles = [{ ...files[0], file: "CrateMind-recording-2026-11-30_21-00.wav" }];
    expect(render({ files: otherFiles, file: otherFiles[0].file, video: done })).not.toContain("Εμφάνιση στον φάκελο");
  });

  test("while a video is made: its phase, size and «Διακοπή», the list still there to copy, and no second render", () => {
    const html = render({ video: RUNNING, text: "0:05 A\n1:00 B\n2:00 C" });
    expect(html).toContain("Φτιάχνεται το βίντεο… 42%");
    expect(html).toContain("Μέγεθος περίπου 800 MB");
    expect(html).toContain("Διακοπή");
    expect(html).not.toContain("Δημιουργία βίντεο");
    expect(html).toContain("Ο πρώτος χρόνος πρέπει να είναι 0:00.");
    expect(html).toContain("0:05 A\n1:00 B\n2:00 C</textarea>");
    expect(render({ video: { ...RUNNING, phase: "pieces", share: 0.4 } })).toContain("Φτιάχνονται τα κομμάτια της κίνησης… 40%");
    // Another recording picked meanwhile: the running job stays in view with its stop, named by its file.
    const other = render({ video: RUNNING, files: [{ ...FILE, file: "Σετ.m4a" }, FILE], file: "Σετ.m4a", tracklist: { ...LIST, file: "Σετ.m4a" } });
    expect(other).toContain("Διακοπή");
    expect(other).toContain("Φτιάχνεται το βίντεο… 42%");
    expect(other).toContain(`Φτιάχνεται βίντεο άλλης εγγραφής (${NAME}).`);
    expect(other).not.toContain("Δημιουργία βίντεο");
    // Another recording's end state is not this one's status.
    const failed: RecordingVideoStatus = { ...RUNNING, state: "failed", source: "CrateMind-recording-2026-11-01_21-00.wav", message: "x" };
    expect(render({ video: failed })).not.toContain('role="status"');
  });

  test("the picker is held only while a render is being sent, never during the render itself", () => {
    expect(picker(render({ video: RUNNING }))).not.toContain('disabled=""');
    expect(picker(render())).not.toContain('disabled=""');
    const sending = render({ starting: true });
    expect(picker(sending)).toContain('disabled=""');
    expect(sending).toMatch(/<input[^>]*disabled=""[^>]*value="Set · 1 Δεκεμβρίου 2026"|<input[^>]*value="Set · 1 Δεκεμβρίου 2026"[^>]*disabled=""/);
    expect(sending).toContain("Φτιάχνεται το εξώφυλλο…");
    expect(read("frontend/src/components/SetVideoDialog.tsx")).toContain("if (!mounted.current) return;");
  });

  test("a recording asked for by name that is gone: said so, with the picker open for another", () => {
    const html = render({ file: null, missing: "17.12 - 01.m4a", tracklist: null, text: "" });
    expect(html).toContain("Η εγγραφή «17.12 - 01.m4a» δεν βρέθηκε στον φάκελο export. Διάλεξε μια άλλη από τη λίστα.");
    expect(picker(html)).not.toContain('disabled=""');
    expect(html).not.toContain("Φόρτωση λίστας…");
    expect(html).toContain("Αναζήτηση εγγραφής");
  });

  test("a newer list from the shift waits behind his edits; a wrong shift is named; no bars is explained", () => {
    const html = render({ offer: "0:00 A", shift: "abc", envelope: { state: "failed", reason: "Γράφεται set αυτή τη στιγμή." } });
    expect(html).toContain("Η μετατόπιση έδωσε νέα λίστα· κράτησα τις αλλαγές σου.");
    expect(html).toContain("Χρήση της νέας λίστας");
    expect(html).toContain("Γράψε δευτερόλεπτα, από −3600 έως 3600 (π.χ. −12 ή 4,5).");
    expect(html).toContain("Χωρίς κυματομορφή στο εξώφυλλο: Γράφεται set αυτή τη στιγμή.");
  });

  test("no recording yet, and the end states' words", () => {
    expect(render({ files: [], file: null, tracklist: null })).toContain("Δεν υπάρχει εγγραφή στον φάκελο export");
    // A list that could not be read (an export drive that is away) says why, never «no recording yet».
    const away = render({ files: [], file: null, tracklist: null, failed: "Ο φάκελος εξαγωγών δεν βρέθηκε" });
    expect(away).toContain("Ο φάκελος εξαγωγών δεν βρέθηκε");
    expect(away).not.toContain("Δεν υπάρχει εγγραφή");
    const base = { id: "1", source: "a", output: "b", seconds: 1, done_seconds: 0, share: null, copy_audio: true } as const;
    expect(videoStatusText({ ...base, state: "stopped", message: null })).toBe("Το βίντεο σταμάτησε· δεν κρατήθηκε τίποτα.");
    expect(videoStatusText({ ...base, state: "failed", message: "Δεν βρέθηκε το ffmpeg" })).toBe("Δεν βρέθηκε το ffmpeg");
    expect(videoStatusText({ ...base, state: "running", message: null })).toBe("Φτιάχνεται το βίντεο…");
  });
});

// ── The window mounted (its hook), with the backend faked ─────────────────────────────────────────────────────────

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const abortable = <T,>(job: Deferred<T>, signal?: AbortSignal) => {
  signal?.addEventListener("abort", () => job.reject(new DOMException("aborted", "AbortError")));
  return job.promise;
};

const spies: { mockRestore(): void }[] = [];
afterEach(() => { while (spies.length) spies.pop()!.mockRestore(); });

/** Mounts `useSetVideo` with no DOM (the hook draws nothing), returning the latest props it gave. */
async function mount(wanted: string | undefined, files: Deferred<RecordingFile[]>) {
  const calls = {
    tracklist: [] as { file: string; shift: number; signal?: AbortSignal; job: Deferred<RecordingTracklist> }[],
    envelope: [] as { file: string; signal?: AbortSignal; job: Deferred<RecordingEnvelope> }[],
    order: [] as string[],
  };
  spies.push(spyOn(api, "recordingFiles").mockImplementation(() => { calls.order.push("files"); return files.promise; }));
  spies.push(spyOn(api, "recordingVideoStatus").mockImplementation(async () => ({ state: "idle" })));
  spies.push(spyOn(api, "setVideoArt").mockImplementation(async () => ({ items: [], bytes: 0, limit: 2e9 })));
  spies.push(spyOn(api, "recordingTracklist").mockImplementation((file, shift = 0, signal) => {
    calls.order.push(`tracklist ${file}`);
    const job = deferred<RecordingTracklist>();
    calls.tracklist.push({ file, shift, signal, job });
    return abortable(job, signal);
  }));
  spies.push(spyOn(api, "recordingEnvelope").mockImplementation((file, signal) => {
    calls.order.push(`envelope ${file}`);
    const job = deferred<RecordingEnvelope>();
    calls.envelope.push({ file, signal, job });
    return abortable(job, signal);
  }));
  const doc = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null });
  const globals = { document: doc, window: Object.assign(new EventTarget(), { document: doc, HTMLIFrameElement: class {} }), IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const container = Object.assign(new EventTarget(), { nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: doc });
  const root = createRoot(container as unknown as Element);
  const view = { current: null as SetVideoViewProps | null };
  function Probe() { view.current = useSetVideo(wanted); return null; }
  await React.act(async () => root.render(<Probe />));
  const settle = (ms = 0) => React.act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
  const unmount = async () => {
    try { await React.act(async () => root.unmount()); } finally {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  };
  return { view, calls, settle, unmount, act: (fn: () => void) => React.act(async () => fn()) };
}

const RENAMED: RecordingFile = { ...FILE, file: "17.12 - 01.m4a", audio: "aac", start_source: "birth", approximate: true };

describe("the window, mounted", () => {
  test("the newest recording once the list confirms it, its tracklist first, the envelope only after the video column is used", async () => {
    const files = deferred<RecordingFile[]>();
    const w = await mount(undefined, files);
    try {
      expect(w.calls.order).toEqual(["files"]);
      expect(w.view.current!.file).toBeNull();
      await React.act(async () => files.resolve([RENAMED, FILE]));
      expect(w.view.current!.file).toBe(RENAMED.file);
      expect(w.calls.order).toEqual(["files", `tracklist ${RENAMED.file}`]);
      await React.act(async () => w.calls.tracklist[0].job.resolve({ ...LIST, file: RENAMED.file }));
      expect(w.view.current!.text).toBe(TEXT);
      expect(w.calls.envelope).toHaveLength(0);
      await w.act(() => w.view.current!.onVideoTouch());
      expect(w.calls.envelope.map(call => call.file)).toEqual([RENAMED.file]);
      expect(w.view.current!.envelope).toEqual({ state: "loading" });
      // Another recording picked before the envelope came: the old ask is cancelled, the new one asked.
      await w.act(() => w.view.current!.onFile(FILE.file));
      expect(w.calls.envelope[0].signal?.aborted).toBe(true);
      expect(w.calls.envelope.map(call => call.file)).toEqual([RENAMED.file, FILE.file]);
      expect(w.view.current!.text).toBe("");
      await React.act(async () => w.calls.envelope[1].job.resolve({ seconds: 7200, rms: [0.5, 0.1], peak: [0.9, 0.2] }));
      expect(w.view.current!.envelope.state).toBe("ready");
      expect(w.view.current!.scene.envelope?.rms).toEqual([0.5, 0.1]);
    } finally { await w.unmount(); }
  });

  test("a recording asked for by name that is gone leaves the picker to him and asks for no list", async () => {
    const files = deferred<RecordingFile[]>();
    const w = await mount("gone.m4a", files);
    try {
      await React.act(async () => files.resolve([FILE]));
      expect(w.view.current!.missing).toBe("gone.m4a");
      expect(w.view.current!.file).toBeNull();
      expect(w.calls.tracklist).toHaveLength(0);
      await w.act(() => w.view.current!.onFile(FILE.file));
      expect(w.calls.tracklist.map(call => call.file)).toEqual([FILE.file]);
    } finally { await w.unmount(); }
  });

  test("«Μετατόπιση» asks again after typing stops; an older ask is cancelled; text edited meanwhile is kept", async () => {
    const files = deferred<RecordingFile[]>();
    const w = await mount(RENAMED.file, files);
    try {
      await React.act(async () => files.resolve([RENAMED]));
      await React.act(async () => w.calls.tracklist[0].job.resolve({ ...LIST, file: RENAMED.file }));
      expect(w.view.current!.text).toBe(TEXT);
      await w.act(() => w.view.current!.onShift("-1"));
      await w.act(() => w.view.current!.onShift("-12"));
      await w.settle(SHIFT_DELAY_MS / 2);
      expect(w.calls.tracklist).toHaveLength(1);
      await w.settle(SHIFT_DELAY_MS);
      expect(w.calls.tracklist.map(call => call.shift)).toEqual([0, -12]);
      await w.act(() => w.view.current!.onShift("-20"));
      await w.settle(SHIFT_DELAY_MS + 50);
      expect(w.calls.tracklist.map(call => call.shift)).toEqual([0, -12, -20]);
      expect(w.calls.tracklist[1].signal?.aborted).toBe(true);
      // He edits the list while the shifted one is on its way: his text stays, the new list is offered.
      await w.act(() => w.view.current!.onText(`${TEXT}\nmy line`));
      await React.act(async () => w.calls.tracklist[2].job.resolve({ ...LIST, file: RENAMED.file, text: "0:12 A - One" }));
      expect(w.view.current!.text).toBe(`${TEXT}\nmy line`);
      expect(w.view.current!.offer).toBe("0:12 A - One");
      await w.act(() => w.view.current!.onTakeOffer());
      expect([w.view.current!.text, w.view.current!.offer]).toEqual(["0:12 A - One", null]);
      // Unedited, a newer list simply replaces it.
      await w.act(() => w.view.current!.onShift("5"));
      await w.settle(SHIFT_DELAY_MS + 50);
      await React.act(async () => w.calls.tracklist[3].job.resolve({ ...LIST, file: RENAMED.file, text: "0:05 B" }));
      expect([w.view.current!.text, w.view.current!.offer]).toEqual(["0:05 B", null]);
      // A shift that is not a number asks for nothing.
      await w.act(() => w.view.current!.onShift("abc"));
      await w.settle(SHIFT_DELAY_MS + 50);
      expect(w.calls.tracklist).toHaveLength(4);
    } finally { await w.unmount(); }
  });
});

describe("what the page sends", () => {
  test("a still as one raw picture; the animated layers as multipart with the loops, the box's rect and the interval", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    spies.push(spyOn(globalThis, "fetch").mockImplementation((async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return new Response(JSON.stringify({ state: "idle" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch));
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
    await api.recordingVideoStart("17.12 - 01.m4a", { image: png });
    expect(sent[0].url).toEndWith("/recordings/files/17.12%20-%2001.m4a/video");
    expect(sent[0].init.body).toBe(png);
    expect((sent[0].init.headers as Record<string, string>)["Content-Type"]).toBe("image/png");
    await api.recordingVideoStart("a.wav", { back: png, front: png, ground: "bbbbbbbbbbbbbbbb", box: "cccccccccccccccc",
      boxRect: { x: 2056, y: 704, w: 432, h: 432 }, every: 300 });
    const form = sent[1].init.body as FormData;
    expect([...form.keys()].sort()).toEqual(["back", "box", "box_rect", "every", "front", "ground"]);
    expect([form.get("ground"), form.get("box"), form.get("box_rect"), form.get("every")])
      .toEqual(["bbbbbbbbbbbbbbbb", "cccccccccccccccc", "2056,704,432,432", "300"]);
    // A box loop alone: no ground, no interval.
    await api.recordingVideoStart("a.wav", { back: png, front: png, ground: null, box: "cccccccccccccccc", boxRect: { x: 72, y: 72, w: 432, h: 432 }, every: null });
    expect([...(sent[2].init.body as FormData).keys()].sort()).toEqual(["back", "box", "box_rect", "front"]);
    await api.recordingTracklist("x.m4a", -12.5);
    expect(sent[3].url).toEndWith("/recordings/files/x.m4a/tracklist?shift=-12.5");
    await api.recordingTracklist("x.m4a");
    expect(sent[4].url).toEndWith("/recordings/files/x.m4a/tracklist");
    await api.setVideoArtAdd(new File([png], "Λογότυπο 1.png"));
    expect(sent[5].url).toEndWith(`/recordings/art?name=${encodeURIComponent("Λογότυπο 1.png")}`);
  });
});

describe("the ways in", () => {
  test("the recording's toast: the folder and YouTube on desktop, YouTube alone in the web runner", () => {
    const reveal = { label: "Εμφάνιση στον φάκελο", onClick: noop };
    const desktop = savedActions("r.wav", reveal);
    expect(desktop.action).toBe(reveal);
    expect(desktop.cancel?.label).toBe("Πακέτο για YouTube…");
    const web = savedActions("r.wav", undefined);
    expect(web.action.label).toBe("Πακέτο για YouTube…");
    expect("cancel" in web).toBe(false);
  });

  test("«Ιστορικό» opens it, and AppShell mounts it once beside the guide", () => {
    expect(read("frontend/src/pages/PlayHistory.tsx")).toContain("openSetVideo()");
    expect(read("frontend/src/components/layout/AppShell.tsx")).toContain("<SetVideoDialog />");
  });
});
