import { useCallback, useEffect, useState } from "react";
import { StatusMark } from "./ui/StatusMark";
import { jobShare } from "../lib/jobMark";
import { toast } from "sonner";
import { api } from "../lib/api";
import type { DjayImportStatus, Job } from "../lib/types";
import { clearBeatGridCache } from "../lib/beatGrid";
import { HoldButton } from "@/components/ui/HoldButton";
import { Download, Loader2 } from "../lib/icons";
import { CountCell } from "./ui/CountText";
import SpecularButton from "./ui/SpecularButton";

const COUNTS: [string, string][] = [
  ["matched", "Ταίριαξαν"],
  ["ambiguous", "Αμφίσημα"],
  ["unmatched", "Χωρίς αντιστοίχιση"],
  ["edited", "Επεξεργασμένα"],
  ["non_straight", "Μη σταθερό tempo"],
  ["unknown_version", "Άγνωστη έκδοση"],
  ["denied", "Άρνηση πρόσβασης"],
];

/** Greek headings for the report's sample lists (the report keys are internal). */
const SAMPLE_TITLES: Record<string, string> = Object.fromEntries([...COUNTS, ["transient", "Προσωρινά μη διαθέσιμα"]]);

/** Greek text for the importer's skip reasons; unknown reasons are shown as they come. */
const REASONS: Record<string, string> = {
  residual: "τα beats αποκλίνουν από σταθερό grid",
  dynamic: "μεταβλητό tempo στο djay",
  missing: "λείπει το αρχείο ανάλυσης",
  unreadable: "το αρχείο ανάλυσης δεν διαβάζεται",
  denied: "άρνηση πρόσβασης",
  no_beat_info: "χωρίς δεδομένα beat",
  version: "άγνωστη έκδοση ανάλυσης",
  time_signature: "μη υποστηριζόμενο μέτρο",
  beats: "μη έγκυρα beats",
};

/** What «Αφαίρεση beatgrid djay» says on hover and after a quick tap. */
export const DJAY_REMOVE_HINT = "Κράτα πατημένο για αφαίρεση όλων των beatgrid djay";

/** «Εισαγωγή από djay · beatgrid και key»: read-only import of djay's beatgrids and, with them, its keys (tracks.key_djay); job state comes from the Settings poller. */
export function DjayBeatgridCard({ job, busy, onStarted }: { job: Job | null; busy: boolean; onStarted: (job: Job) => void }) {
  const [status, setStatus] = useState<DjayImportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [showSamples, setShowSamples] = useState(false);

  const refresh = useCallback(() => api.getDjayImport().then(setStatus).catch(e => setError((e as Error).message)), []);
  useEffect(() => { void refresh(); }, [refresh]);

  const djayJob = job?.kind === "djay_import" ? job : null;
  const running = djayJob?.status === "pending" || djayJob?.status === "running";
  const finished = djayJob?.status === "done" || djayJob?.status === "error" ? djayJob.id : null;
  useEffect(() => {
    if (finished == null) return;
    clearBeatGridCache();
    void refresh();
  }, [finished, refresh]);

  async function run() {
    setPending(true); setError(null);
    try { onStarted(await api.startDjayImport()); }
    catch (e) { setError((e as Error).message); }
    finally { setPending(false); }
  }

  async function remove() {
    setPending(true); setError(null);
    try {
      const { removed } = await api.removeDjayBeatgrids();
      clearBeatGridCache();
      toast.success(`Αφαιρέθηκαν ${removed} beatgrid djay`);
      await refresh();
    } catch (e) { setError((e as Error).message); }
    finally { setPending(false); }
  }

  const report = status?.report ?? null;
  const samples = report ? Object.entries(report.samples).filter(([, rows]) => rows.length > 0) : [];
  const disabled = busy || pending;
  // Another system with no folder set: say so, with no Mac paths and no import that would find nothing.
  const macOnly = status?.mac_only === true;
  const jobError = djayJob?.status === "error" ? djayJob.error : null;

  return (
    <div className="px-4 py-1.5">
      <p className="mb-3 text-xs text-cm-muted">
        {macOnly
          ? "Η εισαγωγή από το djay γίνεται προς το παρόν μόνο σε Mac: εκεί ξέρει το CrateMind πού κρατά το djay τα αρχεία του."
          : "Κλείσε το djay για πλήρως συνεπές import. Το CrateMind μόνο διαβάζει τα αρχεία του djay και δεν γράφει ποτέ σε αυτά."}
      </p>
      {status && !macOnly && (
        <div className="mb-3 space-y-0.5 font-mono text-[10px] text-cm-faint">
          <div className="break-all">{status.sources.library}</div>
          <div className="break-all">{status.sources.metadata}</div>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2 border-y border-cm-border py-3">
        <SpecularButton size="sm" disabled={disabled || macOnly} onClick={run}>
          {running ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download aria-hidden="true" className="h-3 w-3" />}Εισαγωγή beatgrid &amp; key
        </SpecularButton>
        <HoldButton size="sm" variant="destructive" disabled={disabled || !status?.grids}
          hint={DJAY_REMOVE_HINT} armedText="Πάτησε ξανά για αφαίρεση όλων των beatgrid djay" onConfirm={() => void remove()}>
          Αφαίρεση beatgrid djay
        </HoldButton>
      </div>
      {running && djayJob && (
        <p className="mb-3 text-xs tabular-nums text-cm-muted">
          <StatusMark size={12} status="running" progress={jobShare(djayJob)} srText="" className="mr-1.5 -mt-px" />
          {djayJob.processed}{djayJob.total ? ` / ${djayJob.total}` : ""}{djayJob.message ? ` · ${djayJob.message}` : ""}
        </p>
      )}
      {(error || jobError) && <p className="mb-3 text-xs text-cm-rose">{error || jobError}</p>}
      {report ? (
        <>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
            {COUNTS.map(([key, label]) => (
              <div key={key} className="flex items-baseline justify-between gap-2">
                <span className="whitespace-nowrap text-cm-muted">{label}</span>
                <CountCell value={report[key as keyof typeof report] as number} />
              </div>
            ))}
          </div>
          <p className="mt-2 text-[10px] text-cm-faint">
            {status?.report_at ? new Date(status.report_at).toLocaleString("el-GR") : ""} · αποθηκευμένα beatgrid: {status?.grids ?? 0}
          </p>
          {samples.length > 0 && (
            <div className="mt-2">
              <button type="button" className="text-xs text-cm-cyan" aria-expanded={showSamples} onClick={() => setShowSamples(v => !v)}>
                {showSamples ? "Απόκρυψη δειγμάτων" : "Δείγματα"}
              </button>
              {showSamples && samples.map(([kind, rows]) => (
                <div key={kind} className="mt-2">
                  <div className="text-[10px] text-cm-faint">{SAMPLE_TITLES[kind] ?? kind}</div>
                  {rows.map(row => (
                    <div key={row.uuid} className="truncate text-xs text-cm-muted" title={row.reason ? REASONS[row.reason] ?? row.reason : undefined}>
                      {row.file_name}{row.reason ? ` · ${REASONS[row.reason] ?? row.reason}` : ""}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <p className="text-xs text-cm-faint">Δεν υπάρχει ακόμη αναφορά import.</p>
      )}
    </div>
  );
}
