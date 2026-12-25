// «Προετοιμασία gig»: the checklist's rules on hand-built rows, its words, the size twin and the dialog's views.
// The data route and the copy are tested in backend/tests/test_gig_prep.py. No track of anyone's library is used.
import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { GigChecklist, GigCopyPanel } from "../src/components/GigPrepView";
import {
  ALL_READY, BPM_MISSING, CUES_MISSING, FILE_TEXT, FIX_TEXT, GIG_MENU, KEY_MISSING, LOUDNESS_MISSING, MIX_UNMEASURED, NO_ROOM,
  START_COPY, STOP_COPY, fat32Note, gigLines, gigSummary, jobPercent, jobText, planText, readyText, sizeText,
  type CopyJob, type CopyPlan, type GigCheck, type GigCheckRow,
} from "../src/lib/gigPrep";
import { GATE_TEXT, UNKNOWN_HINT } from "../src/lib/measuredFacts";
import { setMenuEntries } from "../src/lib/menus/setMenu";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";
import type { BeatGridDto, Track } from "../src/lib/types";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(repo + path, "utf8");

const sec = (start_s: number, beats: number, bass: boolean): StructureSection => ({ start_s, beats, bass, level: bass ? 1 : 0.2 });
const sure: TrackStructure = { track_id: 1, version: 4, quality: 0.9, anchors: [], phrases: [],
  sections: [sec(0, 64, false), sec(26, 256, true), sec(132, 48, false), sec(152, 256, true)] };
const grid = (downbeat_confidence: number | null): BeatGridDto =>
  ({ bpm: 145, straight: true, anchor_s: 0.2, first_downbeat_index: null, beats: null, source: "cratemind", downbeat_confidence });

const track = (patch: Partial<Track> = {}): Track => ({
  id: 7, absolute_path: "/m/a.mp3", file_name: "a.mp3", artist: "Artist", title: "Title", bpm: 145, key_text: "8A",
  loudness_lufs: -8.5, ...patch,
} as Track);
const ready = (patch: Partial<GigCheckRow> = {}): GigCheckRow => ({
  position: 0, track: track(), file: "ok", measured: true, beatgrid: grid(0.9), downbeat_s: null, structure: sure, cues: 2,
  profile: { personal_status: "approved" }, floor_risk: false, ...patch,
});
const ids = (row: GigCheckRow) => gigLines(row).map(line => line.id);
const NO_GRID = ["grid"]; // no served grid: Sync has none to trust (the sure structure stands on its own)

describe("the checklist's rules", () => {
  test("a track with everything is ready: no line", () => {
    expect(gigLines(ready())).toEqual([]);
  });

  test("each file state stops the track and points to where it is fixed", () => {
    for (const file of ["missing", "away", "disabled", "unreadable"] as const) {
      const [line] = gigLines(ready({ file }));
      expect(line).toEqual({ id: "file", tone: "stop", ...FILE_TEXT[file] });
    }
    expect(FILE_TEXT.away.fix).toBe("folders");
    expect(FILE_TEXT.missing.fix).toBe("library");
  });

  test("no BPM stops the track; it also takes the grid with it (the grid is checked against the BPM)", () => {
    const lines = gigLines(ready({ track: track({ bpm: null }) }));
    expect(lines[0]).toMatchObject({ id: "bpm", tone: "stop", text: BPM_MISSING.text });
  });

  test("a missing key and a marked key are both named, the marked one with its Camelot code", () => {
    expect(gigLines(ready({ track: track({ key_text: null }) }))[0]).toMatchObject({ id: "key", text: KEY_MISSING.text, tone: "warn" });
    // One analysis alone, not sure: shown and marked.
    const marked = gigLines(ready({ track: track({ key_text: null, key_analyzed: "A minor", key_analyzed_confidence: 0.3, key_analyzed_method: "x" } as Partial<Track>) }));
    expect(marked[0]).toMatchObject({ id: "key", text: "Αβέβαιο key (8A?)" });
    // A key picked by hand is never uncertain.
    expect(ids(ready({ track: track({ key_text: null, key_manual: "5A" } as Partial<Track>) }))).toEqual([]);
  });

  test("the mix gates are the inspector's: a guessed bar line, an untrusted grid, an unsure structure", () => {
    expect(ids(ready({ beatgrid: grid(0.3) }))).toEqual(["downbeat"]);
    expect(ids(ready({ beatgrid: grid(0.3), downbeat_s: 0.5 }))).toEqual([]); // the user's downbeat settles it
    expect(ids(ready({ beatgrid: null }))).toEqual(NO_GRID);
    expect(ids(ready({ structure: { ...sure, quality: 0.5 } }))).toEqual(["structure"]);
    expect(gigLines(ready({ beatgrid: grid(0.3) }))[0]).toMatchObject({ text: GATE_TEXT.downbeat, fix: "deck" });
  });

  test("a track never analysed says so, not «ready»; a grid measured before bar lines were scored is unknown", () => {
    const never = gigLines(ready({ measured: false, beatgrid: null, structure: null }));
    expect(never.find(line => line.id === "mix")).toMatchObject({ text: MIX_UNMEASURED, tone: "unknown", fix: "analysis", hint: UNKNOWN_HINT.unmeasured });
    expect(gigLines(ready({ beatgrid: grid(null) }))).toEqual([
      expect.objectContaining({ id: "mix", tone: "unknown", fix: "deck", hint: UNKNOWN_HINT.unscored }),
    ]);
  });

  test("no cue, no loudness, a status not to play and the floor risk", () => {
    expect(gigLines(ready({ cues: 0 }))[0]).toMatchObject({ id: "cues", text: CUES_MISSING.text, fix: "deck" });
    expect(gigLines(ready({ track: track({ loudness_lufs: null }) }))[0]).toMatchObject({ id: "loudness", text: LOUDNESS_MISSING.text });
    expect(gigLines(ready({ profile: { personal_status: "retired" } }))[0]).toMatchObject({ id: "status", tone: "stop", text: "Αποσυρμένο" });
    expect(gigLines(ready({ profile: { personal_status: "avoid" }, floor_risk: true }))).toEqual([
      expect.objectContaining({ id: "status", text: "Απόφυγε" }), // the status is the reason, as in the set analysis
    ]);
    expect(gigLines(ready({ floor_risk: true }))[0]).toMatchObject({ id: "risk", tone: "warn", text: "Ρίσκο για το floor" });
  });

  test("lines come in a fixed order", () => {
    const all = ids(ready({ file: "missing", track: track({ bpm: null, key_text: null, loudness_lufs: null }), measured: false,
      beatgrid: null, structure: null, cues: 0, profile: { personal_status: "avoid" } }));
    expect(all).toEqual(["file", "bpm", "key", "mix", "cues", "loudness", "status"]);
  });
});

const check = (rows: GigCheckRow[]): GigCheck => ({
  set_id: 1, title: "Set", rows, total_duration: 3725,
  transition_warnings: [{ kind: "bpm_jump", from_position: 0, to_position: 2, from_bpm: 140, to_bpm: 150, message: "" }],
});

describe("the summary", () => {
  test("counts ready tracks, tracks that cannot play, and each failing check", () => {
    const summary = gigSummary(check([
      ready(), ready({ position: 2, cues: 0 }), ready({ position: 4, file: "missing", cues: 0 }),
    ]));
    expect(summary.ready).toBe(1);
    expect(summary.stops).toBe(1);
    // No BPM or a retired status is work to do, but the file plays: only a file problem «δεν παίζει όπως είναι».
    const playable = gigSummary(check([ready({ track: track({ bpm: null }), profile: { personal_status: "retired" } })]));
    expect(playable.stops).toBe(0);
    expect(summary.counts).toEqual([{ id: "file", text: "Αρχείο", count: 1 }, { id: "cues", text: "Cues", count: 2 }]);
    expect(summary.rows.map(row => row.place)).toEqual([1, 2, 3]);
    expect(summary.warnings).toEqual([{ position: 2, from: 1, to: 2, text: "Άλμα BPM 140 → 150" }]);
  });

  test("the ready line", () => {
    expect(readyText(3, 3)).toBe(ALL_READY);
    expect(readyText(1, 3)).toBe("1 από 3 κομμάτια έτοιμα");
    expect(readyText(0, 0)).toBe("Το set δεν έχει κομμάτια.");
  });
});

describe("sizes", () => {
  test("read as the backend writes them (one fixture for both sides)", () => {
    const fixture = JSON.parse(read("backend/tests/fixtures/twins/size_text.json")) as { vectors: [number, string][] };
    expect(fixture.vectors.length).toBeGreaterThan(5);
    for (const [size, text] of fixture.vectors) expect(sizeText(size)).toBe(text);
  });
});

const plan = (patch: Partial<CopyPlan> = {}): CopyPlan => ({
  destination: "export", parent: "/out", folder: "Set 2026-12-09", numbered: true,
  items: [
    { position: 0, track_id: 1, label: "A - T", state: "ok", name: "01 - A - T.mp3", size: 9_000_000 },
    { position: 1, track_id: 2, label: "B - U", state: "missing", name: null, size: 0 },
  ],
  total_bytes: 9_000_000, free_bytes: 50_000_000_000, enough: true, over_fat32: 0, picked: null, ...patch,
});
const job = (patch: Partial<CopyJob> = {}): CopyJob => ({
  id: 1, set_id: 1, state: "running", folder: "/out/Set", done_files: 1, total_files: 4, done_bytes: 30, work_bytes: 120,
  current: "02.mp3", message: null, skipped: 0, ...patch,
});

describe("the copy's words", () => {
  test("the plan line names what is left out", () => {
    expect(planText(plan())).toBe("1 αρχείο · 9,0 MB · ελεύθερα 50,0 GB · 1 λείπει και δεν θα αντιγραφεί");
    expect(fat32Note(2)).toContain("2 αρχεία");
  });
  test("the job, while it runs and after", () => {
    expect(jobPercent(job())).toBe(25);
    expect(jobText(job())).toBe("Αντιγραφή 1 από 4 · 25%");
    expect(jobText(job({ state: "done", done_files: 4, skipped: 1 }))).toBe("Αντιγράφηκαν και ελέγχθηκαν 4 αρχεία · 1 έλειπε.");
    expect(jobText(job({ state: "stopped" }))).toContain("διακόπηκε μετά από 1 από 4");
    expect(jobText(job({ state: "error", message: "Χάλασε." }))).toBe("Χάλασε.");
  });
});

const html = (node: React.ReactElement) => renderToString(node).replace(/<!-- -->/g, "");
const noop = () => {};

describe("the views", () => {
  test("the checklist lists only the tracks that need work, with one button per place to fix", () => {
    const summary = gigSummary(check([ready(), ready({ position: 2, beatgrid: grid(0.3), cues: 0, track: track({ title: "Second" }) })]));
    const out = html(<GigChecklist summary={summary} filter="work" onFilter={noop} onFix={noop} />);
    expect(out).toContain("1</b> από <b");
    expect(out).toContain("Second");
    expect(out).not.toContain(">Artist - Title<");
    expect(out).toContain(GATE_TEXT.downbeat);
    expect(out.split(FIX_TEXT.deck).length - 1).toBe(1); // downbeat and cue share one button
    expect(out).toContain("Άλμα BPM 140 → 150");
    expect(out).toContain("1ω 2&#x27;");
    const all = html(<GigChecklist summary={summary} filter="all" onFilter={noop} onFix={noop} />);
    expect(all).toContain("Έτοιμο");
  });

  const panel = (props: Partial<Parameters<typeof GigCopyPanel>[0]> = {}) => html(
    <GigCopyPanel desktop destination="export" numbered plan={plan()} planError="" job={null} busy={false}
      onDestination={noop} onNumbered={noop} onPick={noop} onStart={noop} onStop={noop} onReveal={noop} {...props} />,
  );
  const button = (out: string, label: string) => {
    const found = out.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${label}</button>`))?.[0];
    if (!found) throw new Error(`no button «${label}»`);
    return found;
  };

  test("the copy panel: the new folder's path, the plan, and a start that waits for room", () => {
    const out = panel();
    expect(out).toContain("/out/<span class=\"text-cm-text\">Set 2026-12-09</span>");
    expect(button(out, START_COPY)).not.toContain(' disabled=""');
    expect(button(panel({ plan: plan({ enough: false }) }), START_COPY)).toContain(' disabled=""');
    expect(panel({ plan: plan({ enough: false }) })).toContain(NO_ROOM);
    expect(panel({ plan: plan({ over_fat32: 1 }) })).toContain("FAT32");
    expect(panel({ destination: "picked" })).toContain("Επιλογή φακέλου…");
    expect(panel({ desktop: false })).not.toContain("Άλλος φάκελος");
  });

  test("a running copy shows its progress and a stop; a finished one the folder", () => {
    const running = panel({ job: job() });
    expect(running).toContain("Αντιγραφή 1 από 4 · 25%");
    // The live region says the phase only; the percent is shown, never read out on every poll.
    expect(running.match(/<span[^>]*aria-live="polite"[^>]*>([^<]*)</)?.[1]).toBe("Αντιγραφή σε εξέλιξη.");
    expect(button(running, STOP_COPY)).toBeTruthy();
    expect(running).not.toContain(START_COPY + "</button>");
    expect(panel({ job: job({ state: "done" }) })).toContain("Εμφάνιση φακέλου");
  });
});

describe("where it is opened", () => {
  test("the set menu offers «Προετοιμασία gig…» only where the page passes it", () => {
    const base = { exportAs: noop, duplicate: noop, rename: noop, remove: noop };
    const labels = (entries: ReturnType<typeof setMenuEntries>) => entries.flatMap(e => ("label" in e ? [e.label] : []));
    expect(labels(setMenuEntries(base))).not.toContain(GIG_MENU);
    expect(labels(setMenuEntries({ ...base, gigPrep: { disabled: false, run: noop } }))).toContain(GIG_MENU);
    expect(read("frontend/src/pages/SetBuilder.tsx")).toContain("gigPrep: {");
  });

  test("the Library opens a track named in ?track= and leaves the address", () => {
    const library = read("frontend/src/pages/Library.tsx");
    expect(library).toContain('params.get("track")');
    expect(library).toContain('next.delete("track")');
  });

  test("the page never names a folder: the backend opens the dialog and keeps it", () => {
    const dialog = read("frontend/src/components/GigPrepDialog.tsx");
    expect(dialog).not.toContain("pick_export_dir");
    expect(dialog).toContain('{ gig_copy: true }');
  });
});
