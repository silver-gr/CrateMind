import { useId, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, ZoomReset } from "../../lib/icons";
import { sliderToZoom, zoomText, zoomToSlider } from "../../lib/deckScroll";
import { CONTROL_COPY, EDITOR_COPY, MIX_COPY, type StretchChip } from "../../lib/transitions/copy";
import { barsLabel, VIEW_MAX_BARS, VIEW_MIN_BARS, zoomStep } from "../../lib/transitions/dualWaveform";
import { BARS_MAX, BARS_MIN } from "../../lib/transitions/types";
import { isMacPlatform } from "../../lib/settingsWindow";
import { Button } from "../ui/button";
import { TipWithKey } from "../ui/KeyboardHint";
import { SmartChip } from "../ui/SmartChip";
import { ScrubField, parseDecimal } from "../ui/ScrubField";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Slider } from "../ui/slider";
import { Switch } from "../ui/switch";
import { Tip } from "../ui/tooltip";

// The transition stage's controls: drawn over the lanes («Παράθυρο», «Είσοδος», the zoom) and in the strip under them
// (the warnings and «Διάρκεια»), plus «Ταίριασμα tempo» in the editor's left column. Every drag on the waveform has a
// single-pointer alternative here (WCAG 2.5.7): ±1 bar reaches every length 1..32, the nudges move by a bar or a beat.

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
  rate == null || !Number.isFinite(rate) ? "—" : `${(rate * 100).toFixed(1).replace(".", ",")} %`;

const press = "active:scale-[0.97] motion-reduce:active:scale-100";
/** A small cluster drawn over the lanes: the app's glass on the stage's dark screen. */
const CLUSTER = "flex items-center gap-0.5 rounded-lg bg-cm-bg/80 p-0.5 shadow-sm ring-1 ring-cm-border backdrop-blur-sm";
const LEGEND = "px-1 text-2xs font-medium text-cm-muted";

function Nudge({ label, onClick, disabled, children }: { label: string; onClick(): void; disabled?: boolean; children: ReactNode }) {
  return (
    <Button type="button" variant="outline" size="xs" aria-label={label} title={label} disabled={disabled} onClick={onClick}
      className={cn("gap-0.5 px-1.5 font-mono text-2xs tabular-nums", press)}>
      {children}
    </Button>
  );
}

const left = <ChevronLeft aria-hidden="true" className="size-3" />;
const right = <ChevronRight aria-hidden="true" className="size-3" />;

/** «Διάρκεια»: −1 bar, the length field (drag or type), +1 bar. It shows a stored length as it is. */
export function DurationPicker({ bars, onBars }: { bars: number; onBars(bars: number): void }) {
  const mac = isMacPlatform();
  const lengthTip = <>
    <span className="block">Σύρε ή γράψε bars</span>
    <TipWithKey shortcut="↑ / ↓">±1 bar</TipWithKey>
    <TipWithKey shortcut={mac ? "⇧↑ / ⇧↓" : "Shift+↑ / Shift+↓"}>±4 bars</TipWithKey>
  </>;
  return (
    <div role="group" aria-label={CONTROL_COPY.length} className="flex items-center gap-1">
      <span aria-hidden="true" className={cn(LEGEND, "@max-[720px]/stage:hidden")}>{CONTROL_COPY.length}</span>
      <Nudge label={CONTROL_COPY.barsLess} disabled={bars <= BARS_MIN} onClick={() => onBars(Math.max(BARS_MIN, bars - 1))}>−1 bar</Nudge>
      <ScrubField {...BARS_FIELD} tip={lengthTip} value={bars} onChange={onBars} aria-label={CONTROL_COPY.bars}
        suffix={bars === 1 ? "bar" : "bars"} size="xs" className="w-20" />
      <Nudge label={CONTROL_COPY.barsMore} disabled={bars >= BARS_MAX} onClick={() => onBars(Math.min(BARS_MAX, bars + 1))}>+1 bar</Nudge>
    </div>
  );
}

/** «Παράθυρο»: the window a bar or a beat back or forward. */
export function WindowNudges({ onNudge }: { onNudge(dir: Dir, unit: Unit): void }) {
  return (
    <div role="group" aria-label={CONTROL_COPY.window} className={CLUSTER}>
      <span aria-hidden="true" className={cn(LEGEND, "@max-[560px]/stage:hidden")}>{CONTROL_COPY.window}</span>
      <Nudge label={CONTROL_COPY.windowBarBack} onClick={() => onNudge(-1, "bar")}>{left}bar</Nudge>
      <Nudge label={CONTROL_COPY.windowBeatBack} onClick={() => onNudge(-1, "beat")}>{left}beat</Nudge>
      <Nudge label={CONTROL_COPY.windowBeatFwd} onClick={() => onNudge(1, "beat")}>beat{right}</Nudge>
      <Nudge label={CONTROL_COPY.windowBarFwd} onClick={() => onNudge(1, "bar")}>bar{right}</Nudge>
    </div>
  );
}

/** «Είσοδος»: the incoming track a bar or a beat earlier or later under the window. */
export function EntryNudges({ onNudge }: { onNudge(dir: Dir, unit: Unit): void }) {
  return (
    <div role="group" aria-label={CONTROL_COPY.incoming} className={CLUSTER}>
      <span aria-hidden="true" className={cn(LEGEND, "@max-[560px]/stage:hidden")}>{CONTROL_COPY.incoming}</span>
      <Nudge label={CONTROL_COPY.inBarBack} onClick={() => onNudge(-1, "bar")}>{left}bar</Nudge>
      <Nudge label={CONTROL_COPY.inBeatBack} onClick={() => onNudge(-1, "beat")}>{left}beat</Nudge>
      <Nudge label={CONTROL_COPY.inBeatFwd} onClick={() => onNudge(1, "beat")}>beat{right}</Nudge>
      <Nudge label={CONTROL_COPY.inBarFwd} onClick={() => onNudge(1, "bar")}>bar{right}</Nudge>
    </div>
  );
}

/** A per-track choice, still editable when this pair has its own saved window and ignores it. */
export function IntroLead({ bars, onChange, ownWindow = false }: {
  bars: 16 | 32 | null; onChange(bars: 16 | 32 | null): void; ownWindow?: boolean;
}) {
  const tip = `${ownWindow ? "Δεν ισχύει σε αυτή τη μετάβαση: έχει δικό της παράθυρο. " : ""}Το track που μπαίνει παίζει 16 ή 32 bars από την εισαγωγή του πριν το πρώτο μπάσο. Η «Διάρκεια» γίνεται όσο η εισαγωγή. Ισχύει σε κάθε μετάβαση προς αυτό το track που δεν έχει δικό της παράθυρο.`;
  return (
    <div className={cn("flex min-w-0 items-center gap-1", ownWindow && "opacity-50")}>
      <span aria-hidden="true" className={cn(LEGEND, "@max-[900px]/stage:hidden")}>Εισαγωγή</span>
      <Select value={bars == null ? "0" : String(bars)} onValueChange={value => onChange(value === "16" ? 16 : value === "32" ? 32 : null)}>
        <Tip text={tip}>
          <SelectTrigger size="sm" aria-label="Εισαγωγή πριν το μπάσο για αυτό το track (bars)" className="min-w-0 shrink-0 gap-1 px-2 font-mono text-2xs tabular-nums">
            <SelectValue>{bars ?? "—"}</SelectValue>
          </SelectTrigger>
        </Tip>
        <SelectContent>
          <SelectItem value="0">Χωρίς</SelectItem>
          <SelectItem value="16">16 bars</SelectItem>
          <SelectItem value="32">32 bars</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

/** «Ταίριασμα tempo» and the incoming deck's rate (cyan while on). */
export function TempoMatch({ on, onChange, rateText, disabled }: { on: boolean; onChange(on: boolean): void; rateText: string; disabled?: boolean }) {
  const switchId = useId();
  return (
    <div className={cn("flex min-h-5 items-center gap-2", disabled && "opacity-50")}>
      <Switch id={switchId} checked={on} onCheckedChange={onChange} disabled={disabled} />
      <label htmlFor={switchId} className={cn("text-xs font-medium text-cm-text", !disabled && "cursor-pointer")}>{MIX_COPY.tempoMatch}</label>
      <Tip text={CONTROL_COPY.rate}>
        <span className={cn("ml-auto font-mono text-xs tabular-nums", on ? "text-cm-cyan" : "text-cm-faint")}>{rateText}</span>
      </Tip>
    </div>
  );
}

/** The pair's warnings in the strip's start: «Χωρίς μίξη», the stretch chip, the checker's flags. One line: a chip that
 *  does not fit is cut, the strip never grows. */
export function TransitionWarnings({ unmixable, stretch, flags }: { unmixable?: boolean; stretch?: StretchChip | null; flags?: StretchChip[] }) {
  const chips: StretchChip[] = [
    ...(unmixable ? [{ tone: "rose" as const, label: EDITOR_COPY.unmixableChip, title: EDITOR_COPY.unmixable }] : []),
    ...(stretch ? [stretch] : []),
    ...(flags ?? []),
  ];
  return (
    <>
      {chips.map(c => (
        <SmartChip key={c.label} tone={c.tone} title={c.title} className="min-w-0 shrink px-2 py-0.5">
          <span className="truncate">{c.label}</span>
        </SmartChip>
      ))}
    </>
  );
}

/** The view's zoom: out, the decks' log slider (32 → 2 bars, right is closer), in, and back to the opening view. */
export function ZoomControls({ bars, onZoom, onReset, canReset }: { bars: number; onZoom(bars: number): void; onReset(): void; canReset: boolean }) {
  return (
    <div role="group" aria-label={CONTROL_COPY.zoom} className={CLUSTER}>
      <Tip text={`${CONTROL_COPY.zoomOut} · ${CONTROL_COPY.zoomWheel}`}>
        <Button type="button" size="icon-xs" variant="ghost" aria-label={CONTROL_COPY.zoomOut} disabled={bars >= VIEW_MAX_BARS}
          onClick={() => onZoom(zoomStep(bars, 1))} className={press}>
          <ZoomOut aria-hidden="true" />
        </Button>
      </Tip>
      <Slider min={0} max={1} step={0.005} value={[zoomToSlider(bars)]} onValueChange={([s]) => onZoom(sliderToZoom(s))}
        aria-label={CONTROL_COPY.zoom} aria-valuetext={zoomText(bars)} className="mx-1 w-24 @max-[640px]/stage:hidden" />
      <Tip text={`${CONTROL_COPY.zoomIn} · ${CONTROL_COPY.zoomWheel}`}>
        <Button type="button" size="icon-xs" variant="ghost" aria-label={CONTROL_COPY.zoomIn} disabled={bars <= VIEW_MIN_BARS}
          onClick={() => onZoom(zoomStep(bars, -1))} className={press}>
          <ZoomIn aria-hidden="true" />
        </Button>
      </Tip>
      <Tip text={CONTROL_COPY.zoomReset}>
        <Button type="button" size="icon-xs" variant="ghost" aria-label={CONTROL_COPY.zoomReset} disabled={!canReset}
          onClick={onReset} className={press}>
          <ZoomReset aria-hidden="true" />
        </Button>
      </Tip>
    </div>
  );
}
