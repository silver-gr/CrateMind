import { riskLines, warningLines, type RiskLine } from "../lib/setChecks";
import type { SetAnalysis, SetTrackRow } from "../lib/types";

const BOX = "mt-1.5 divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border";
const ROW = "flex w-full min-w-0 items-center gap-2 px-2.5 py-1.5 text-left text-xs text-cm-text hover:bg-cm-contrast/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cm-cyan";
const REASON_TONE: Record<RiskLine["reason"], string> = { avoid: "text-cm-rose", retired: "text-cm-muted", floor: "text-cm-amber" };

/**
 * The set's risk list («Ρίσκο») and the warnings between neighbours («Μεταβάσεις»), from the set analysis. Each block
 * shows only when it has rows; a click goes to the track's row in the timeline. Display only: nothing scores from it.
 */
export default function SetChecks({ analysis, rows, onJump }: {
  analysis: SetAnalysis;
  rows: SetTrackRow[];
  onJump: (position: number) => void;
}) {
  const positions = rows.map(row => row.position);
  const risks = riskLines(analysis, positions);
  const warnings = warningLines(analysis, positions);
  if (!risks.length && !warnings.length) return null;
  return (
    <div className="mt-3 space-y-3" data-set-checks>
      {risks.length > 0 && (
        <div>
          <div className="micro-caption text-cm-faint">Ρίσκο</div>
          <div className={BOX}>
            {risks.map(line => (
              <button key={line.position} type="button" className={ROW} onClick={() => onJump(line.position)}>
                <span className="min-w-0 flex-1 truncate" title={`${line.place}. ${line.label}`}>
                  <span className="tabular-nums text-cm-faint">{line.place}.</span> {line.label}
                </span>
                <span className={`shrink-0 text-[11px] ${REASON_TONE[line.reason]}`}>{line.text}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {warnings.length > 0 && (
        <div>
          <div className="micro-caption text-cm-faint">Μεταβάσεις</div>
          <div className={BOX}>
            {warnings.map((line, index) => (
              <button key={`${line.position}-${index}`} type="button" className={ROW} onClick={() => onJump(line.position)}>
                <span className="shrink-0 tabular-nums text-cm-faint">{line.from} → {line.to}</span>
                <span className="min-w-0 flex-1 truncate" title={line.text}>{line.text}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
