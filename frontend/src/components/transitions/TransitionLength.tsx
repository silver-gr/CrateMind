import { useId, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { ChevronLeft, ChevronRight } from "../../lib/icons";
import { CONTROL_COPY, MIX_COPY, type StretchChip } from "../../lib/transitions/copy";
import { barsLabel } from "../../lib/transitions/dualWaveform";
import { BARS_MAX, BARS_MIN } from "../../lib/transitions/types";
import { Button } from "../ui/button";
import { SmartChip } from "../ui/SmartChip";
import { ScrubField, parseDecimal } from "../ui/ScrubField";
import { Switch } from "../ui/switch";

type Dir = 1 | -1;
type Unit = "bar" | "beat";

/** A typed length is whole bars: «12» or «12 bars»; «7,6» is 8. Anything else is no length. */
export function parseBars(text: string): number | null {
  const n = parseDecimal(text.replace(/\s*bars?\s*$/i, ""));
  return n === null ? null : Math.round(n);
}

/** The length field: every whole length from 1 to 32 bars. The arrows move a bar, Shift (and PageUp/PageDown) four,
 *  a sideways drag a bar every 8 px, Home and End go to the ends; Option does nothing (no part bars). */
export const BARS_FIELD = {
  min: BARS_MIN,
  max: BARS_MAX,
  step: 1,
  coarse: 4,
  fine: null,
  pxPerStep: 8,
  format: (bars: number) => String(bars),
  parse: parseBars,
  valueText: barsLabel,
  hint: CONTROL_COPY.barsHint,
} as const;

/** The incoming deck's playback rate as Greek percent text: 0.9524 → «95,2 %». */
export const formatRate = (rate: number | null) =>
  rate == null || !Number.isFinite(rate) ? "—" : `${(rate * 100).toFixed(1).replace(".", ",")} %`;

const press = "active:scale-[0.97] motion-reduce:active:scale-100";

function Nudge({ label, onClick, disabled, children }: { label: string; onClick(): void; disabled?: boolean; children: ReactNode }) {
  return (
    <Button type="button" variant="outline" size="sm" aria-label={label} title={label} disabled={disabled} onClick={onClick}
      className={cn("h-8 min-w-0 flex-1 gap-0.5 px-2 font-mono text-[11px] tabular-nums", press)}>
      {children}
    </Button>
  );
}

const Section = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex flex-col gap-1.5">
    <span className="text-[11px] font-medium text-cm-muted">{label}</span>
    <div className="flex items-center gap-1.5">{children}</div>
  </div>
);

/**
 * Window length, window and incoming-offset nudges, tempo match. Every drag on the waveform has a single-pointer
 * alternative here (WCAG 2.5.7): ±1 bar reaches every length 1..32, the nudges move by a bar or a beat. The length
 * itself is a field to drag or type in (it replaced the 1/2/4/8/16/32 list on 2026-11-30); it shows a stored length
 * as it is.
 */
export function TransitionLength({ bars, onBars, onNudgeWindow, onNudgeIn, tempoMatch, onTempoMatch, rateText, stretch, flags }: {
  bars: number;
  onBars(bars: number): void;
  onNudgeWindow(dir: Dir, unit: Unit): void;
  onNudgeIn(dir: Dir, unit: Unit): void;
  tempoMatch: boolean;
  onTempoMatch(on: boolean): void;
  rateText: string;
  /** The stretch warning for this pair, shown beside the rate. */
  stretch?: StretchChip | null;
  /** The checker's chips for this window («Δύο μπάσα μαζί», …), in a row below. */
  flags?: StretchChip[];
}) {
  const switchId = useId();
  const left = <ChevronLeft aria-hidden="true" className="size-3" />;
  const right = <ChevronRight aria-hidden="true" className="size-3" />;
  return (
    <div className="flex flex-col gap-2.5">
      <Section label={CONTROL_COPY.length}>
        <Nudge label={CONTROL_COPY.barsLess} disabled={bars <= BARS_MIN} onClick={() => onBars(Math.max(BARS_MIN, bars - 1))}>−1 bar</Nudge>
        <ScrubField {...BARS_FIELD} value={bars} onChange={onBars} aria-label={CONTROL_COPY.bars}
          suffix={bars === 1 ? "bar" : "bars"} className="w-auto min-w-0 flex-[1.4] text-xs" />
        <Nudge label={CONTROL_COPY.barsMore} disabled={bars >= BARS_MAX} onClick={() => onBars(Math.min(BARS_MAX, bars + 1))}>+1 bar</Nudge>
      </Section>
      <Section label={CONTROL_COPY.window}>
        <Nudge label={CONTROL_COPY.windowBarBack} onClick={() => onNudgeWindow(-1, "bar")}>{left}bar</Nudge>
        <Nudge label={CONTROL_COPY.windowBeatBack} onClick={() => onNudgeWindow(-1, "beat")}>{left}beat</Nudge>
        <Nudge label={CONTROL_COPY.windowBeatFwd} onClick={() => onNudgeWindow(1, "beat")}>beat{right}</Nudge>
        <Nudge label={CONTROL_COPY.windowBarFwd} onClick={() => onNudgeWindow(1, "bar")}>bar{right}</Nudge>
      </Section>
      <Section label={CONTROL_COPY.incoming}>
        <Nudge label={CONTROL_COPY.inBeatBack} onClick={() => onNudgeIn(-1, "beat")}>{left}beat</Nudge>
        <Nudge label={CONTROL_COPY.inBeatFwd} onClick={() => onNudgeIn(1, "beat")}>beat{right}</Nudge>
      </Section>
      <div className="flex items-center gap-2 pt-0.5">
        <Switch id={switchId} checked={tempoMatch} onCheckedChange={onTempoMatch} />
        <label htmlFor={switchId} className="cursor-pointer text-xs font-medium text-cm-text">{MIX_COPY.tempoMatch}</label>
        {stretch && <SmartChip tone={stretch.tone} title={stretch.title} className="ml-auto px-2 py-0.5">{stretch.label}</SmartChip>}
        <span title={CONTROL_COPY.rate} className={cn(!stretch && "ml-auto", "font-mono text-xs tabular-nums", tempoMatch ? "text-cm-cyan" : "text-cm-faint")}>{rateText}</span>
      </div>
      {!!flags?.length && (
        <div className="flex flex-wrap items-center gap-1.5">
          {flags.map(f => <SmartChip key={f.label} tone={f.tone} title={f.title} className="px-2 py-0.5">{f.label}</SmartChip>)}
        </div>
      )}
    </div>
  );
}
