import { useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { analysisProgress, canStopAnalysis, canStopScan, reanalysisDuration, scanPhase } from "../lib/analysisRun";
import { DECK_PAUSE, jobSecondsLeft, timeLeftText } from "../lib/jobRun";
import type { Job } from "../lib/types";
import { Loader2, RefreshCw } from "../lib/icons";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { SettingRow } from "./settings/SettingRow";
import { StatusMark } from "./ui/StatusMark";
import { jobShare } from "../lib/jobMark";

/** «Επανανάλυση» with a confirmation that says what a full run does; focus starts on «Ακύρωση». */
export function ReanalyzeButton({ disabled, onConfirm }: { disabled: boolean; onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  function openDialog() {
    setCount(null);
    setOpen(true);
    api.trackCount("-missing").then(result => setCount(result.count), () => setCount(null));
  }

  function confirm() {
    setOpen(false);
    onConfirm();
  }

  const tracks = count === null ? "σε όλα τα κομμάτια" : count === 1 ? "στο 1 κομμάτι" : `σε όλα τα ${count.toLocaleString("el-GR")} κομμάτια`;
  return (
    <>
      <Button onClick={openDialog} disabled={disabled} variant="outline" size="sm" className="w-[132px]">
        <RefreshCw className="h-3.5 w-3.5" />
        Επανανάλυση
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} onOpenAutoFocus={event => {
          event.preventDefault();
          cancelButton.current?.focus();
        }}>
          <DialogHeader>
            <DialogTitle>Επανανάλυση όλης της συλλογής;</DialogTitle>
            <DialogDescription>
              Μετράει ξανά BPM, key, beatgrid, ένταση (LUFS) και ποιότητα αρχείου {tracks} της συλλογής.
            </DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-cm-muted">
            <li>
              Διαρκεί {count === null ? "αρκετή ώρα" : reanalysisDuration(count)}. Μπορείς να τη σταματήσεις με «Διακοπή»· όσα
              κομμάτια έχουν τελειώσει κρατιούνται.
            </li>
            <li>Όσα έχεις ορίσει εσύ μένουν όπως είναι: το BPM που διόρθωσες με το χέρι, τα cues, τα sets και τα tags.</li>
            <li>Μερικά κομμάτια μπορεί να βγουν με άλλο BPM, συνήθως διπλάσιο. Το διορθώνεις με «×½».</li>
            <li>Αν απλώς πρόσθεσες μουσική, αρκεί το «Ανάλυση · μόνο νέα».</li>
            <li>Ο δίσκος με τη μουσική πρέπει να μείνει συνδεδεμένος μέχρι να τελειώσει.</li>
          </ul>
          <DialogFooter>
            <Button ref={cancelButton} variant="outline" onClick={() => setOpen(false)}>Ακύρωση</Button>
            <Button onClick={confirm}>Επανανάλυση</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Progress and «Διακοπή» while a BPM/key analysis runs; nothing otherwise. */
export function AnalysisStopRow({ job }: { job: Job | null }) {
  const [stopping, setStopping] = useState<number | null>(null);
  if (!job || !canStopAnalysis(job)) return null;
  const current = job;

  async function stop() {
    setStopping(current.id);
    try {
      await api.stopAnalyze(current.id);
    } catch (error) {
      setStopping(null);
      toast.error((error as Error).message);
    }
  }

  return (
    <SettingRow
      label={<span className="inline-flex items-center gap-2"><StatusMark status="running" progress={jobShare(job)} srText="" />Ανάλυση σε εξέλιξη</span>}
      help={`Πρόοδος: ${analysisProgress(job)}${leftNote(job)}. Η «Διακοπή» τη σταματά μόλις τελειώσουν τα κομμάτια που αναλύονται τώρα· όσα έχουν τελειώσει κρατιούνται.`}
    >
      <Button variant="outline" size="sm" disabled={stopping === job.id} onClick={stop}>
        {stopping === job.id ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Σταματά…</> : "Διακοπή"}
      </Button>
    </SettingRow>
  );
}

/** «, απομένουν περίπου 25 λεπτά» when the top bar's watch of this job has an estimate (lib/jobRun.ts); else nothing. */
function leftNote(job: Job): string {
  const left = timeLeftText(jobSecondsLeft(job.id));
  return left ? `, ${left}` : "";
}

/** What a running scan is doing, in one sentence (the walk has no total, so it shows the files read and no estimate). */
export function scanProgressText(job: Pick<Job, "id" | "processed" | "total" | "message">, left: string | null = null): string {
  if (scanPhase(job) === "walk") {
    return job.processed > 0 ? `Διαβάζει τους φακέλους: ${job.processed.toLocaleString("el-GR")} αρχεία ως τώρα.` : "Διαβάζει τους φακέλους.";
  }
  if (job.message === DECK_PAUSE) return `Η ανάλυση των νέων κομματιών περιμένει όσο παίζουν τα decks (${analysisProgress(job)}).`;
  return `Αναλύει τα νέα κομμάτια: ${analysisProgress(job)}${left ? `, ${left}` : ""}.`;
}

/** Progress and «Διακοπή» while a scan runs (its walk, or the analysis of the tracks it added); nothing otherwise. */
export function ScanStopRow({ job }: { job: Job | null }) {
  const [stopping, setStopping] = useState<number | null>(null);
  if (!job || !canStopScan(job)) return null;
  const current = job;

  async function stop() {
    setStopping(current.id);
    try {
      await api.stopScan(current.id);
    } catch (error) {
      setStopping(null);
      toast.error((error as Error).message);
    }
  }

  const walking = scanPhase(job) === "walk";
  return (
    <SettingRow
      label={<span className="inline-flex items-center gap-2"><StatusMark status="running" progress={walking ? null : jobShare(job)} srText="" />Σάρωση σε εξέλιξη</span>}
      help={`${scanProgressText(job, timeLeftText(jobSecondsLeft(job.id)))} Η «Διακοπή» κρατά όσα διαβάστηκαν και αναλύθηκαν ως τώρα· κανένα κομμάτι δεν σημειώνεται ότι λείπει από σάρωση που δεν τελείωσε, και τα υπόλοιπα τα παίρνει η επόμενη σάρωση ή το «Ανάλυση · μόνο νέα».`}
    >
      <Button variant="outline" size="sm" disabled={stopping === job.id} onClick={stop}>
        {stopping === job.id ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Σταματά…</> : "Διακοπή"}
      </Button>
    </SettingRow>
  );
}
