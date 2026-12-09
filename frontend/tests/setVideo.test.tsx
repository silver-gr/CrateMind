import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { Dialog as DialogPrimitive } from "radix-ui";
import { SetVideoView, type SetVideoViewProps } from "../src/components/SetVideoDialog";
import {
  MIN_CHAPTER_S, MIN_CHAPTERS, STILL_H, STILL_W, audioNote, chapterProblems, lengthText, lineSeconds, recordingLabel, savedActions,
  videoStatusText,
} from "../src/lib/setVideo";
import type { RecordingVideoStatus } from "../src/lib/types";

const repo = new URL("../../", import.meta.url).pathname;
const read = (path: string) => readFileSync(repo + path, "utf8");

// The vectors the backend's own test feeds services/set_video.py (stamp, chapters, chapter_text).
const TWINS = JSON.parse(read("backend/tests/fixtures/twins/set_video_chapters.json")) as {
  stamps: [number, string][];
  rejected_lines: string[];
  chapters: { about: string; length: number; text: string; youtube_ready: boolean }[];
};

// What the backend's tracklist route answers (backend/tests/test_set_video.py builds the same text from plays).
const TEXT = "0:00 A - One\n6:00 Two\n1:05:03 C - Three";

const noop = () => {};
function props(over: Partial<SetVideoViewProps> = {}): SetVideoViewProps {
  return {
    files: [{ file: "CrateMind-recording-2026-12-01_21-00.wav", seconds: 7200, started_at: "2026-12-01T19:00:00+00:00", approximate: false, audio: "wav", bytes: 1 }],
    file: "CrateMind-recording-2026-12-01_21-00.wav", onFile: noop,
    tracklist: { file: "CrateMind-recording-2026-12-01_21-00.wav", seconds: 7200, started_at: "2026-12-01T19:00:00+00:00", approximate: false,
      chapters: [], text: TEXT, youtube_ready: true, notes: [] },
    failed: null, text: TEXT, onText: noop, title: "Set · 1 Δεκεμβρίου 2026", onTitle: noop, still: "wave", onStill: noop,
    ownImage: null, onOwnImage: noop, video: { state: "idle" }, starting: false, onMake: noop, stopping: false, onStop: noop,
    desktop: true,
    ...over,
  };
}
const render = (over: Partial<SetVideoViewProps> = {}) => renderToStaticMarkup(
  <MemoryRouter><DialogPrimitive.Root open><SetVideoView {...props(over)} /></DialogPrimitive.Root></MemoryRouter>);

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
    expect(backend).toContain(`VIDEO_W, VIDEO_H = ${STILL_W}, ${STILL_H}\n`);
    const states = /state: str = "running"  # (.+)\n/.exec(backend)?.[1].split(", ") ?? [];
    expect(states).toEqual(["running", "done", "failed", "stopped"]);
    const base = { id: "1", source: "a", output: "b", seconds: 1, done_seconds: 0, share: null, copy_audio: true, message: null };
    for (const state of states) expect(videoStatusText({ ...base, state } as RecordingVideoStatus)).not.toBe("");
  });

  test("lengths and the recording's line", () => {
    expect([lengthText(59.6), lengthText(4530), lengthText(null)]).toEqual(["1:00", "1:15:30", ""]);
    const label = recordingLabel({ file: "x", seconds: 5400, started_at: "2026-12-01T19:00:00+00:00", audio: "aac" });
    expect(label).toMatch(/1:30:00 · AAC$/);
    expect(recordingLabel({ file: "CrateMind-recording-x.wav", seconds: null, started_at: null, audio: "wav" })).toBe("CrateMind-recording-x.wav · WAV");
  });
});

describe("the window", () => {
  test("shows the list as the text that «Αντιγραφή» copies, and the WAV's audio line", () => {
    const html = render();
    expect(html).toContain("Πακέτο για YouTube");
    expect(html).toContain("Αντιγραφή");
    expect(html).toContain(">0:00 A - One\n6:00 Two\n1:05:03 C - Three</textarea>");
    expect(html).toContain(audioNote("wav"));
    expect(html).toContain("Δημιουργία βίντεο");
    expect(html).not.toContain("Εμφάνιση στον φάκελο");
    // The button copies what the field shows, edits included.
    expect(read("frontend/src/components/SetVideoDialog.tsx")).toContain("copyText(props.text)");
  });

  test("an AAC recording's audio is copied, and a finished video can be shown in its folder on desktop only", () => {
    const done: RecordingVideoStatus = { state: "done", id: "1", source: "CrateMind-recording-2026-12-01_21-00.wav",
      output: "CrateMind-recording-2026-12-01_21-00-youtube.mp4", seconds: 7200, done_seconds: 7200, share: 1, copy_audio: true, message: null };
    const files = [{ ...props().files![0], audio: "aac" as const }];
    const html = render({ files, video: done });
    expect(html).toContain(audioNote("aac"));
    expect(html).toContain("Έτοιμο: CrateMind-recording-2026-12-01_21-00-youtube.mp4");
    expect(html).toContain("Εμφάνιση στον φάκελο");
    expect(render({ files, video: done, desktop: false })).not.toContain("Εμφάνιση στον φάκελο");
    // Another recording's finished video is never shown from this one's picker.
    const otherFiles = [{ ...files[0], file: "CrateMind-recording-2026-11-30_21-00.wav" }];
    expect(render({ files: otherFiles, file: otherFiles[0].file, video: done })).not.toContain("Εμφάνιση στον φάκελο");
  });

  test("while its video is made: the share and «Διακοπή»; a broken list is named", () => {
    const running: RecordingVideoStatus = { state: "running", id: "1", source: "CrateMind-recording-2026-12-01_21-00.wav",
      output: "x.mp4", seconds: 100, done_seconds: 42, share: 0.42, copy_audio: false, message: null };
    const html = render({ video: running, text: "0:05 A\n1:00 B\n2:00 C" });
    expect(html).toContain("Φτιάχνεται το βίντεο… 42%");
    expect(html).toContain("Διακοπή");
    expect(html).not.toContain("Δημιουργία βίντεο");
    expect(html).toContain("Ο πρώτος χρόνος πρέπει να είναι 0:00.");
    // Another recording's finished video is not this one's status.
    const other: RecordingVideoStatus = { ...running, state: "failed", source: "CrateMind-recording-2026-11-01_21-00.wav", message: "x" };
    expect(render({ video: other })).not.toContain('role="status"');
  });

  test("while the picture is drawn, the choices hold still", () => {
    const html = render({ starting: true });
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*value="Set · 1 Δεκεμβρίου 2026"|<input[^>]*value="Set · 1 Δεκεμβρίου 2026"[^>]*disabled=""/);
    const body = read("frontend/src/components/SetVideoDialog.tsx");
    expect(body).toContain("const busy = running || props.starting;");
    expect(body).toContain("if (!mounted.current) return;");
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
