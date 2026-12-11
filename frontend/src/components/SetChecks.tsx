import { riskLines, type RiskLine } from "../lib/setChecks";
import type { SetAnalysis, SetTrackRow } from "../lib/types";

const BOX = "mt-1.5 divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border";
const ROW = "flex w-full min-w-0 items-center gap-2 px-2.5 py-1.5 text-left text-xs text-cm-text hover:bg-cm-contrast/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cm-cyan";
const REASON_TONE: Record<RiskLine["reason"], string> = { avoid: "text-cm-rose", retired: "text-cm-muted", floor: "text-cm-amber" };

/**
 * The set's risk list («Ρίσκο»), from the set analysis: shown only when it has rows; a click goes to the track's row
 * in the timeline. The warnings between neighbours stand on the timeline's pair rows, not here. Display only.
 */
export default function SetChecks({ analysis, rows, onJump }: {
  analysis: SetAnalysis;
  rows: SetTrackRow[];
  onJump: (position: number) => void;
}) {
  const risks = riskLines(analysis, rows.map(row => row.position));
  if (!risks.length) return null;
  return (
    <div className="mt-3" data-set-checks>
      <div className="micro-caption text-cm-faint">Ρίσκο</div>
      <div className={BOX}>
        {risks.map(line => (
          <button key={line.position} type="button" className={ROW} onClick={() => onJump(line.position)}>
            <span className="min-w-0 flex-1 truncate" title={`${line.place}. ${line.label}`}>
              <span className="tabular-nums text-cm-faint">{line.place}.</span> {line.label}
            </span>
            <span className={`shrink-0 text-2xs ${REASON_TONE[line.reason]}`}>{line.text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
