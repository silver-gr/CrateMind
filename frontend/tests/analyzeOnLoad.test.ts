import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { askLoaded, forgetAnalyzeOnLoad, resetAnalyzeOnLoad, type OnLoadIo, type StartResult } from "../src/lib/analyzeOnLoad";
import { api } from "../src/lib/api";
import { ANALYSIS_FINISHED } from "../src/lib/bpmUpdates";
import { analyzeLoadedTrack, isQuietJob, JOB_STARTED, runningJob, setRunningJob } from "../src/lib/jobRun";
import { apiError } from "../src/lib/labels";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import { matchSettingsSections, SETTINGS_SECTIONS } from "../src/lib/settingsSections";
import { activeRootRanges, activeTempoRange } from "../src/lib/tempoRanges";
import type { Job } from "../src/lib/types";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const backend = (path: string) => readFileSync(new URL(`../../backend/app/${path}`, import.meta.url), "utf8");

const restores: (() => void)[] = [];
afterEach(() => {
  resetAnalyzeOnLoad();
  setRunningJob(null);
  while (restores.length) restores.pop()!();
});

type Calls = { read: number[]; start: number[] };

/** An IO that records what it is asked; `measured` and `start` answer from the maps (default: unmeasured, started). */
function stubIo(opts: {
  measured?: Record<number, boolean | null>;
  start?: Record<number, StartResult>;
  on?: () => boolean;
} = {}): { io: OnLoadIo; calls: Calls } {
  const calls: Calls = { read: [], start: [] };
  const io: OnLoadIo = {
    on: opts.on ?? (() => true),
    measured: async id => { calls.read.push(id); return opts.measured && id in opts.measured ? opts.measured[id] : false; },
    start: async id => { calls.start.push(id); return opts.start?.[id] ?? "started"; },
  };
  return { io, calls };
}

describe("askLoaded", () => {
  test("a measured id starts nothing and is not read again", async () => {
    const { io, calls } = stubIo({ measured: { 1: true } });
    await askLoaded([1, null], io);
    await askLoaded([1, null], io);
    expect(calls).toEqual({ read: [1], start: [] });
  });

  test("an unmeasured id starts once and is never read again", async () => {
    const { io, calls } = stubIo();
    await askLoaded([1, null], io);
    await askLoaded([1, null], io);
    expect(calls).toEqual({ read: [1], start: [1] });
  });

  test("settled: never asked again, and the pass goes on to the next id", async () => {
    const { io, calls } = stubIo({ start: { 1: "settled" } });
    await askLoaded([1, 2], io);
    expect(calls).toEqual({ read: [1, 2], start: [1, 2] });
    await askLoaded([1, 2], io);
    expect(calls).toEqual({ read: [1, 2], start: [1, 2] });
  });

  test("busy: the pass stops, and both are asked again on the next call", async () => {
    const { io, calls } = stubIo({ start: { 1: "busy", 2: "busy" } });
    await askLoaded([1, 2], io);
    expect(calls).toEqual({ read: [1], start: [1] });
    await askLoaded([1, 2], io);
    expect(calls).toEqual({ read: [1, 1], start: [1, 1] });
  });

  test("failed: the pass goes on, and the failed id is asked again on the next call", async () => {
    const { io, calls } = stubIo({ start: { 1: "failed", 2: "settled" } });
    await askLoaded([1, 2], io);
    expect(calls).toEqual({ read: [1, 2], start: [1, 2] });
    await askLoaded([1, 2], io);
    expect(calls).toEqual({ read: [1, 2, 1], start: [1, 2, 1] });
  });

  test("a failed read starts nothing and is asked again", async () => {
    const { io, calls } = stubIo({ measured: { 1: null } });
    await askLoaded([1, null], io);
    expect(calls).toEqual({ read: [1], start: [] });
    await askLoaded([1, null], io);
    expect(calls).toEqual({ read: [1, 1], start: [] });
  });

  test("two unmeasured ids: one job at a time, the second on the next call", async () => {
    const { io, calls } = stubIo();
    await askLoaded([1, 2], io);
    expect(calls).toEqual({ read: [1], start: [1] });
    await askLoaded([1, 2], io);
    expect(calls).toEqual({ read: [1, 2], start: [1, 2] });
  });

  test("the same id twice and an empty deck are read once", async () => {
    const { io, calls } = stubIo({ measured: { 5: null } });
    await askLoaded([5, 5, null], io);
    expect(calls.read).toEqual([5]);
  });

  test("a forgotten id can be asked again", async () => {
    const { io, calls } = stubIo({ measured: { 1: true } });
    await askLoaded([1, null], io);
    forgetAnalyzeOnLoad([1]);
    await askLoaded([1, null], io);
    expect(calls.read).toEqual([1, 1]);
  });

  test("the switch off: no read, no start; turned off during a read: no start", async () => {
    const off = stubIo({ on: () => false });
    await askLoaded([1, 2], off.io);
    expect(off.calls).toEqual({ read: [], start: [] });

    let on = true;
    let answer!: (value: boolean | null) => void;
    const calls: Calls = { read: [], start: [] };
    const io: OnLoadIo = {
      on: () => on,
      measured: id => { calls.read.push(id); return new Promise(resolve => { answer = resolve; }); },
      start: async id => { calls.start.push(id); return "started"; },
    };
    const pending = askLoaded([1, null], io);
    on = false;
    answer(false);
    await pending;
    expect(calls).toEqual({ read: [1], start: [] });
  });

  test("a call during a pass waits for it; one more pass runs unless a job started", async () => {
    // The pass ends without a job (measured): the queued ids get one more pass.
    let answer!: (value: boolean | null) => void;
    const calls: Calls = { read: [], start: [] };
    const io: OnLoadIo = {
      on: () => true,
      measured: id => {
        calls.read.push(id);
        return id === 1 ? new Promise(resolve => { answer = resolve; }) : Promise.resolve(true);
      },
      start: async id => { calls.start.push(id); return "started"; },
    };
    const first = askLoaded([1, null], io);
    let secondDone = false;
    const second = askLoaded([1, 3], io).then(() => { secondDone = true; });
    await Promise.resolve();
    expect(secondDone).toBe(true);
    answer(true);
    await first;
    await second;
    expect(calls).toEqual({ read: [1, 3], start: [] });

    // The pass ends with a job started: the queued ids are not asked.
    resetAnalyzeOnLoad();
    const started = { read: [] as number[], start: [] as number[] };
    let release!: (value: boolean | null) => void;
    const io2: OnLoadIo = {
      on: () => true,
      measured: id => {
        started.read.push(id);
        return id === 1 ? new Promise(resolve => { release = resolve; }) : Promise.resolve(false);
      },
      start: async id => { started.start.push(id); return "started"; },
    };
    const pass = askLoaded([1, null], io2);
    await askLoaded([4, null], io2);
    release(false);
    await pass;
    expect(started).toEqual({ read: [1], start: [1] });
  });
});

describe("analyzeLoadedTrack", () => {
  function stubWindow(): string[] {
    const savedWindow = globalThis.window;
    const events: string[] = [];
    globalThis.window = { dispatchEvent: (event: Event) => { events.push(event.type); return true; } } as any;
    restores.push(() => { globalThis.window = savedWindow; });
    return events;
  }

  test("a started job is followed quietly: the chip, then ANALYSIS_FINISHED, and no toast", async () => {
    const events = stubWindow();
    const job: Job = { id: 9101, kind: "analyze", status: "pending", processed: 0 };
    const options: unknown[] = [];
    const start = spyOn(api, "startAnalyze").mockImplementation(async opts => { options.push(opts); return job; });
    const status = spyOn(api, "scanStatus").mockImplementation(async () => ({ ...job, status: "done" }));
    restores.push(() => { start.mockRestore(); status.mockRestore(); });
    expect(await analyzeLoadedTrack(12)).toBe("started");
    expect(options).toEqual([{ trackIds: [12], onLoad: true, tempoRange: activeTempoRange(), rootRanges: activeRootRanges() }]);
    expect(runningJob()?.id).toBe(9101);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(events).toEqual([JOB_STARTED, ANALYSIS_FINISHED]);
    expect(isQuietJob(9101)).toBe(true);
  });

  test("the answers: already analysed settles, any other 409 is busy, the rest failed, and nothing is announced", async () => {
    const events = stubWindow();
    const cases: [unknown, StartResult][] = [
      [apiError(409, "x", "already_analyzed"), "settled"],
      [apiError(409, "x"), "busy"],
      [apiError(409, "x", "dataset_busy"), "busy"],
      [apiError(400, "x"), "failed"],
      [new Error("offline"), "failed"],
    ];
    for (const [error, expected] of cases) {
      const start = spyOn(api, "startAnalyze").mockImplementation(async () => { throw error; });
      try {
        expect(await analyzeLoadedTrack(13)).toBe(expected);
      } finally {
        start.mockRestore();
      }
    }
    expect(events).toEqual([]);
    expect(runningJob()).toBeNull();
  });
});

describe("the wiring", () => {
  test("a quiet job ends without a toast, and the start writes none", () => {
    const jobRun = source("lib/jobRun.ts");
    const body = jobRun.slice(jobRun.indexOf("export function announceJobEnd"));
    expect(body.slice(body.indexOf("{") + 1).trimStart().startsWith("if (quietJobs.has(job.id)) return;")).toBe(true);
    const from = jobRun.indexOf("export async function analyzeLoadedTrack");
    expect(from).toBeGreaterThan(-1);
    const fn = jobRun.slice(from, jobRun.indexOf("\n}\n", from));
    for (const word of ["announceJobEnd", "toast", "follow(", "pollJob"]) expect(fn).not.toContain(word);
  });

  test("the hook asks only while the switch is on, and is mounted once", () => {
    const hook = source("lib/useAnalyzeOnLoad.ts");
    expect(hook).toContain("if (on) void askLoaded([a, b], IO);");
    expect(hook).toContain("if (!on) return;");
    expect(source("components/layout/AppShell.tsx")).toContain("useAnalyzeOnLoad();");
    expect(source("lib/removedTracks.ts")).toContain("forgetAnalyzeOnLoad(trackIds);");
  });

  test("the switch stands in «Φόρτωση» and is off by default", () => {
    const settings = source("pages/Settings.tsx");
    const at = settings.indexOf('label="Ανάλυση στη φόρτωση"');
    expect(at).toBeGreaterThan(settings.indexOf('<SettingsCard title="Φόρτωση">'));
    expect(at).toBeLessThan(settings.indexOf('<SettingsCard id={anchorDomId("deck-cues")} title="Cues και βαθμολογία">'));
    expect(settings.indexOf('<SettingsCard title="Φόρτωση">')).toBeGreaterThan(-1);
    expect(DEFAULT_PREFS.analyzeOnLoad).toBe(false);
  });

  test("the words both sides share", () => {
    expect(backend("api/scan.py")).toContain('"code": "already_analyzed"');
    expect(source("lib/jobRun.ts")).toContain('=== "already_analyzed"');
    expect(backend("schemas.py")).toContain("on_load: bool = False");
    expect(source("lib/api.ts")).toContain("on_load: true");
  });

  test("the Settings search finds the switch and opens the section the query names", () => {
    const ids = (query: string) => matchSettingsSections(SETTINGS_SECTIONS, query).map(section => section.id);
    expect(ids("ανάλυση στη φόρτωση")).toContain("decks");
    expect(ids("ανάλυση")[0]).toBe("library");   // its group «Ανάλυση αρχείων ήχου»
    expect(ids("ανάλυση")).toContain("decks");
    expect(ids("decks")[0]).toBe("decks");
  });
});
