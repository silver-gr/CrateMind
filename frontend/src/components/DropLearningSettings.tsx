// Settings › Decks › «Cues και βαθμολογία»: «Drops που μαθαίνουν από εσένα», what the learning has so far, «Χρήση»,
// «Επαναφορά προηγούμενου» and the history of its rounds (GET /api/drop-learning; services/drop_learning.py).
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { jobCreatedAtMs } from "../lib/artistEnrichmentProgress";
import { ChevronDown } from "../lib/icons";
import { errorStatus } from "../lib/labels";
import { trainingText, type DropLearningRound, type DropLearningStatus } from "../lib/learnedDrops";
import { usePref } from "../lib/prefs";
import { refreshStructures } from "../lib/trackStructureStore";
import { SettingToggle } from "./settings/SettingRow";
import { Button } from "./ui/button";
import { LoadingLine } from "./ui/LoadingLine";

export const DROP_LEARNING_LABEL = "Drops που μαθαίνουν από εσένα";
export const DROP_LEARNING_HELP = "Στο δεξί κλικ του deck › «Είναι drop;» λες αν η είσοδος του μπάσου που παίζει είναι drop. Η απάντηση ισχύει αμέσως για εκείνο το track. Κάθε 25 απαντήσεις η εφαρμογή ξαναμαθαίνει πού γράφει «Drop» στις εισόδους που κρίνει η ανάλυση, και σου προτείνει το νέο μοντέλο μόνο αν δεν τα πάει χειρότερα στις νέες σου απαντήσεις. Οι κανόνες (build-up, παύση μπάσου) και τα σημεία δεν αλλάζουν.";
export const NO_PREVIOUS = "Δεν υπάρχει προηγούμενο μοντέλο";
const STATUS_FAILED = "Η κατάσταση της μάθησης δεν φορτώθηκε.";
const CHANGE_FAILED = "Το μοντέλο δεν άλλαξε.";

const answers = (n: number) => (n === 1 ? "1 απάντηση" : `${n} απαντήσεις`);

/** «15/12», in the viewer's time zone (the backend's times without an offset are UTC). */
export function roundDate(created_at: string): string {
  const ms = jobCreatedAtMs(created_at);
  if (ms === null) return "";
  const day = new Date(ms);
  return `${day.getDate()}/${day.getMonth() + 1}`;
}

/** The status lines under the switch: the answers so far, the model in use, the answers that wait or never train. */
export function statusLines(s: DropLearningStatus): string[] {
  const lines = [
    s.verdicts === 0 ? "Καμία απάντηση ακόμα"
      : s.since_last >= s.every ? `${answers(s.since_last)} έτοιμες · η νέα μάθηση γίνεται με την επόμενη απάντηση`
      : `${answers(s.verdicts)}, ${s.since_last} για μάθηση · νέα μάθηση στις ${s.every}`,
    s.active ? `Μοντέλο της ${roundDate(s.active.created_at)}, από ${answers(s.active.verdicts)}` : "Αρχικό μοντέλο της ανάλυσης",
  ];
  if (s.waiting) lines.push(s.waiting === 1 ? "1 απάντηση περιμένει «Ανάλυση · μόνο νέα»" : `${s.waiting} απαντήσεις περιμένουν «Ανάλυση · μόνο νέα»`);
  if (s.override_only) lines.push(s.override_only === 1 ? "1 απάντηση ισχύει μόνο για το track της" : `${s.override_only} απαντήσεις ισχύουν μόνο για το track τους`);
  return lines;
}

const STATE_WORDS: Record<Exclude<DropLearningRound["state"], "not_adopted">, string> = {
  active: "σε χρήση", previous: "προηγούμενο", old: "παλιό", proposed: "προτείνεται",
};
const REASON_WORDS: Record<NonNullable<DropLearningRound["reason"]>, string> = {
  few_tracks: "λίγα tracks", one_sided: "μόνο ναι ή μόνο όχι", guard: "χειρότερο", no_fit: "δεν ολοκληρώθηκε", superseded: "αντικαταστάθηκε",
};

/** One line of «Ιστορικό»: «15/12 · 50 απαντήσεις · στις 25 νεότερες: νέο 4/5 ναι, 18/20 όχι · τρέχον 2/5, 19/20 · σε χρήση». */
export function historyLine(r: DropLearningRound): string {
  const parts = [roundDate(r.created_at), answers(r.verdicts)];
  const s = r.scores;
  if (s?.candidate && s.current) {
    parts.push(`στις ${s.new.yes + s.new.no} νεότερες: νέο ${s.candidate.yes}/${s.new.yes} ναι, ${s.candidate.no}/${s.new.no} όχι`,
      `τρέχον ${s.current.yes}/${s.new.yes}, ${s.current.no}/${s.new.no}`);
  }
  parts.push(r.state === "not_adopted" ? (r.reason ? REASON_WORDS[r.reason] : "δεν χρησιμοποιήθηκε") : STATE_WORDS[r.state]);
  return parts.filter(Boolean).join(" · ");
}

export type DropModelIo = {
  api: Pick<typeof api, "adoptDropModel" | "revertDropModel">;
  refreshStructures(ids?: readonly number[]): void;
  toast: { error(message: string): void };
};
const liveIo: DropModelIo = { api, refreshStructures, toast };

/** «Χρήση» or «Επαναφορά προηγούμενου»: the new status, after which every cached structure asks again for its names (the
 *  geometry stays, so a playing deck never loses its parts); null after a refusal, which the toast says in Greek. */
async function changeModel(run: (io: DropModelIo) => Promise<DropLearningStatus>, io: DropModelIo): Promise<DropLearningStatus | null> {
  try {
    const status = await run(io);
    io.refreshStructures();
    return status;
  } catch (error) {
    io.toast.error(error instanceof Error && errorStatus(error) !== undefined ? error.message : CHANGE_FAILED);
    return null;
  }
}
export const adoptModel = (id: number, io: DropModelIo = liveIo) => changeModel(i => i.api.adoptDropModel(id), io);
export const revertModel = (io: DropModelIo = liveIo) => changeModel(i => i.api.revertDropModel(), io);

/** What the switch shows when it is on: the status lines, a proposal with «Χρήση», «Επαναφορά προηγούμενου», «Ιστορικό». */
export function DropLearningPanel({ status, failed, busy, onAdopt, onRevert }: {
  status: DropLearningStatus | null;
  failed: boolean;
  busy: boolean;
  onAdopt(id: number): void;
  onRevert(): void;
}) {
  if (!status) {
    return failed ? <p data-drop-learning className="px-4 text-xs text-cm-muted">{STATUS_FAILED}</p> : <LoadingLine className="py-3" />;
  }
  const { proposed } = status;
  const canRevert = status.active !== null || status.previous !== null;
  const history = status.history.slice(0, 10);
  return (
    <div data-drop-learning className="flex min-w-0 flex-col gap-2.5 px-4">
      <ul aria-live="polite" className="flex flex-col gap-0.5 text-xs leading-relaxed text-cm-muted">
        {statusLines(status).map(line => <li key={line}>{line}</li>)}
      </ul>
      {proposed && (
        <div data-drop-learning-proposal className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-cm-border bg-[var(--cm-well)] px-3 py-2.5">
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-cm-text">{trainingText(proposed)}</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onAdopt(proposed.id)}>Χρήση</Button>
        </div>
      )}
      <div>
        <Button size="sm" variant="outline" disabled={busy || !canRevert} title={canRevert ? undefined : NO_PREVIOUS}
          className="disabled:pointer-events-auto disabled:cursor-not-allowed" onClick={onRevert}>
          Επαναφορά προηγούμενου
        </Button>
      </div>
      {history.length > 0 && (
        <details className="group/drops min-w-0">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md py-1 text-2xs text-cm-muted outline-none hover:text-cm-text focus-visible:ring-2 focus-visible:ring-cm-cyan [&::-webkit-details-marker]:hidden">
            <ChevronDown aria-hidden className="size-3.5 shrink-0 -rotate-90 transition-transform group-open/drops:rotate-0 motion-reduce:transition-none" />
            Ιστορικό
          </summary>
          <ul className="mt-1 flex flex-col gap-1 text-2xs leading-relaxed text-cm-muted">
            {history.map(round => <li key={round.id}>{historyLine(round)}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

/** The switch, right after «Drop μετά από παύση μπάσου»; with it on, the learning's status from the backend. */
export function DropLearningSettings() {
  const [on, setOn] = usePref("learnedDrops");
  const [status, setStatus] = useState<DropLearningStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!on) return;
    let live = true;
    api.getDropLearning().then(next => { if (live) { setStatus(next); setFailed(false); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [on]);
  const change = async (run: () => Promise<DropLearningStatus | null>) => {
    setBusy(true);
    const next = await run();
    // A refusal (a newer round, nothing to revert) means the status moved on: read it again.
    if (next) setStatus(next);
    else await api.getDropLearning().then(setStatus, () => {});
    setBusy(false);
  };
  return (
    <>
      <SettingToggle label={DROP_LEARNING_LABEL} help={DROP_LEARNING_HELP} checked={on === true} onCheckedChange={setOn} />
      {on && <DropLearningPanel status={status} failed={failed} busy={busy}
        onAdopt={id => { void change(() => adoptModel(id)); }} onRevert={() => { void change(() => revertModel()); }} />}
    </>
  );
}
