/** What each part of an analysis did, as a table: a part of the window of results (components/AnalysisDialog.tsx), after
 *  an analysis and after a scan (components/ScanOutcome.tsx). */
import { resultRows, timeText, type AnalysisResult, type PartWaiting } from "../lib/analysisParts";
import { cn } from "../lib/cn";
import { TriangleAlert } from "../lib/icons";
import type { ScanResult } from "../lib/scanResult";
import { COUNT_NUMBER } from "./ui/CountText";

const fmt = (value: number) => value.toLocaleString("el-GR");
const NUMBER = "text-right font-mono tabular-nums whitespace-nowrap";
/** How many folders without their files get a line of their own, as in the job's message (`worker._away_note`). */
const AWAY_SHOWN = 3;

/** After: what each part did, and what waits now (`waiting`, null until it is read). */
export function AnalysisOutcome({ result, waiting }: { result: AnalysisResult | ScanResult; waiting: readonly PartWaiting[] | null }) {
  const rows = resultRows(result, waiting);
  const failed = rows.some(row => row.failed > 0);
  const left = rows.some(row => (row.waiting ?? 0) > 0);
  const head = "px-3 py-2 text-right font-medium";
  // The three folders with the most tracks, then the rest in one line: a run after files were moved can name dozens.
  const away = Object.entries(result.unreachable).sort((a, b) => b[1] - a[1]);
  const more = away.slice(AWAY_SHOWN), moreTracks = more.reduce((sum, [, tracks]) => sum + tracks, 0);
  return (
    <div className="grid gap-3">
      <div className="overflow-clip rounded-lg border border-cm-border">
        <table className="w-full table-fixed text-sm">
          <thead className="border-b border-cm-border text-xs text-cm-muted">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">Μέρος</th>
              <th scope="col" className={cn(head, "w-24")}>Έγιναν</th>
              {failed && <th scope="col" className={cn(head, "w-24")}>Απέτυχαν</th>}
              {left && <th scope="col" className={cn(head, "w-28")}>Περιμένουν</th>}
              <th scope="col" className={cn(head, "w-24")}>Χρόνος</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-cm-border">
            {rows.map(row => (
              <tr key={row.part}>
                <th scope="row" className="px-3 py-2 text-left font-normal text-cm-text">
                  {row.name}
                  {row.part === "sound" && result.families > 0 && <span className="block text-xs text-cm-muted">{result.families === 1 ? "1 οικογένεια ήχου" : `${fmt(result.families)} οικογένειες ήχου`}</span>}
                </th>
                <Number value={row.done} tone={COUNT_NUMBER} />
                {failed && <Number value={row.done === null ? null : row.failed} tone="font-bold text-cm-amber" />}
                {left && <Number value={row.waiting} tone="text-cm-text" />}
                <td className="px-3 py-2 text-right text-xs whitespace-nowrap text-cm-muted">{row.seconds === null ? "–" : timeText(row.seconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {failed && <p className="text-xs text-cm-muted">Όσα απέτυχαν δεν διαβάστηκαν ως το τέλος: το αρχείο λείπει, είναι χαλασμένο ή ο δίσκος αποσυνδέθηκε.</p>}
      {away.slice(0, AWAY_SHOWN).map(([folder, tracks]) => (
        <p key={folder} className="flex items-start gap-2 text-xs text-cm-amber">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 break-words">Στον φάκελο {folder} δεν βρέθηκαν αρχεία: {tracks === 1 ? "1 κομμάτι έμεινε όπως ήταν" : `${fmt(tracks)} κομμάτια έμειναν όπως ήταν`}.</span>
        </p>
      ))}
      {more.length > 0 && <p className="text-xs text-cm-amber">{more.length === 1 ? "Και σε 1 ακόμη φάκελο" : `Και σε ${fmt(more.length)} ακόμη φακέλους`} δεν βρέθηκαν αρχεία: {moreTracks === 1 ? "1 κομμάτι έμεινε όπως ήταν" : `${fmt(moreTracks)} κομμάτια έμειναν όπως ήταν`}.</p>}
      {result.unresolved > 0 && <p className="text-xs text-cm-amber">{result.unresolved === 1 ? "1 κομμάτι δεν βρέθηκε στη διαδρομή του και έμεινε όπως ήταν." : `${fmt(result.unresolved)} κομμάτια δεν βρέθηκαν στη διαδρομή τους και έμειναν όπως ήταν.`}</p>}
    </div>
  );
}

function Number({ value, tone }: { value: number | null; tone: string }) {
  return <td className={cn("px-3 py-2", NUMBER, value ? tone : "text-cm-faint")}>{value === null ? "–" : fmt(value)}</td>;
}
