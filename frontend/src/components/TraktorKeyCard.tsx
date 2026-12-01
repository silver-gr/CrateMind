import { useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { ANALYSIS_FINISHED } from "../lib/bpmUpdates";
import { Loader2 } from "../lib/icons";
import type { TraktorImportReport } from "../lib/types";
import SpecularButton from "./ui/SpecularButton";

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
          <b className={`font-bold tabular-nums ${gap && count > 0 ? "text-cm-amber" : "text-cm-cyan"}`}>{count.toLocaleString("el-GR")}</b>
        </span>
      ))}
    </span>
  );
}

/** «Εισαγωγή από Traktor · key»: reads Traktor's keys from a private copy of its collection (tracks.key_traktor). */
export function TraktorKeyCard({ busy }: { busy: boolean }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setPending(true); setError(null);
    try {
      const report = await api.importTraktorKeys();
      toast.success(<TraktorImportSummary report={report} />);
      // The shown key may have moved: every view that keeps keys reads them again.
      if (report.added + report.updated > 0) window.dispatchEvent(new Event(ANALYSIS_FINISHED));
    } catch (e) { setError((e as Error).message); }
    finally { setPending(false); }
  }

  return (
    <div className="px-4 py-1.5">
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        <SpecularButton size="sm" disabled={busy || pending} onClick={run}>
          {pending && <Loader2 className="h-3 w-3 animate-spin" />}Εισαγωγή key
        </SpecularButton>
      </div>
      {error && <p className="mb-3 text-xs text-cm-rose">{error}</p>}
    </div>
  );
}
