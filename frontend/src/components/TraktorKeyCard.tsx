import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { ANALYSIS_FINISHED } from "../lib/bpmUpdates";
import { Download, KeyRound, Loader2 } from "../lib/icons";
import type { TraktorImportReport, TraktorImportStatus } from "../lib/types";
import { COUNT_NUMBER, CountCell } from "./ui/CountText";
import SpecularButton from "./ui/SpecularButton";
import { SettingsCard } from "./settings/SettingRow";
import { SettingsFold } from "./settings/SettingsTile";

/** The toast's Greek counts of one import: each number bold and coloured, amber on what Traktor could not give. */
export function TraktorImportSummary({ report }: { report: TraktorImportReport }) {
  const parts: [string, number, boolean][] = [
    ["ταίριαξαν", report.matched, false],
    ["νέα", report.added, false],
    ["αλλαγμένα", report.updated, false],
    ["ίδια", report.unchanged, false],
    ...(report.without_key ? [["χωρίς key στο Traktor", report.without_key, true] as [string, number, boolean]] : []),
    ["δεν είναι στη συλλογή του Traktor", report.no_entry, true],
  ];
  return (
    <span>
      Key από Traktor:{" "}
      {parts.map(([label, count, gap], i) => (
        <span key={label}>
          {i > 0 && " · "}{label}{" "}
          <b className={gap && count > 0 ? "font-bold tabular-nums text-cm-amber" : COUNT_NUMBER}>{count.toLocaleString("el-GR")}</b>
        </span>
      ))}
    </span>
  );
}

/** The card's rows for the last import, in the toast's order and words. */
const COUNTS: [keyof TraktorImportReport, string][] = [
  ["matched", "Ταίριαξαν"],
  ["added", "Νέα key"],
  ["updated", "Αλλαγμένα"],
  ["unchanged", "Ίδια"],
  ["without_key", "Χωρίς key στο Traktor"],
  ["no_entry", "Δεν είναι στη συλλογή του Traktor"],
];

export const TRAKTOR_TITLE = "Εισαγωγή από Traktor";

/** «Εισαγωγή από Traktor»: reads Traktor's keys from a private copy of its collection (tracks.key_traktor). A card with what
 *  it does and the last import; a press opens the rest. */
export function TraktorKeyCard({ busy }: { busy: boolean }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<TraktorImportStatus | null>(null);

  // A failed read shows nothing: the card still imports.
  const refresh = useCallback(() => api.getTraktorImport().then(setStatus).catch(() => {}), []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function run() {
    setPending(true); setError(null);
    try {
      const report = await api.importTraktorKeys();
      toast.success(<TraktorImportSummary report={report} />);
      // The shown key may have moved: every view that keeps keys reads them again.
      if (report.added + report.updated > 0) window.dispatchEvent(new Event(ANALYSIS_FINISHED));
    } catch (e) { setError((e as Error).message); }
    finally { setPending(false); void refresh(); }
  }

  const report = status?.report ?? null;

  return (
    <SettingsFold id="traktor" icon={KeyRound} title={TRAKTOR_TITLE}
      text="Παίρνει το key όσων κομματιών έχει αναλύσει το Traktor. Βοηθά όπου οι αναλύσεις δεν συμφωνούν για το key."
      state={report
        ? <span><b className={COUNT_NUMBER}>{(status?.keys ?? 0).toLocaleString("el-GR")}</b> keys{status?.report_at ? ` · τελευταία εισαγωγή ${new Date(status.report_at).toLocaleDateString("el-GR")}` : ""}</span>
        : status && "Δεν έχει γίνει ακόμη εισαγωγή."}>
    <SettingsCard title={TRAKTOR_TITLE} description="Διαβάζει μόνο τη συλλογή του Traktor και δεν γράφει ποτέ σε αυτήν· φέρνει το key όσων κομματιών έχει ήδη αναλύσει το Traktor.">
    <div className="px-4">
      {report && <div className="mb-3 break-all font-mono text-2xs text-cm-faint">{report.collection}</div>}
      <div className={cn("mb-3 flex flex-wrap items-center justify-end gap-2 border-b border-cm-border pb-3", report && "border-t pt-3")}>
        <SpecularButton size="sm" className="w-[128px]" disabled={busy || pending} onClick={run}>
          {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download aria-hidden="true" className="h-3 w-3" />}Εισαγωγή key
        </SpecularButton>
      </div>
      {error && <p className="mb-3 text-xs text-cm-rose">{error}</p>}
      {report ? (
        <>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
            {COUNTS.map(([key, label]) => (
              <div key={key} className="flex items-baseline justify-between gap-2">
                <span className="whitespace-nowrap text-cm-muted">{label}</span>
                <CountCell value={report[key] as number} />
              </div>
            ))}
          </div>
          <p className="mt-2 text-2xs text-cm-faint">
            {status?.report_at ? new Date(status.report_at).toLocaleString("el-GR") : ""} · tracks με key από Traktor: {(status?.keys ?? 0).toLocaleString("el-GR")}
          </p>
        </>
      ) : status && (
        <p className="text-xs text-cm-faint">Δεν έχει γίνει ακόμη εισαγωγή από Traktor.</p>
      )}
    </div>
    </SettingsCard>
    </SettingsFold>
  );
}
