import { cn } from "../lib/cn";
import { breakLines, readinessLines, type BreakFact, type FactLine, type MixReadiness } from "../lib/measuredFacts";
import { Check, FileAudio } from "../lib/icons";
import { useMeasuredFacts } from "../lib/useMeasuredFacts";
import type { Track } from "../lib/types";
import { Tip } from "./ui/tooltip";
import { QUALITY_LABEL, qualityTitle, qualityVerdict } from "../lib/fileQuality";

const CHIP = "inline-flex max-w-full min-w-0 items-baseline gap-1 rounded-md border px-2 py-0.5 text-xs";
const TONE: Record<FactLine["tone"], string> = {
  ok: "border-cm-contrast/10 bg-cm-contrast/5 text-cm-text",
  missing: "border-cm-amber/30 bg-cm-amber/10 text-cm-amber",
  unknown: "border-cm-contrast/10 bg-cm-contrast/5 text-cm-faint",
};
/** A file that is not what it claims, or is damaged: rose, beside the amber of «Mix». */
const QUALITY_BAD = "border-cm-rose/30 bg-cm-rose/10 text-cm-rose";
/** «Έτοιμο για mix» (the owner, 2026-12-10: a green check and a success look); chartreuse is the app's green, darker in light. */
const GOOD = "items-center border-cm-chartreuse/30 bg-cm-chartreuse/10 text-cm-chartreuse";
/** An icon inside a chip: the chip's own colour, centred on the text (the shared CHIP aligns on the baseline). */
const CHIP_ICON = "size-3.5 shrink-0";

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
            <span data-fact={fact} data-tone={line.tone} data-good={line.good || undefined} className={cn(CHIP, line.good ? GOOD : TONE[line.tone])}>
              {line.good && <Check aria-hidden="true" className={CHIP_ICON} />}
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
 * A fact that cannot be measured says «άγνωστο», never a pass. The file's quality shows only when it is not «OK»
 * (lib/fileQuality.ts), its numbers in the tooltip.
 */
export function MeasuredFactChipsView({ readiness, longest, lufs, file }: {
  readiness: MixReadiness; longest: BreakFact; lufs?: number | null; file?: Track;
}) {
  const verdict = file ? qualityVerdict(file) : null;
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
      {file && verdict && verdict !== "ok" && (
        <Tip text={qualityTitle(file)}>
          <span data-fact="quality" data-quality={verdict} data-tone={verdict === "unknown" ? "unknown" : "missing"}
            className={cn(CHIP, "items-center", verdict === "unknown" ? TONE.unknown : verdict === "transcode" || verdict === "damaged" ? QUALITY_BAD : TONE.missing)}>
            <FileAudio aria-hidden="true" className={CHIP_ICON} />
            {/* A file icon, then the caption in the chip's own colour (the owner, 2026-12-10: a grey caption inside a coloured
                chip looked off; keep the word, make it match). «άγνωστο» keeps the faint caption, as «Mix άγνωστο». */}
            {verdict === "unknown"
              ? <><span className="text-cm-faint">Αρχείο</span><span>άγνωστο</span></>
              : <><span className="opacity-70">Αρχείο</span><span>{QUALITY_LABEL[verdict]}</span></>}
          </span>
        </Tip>
      )}
    </div>
  );
}

export function MeasuredFactChips({ track }: { track: Track }) {
  return <MeasuredFactChipsView {...useMeasuredFacts(track)} lufs={track.loudness_lufs} file={track} />;
}
