import { useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { ANALYSIS_FINISHED } from "../lib/bpmUpdates";
import { Loader2 } from "../lib/icons";
import type { TraktorImportReport } from "../lib/types";
import SpecularButton from "./ui/SpecularButton";

/** The toast's Greek counts of one import. */
export function traktorImportSummary(report: TraktorImportReport): string {
  const parts = [
    `ταίριαξαν ${report.matched}`,
    `νέα ${report.added}`,
    `αλλαγμένα ${report.updated}`,
    `ίδια ${report.unchanged}`,
    report.without_key ? `χωρίς key στο Traktor ${report.without_key}` : null,
    `δεν είναι στη συλλογή του Traktor ${report.no_entry}`,
  ];
  return `Key από Traktor: ${parts.filter(Boolean).join(" · ")}`;
}

/** «Εισαγωγή από Traktor · key»: reads Traktor's keys from a private copy of its collection (tracks.key_traktor). */
export function TraktorKeyCard({ busy }: { busy: boolean }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setPending(true); setError(null);
    try {
      const report = await api.importTraktorKeys();
      toast.success(traktorImportSummary(report));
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
