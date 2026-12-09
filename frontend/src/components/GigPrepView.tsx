// «Προετοιμασία gig»: the checklist and «Αντιγραφή σε φάκελο / USB», drawn from data (GigPrepDialog fetches it).
// Pure views, so the tests render them under bun.
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { Button } from "./ui/button";
import { Switch } from "./ui/switch";
import { StatusMark, type StatusMarkStatus } from "./ui/StatusMark";
import { Tip } from "./ui/tooltip";
import { CheckCircle2, FolderOpen, Usb } from "../lib/icons";
import { COUNT_NUMBER } from "./ui/CountText";
import { formatSetDuration } from "../lib/setDuration";
import {
  COPY_HELP, COPY_TITLE, DEST_EXPORT, DEST_PICKED, FIX_TEXT, NO_ROOM, NUMBERED, PICK_FOLDER, SHOW_FOLDER, START_COPY,
  STOP_COPY, fat32Note, jobAnnouncement, jobPercent, jobText, planText, readyText,
  type CopyDestination, type CopyJob, type CopyPlan, type GigFix, type GigLine, type GigRowView, type GigSummary, type GigTone,
} from "../lib/gigPrep";

export type GigFilter = "work" | "all";
const TONE: Record<GigTone, string> = { stop: "text-cm-rose", warn: "text-cm-amber", unknown: "text-cm-muted" };
const BOX = "divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border";

function LineChip({ line }: { line: GigLine }) {
  return (
    <Tip text={line.hint}>
      <span tabIndex={0} data-gig-line={line.id} data-tone={line.tone}
        className={`rounded-md border border-current/30 px-1.5 py-0.5 text-2xs leading-4 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cm-cyan ${TONE[line.tone]}`}>
        {line.text}
      </span>
    </Tip>
  );
}

/** The distinct places a row's lines are fixed in, in the lines' order. */
const fixesOf = (lines: GigLine[]): GigFix[] => [...new Set(lines.flatMap(line => (line.fix ? [line.fix] : [])))];

function Row({ row, onFix }: { row: GigRowView; onFix: (row: GigRowView, fix: GigFix) => void }) {
  return (
    <li className="flex min-w-0 items-start gap-3 px-3 py-2" data-gig-row={row.position}>
      <span className="w-6 shrink-0 pt-0.5 text-right text-xs tabular-nums text-cm-faint">{row.place}.</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-ui text-cm-text" title={row.label}>{row.label}</div>
        {row.lines.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-1">{row.lines.map(line => <LineChip key={line.id} line={line} />)}</div>
        ) : (
          <div className="mt-0.5 flex items-center gap-1 text-2xs text-cm-cyan"><CheckCircle2 size={14} aria-hidden="true" />Έτοιμο</div>
        )}
      </div>
      {row.lines.length > 0 && (
        <div className="flex max-w-[45%] shrink-0 flex-wrap justify-end gap-1">
          {fixesOf(row.lines).map(fix => (
            <Button key={fix} type="button" size="xs" variant="outline" onClick={() => onFix(row, fix)}>{FIX_TEXT[fix]}</Button>
          ))}
        </div>
      )}
    </li>
  );
}

export function GigChecklist({ summary, filter, onFilter, onFix }: {
  summary: GigSummary;
  filter: GigFilter;
  onFilter: (filter: GigFilter) => void;
  onFix: (row: GigRowView, fix: GigFix) => void;
}) {
  const total = summary.rows.length;
  const shown = filter === "all" ? summary.rows : summary.rows.filter(row => row.lines.length > 0);
  return (
    <section aria-label="Έλεγχος tracks" className="space-y-3" data-gig-checklist>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm text-cm-text" data-gig-ready>
          {total > 0 && summary.ready < total
            ? <><b className={COUNT_NUMBER}>{summary.ready}</b> από <b className={COUNT_NUMBER}>{total}</b> κομμάτια έτοιμα</>
            : readyText(summary.ready, total)}
          {summary.stops > 0 && <span className="text-cm-rose"> · {summary.stops} δεν παίζουν όπως είναι</span>}
        </p>
        <p className="text-xs text-cm-muted">Διάρκεια <span className="tabular-nums text-cm-text">{formatSetDuration(summary.total)}</span></p>
      </div>
      {summary.counts.length > 0 && (
        <ul aria-label="Ανά έλεγχο" className="flex flex-wrap gap-1.5">
          {summary.counts.map(count => (
            <li key={count.id} className="rounded-md border border-cm-border px-2 py-0.5 text-2xs text-cm-muted">
              {count.text} <b className="tabular-nums text-cm-text">{count.count}</b>
            </li>
          ))}
        </ul>
      )}
      {summary.warnings.length > 0 && (
        <div>
          <div className="micro-caption text-cm-faint">Μεταβάσεις</div>
          <ul className={`mt-1.5 ${BOX}`}>
            {summary.warnings.map((line, i) => (
              <li key={`${line.position}-${i}`} className="flex gap-2 px-3 py-1.5 text-xs text-cm-text">
                <span className="shrink-0 tabular-nums text-cm-faint">{line.from} → {line.to}</span>
                <span className="min-w-0 truncate">{line.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {total > 0 && (
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="micro-caption text-cm-faint">Tracks</div>
            <ChoiceSwitch size="xs" ariaLabel="Ποια tracks" value={filter} onChange={onFilter}
              options={[{ value: "work", label: "Θέλουν δουλειά" }, { value: "all", label: "Όλα" }]} />
          </div>
          {shown.length > 0
            ? <ul className={`mt-1.5 ${BOX}`}>{shown.map(row => <Row key={row.position} row={row} onFix={onFix} />)}</ul>
            : <p className="mt-1.5 text-xs text-cm-muted">Κανένα κομμάτι δεν θέλει δουλειά.</p>}
        </div>
      )}
    </section>
  );
}

const MARK: Record<CopyJob["state"], StatusMarkStatus> = { running: "running", done: "done", stopped: "cancelled", error: "failed" };

export function GigCopyPanel({
  desktop, destination, numbered, plan, planError, job, busy, onDestination, onNumbered, onPick, onStart, onStop, onReveal,
}: {
  /** The folder dialog and «Εμφάνιση φακέλου» exist only in the desktop app. */
  desktop: boolean;
  destination: CopyDestination;
  numbered: boolean;
  plan: CopyPlan | null;
  planError: string;
  job: CopyJob | null;
  busy: boolean;
  onDestination: (value: CopyDestination) => void;
  onNumbered: (value: boolean) => void;
  onPick: () => void;
  onStart: () => void;
  onStop: () => void;
  onReveal: () => void;
}) {
  const running = job?.state === "running";
  const canStart = !!plan && plan.enough && plan.items.some(item => item.state === "ok") && !running && !busy;
  return (
    <section aria-label={COPY_TITLE} className="space-y-3 rounded-lg border border-cm-border p-3" data-gig-copy>
      <div className="flex items-center gap-2">
        <Usb size={18} aria-hidden="true" className="text-cm-cyan" />
        <h3 className="text-ui leading-5 font-semibold text-cm-text">{COPY_TITLE}</h3>
      </div>
      <p className="text-xs leading-5 text-cm-muted">{COPY_HELP}</p>
      <div className="flex flex-wrap items-center gap-2">
        {desktop && (
          <ChoiceSwitch size="xs" ariaLabel="Προορισμός" value={destination} onChange={onDestination} disabled={running}
            options={[{ value: "export", label: DEST_EXPORT }, { value: "picked", label: DEST_PICKED }]} />
        )}
        {desktop && destination === "picked" && (
          <Button type="button" size="xs" variant="outline" disabled={running || busy} onClick={onPick}>
            <FolderOpen aria-hidden="true" />{PICK_FOLDER}
          </Button>
        )}
      </div>
      {plan && (
        <p className="min-w-0 truncate font-mono text-xs text-cm-muted" title={`${plan.parent}/${plan.folder}`} data-gig-dest>
          {plan.parent}/<span className="text-cm-text">{plan.folder}</span>
        </p>
      )}
      <label className="flex items-center gap-2 text-xs text-cm-text">
        <Switch checked={numbered} onCheckedChange={onNumbered} disabled={running} aria-label={NUMBERED} />
        {NUMBERED}
      </label>
      {planError && <p role="alert" className="text-xs text-cm-rose">{planError}</p>}
      {plan && !planError && (
        <div className="space-y-1 text-xs">
          <p className="text-cm-muted" data-gig-plan>{planText(plan)}</p>
          {!plan.enough && <p className="text-cm-rose">{NO_ROOM}</p>}
          {plan.over_fat32 > 0 && <p className="text-cm-amber">{fat32Note(plan.over_fat32)}</p>}
        </div>
      )}
      {job && (
        <div className="flex items-center gap-2 text-xs text-cm-text" data-gig-job={job.state}>
          <StatusMark status={MARK[job.state]} progress={running ? jobPercent(job) / 100 : undefined} srText="" />
          <span className={`min-w-0 flex-1 ${job.state === "error" ? "text-cm-rose" : ""}`} aria-hidden="true">{jobText(job)}</span>
        </div>
      )}
      <span className="sr-only" aria-live="polite" data-gig-announce>{job ? jobAnnouncement(job) : ""}</span>
      <div className="flex flex-wrap justify-end gap-2">
        {desktop && job && job.state !== "running" && (
          <Button type="button" size="sm" variant="outline" onClick={onReveal}><FolderOpen aria-hidden="true" />{SHOW_FOLDER}</Button>
        )}
        {running
          ? <Button type="button" size="sm" variant="outline" onClick={onStop}>{STOP_COPY}</Button>
          : <Button type="button" size="sm" disabled={!canStart} onClick={onStart}>{START_COPY}</Button>}
      </div>
    </section>
  );
}
