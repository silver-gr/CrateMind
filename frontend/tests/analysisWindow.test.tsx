// «Ανάλυση · μόνο νέα» as a window: which parts start ticked and for how long, the rows of the result, and that the result
// never opens over a set, a recording, a text field or another window.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { toast } from "sonner";
import { PartPicker } from "../src/components/AnalysisDialog";
import { AnalysisOutcome } from "../src/components/AnalysisOutcome";
import {
  canWait, defaultTicks, didNothing, outcomeTitle, PARTS, resultRows, timeText, totalSeconds, waitingIn, type AnalysisResult, type PartId, type PartWaiting,
} from "../src/lib/analysisParts";
import { analysisView, announceAnalysis, busyNow, closeAnalysis, hasResult, resetAnalysisWindow } from "../src/lib/analysisWindow";
import { analyzeRequestBody, api } from "../src/lib/api";
import { analyzeWaiting, announceJobEnd } from "../src/lib/jobRun";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import * as mix from "../src/lib/mix/mixSession";
import { noteWindowOpen } from "../src/lib/openWindows";
import * as recorder from "../src/lib/recorder";
import type { Job } from "../src/lib/types";
import * as visuals from "../src/lib/visuals";

const rows = (waiting: Partial<Record<PartId, number | [number, number]>>): PartWaiting[] => PARTS.map(({ id }) => {
  const value = waiting[id] ?? 0;
  return { part: id, waiting: Array.isArray(value) ? value[0] : value, fresh: Array.isArray(value) ? value[1] : 0 };
});
const result = (parts: Partial<Record<PartId, [asked: number, done: number, failed: number, seconds: number]>>, over: Partial<AnalysisResult> = {}): AnalysisResult => ({
  parts: PARTS.flatMap(({ id }) => { const p = parts[id]; return p ? [{ part: id, asked: p[0], done: p[1], failed: p[2], seconds: p[3] }] : []; }),
  families: 0, unreachable: {}, unresolved: 0, stopped: false, ...over,
});

test("the parts are the backend's, in its order", () => {
  const python = readFileSync(new URL("../../backend/app/schemas.py", import.meta.url), "utf8");
  const listed = /AnalysisPart = Literal\[([^\]]+)\]/.exec(python)![1].match(/"(\w+)"/g)!.map(name => name.slice(1, -1));
  expect(PARTS.map(part => part.id as string)).toEqual(listed);
});

describe("which parts start ticked", () => {
  const ticked = (waiting: Parameters<typeof rows>[0]) => [...defaultTicks(rows(waiting))].sort();

  test("the long extras wait while the decks need something", () => {
    // The owner's library on 2026-12-22, after a night of retags.
    const tonight = rows({ tempo: 99, loudness: 308, quality: 3245, sound: 373, waveforms: 2900 });
    expect([...defaultTicks(tonight)]).toEqual(["tempo", "structure", "loudness", "sound"]);
    expect(tonight.filter(row => canWait(row, tonight)).map(row => row.part)).toEqual(["quality", "waveforms"]);
    expect(timeText(totalSeconds(tonight, defaultTicks(tonight)), true)).toBe("6 λεπτά");
  });
  test("when only the extras are left, they are ticked: «Συνέχεια…» goes on", () => {
    expect(ticked({ quality: 3245, waveforms: 2900 })).toEqual(["quality", "sound", "structure", "waveforms"]);
  });
  test("a few new tracks take everything", () => {
    expect(ticked(Object.fromEntries(PARTS.map(({ id }) => [id, [20, 20]])) as never)).toHaveLength(6);
  });
  test("nothing waits: only what can hide work the count does not see", () => {
    expect(ticked({})).toEqual(["sound", "structure"]);
  });
});

test("without «BPM και key» the grid and the sound leave out the new tracks", () => {
  const [, structure, loudness] = rows({ structure: [50, 30], loudness: [50, 30] });
  expect(waitingIn(structure, new Set(["tempo", "structure"]))).toBe(50);
  expect(waitingIn(structure, new Set(["structure"]))).toBe(20);
  expect(waitingIn(loudness, new Set(["loudness"]))).toBe(50);
});

test("times read as people say them", () => {
  expect([20, 60, 130, 1500, 3900, 5400, 9000].map(s => timeText(s, true))).toEqual(
    ["κάτω από 1 λεπτό", "1 λεπτό", "2 λεπτά", "25 λεπτά", "65 λεπτά", "1,5 ώρα", "2,5 ώρες"]);
  expect([0.2, 42, 2391].map(s => timeText(s))).toEqual(["1 δευτ.", "42 δευτ.", "40 λεπτά"]);
});

test("the picker says why a part can wait and what waits for the BPM", () => {
  const all = rows({ tempo: [35, 35], structure: [40, 35], quality: 3245 });
  const html = renderToStaticMarkup(<PartPicker rows={all} ticks={new Set(["structure"])} onTick={() => {}} />);
  expect(html).toContain("Μπορεί να περιμένει: δεν χρειάζεται για να παίξουν τα decks.");
  expect(html).toContain("35 νέα κομμάτια περιμένουν πρώτα το «BPM και key».");
  expect(html).toContain("3.245");
  expect(html.match(/τίποτα νέο/g)).toHaveLength(3);
  expect(html.match(/checked=""/g)).toHaveLength(1);
});

describe("the result", () => {
  test("a line for each part that had work or still has", () => {
    const done = result({ structure: [4906, 4900, 6, 2391], loudness: [0, 0, 0, 0] });
    expect(resultRows(done, null).map(row => row.part)).toEqual(["structure"]);
    expect(resultRows(done, rows({ quality: 3245 }))).toEqual([
      { part: "structure", name: "Beatgrid και δομή", done: 4900, failed: 6, waiting: 0, seconds: 2391 },
      { part: "quality", name: "Ποιότητα αρχείου", done: null, failed: 0, waiting: 3245, seconds: null },
    ]);
  });
  test("the columns appear only when they say something", () => {
    const clean = renderToStaticMarkup(<AnalysisOutcome result={result({ loudness: [10, 10, 0, 6] })} waiting={rows({})} />);
    expect(clean).not.toContain("Απέτυχαν");
    expect(clean).not.toContain("Περιμένουν");
    const mixed = renderToStaticMarkup(<AnalysisOutcome waiting={rows({ quality: 3 })}
      result={result({ loudness: [10, 8, 2, 6], sound: [0, 0, 0, 3] }, { families: 12, unreachable: { "/music/usb": 40 }, unresolved: 1 })} />);
    for (const text of ["Απέτυχαν", "Περιμένουν", "12 οικογένειες ήχου", "Στον φάκελο /music/usb δεν βρέθηκαν αρχεία: 40 κομμάτια έμειναν όπως ήταν.",
      "1 κομμάτι δεν βρέθηκε στη διαδρομή του"]) expect(mixed).toContain(text);
  });
  test("at most three folders without their files get a line, the largest first, and the rest are counted", () => {
    const folders = { "/m/a": 1, "/m/b": 7, "/m/c": 2, "/m/d": 30, "/m/e": 4 };
    const many = renderToStaticMarkup(<AnalysisOutcome waiting={rows({})} result={result({ loudness: [44, 0, 0, 6] }, { unreachable: folders })} />);
    expect([...many.matchAll(/Στον φάκελο (\S+) δεν βρέθηκαν αρχεία/g)].map(found => found[1])).toEqual(["/m/d", "/m/b", "/m/e"]);
    expect(many).toContain("Και σε 2 ακόμη φακέλους δεν βρέθηκαν αρχεία: 3 κομμάτια έμειναν όπως ήταν.");
    const four = renderToStaticMarkup(<AnalysisOutcome waiting={rows({})} result={result({ loudness: [4, 0, 0, 6] }, { unreachable: { "/m/a": 1, "/m/b": 1, "/m/c": 1, "/m/d": 1 } })} />);
    expect(four).toContain("Και σε 1 ακόμη φάκελο δεν βρέθηκαν αρχεία: 1 κομμάτι έμεινε όπως ήταν.");
    expect(renderToStaticMarkup(<AnalysisOutcome waiting={rows({})} result={result({ loudness: [4, 0, 0, 6] }, { unreachable: { "/m/a": 1 } })} />)).not.toContain("ακόμη");
  });
  test("a run that only failed is not good news", () => {
    expect(outcomeTitle(result({ loudness: [341, 0, 341, 2] }))).toEqual({ title: "Η ανάλυση τελείωσε χωρίς αποτέλεσμα", good: false });
    expect(outcomeTitle(result({ loudness: [341, 1, 340, 2] }))).toEqual({ title: "Η ανάλυση ολοκληρώθηκε", good: true });
    expect(outcomeTitle(result({ loudness: [341, 1, 0, 2] }, { stopped: true }))).toEqual({ title: "Η ανάλυση διακόπηκε", good: false });
  });
  test("a run that had nothing to do has none", () => {
    expect(didNothing(result({ tempo: [0, 0, 0, 0], quality: [0, 0, 0, 0] }))).toBe(true);
    expect(didNothing(result({ sound: [0, 0, 0, 1] }, { families: 9 }))).toBe(false);
  });
});

describe("when it opens", () => {
  const job = (id: number, over: Partial<Job> = {}): Job =>
    ({ id, kind: "analyze", status: "done", processed: 1, total: 1, message: "analyzed 0, failed 0", result: result({ loudness: [1, 1, 0, 1] }), ...over });
  let toasts: { text: unknown; options: { action?: { label: string; onClick: () => void } } }[];
  let spies: { mockRestore: () => void }[];
  beforeEach(() => {
    toasts = [];
    const note = ((text: unknown, options: never) => { toasts.push({ text, options }); return 1; }) as never;
    spies = [spyOn(toast, "success").mockImplementation(note), spyOn(toast, "info").mockImplementation(note), spyOn(toast, "error").mockImplementation(note)];
    resetAnalysisWindow();
    resetLastPlayingDeck();
  });
  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
    resetAnalysisWindow();
    resetLastPlayingDeck();
    noteWindowOpen("settings", false);
    delete (globalThis as { document?: unknown }).document;
  });
  const surfaces = (open: number, active: object | null = null) => {
    (globalThis as { document?: unknown }).document = { querySelectorAll: () => ({ length: open }), activeElement: active };
  };

  test("once per job, whoever reports it", () => {
    announceJobEnd(job(7));
    expect(analysisView()).toMatchObject({ kind: "result", job: { id: 7 } });
    closeAnalysis();
    announceAnalysis(job(7));
    expect(analysisView()).toBeNull();
    expect(toasts).toEqual([]);
  });
  test("over «Ρυθμίσεις», where the run is watched, and over nothing else", () => {
    noteWindowOpen("settings", true);
    surfaces(1);
    expect(busyNow()).toBe(false);
    surfaces(2);          // a question over «Ρυθμίσεις»
    expect(busyNow()).toBe(true);
    noteWindowOpen("settings", false);
    surfaces(1);          // another window
    expect(busyNow()).toBe(true);
  });
  test("the empty search of «Ρυθμίσεις», where the focus starts, is not typing; words in it are", () => {
    const search = (value: string) => ({ tagName: "INPUT", getAttribute: () => "search", isContentEditable: false, value, closest: (selector: string) => (selector === ".cm-settings-search" ? {} : null) });
    noteWindowOpen("settings", true);
    surfaces(1, search(""));
    expect(busyNow()).toBe(false);
    surfaces(1, search("bpm"));
    expect(busyNow()).toBe(true);
    surfaces(1, { ...search(""), closest: () => null });   // an empty field elsewhere: a name about to be typed
    expect(busyNow()).toBe(true);
    expect(readFileSync(new URL("../src/pages/Settings.tsx", import.meta.url), "utf8")).toContain('className="cm-settings-search ');
  });
  const during: [string, () => void][] = [
    ["a deck plays", () => noteDeckPlaying("B", true)],
    ["a mix runs", () => { spies.push(spyOn(mix, "getMixSession").mockReturnValue({ status: "playing" } as never)); }],
    ["a recording runs", () => { spies.push(spyOn(recorder, "recordingActive").mockReturnValue(true)); }],
    ["«Οπτικά» is on", () => { spies.push(spyOn(visuals, "visualsOpen").mockReturnValue(true)); }],
    ["the owner types", () => surfaces(0, { tagName: "INPUT", getAttribute: () => "text", isContentEditable: false })],
  ];
  test.each(during)("a toast with «Αποτέλεσμα» while %s", (_name, begin) => {
    begin();
    announceJobEnd(job(8));
    expect(analysisView()).toBeNull();
    expect(toasts).toHaveLength(1);
    expect(toasts[0].text).toBe("Η ανάλυση ολοκληρώθηκε");
    expect(toasts[0].options.action!.label).toBe("Αποτέλεσμα");
    toasts[0].options.action!.onClick();
    expect(analysisView()).toMatchObject({ kind: "result", job: { id: 8 } });
  });
  test("a run without a result, with nothing done, or that failed keeps its toast", () => {
    expect(hasResult(job(1, { result: null }))).toBe(false);
    announceJobEnd(job(9, { result: null }));
    announceJobEnd(job(10, { result: result({ quality: [0, 0, 0, 0] }) }));
    announceJobEnd(job(11, { status: "error", error: "x" }));
    expect(analysisView()).toBeNull();
    expect(toasts).toHaveLength(3);
  });
});

test("all the parts are today's request, some of them are named", async () => {
  expect(analyzeRequestBody({ force: false })).not.toHaveProperty("parts");
  expect(analyzeRequestBody({ parts: ["quality"] })).toMatchObject({ force: false, parts: ["quality"] });
  const asked: unknown[] = [];
  const spy = spyOn(api, "startAnalyze").mockImplementation((async (opts: unknown) => { asked.push(opts); throw new Error("busy"); }) as never);
  const silent = spyOn(toast, "error").mockImplementation((() => 1) as never);
  await analyzeWaiting(PARTS.map(part => part.id));
  expect(await analyzeWaiting(["tempo", "loudness"])).toBe(false);
  spy.mockRestore();
  silent.mockRestore();
  expect(asked[0]).not.toHaveProperty("parts");
  expect(asked[1]).toMatchObject({ parts: ["tempo", "loudness"] });
});
