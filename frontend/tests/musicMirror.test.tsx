// Settings › «Συλλογή» › «Αντίγραφο μουσικής» (desktop app). The copy itself is tested in
// backend/tests/test_music_mirror.py; here the card's words and states, and the codes the backend writes into a
// record against the Greek this side has for them.
import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { MusicMirrorView } from "../src/components/MusicMirrorView";
import { FoldsContext } from "../src/components/settings/SettingsTile";
import {
  CHANGE,
  CHOOSE,
  COPY_NOW,
  failureLine,
  folderLines,
  MIRROR_SHORT,
  progressShare,
  progressText,
  REASON_TEXT,
  recordCounts,
  recordHead,
  recordMark,
  recordNotes,
  STATUS_TEXT,
  statusText,
  STOP,
  VERIFY,
  type MirrorRecord,
  type MusicMirror,
} from "../src/lib/musicMirror";
import { matchSettingsSections, SETTINGS_ANCHORS, SETTINGS_SECTIONS } from "../src/lib/settingsSections";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(repo + path, "utf8");
const python = read("backend/app/services/music_mirror.py");

const EMPTY: MusicMirror = {
  destination: null, folders: [{ name: "Music", path: "/Volumes/Drive/Music" }], away: [], running: null,
  last_copy: null, last_verify: null,
};
const READY: MusicMirror = { ...EMPTY, destination: { path: "/Volumes/Backup/Copy", available: true } };
const COPY: MirrorRecord = {
  kind: "copy", destination: "/Volumes/Backup/Copy", started_at: "2026-12-09T01:00:00+00:00",
  finished_at: "2026-12-09T01:20:00+00:00", status: "done", copied: 12, copied_bytes: 3 * 1024 ** 3, unchanged: 4363,
  failed: 1, failures: [{ path: "Music/Psy/a.mp3", reason: "write" }], only_in_copy: 2,
  only_in_copy_list: ["Music/Old/x.mp3", "Music/Old/y.mp3"], links: 0, away: [], needed: 0, free: 0,
};

function render(state: MusicMirror | null, extra: Partial<Parameters<typeof MusicMirrorView>[0]> = {}): string {
  return renderToString(
    <FoldsContext value={{ open: new Set(["mirror"]), toggle: () => {} }}>
      <MusicMirrorView state={state} busy={false} error="" onChoose={() => {}} onCopy={() => {}} onVerify={() => {}}
        onStop={() => {}} {...extra} />
    </FoldsContext>,
  ).replace(/<!-- -->/g, "");
}

function button(html: string, label: string): string {
  const found = html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0];
  if (!found) throw new Error(`no button «${label}»`);
  return found;
}
const DISABLED = ' disabled=""';

describe("the codes are the backend's", () => {
  test("every status the service writes has Greek, and nothing more", () => {
    const written = new Set([...python.matchAll(/record\["status"\] = "(\w+)"/g)].map(m => m[1]));
    written.add("done");                                    // a record starts as done
    written.add("failed");                                  // the thread's own record for an exception
    expect(python).toContain('"status": "done"');
    expect(python).toContain('"status": "failed"');
    expect([...written].sort()).toEqual(Object.keys(STATUS_TEXT).sort());
  });

  test("every failure reason has Greek, and nothing more", () => {
    const reasons = new Set([
      ...[...python.matchAll(/FileFailed\("(\w+)"\)/g)].map(m => m[1]),
      ...[...python.matchAll(/_failure\(record\["failures"\], item, (?:failure\.reason|item\.state|"(\w+)")\)/g)].map(m => m[1]).filter(Boolean),
      ...[...(python.match(/PROBLEM_STATES = \(([^)]*)\)/)?.[1] ?? "").matchAll(/"(\w+)"/g)].map(m => m[1]),
    ]);
    expect(python).toMatch(/PROBLEM_STATES = \("read", "link", "clash", "unlisted", "unlisted_copy"\)/);
    expect([...reasons].sort()).toEqual(Object.keys(REASON_TEXT).sort());
  });

  test("the folder of earlier versions is named the same on both sides", () => {
    expect(python).toContain('PREVIOUS_DIR = "Προηγούμενες εκδοχές (CrateMind)"');
    expect(read("frontend/src/lib/musicMirror.ts")).toContain("«Προηγούμενες εκδοχές (CrateMind)»");
  });
});

describe("the card", () => {
  test("no destination: a small card that says what it does and offers the choice of a folder, nothing else", () => {
    const html = render(EMPTY);
    expect(button(html, CHOOSE)).not.toContain(DISABLED);
    expect(html).toContain(MIRROR_SHORT);
    for (const absent of [COPY_NOW, VERIFY, "aria-expanded"]) expect(html).not.toContain(absent);
    // Not read yet: the button keeps its place, unseen, so the card never jumps.
    expect(button(render(null), CHOOSE)).toContain("invisible");
    expect(render(EMPTY, { error: "Ο φάκελος είναι στον ίδιο δίσκο." })).toContain('role="alert"');
  });

  test("with a folder the card says the last copy and opens at a press", () => {
    const closed = renderToString(<MusicMirrorView state={{ ...READY, last_copy: COPY }} busy={false} error="" onChoose={() => {}} onCopy={() => {}} onVerify={() => {}} onStop={() => {}} />);
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).toMatch(/data-settings-fold="mirror" hidden=""/);
    expect(closed.slice(0, closed.indexOf("data-settings-fold"))).toContain("Τελευταία αντιγραφή");
    expect(render(READY)).toContain("ένα αντίγραφο στον ίδιο δίσκο δεν σε προστατεύει");
  });

  test("a destination and a folder: copy now or verify (a drive filled before verifies too)", () => {
    expect(button(render(READY), COPY_NOW)).not.toContain(DISABLED);
    expect(button(render(READY), VERIFY)).not.toContain(DISABLED);
    const html = render({ ...READY, last_copy: COPY });
    expect(button(html, VERIFY)).not.toContain(DISABLED);
    expect(button(html, CHANGE)).not.toContain(DISABLED);
    expect(html).toContain("/Volumes/Drive/Music → /Volumes/Backup/Copy/Music");
    expect(html).toContain("Τελευταία αντιγραφή");
    expect(html).toContain("Music/Psy/a.mp3: δεν γράφτηκε στο αντίγραφο");
    expect(html).toContain("Μόνο στο αντίγραφο: 2");
  });

  test("a destination that is away cannot take a copy", () => {
    const html = render({ ...READY, destination: { path: "/Volumes/Backup/Copy", available: false } });
    expect(html).toContain("Ο φάκελος δεν βρέθηκε");
    expect(button(html, COPY_NOW)).toContain(DISABLED);
  });

  test("a run under way shows its progress and only the stop", () => {
    const running = { ...READY, running: { kind: "copy" as const, phase: "copying" as const, files_done: 3, files_total: 10,
      bytes_done: 1024 ** 3, bytes_total: 4 * 1024 ** 3, current: "Music/Psy/b.mp3", waiting: false, stopping: false } };
    const html = render(running);
    expect(button(html, STOP)).not.toContain(DISABLED);
    expect(html).not.toContain(COPY_NOW);
    expect(button(html, CHANGE)).toContain(DISABLED);
    expect(html).toContain("Αντιγραφή: 3 από 10 αρχεία · 1 GB από 4 GB");
    expect(progressShare(running.running)).toBe(0.25);
    expect(progressText({ ...running.running, waiting: true })).toContain("περιμένει όσο παίζουν τα decks");
    expect(progressText({ ...running.running, stopping: true })).toContain("Σταματά");
    expect(progressShare({ ...running.running, phase: "planning" })).toBeNull();
  });
});

describe("the words of a record", () => {
  test("counts, head and mark", () => {
    expect(recordCounts(COPY)).toBe("Αντιγράφηκαν: 12, ίδια: 4.363, Αποτυχίες: 1, μόνο στο αντίγραφο: 2");
    expect(recordHead(COPY, "UTC")).toBe("9 Δεκεμβρίου 2026, 01:20 · Ολοκληρώθηκε · γράφτηκαν 3 GB");
    expect(recordMark(COPY)).toBe("failed");
    expect(recordMark({ ...COPY, failed: 0 })).toBe("done");
    expect(recordMark({ ...COPY, status: "stopped" })).toBe("cancelled");
    expect(recordHead({ ...COPY, status: "no_room", needed: 70 * 1024 ** 3, free: 14 * 1024 ** 3 }, "UTC"))
      .toContain("χρειάζονται 70 GB, ελεύθερα 14 GB");
    expect(recordHead({ ...COPY, status: "no_room", needed: 10 * 1024 ** 3, free: 10.2 * 1024 ** 3, reserve: 512 * 1024 ** 2 }, "UTC"))
      .toContain("χρειάζονται 10 GB και 512 MB να μείνουν ελεύθερα στον δίσκο, ελεύθερα 10,2 GB");
    const verify: MirrorRecord = { ...COPY, kind: "verify", matched: 4370, differs: 1, missing: 2, failed: 0 };
    expect(recordCounts(verify)).toBe("Ίδια: 4.370, Διαφέρουν: 1, Λείπουν από το αντίγραφο: 2, Αποτυχίες ανάγνωσης: 0, μόνο στο αντίγραφο: 2");
    expect(recordMark(verify)).toBe("failed");
    expect(failureLine({ path: "x", reason: "unknown" })).toBe("x: δεν διαβάστηκε");
    expect(folderLines(EMPTY)).toEqual(["/Volumes/Drive/Music"]);
    expect(folderLines({ ...READY, destination: { path: "E:\\Backup\\", available: true }, folders: [{ name: "Music", path: "D:\\Music" }] }))
      .toEqual(["D:\\Music → E:\\Backup\\Music"]);
  });

  test("a run that left out folders that were not connected is never a pass", () => {
    const partial: MirrorRecord = { ...COPY, failed: 0, away: ["/Volumes/Other/Music"] };
    expect(recordMark(partial)).toBe("cancelled");
    expect(statusText(partial)).toBe("Ολοκληρώθηκε, χωρίς τους φακέλους που δεν ήταν συνδεδεμένοι");
    expect(recordHead(partial, "UTC")).toContain("χωρίς τους φακέλους που δεν ήταν συνδεδεμένοι");
    expect(recordNotes(partial)).toEqual(["Δεν ήταν συνδεδεμένοι και δεν αντιγράφηκαν: /Volumes/Other/Music."]);
    const verify: MirrorRecord = { ...partial, kind: "verify", matched: 3, differs: 0, missing: 0 };
    expect(recordMark(verify)).toBe("cancelled");
    expect(recordNotes(verify)).toEqual(["Δεν ήταν συνδεδεμένοι και δεν ελέγχθηκαν: /Volumes/Other/Music."]);
    expect(statusText({ ...COPY, failed: 0 })).toBe("Ολοκληρώθηκε");
    expect(recordMark({ ...COPY, failed: 0, status: "music_away" })).toBe("failed");
    expect(read("frontend/src/components/MusicMirrorSettings.tsx")).toContain("${statusText(record)}");
  });

  test("every word is Greek", () => {
    for (const text of [...Object.values(STATUS_TEXT), ...Object.values(REASON_TEXT)]) expect(text).toMatch(/[Ͱ-Ͽ]/);
  });
});

describe("where it stands", () => {
  test("in «Συλλογή», on desktop only, found by the Settings search", () => {
    expect(SETTINGS_ANCHORS).toContainEqual({ id: "mirror", section: "library", label: "Αντίγραφο μουσικής", fold: true });
    for (const query of ["αντίγραφο μουσικής", "backup δίσκος", "επαλήθευση"]) {
      expect(matchSettingsSections(SETTINGS_SECTIONS, query).map(section => section.id)).toContain("library");
    }
    expect(read("frontend/src/pages/Settings.tsx")).toContain("{capabilities.native_dialogs && <MusicMirrorSettings />}");
  });

  test("four requests, none with a path: the backend opens the dialog itself", () => {
    const api = read("frontend/src/lib/api.ts");
    for (const path of ['"/music-mirror"', '"/music-mirror/destination"', '"/music-mirror/run"', '"/music-mirror/stop"'])
      expect(api).toContain(path);
    const route = read("backend/app/api/music_mirror.py");
    expect(route).toContain('APIRouter(prefix="/music-mirror"');
    for (const path of ['@router.get("")', '@router.post("/destination")', '@router.post("/run")', '@router.post("/stop")'])
      expect(route).toContain(path);
    expect(read("frontend/src/components/MusicMirrorSettings.tsx")).not.toContain("pick_export_dir");
  });
});
