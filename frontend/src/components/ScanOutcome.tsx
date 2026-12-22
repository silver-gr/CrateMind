/** What a scan found: six counts as tiles, what the analysis of its new tracks did, and what the DJ should know. The
 *  window is components/AnalysisDialog.tsx; the counts and the words are lib/scanResult.ts. */
import { cn } from "../lib/cn";
import { TriangleAlert } from "../lib/icons";
import { scanNotes, scanTiles, type ScanResult, type ScanTile } from "../lib/scanResult";
import { AnalysisOutcome } from "./AnalysisOutcome";

const TONE: Record<ScanTile["tone"], string> = { news: "text-cm-cyan", gap: "text-cm-amber", plain: "text-cm-text" };

export function ScanOutcome({ result }: { result: ScanResult }) {
  const notes = scanNotes(result);
  const analysed = result.parts.some(row => row.asked > 0) || result.fingerprints !== null;
  return (
    <div className="grid gap-4">
      {/* The first columns are rounded to the pixel and the last takes the rest: a third of an odd width is a fraction
          (whole-pixels.md). Every cell draws its right and lower hairline; the box clips the outermost ones. */}
      <div className="overflow-clip rounded-lg border border-cm-border">
        <dl aria-label="Τι βρήκε η σάρωση" className="-mr-px -mb-px grid grid-cols-[round(down,50%,1px)_minmax(0,1fr)] sm:grid-cols-[repeat(2,round(down,calc(100%/3),1px))_minmax(0,1fr)]">
          {scanTiles(result.scan).map(({ id, label, hint, value, tone }) => (
            <div key={id} data-scan-count={id} className="flex min-w-0 flex-col border-r border-b border-cm-border px-4 py-3">
              <dt className="order-2 mt-1 text-ui leading-5 font-medium text-cm-text">{label}</dt>
              <dd className={cn("order-1 font-mono text-2xl leading-8 font-semibold tabular-nums", value > 0 ? TONE[tone] : "text-cm-faint")}>{value.toLocaleString("el-GR")}</dd>
              <dd className="order-3 text-xs leading-4 text-cm-muted">{hint}</dd>
            </div>
          ))}
        </dl>
      </div>
      {analysed && (
        <section className="grid gap-2">
          <h3 className="micro-label text-cm-muted">Ανάλυση των νέων κομματιών</h3>
          <AnalysisOutcome result={result} waiting={null} />
        </section>
      )}
      {notes.map(note => (
        <p key={note} className="flex items-start gap-2 text-xs leading-5 text-cm-amber">
          <TriangleAlert aria-hidden className="mt-[3px] size-3.5 shrink-0" />
          <span className="min-w-0 break-words">{note}</span>
        </p>
      ))}
    </div>
  );
}
