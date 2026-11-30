import { cn } from "../lib/cn";
import { BREAK_LABEL, MIX_LABEL, breakLines, readinessLines, type BreakFact, type FactLine, type MixReadiness } from "../lib/measuredFacts";
import { useMeasuredFacts } from "../lib/useMeasuredFacts";
import type { Track } from "../lib/types";
import { Tip } from "./ui/tooltip";

const TONE: Record<FactLine["tone"], string> = { ok: "text-cm-text", missing: "text-cm-amber", unknown: "text-cm-faint" };

function Row({ label, lines }: { label: string; lines: FactLine[] | null }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="micro-caption text-cm-faint">{label}</dt>
      {/* Loading: the cell stays empty (a local read lands in a frame or two; nothing flashes). */}
      <dd aria-busy={lines ? undefined : true} className="flex min-w-0 flex-col items-end gap-0.5 text-right">
        {lines?.map(line => (
          <Tip key={line.text} text={line.hint} side="left">
            <span className={cn(TONE[line.tone], line.mono && "font-mono tabular-nums")}>{line.text}</span>
          </Tip>
        ))}
      </dd>
    </div>
  );
}

/** The two measured rows of the inspector's «Μετρημένα» list: «Mix» (ready, or each thing missing) and «Μεγαλύτερο break». */
export function MeasuredFactRowsView({ readiness, longest }: { readiness: MixReadiness; longest: BreakFact }) {
  return (
    <>
      <Row label={MIX_LABEL} lines={readinessLines(readiness)} />
      <Row label={BREAK_LABEL} lines={breakLines(longest)} />
    </>
  );
}

export function MeasuredFactRows({ track }: { track: Track }) {
  return <MeasuredFactRowsView {...useMeasuredFacts(track)} />;
}
