import { useCallback, useEffect, useState } from "react";
import { StatusMark } from "./ui/StatusMark";
import { jobShare } from "../lib/jobMark";
import { toast } from "sonner";
import { api } from "../lib/api";
import type { DjayImportStatus, Job } from "../lib/types";
import { clearBeatGridCache } from "../lib/beatGrid";
import { ANALYSIS_FINISHED } from "../lib/bpmUpdates";
import { HoldButton } from "@/components/ui/HoldButton";
import { Download, Loader2 } from "../lib/icons";
import { COUNT_NUMBER, CountCell } from "./ui/CountText";
import SpecularButton from "./ui/SpecularButton";
import { SettingsCard } from "./settings/SettingRow";
import { SettingsFold } from "./settings/SettingsTile";

const COUNTS: [string, string][] = [
  ["matched", "Ταίριαξαν"],
  ["key_only", "Μόνο key και BPM"],
  ["ambiguous", "Αμφίσημα"],
  ["unmatched", "Χωρίς αντιστοίχιση"],
  ["edited", "Επεξεργασμένα"],
  ["non_straight", "Μη σταθερό tempo"],
  ["unknown_version", "Άγνωστη έκδοση"],
  ["denied", "Άρνηση πρόσβασης"],
];

/** Greek headings for the report's sample lists (the report keys are internal). */
const SAMPLE_TITLES: Record<string, string> = Object.fromEntries([...COUNTS, ["transient", "Προσωρινά μη διαθέσιμα"],
  ["superseded", "Παλιές εγγραφές του djay για κομμάτια που ταίριαξαν"]]);

/** Greek text for the importer's skip reasons; unknown reasons are shown as they come. */
const REASONS: Record<string, string> = {
  residual: "τα beats αποκλίνουν από σταθερό grid",
  dynamic: "μεταβλητό tempo στο djay",
  missing: "το beatgrid του υπάρχει μόνο στο djay 6",
  tempo: "το djay άλλαξε από τότε το BPM του",
  kept: "έμεινε το beatgrid από παλιότερη εισαγωγή",
  not_analyzed: "δεν το έχει αναλύσει ακόμη το djay",
  unreadable: "το αρχείο ανάλυσης δεν διαβάζεται",
  denied: "άρνηση πρόσβασης",
  no_beat_info: "χωρίς δεδομένα beat",
  version: "άγνωστη έκδοση ανάλυσης",
  time_signature: "μη υποστηριζόμενο μέτρο",
  beats: "μη έγκυρα beats",
};

/** What «Αφαίρεση στοιχείων djay» says on hover and after a quick tap. */
export const DJAY_REMOVE_HINT = "Κράτα πατημένο για αφαίρεση όλων των beatgrid και key του djay";

export const DJAY_TITLE = "Εισαγωγή από djay Pro";

/** «Εισαγωγή από djay Pro»: read-only import of djay's keys (tracks.key_djay), tempos and beatgrids; job state comes
 *  from the Settings poller. A card with what it does and the last import; a press opens the rest. */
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
      window.dispatchEvent(new Event(ANALYSIS_FINISHED));
      toast.success(removed === 1 ? "Αφαιρέθηκαν τα στοιχεία του djay από 1 κομμάτι" : `Αφαιρέθηκαν τα στοιχεία του djay από ${removed.toLocaleString("el-GR")} κομμάτια`);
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
    <SettingsFold id="djay" icon={Download} title={DJAY_TITLE}
      text="Παίρνει το key, το BPM και το beatgrid όσων κομματιών έχει αναλύσει το djay. Χρησιμεύουν όπου το CrateMind δεν είναι σίγουρο για τα δικά του."
      state={running ? "Η εισαγωγή τρέχει…" : report
        ? <span><b className={COUNT_NUMBER}>{(status?.keys ?? 0).toLocaleString("el-GR")}</b> keys, <b className={COUNT_NUMBER}>{(status?.grids ?? 0).toLocaleString("el-GR")}</b> beatgrids{status?.report_at ? ` · τελευταία εισαγωγή ${new Date(status.report_at).toLocaleDateString("el-GR")}` : ""}</span>
        : status && (macOnly ? "Μόνο σε Mac προς το παρόν." : "Δεν έχει γίνει ακόμη εισαγωγή.")}>
    <SettingsCard title={DJAY_TITLE}>
    <div className="px-4">
      <p className="mb-3 text-xs text-cm-muted">
        {macOnly
          ? "Η εισαγωγή από το djay γίνεται προς το παρόν μόνο σε Mac: εκεί ξέρει το CrateMind πού κρατά το djay τα αρχεία του."
          : "Κλείσε το djay για πλήρως συνεπές import. Το CrateMind μόνο διαβάζει τα αρχεία του djay και δεν γράφει ποτέ σε αυτά. Το djay 6 κρυπτογραφεί τα beatgrid του: από αυτό έρχονται το key και το BPM, και beatgrid μόνο για όσα είχε αναλύσει και το djay 5."}
      </p>
      {status && !macOnly && (
        <div className="mb-3 space-y-0.5 font-mono text-2xs text-cm-faint">
          <div className="break-all">{status.sources.library}</div>
          <div className="break-all">{status.sources.metadata}</div>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2 border-y border-cm-border py-3">
        <SpecularButton size="sm" className="w-[184px]" disabled={disabled || macOnly} onClick={run}>
          {running ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download aria-hidden="true" className="h-3 w-3" />}Εισαγωγή beatgrid &amp; key
        </SpecularButton>
        <HoldButton size="sm" variant="destructive" className="w-[180px]" disabled={disabled || !(status?.grids || status?.keys)}
          hint={DJAY_REMOVE_HINT} armedText="Πάτησε ξανά για αφαίρεση όλων των beatgrid και key του djay" onConfirm={() => void remove()}>
          Αφαίρεση στοιχείων djay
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
                <CountCell value={(report[key as keyof typeof report] as number | undefined) ?? 0} />
              </div>
            ))}
          </div>
          <p className="mt-2 text-2xs text-cm-faint">
            {status?.report_at ? new Date(status.report_at).toLocaleString("el-GR") : ""} · αποθηκευμένα: {(status?.keys ?? 0).toLocaleString("el-GR")} keys, {(status?.grids ?? 0).toLocaleString("el-GR")} beatgrid
          </p>
          {samples.length > 0 && (
            <div className="mt-2">
              <button type="button" className="text-xs text-cm-cyan" aria-expanded={showSamples} onClick={() => setShowSamples(v => !v)}>
                {showSamples ? "Απόκρυψη δειγμάτων" : "Δείγματα"}
              </button>
              {showSamples && samples.map(([kind, rows]) => (
                <div key={kind} className="mt-2">
                  <div className="text-2xs text-cm-faint">{SAMPLE_TITLES[kind] ?? kind}</div>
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
    </SettingsCard>
    </SettingsFold>
  );
}
