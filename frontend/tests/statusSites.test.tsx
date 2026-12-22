import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { AnalysisStopRow } from "../src/components/AnalysisRunControls";
import { ArtistEnrichmentProgress } from "../src/components/ArtistEnrichmentProgress";
import { NamesSettingsView } from "../src/components/NamesSettings";
import { markGeometry } from "../src/components/ui/StatusMark";
import { artistEnrichmentProgress, researchMark } from "../src/lib/artistEnrichmentProgress";
import { jobMark, jobPercentText, jobShare } from "../src/lib/jobMark";
import type { Job, NamesStatus } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const job = (patch: Partial<Job> = {}): Job => ({ id: 7, kind: "analyze", status: "running", processed: 41, total: 100, message: null, ...patch });
const marks = (html: string) => [...html.matchAll(/data-slot="status-mark" data-status="(\w+)"/g)].map(m => m[1]);
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("a job's mark", () => {
  test("waiting, running, done, failed and stopped each have their own mark", () => {
    expect(jobMark(job({ status: "pending", processed: 0 }))).toEqual({ status: "pending", progress: null });
    expect(jobMark(job())).toEqual({ status: "running", progress: 0.41 });
    expect(jobMark(job({ status: "done", processed: 100 }))).toEqual({ status: "done", progress: null });
    expect(jobMark(job({ status: "error", error: "x" }))).toEqual({ status: "failed", progress: null });
    // The page's own test for «Διακόπηκε»: a done job whose message starts with the word.
    expect(jobMark(job({ status: "done", message: "Διακόπηκε: 12 από 40 tracks" }))).toEqual({ status: "cancelled", progress: null });
    expect(jobMark(job({ status: "error", message: "Διακόπηκε" })).status).toBe("failed");
    expect(jobMark(job({ status: "κάτι άλλο" })).status).toBe("pending");
  });
  test("a running job without a usable total turns the arc; with one it draws the share and nothing turns", () => {
    for (const total of [undefined, 0, -3, NaN]) {
      expect(jobShare(job({ total }))).toBeNull();
      expect(markGeometry("running", jobMark(job({ total })).progress).spinning).toBe(true);
    }
    expect(markGeometry("running", jobMark(job()).progress).spinning).toBe(false);
    expect(jobShare(job({ processed: 140 }))).toBe(1);
    expect(jobShare(job({ processed: -2 }))).toBe(0);
  });
  test("the percent beside the word shows only while running with a total, and never reads 100%", () => {
    expect(jobPercentText(job())).toBe("41%");
    expect(jobPercentText(job({ processed: 100 }))).toBe("99%");
    expect(jobPercentText(job({ total: 0 }))).toBeNull();
    expect(jobPercentText(job({ status: "done", processed: 100 }))).toBeNull();
    expect(jobPercentText(job({ status: "pending" }))).toBeNull();
  });
  test("Settings «Τελευταία εργασία» draws it with the state word as its label and no second name", () => {
    const page = read("../src/pages/Settings.tsx");
    expect(page).toContain('<StatusMark {...jobMark(job)} srText="" label={percent ? `${status} · ${percent}` : status}');
    expect(page).toContain('const status = wasStopped(job) ? "Διακόπηκε" : jobStatusLabel(job.status);');
    expect(page).toContain("<JobStatusRow job={job} />");
    // The numbers of a run that has a result open again from here.
    expect(page).toContain("{hasResult(job) && <Button");
    expect(page).not.toContain("jobTone");
  });
});

describe("the research line's mark follows its words", () => {
  const mark = (j: Job, retrying = false) => researchMark(j, artistEnrichmentProgress(j, Date.now()), retrying);
  const research = (patch: Partial<Job> = {}) => job({ kind: "artist_enrich", processed: 10, total: 100, ...patch });
  test("done at 100% is done; done short of 100% was stopped; an error is a failure at any percent", () => {
    expect(mark(research({ status: "done", processed: 100 })).status).toBe("done");
    expect(mark(research({ status: "done", total: 0, processed: 0 })).status).toBe("done"); // nobody to research: complete
    expect(mark(research({ status: "done", processed: 40 })).status).toBe("cancelled");
    expect(mark(research({ status: "error", processed: 100 })).status).toBe("failed");
    expect(mark(research({ status: "error", processed: 3 })).status).toBe("failed");
  });
  test("preparing and reconnecting have no known progress; otherwise the share is the line's percent", () => {
    expect(mark(research({ status: "pending", total: 0, processed: 0 }))).toEqual({ status: "running", progress: null });
    expect(mark(research({ total: 0 }))).toEqual({ status: "running", progress: null });
    expect(mark(research(), true)).toEqual({ status: "running", progress: null });
    expect(mark(research())).toEqual({ status: "running", progress: 0.1 });
  });
  test("each rendering carries the mark of its words, inside the one live line, hidden from screen readers", () => {
    const line = (j: Job, connection: "connected" | "retrying" = "connected") => renderToString(<ArtistEnrichmentProgress job={j} connection={connection} />);
    const cases: [string, string, string][] = [
      [line(research()), "running", "10/100 επεξεργασμένοι"],
      [line(research(), "retrying"), "running", "Επανασύνδεση…"],
      [line(research({ status: "done", processed: 100 })), "done", "Η έρευνα ολοκληρώθηκε"],
      [line(research({ status: "done", processed: 40 })), "cancelled", "Η έρευνα σταμάτησε"],
      [line(research({ status: "error", processed: 100 })), "failed", "Ολοκληρώθηκε με σφάλματα"],
      [line(research({ status: "error", processed: 3 })), "failed", "Η έρευνα διακόπηκε"],
    ];
    for (const [html, status, words] of cases) {
      expect(marks(html)).toEqual([status]);
      expect(html).toContain(words);
      expect(count(html, 'role="status"')).toBe(1);
      expect(html).not.toContain('role="img"');
      expect(html).not.toContain("sr-only");
      expect(html).toMatch(/<svg[^>]*width="12"[^>]*aria-hidden="true"/);
    }
    expect(line(research(), "retrying")).toContain("data-spinning");
    expect(line(research())).not.toContain("data-spinning");
  });
});

describe("the other running lines", () => {
  const names = (run: NamesStatus["run"]) => renderToString(
    <MemoryRouter>
      <NamesSettingsView busy={false} onSwitch={() => {}} onRun={() => {}} status={{
        on: true, can_turn_on: true, blocked_reason: null, ruleset: "names-9", present: 120, named: 120, unread: 0, unreadable: 0,
        counts: { sure: 100, look: 12, open: 3, none: 2, hand: 3 }, accepted: 0, changed: 20, new: 0, run, last_run: null, refusal: null, refusal_text: null,
      }} />
    </MemoryRouter>,
  );
  test("the names run: still dashes while it waits its turn, the turning arc while it runs, nothing when idle", () => {
    const queued = names({ state: "queued", cause: null, job_id: null });
    expect(marks(queued)).toEqual(["pending"]);
    expect(queued).not.toContain("data-spinning");
    expect(queued).toContain("περιμένει τη σειρά της");
    const running = names({ state: "running", cause: null, job_id: 4 });
    expect(marks(running)).toEqual(["running"]);
    expect(running).toContain("data-spinning");
    expect(running).toContain("motion-safe:animate-[spin_1.1s_linear_infinite]"); // still under «Μειωμένη κίνηση»
    for (const html of [queued, running]) {
      expect(html).toMatch(/<p role="status"[^>]*><span[^>]*data-slot="status-mark"/); // inside the line that is announced
      expect(html).toMatch(/<svg[^>]*width="12"[^>]*aria-hidden="true"/);
      expect(html).not.toContain('role="img"');
    }
    expect(marks(names({ state: "idle", cause: null, job_id: null }))).toEqual([]);
  });
  test("the analysis stop row: the share in a ring before its label, the numbers still in the help", () => {
    const html = renderToString(<AnalysisStopRow job={job()} />);
    expect(marks(html)).toEqual(["running"]);
    expect(html).not.toContain("data-spinning");
    expect(html).toContain("Ανάλυση σε εξέλιξη");
    expect(html).toContain("Πρόοδος: 41 από 100 βήματα");
    expect(html).not.toContain('role="img"');
    expect(renderToString(<AnalysisStopRow job={job({ status: "done" })} />)).toBe("");
  });
  test("the djay import line: a determinate ring before the counts, while the import runs only", () => {
    const card = read("../src/components/DjayBeatgridCard.tsx");
    expect(card).toContain('<StatusMark size={12} status="running" progress={jobShare(djayJob)} srText="" className="mr-1.5 -mt-px" />');
    expect(card).toContain("{running && djayJob && (");
  });
  test("no site gives a mark a name of its own: each sits beside words that say the state", () => {
    for (const path of ["../src/pages/Settings.tsx", "../src/components/NamesSettings.tsx", "../src/components/AnalysisRunControls.tsx",
      "../src/components/ArtistEnrichmentProgress.tsx", "../src/components/DjayBeatgridCard.tsx", "../src/components/layout/TopBar.tsx",
      "../src/components/UpdateSettings.tsx"]) {
      const uses = read(path).match(/<StatusMark[^>]*>/g) ?? [];
      expect(uses.length).toBeGreaterThan(0);
      for (const use of uses) expect(use).toContain('srText=""');
    }
  });
});
