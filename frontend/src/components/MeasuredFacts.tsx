import { cn } from "../lib/cn";
import { breakLines, readinessLines, type BreakFact, type FactLine, type MixReadiness } from "../lib/measuredFacts";
import { useMeasuredFacts } from "../lib/useMeasuredFacts";
import type { Track } from "../lib/types";
import { Tip } from "./ui/tooltip";

const CHIP = "inline-flex max-w-full min-w-0 items-baseline gap-1 rounded-md border px-2 py-0.5 text-xs";
const TONE: Record<FactLine["tone"], string> = {
  ok: "border-cm-contrast/10 bg-cm-contrast/5 text-cm-text",
  missing: "border-cm-amber/30 bg-cm-amber/10 text-cm-amber",
  unknown: "border-cm-contrast/10 bg-cm-contrast/5 text-cm-faint",
};

/** One fact as chips, one per line. `caption` names the fact where a line's own words do not («≈ 32 bars», «άγνωστο»). */
function Chips({ fact, lines, caption }: { fact: string; lines: FactLine[] | null; caption: (line: FactLine) => string | null }) {
  // Loading: nothing is drawn (a local read lands in a frame or two; nothing flashes), but the wait is announced.
  if (!lines) return <span data-fact={fact} aria-busy="true" className="sr-only" />;
  return (
    <>
      {lines.map(line => {
        const name = caption(line);
        return (
          <Tip key={line.text} text={line.hint}>
            <span data-fact={fact} data-tone={line.tone} className={cn(CHIP, TONE[line.tone])}>
              {name && <span className="text-cm-faint">{name}</span>}
              <span className={cn(line.mono && "font-mono tabular-nums")}>{line.text}</span>
            </span>
          </Tip>
        );
      })}
    </>
  );
}

/**
 * The track card's measured facts as chips, under its key and BPM pills (the owner, 2026-12-05; rows of a «Μετρημένα»
 * list before): the loudness when measured, «Mix» (ready, or one amber chip per thing missing) and the longest break.
 * A fact that cannot be measured says «άγνωστο», never a pass.
 */
export function MeasuredFactChipsView({ readiness, longest, lufs }: { readiness: MixReadiness; longest: BreakFact; lufs?: number | null }) {
  return (
    <div data-measured-facts className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
      {lufs != null && (
        <Tip text="Η μετρημένη ένταση του κομματιού (integrated LUFS)">
          <span data-fact="lufs" className={cn(CHIP, TONE.ok)}>
            <span className="font-mono tabular-nums">{lufs.toFixed(1)}</span>
            <span className="text-cm-faint">LUFS</span>
          </span>
        </Tip>
      )}
      <Chips fact="mix" lines={readinessLines(readiness)} caption={line => (line.tone === "unknown" ? "Mix" : null)} />
      <Chips fact="break" lines={breakLines(longest)} caption={() => "Break"} />
    </div>
  );
}

export function MeasuredFactChips({ track }: { track: Track }) {
  return <MeasuredFactChipsView {...useMeasuredFacts(track)} lufs={track.loudness_lufs} />;
}
