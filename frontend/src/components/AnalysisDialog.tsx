/**
 * «Ανάλυση · μόνο νέα» as one window with two faces: before a run, what waits in each part, about how long it takes and a
 * tick to leave it for later; after it, what each part did and what still waits. A scan has no first face, and its result
 * is a third one (components/ScanOutcome.tsx). Mounted once in AppShell; the store and the rule for when it may open by
 * itself are in lib/analysisWindow.ts, the parts and their numbers in lib/analysisParts.ts.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  canWait, defaultTicks, partName, PARTS, partSeconds, timeText, totalSeconds, waitingIn,
  type AnalysisResult, type PartId, type PartWaiting, type Ticks,
} from "../lib/analysisParts";
import { announceAnalysis, closeAnalysis, hasResult, openAnalysis, resultTitle, useAnalysisView } from "../lib/analysisWindow";
import { api } from "../lib/api";
import { ANALYSIS_FINISHED } from "../lib/bpmUpdates";
import { cn } from "../lib/cn";
import { firstRunOpen } from "../lib/firstRun";
import { Check, Loader2, StopSquare, TriangleAlert } from "../lib/icons";
import { analyzeWaiting } from "../lib/jobRun";
import { noteWindowOpen } from "../lib/openWindows";
import { analysisLeft, isScan, type JobResult, type ScanResult } from "../lib/scanResult";
import type { Job } from "../lib/types";
import { AnalysisOutcome } from "./AnalysisOutcome";
import { ScanOutcome } from "./ScanOutcome";
import { Button } from "./ui/button";
import { COUNT_NUMBER } from "./ui/CountText";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { LoadingLine } from "./ui/LoadingLine";
import { ReadFailure } from "./ui/ReadFailure";

const fmt = (value: number) => value.toLocaleString("el-GR");
const NUMBER = "text-right font-mono tabular-nums whitespace-nowrap";

const PICKER_ROW = "grid grid-cols-[16px_minmax(0,1fr)_80px_112px] items-center gap-3 px-3 py-2";

/** Before: one line per part. */
export function PartPicker({ rows, ticks, onTick }: { rows: readonly PartWaiting[]; ticks: Ticks; onTick: (part: PartId, on: boolean) => void }) {
  return (
    <div className="overflow-clip rounded-lg border border-cm-border">
      <div aria-hidden className={cn(PICKER_ROW, "border-b border-cm-border text-xs font-medium text-cm-muted")}>
        <span className="col-span-2">Μέρος</span>
        <span className="text-right">Περιμένουν</span>
        <span className="text-right">Χρόνος περίπου</span>
      </div>
      <ul aria-label="Μέρη της ανάλυσης" className="divide-y divide-cm-border">
        {PARTS.map(({ id, name, what }) => {
          const row = rows.find(r => r.part === id);
          if (!row) return null;
          const waiting = waitingIn(row, ticks), held = row.waiting - waiting;
          return (
            <li key={id}>
              <label className={cn(PICKER_ROW, "cursor-pointer hover:bg-cm-contrast/5")}>
                <input type="checkbox" className="size-4 accent-cm-cyan" checked={ticks.has(id)} onChange={event => onTick(id, event.target.checked)} />
                <span className="min-w-0">
                  <span className="block text-sm text-cm-text">{name}</span>
                  <span className="block text-xs text-cm-muted">
                    {what}
                    {!ticks.has(id) && canWait(row, rows) && <span className="block text-cm-amber">Μπορεί να περιμένει: δεν χρειάζεται για να παίξουν τα decks.</span>}
                    {held > 0 && <span className="block text-cm-amber">{held === 1 ? "1 νέο κομμάτι περιμένει" : `${fmt(held)} νέα κομμάτια περιμένουν`} πρώτα το «{partName("tempo")}».</span>}
                  </span>
                </span>
                <span className={cn(NUMBER, "text-sm", waiting > 0 ? COUNT_NUMBER : "text-cm-faint")}>{fmt(waiting)}</span>
                <span className={cn("text-right text-xs whitespace-nowrap", ticks.has(id) ? "text-cm-text" : "text-cm-muted")}>
                  {waiting > 0 ? timeText(partSeconds(row, ticks), true) : <span className="text-cm-faint">τίποτα νέο</span>}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** What waits now; read when a face opens. */
function useWaiting(open: boolean) {
  const [rows, setRows] = useState<PartWaiting[] | null>(null);
  const [error, setError] = useState(false);
  const read = useCallback(() => {
    let alive = true;
    setRows(null);
    setError(false);
    api.analysisParts().then(found => { if (alive) setRows(found); }, () => { if (alive) setError(true); });
    return () => { alive = false; };
  }, []);
  useEffect(() => (open ? read() : undefined), [open, read]);
  return { rows, error, read };
}

function StartFace() {
  const { rows, error, read } = useWaiting(true);
  const [ticks, setTicks] = useState<Set<PartId>>(new Set());
  const [starting, setStarting] = useState(false);
  const startButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (rows) setTicks(defaultTicks(rows)); }, [rows]);
  const ready = rows !== null && ticks.size > 0;
  useEffect(() => { if (ready) startButton.current?.focus({ preventScroll: true }); }, [ready]);   // Enter starts it
  const tick = (part: PartId, on: boolean) => setTicks(now => {
    const next = new Set(now);
    if (on) next.add(part); else next.delete(part);
    return next;
  });
  async function start() {
    setStarting(true);
    if (await analyzeWaiting(PARTS.flatMap(({ id }) => (ticks.has(id) ? [id] : [])))) closeAnalysis();
    else setStarting(false);
  }
  const total = rows ? totalSeconds(rows, ticks) : 0;
  return (
    <Face title="Τι να αναλυθεί;" description="Κάθε μέρος παίρνει μόνο τα κομμάτια που του λείπουν. Με «Διακοπή» σταματά όποτε θέλεις και κρατά όσα έγιναν."
      body={error ? <ReadFailure message="Δεν διαβάστηκε τι περιμένει ανάλυση." onRetry={read} />
        : rows ? <PartPicker rows={rows} ticks={ticks} onTick={tick} /> : <LoadingLine label="Μετράει τι περιμένει…" />}
      footer={<>
        <p role="status" className="min-w-0 flex-1 self-center text-xs text-cm-muted">
          {rows && (ticks.size === 0 ? "Διάλεξε τουλάχιστον ένα μέρος." : total > 0 ? <>Σύνολο: <b className="font-medium text-cm-text">{total < 60 ? "" : "περίπου "}{timeText(total, true)}</b></> : "Τίποτα νέο: θα γίνει μόνο ένας γρήγορος έλεγχος.")}
        </p>
        <Button variant="outline" className="w-24" onClick={closeAnalysis}>Ακύρωση</Button>
        <Button ref={startButton} className="w-24" disabled={!ready || starting} onClick={start}>
          {starting && <Loader2 className="size-3.5 motion-safe:animate-spin" />}Έναρξη
        </Button>
      </>} />
  );
}

function ResultFace({ result }: { result: AnalysisResult }) {
  const { rows } = useWaiting(true);
  const seconds = result.parts.reduce((sum, row) => sum + row.seconds, 0);
  const done = result.parts.reduce((sum, row) => sum + row.done, 0);
  const left = (rows ?? []).some(row => row.waiting > 0);
  return (
    <Face {...outcomeHead(result)}
      description={<><b className={COUNT_NUMBER}>{fmt(done)}</b> {done === 1 ? "μέτρηση" : "μετρήσεις"} σε {timeText(seconds)}{result.stopped ? " · όσα έγιναν κρατήθηκαν" : ""}</>}
      body={<AnalysisOutcome result={result} waiting={rows} />}
      footer={<>
        {left && <Button variant="outline" className="w-28" onClick={openAnalysis}>Συνέχεια…</Button>}
        <Button className="w-24" onClick={closeAnalysis}>Κλείσιμο</Button>
      </>} />
  );
}

function ScanFace({ result }: { result: ScanResult }) {
  const { scan, fingerprints } = result;
  const analysis = result.parts.reduce((sum, row) => sum + row.seconds, fingerprints?.seconds ?? 0);
  return (
    <Face {...outcomeHead(result)}
      description={<><b className={COUNT_NUMBER}>{fmt(scan.scanned)}</b> {scan.scanned === 1 ? "αρχείο ελέγχθηκε" : "αρχεία ελέγχθηκαν"} σε {timeText(scan.seconds)}{analysis > 0 && <> · η ανάλυση των νέων κράτησε {timeText(analysis)}</>}</>}
      body={<ScanOutcome result={result} />}
      footer={<>
        {analysisLeft(result) && <Button variant="outline" className="w-28" onClick={openAnalysis}>Συνέχεια…</Button>}
        <Button className="w-24" onClick={closeAnalysis}>Κλείσιμο</Button>
      </>} />
  );
}

/** The title of a result with its mark: a check, a bar for a run that was stopped, a warning for one that went wrong. */
function outcomeHead(result: JobResult): { icon: ReactNode; title: string } {
  const { title, good } = resultTitle(result);
  const Mark = good ? Check : result.stopped ? StopSquare : TriangleAlert;
  return { title, icon: <Mark aria-hidden className={cn("size-4", good ? "text-cm-chartreuse" : "text-cm-amber")} /> };
}

function Face({ icon, title, description, body, footer }: { icon?: ReactNode; title: string; description: ReactNode; body: ReactNode; footer: ReactNode }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">{icon}{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {body}
      <DialogFooter>{footer}</DialogFooter>
    </>
  );
}

export default function AnalysisDialog() {
  const view = useAnalysisView();
  const open = view !== null;
  // The last face stays while the window fades out.
  const shown = useRef(view);
  if (view) shown.current = view;
  useEffect(() => { noteWindowOpen("analysis", open); return () => noteWindowOpen("analysis", false); }, [open]);
  useEffect(() => {
    // A run that ends while no page follows it (the app was reloaded meanwhile) still shows its result. The first scan's
    // own page says how it ended, while it is there.
    const ended = (event: Event) => {
      const job = (event as CustomEvent<Job | null>).detail;
      if (job && (job.kind === "analyze" || (job.kind === "scan" && !firstRunOpen())) && hasResult(job)) announceAnalysis(job);
    };
    window.addEventListener(ANALYSIS_FINISHED, ended);
    return () => window.removeEventListener(ANALYSIS_FINISHED, ended);
  }, []);
  const face = shown.current;
  return (
    <Dialog open={open} onOpenChange={next => { if (!next) closeAnalysis(); }}>
      {/* It can open by itself: the focus goes to the window, so a key meant for the page presses no button. In a window
          too short for a long result it scrolls, so the buttons stay in reach (the limit is whole pixels: 100dvh less 32). */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl" onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement | null)?.focus(); }}
        onInteractOutside={event => { if (event.target instanceof Element && event.target.closest("[data-sonner-toaster]")) event.preventDefault(); }}>
        {face?.kind === "result"
          ? isScan(face.job.result) ? <ScanFace result={face.job.result} /> : <ResultFace key={face.job.id} result={face.job.result} />
          : face ? <StartFace /> : null}
      </DialogContent>
    </Dialog>
  );
}
