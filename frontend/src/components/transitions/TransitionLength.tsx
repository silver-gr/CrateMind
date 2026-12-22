import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, TriangleAlert, ZoomIn, ZoomOut, ZoomReset } from "../../lib/icons";
import { CONTROL_COPY, EDITOR_COPY, MIX_COPY, type StretchChip } from "../../lib/transitions/copy";
import { barsLabel, sliderToViewZoom, viewZoomText, viewZoomToSlider, VIEW_MIN_BARS, zoomStep } from "../../lib/transitions/dualWaveform";
import { WARNING_OVERFLOW_WIDTH } from "../../lib/transitions/railLayout";
import { BARS_MAX, BARS_MIN } from "../../lib/transitions/types";
import { isMacPlatform } from "../../lib/settingsWindow";
import { Button } from "../ui/button";
import { TipWithKey } from "../ui/KeyboardHint";
import { ScrubField, parseDecimal } from "../ui/ScrubField";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Slider } from "../ui/slider";
import { Switch } from "../ui/switch";
import { Tip } from "../ui/tooltip";

// Every drag on the waveform has a single-pointer alternative here (WCAG 2.5.7):
// ±1 bar reaches every length 1..64, the nudges move by a bar or a beat.

type Dir = 1 | -1;
type Unit = "bar" | "beat";

/** A typed length is whole bars: «12» or «12 bars»; «7,6» is 8. Anything else is no length. */
export function parseBars(text: string): number | null {
  const n = parseDecimal(text.replace(/\s*bars?\s*$/i, ""));
  return n === null ? null : Math.round(n);
}

/** The length field: every whole length from 1 to 64 bars. The arrows move a bar, Shift (and PageUp/PageDown) four,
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
const CLUSTER = "flex h-[30px] w-max items-center rounded-[8px] border border-cm-border-hi bg-cm-panel-2/94";
const NUDGE_GROUP = "gap-px pl-2.5 pr-0.5";
const LEGEND = "text-2xs text-cm-faint";

function Hairline() {
  return <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-cm-border" />;
}

function Nudge({ label, onClick, disabled, variant = "ghost", children }: {
  label: string; onClick(): void; disabled?: boolean; variant?: "ghost" | "outline"; children: ReactNode;
}) {
  return (
    <Button type="button" variant={variant} size="xs" aria-label={label} title={label} disabled={disabled} onClick={onClick}
      className={cn("font-mono tabular-nums", press)}>
      {children}
    </Button>
  );
}

const left = <ChevronLeft aria-hidden="true" className="size-3.5" />;
const right = <ChevronRight aria-hidden="true" className="size-3.5" />;
const barLeft = <ChevronsLeft aria-hidden="true" className="size-3.5" />;
const barRight = <ChevronsRight aria-hidden="true" className="size-3.5" />;

/** «Διάρκεια»: −1 bar, the length field (drag or type), +1 bar. It shows a stored length as it is. */
export function DurationPicker({ bars, onBars }: { bars: number; onBars(bars: number): void }) {
  const mac = isMacPlatform();
  const lengthTip = <>
    <span className="block">Σύρε ή γράψε bars</span>
    <TipWithKey shortcut="↑ / ↓">±1 bar</TipWithKey>
    <TipWithKey shortcut={mac ? "⇧↑ / ⇧↓" : "Shift+↑ / Shift+↓"}>±4 bars</TipWithKey>
  </>;
  return (
    <div role="group" aria-label={CONTROL_COPY.length} className="flex h-[30px] w-max items-center gap-1 rounded-[8px] bg-cm-bg-2 pl-0.5 pr-2 whitespace-nowrap">
      <Nudge variant="outline" label={CONTROL_COPY.barsLess} disabled={bars <= BARS_MIN} onClick={() => onBars(Math.max(BARS_MIN, bars - 1))}>−1 bar</Nudge>
      <ScrubField {...BARS_FIELD} tip={lengthTip} value={bars} onChange={onBars} aria-label={CONTROL_COPY.bars}
        suffix={bars === 1 ? "bar" : "bars"} size="sm" className="w-[92px]" />
      <Nudge variant="outline" label={CONTROL_COPY.barsMore} disabled={bars >= BARS_MAX} onClick={() => onBars(Math.min(BARS_MAX, bars + 1))}>+1 bar</Nudge>
      <span data-rail-seconds className={cn(LEGEND, "ml-1 min-w-[7ch] font-mono tabular-nums")} />
    </div>
  );
}

/** «Παράθυρο»: the window a bar or a beat back or forward. */
export function WindowNudges({ onNudge }: { onNudge(dir: Dir, unit: Unit): void }) {
  return (
    <div role="group" aria-label={CONTROL_COPY.window} className={cn(CLUSTER, NUDGE_GROUP)}>
      <span aria-hidden="true" className={cn(LEGEND, "mr-[7px]")}>{CONTROL_COPY.window}</span>
      <Nudge label={CONTROL_COPY.windowBarBack} onClick={() => onNudge(-1, "bar")}>{barLeft}bar</Nudge>
      <Hairline />
      <Nudge label={CONTROL_COPY.windowBeatBack} onClick={() => onNudge(-1, "beat")}>{left}beat</Nudge>
      <Hairline />
      <Nudge label={CONTROL_COPY.windowBeatFwd} onClick={() => onNudge(1, "beat")}>beat{right}</Nudge>
      <Hairline />
      <Nudge label={CONTROL_COPY.windowBarFwd} onClick={() => onNudge(1, "bar")}>bar{barRight}</Nudge>
    </div>
  );
}

/** «Είσοδος»: the incoming track a bar or a beat earlier or later under the window. */
export function EntryNudges({ onNudge }: { onNudge(dir: Dir, unit: Unit): void }) {
  return (
    <div role="group" aria-label={CONTROL_COPY.incoming} className={cn(CLUSTER, NUDGE_GROUP)}>
      <span aria-hidden="true" className={cn(LEGEND, "mr-[7px]")}>{CONTROL_COPY.incoming}</span>
      <Nudge label={CONTROL_COPY.inBarBack} onClick={() => onNudge(-1, "bar")}>{barLeft}bar</Nudge>
      <Hairline />
      <Nudge label={CONTROL_COPY.inBeatBack} onClick={() => onNudge(-1, "beat")}>{left}beat</Nudge>
      <Hairline />
      <Nudge label={CONTROL_COPY.inBeatFwd} onClick={() => onNudge(1, "beat")}>beat{right}</Nudge>
      <Hairline />
      <Nudge label={CONTROL_COPY.inBarFwd} onClick={() => onNudge(1, "bar")}>bar{barRight}</Nudge>
    </div>
  );
}

/** A per-track choice, still editable when this pair has its own saved window and ignores it. */
export function IntroLead({ bars, onChange, ownWindow = false }: {
  bars: 16 | 32 | null; onChange(bars: 16 | 32 | null): void; ownWindow?: boolean;
}) {
  const tip = `${ownWindow ? "Δεν ισχύει σε αυτή τη μετάβαση: έχει δικό της παράθυρο. " : ""}Το track που μπαίνει παίζει 16 ή 32 bars από την εισαγωγή του πριν το πρώτο μπάσο. Η «Διάρκεια» γίνεται όσο η εισαγωγή. Ισχύει σε κάθε μετάβαση προς αυτό το track που δεν έχει δικό της παράθυρο.`;
  return (
    <div className={cn("flex w-max items-center gap-1.5 rounded-[8px] bg-cm-bg-2 pl-2 pr-0.5 whitespace-nowrap", ownWindow && "opacity-50")}>
      <span aria-hidden="true" className={LEGEND}>Εισαγωγή</span>
      <Select value={bars == null ? "0" : String(bars)} onValueChange={value => onChange(value === "16" ? 16 : value === "32" ? 32 : null)}>
        <Tip text={tip}>
          <SelectTrigger size="sm" aria-label="Εισαγωγή πριν το μπάσο για αυτό το track (bars)" className="w-[104px] shrink-0 gap-1 px-2 font-mono text-2xs tabular-nums">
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

/** «Ταίριασμα tempo» and the incoming deck's rate. */
export function TempoMatch({ on, onChange, rateText, disabled }: { on: boolean; onChange(on: boolean): void; rateText: string; disabled?: boolean }) {
  const switchId = useId();
  return (
    <div className={cn("flex h-7 items-center gap-2 whitespace-nowrap", disabled && "opacity-50")}>
      <Switch id={switchId} size="sm" checked={on} onCheckedChange={onChange} disabled={disabled} />
      <label htmlFor={switchId} className={cn("w-[103px] text-ui text-cm-text", !disabled && "cursor-pointer")}>{MIX_COPY.tempoMatch}</label>
      <Tip text={CONTROL_COPY.rate}>
        <span className="font-mono text-xs tabular-nums text-cm-faint">{rateText}</span>
      </Tip>
    </div>
  );
}

export function gridChip(outUnsure: boolean, inUnsure: boolean): StretchChip | null {
  if (!outUnsure && !inUnsure) return null;
  const title = outUnsure && inUnsure ? EDITOR_COPY.gridTipBoth : outUnsure ? EDITOR_COPY.gridTipOut : EDITOR_COPY.gridTipIn;
  return { tone: "amber", label: EDITOR_COPY.gridChip, title };
}

const CHIP_GAP = 4;
const rowWidth = (widths: readonly number[]) => widths.reduce((sum, width) => sum + width, 0) + Math.max(0, widths.length - 1) * CHIP_GAP;

/** Count the priority prefix that fits, reserving room for «+N» whenever chips are hidden. */
export function chipsThatFit(widths: readonly number[], width: number, plusWidth: number): number {
  if (rowWidth(widths) <= width) return widths.length;
  let used = plusWidth, count = 0;
  for (const chip of widths) {
    used += chip + CHIP_GAP;
    if (used > width) break;
    count++;
  }
  return count;
}

export function overflowChip(hidden: readonly StretchChip[]): StretchChip {
  return { tone: hidden[0].tone, label: `+${hidden.length}`, title: hidden.map(chip => `${chip.label} · ${chip.title}`).join(" • ") };
}

const CHIP = "inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-[9px] text-xs tabular-nums ring-1 ring-inset";
const CHIP_TONE = {
  amber: "bg-cm-amber/10 text-cm-amber ring-cm-amber/55",
  rose: "bg-cm-rose/10 text-cm-rose ring-cm-rose/55",
};
const warningOrder = ["Εκτός φράσης", "Δύο μπάσα μαζί", "Απότομη αλλαγή τονικότητας"];

/** The pair's warnings, in priority order, on the rail's single line. */
export function TransitionWarnings({ unmixable, stretch, flags = [], grid }: {
  unmixable?: boolean; stretch?: StretchChip | null; flags?: StretchChip[]; grid?: StretchChip | null;
}) {
  const [offPhrase, bass, key] = warningOrder.map(label => flags.find(chip => chip.label === label));
  const chips = [
    offPhrase, grid,
    unmixable ? { tone: "rose" as const, label: EDITOR_COPY.unmixableChip, title: EDITOR_COPY.unmixable } : null,
    stretch, bass, key, ...flags.filter(chip => !warningOrder.includes(chip.label)),
  ].filter((chip): chip is StretchChip => chip != null);
  const labels = JSON.stringify(chips.map(chip => chip.label));
  const wrapper = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState<{ widths: number[]; plusWidth: number } | null>(null);
  const [width, setWidth] = useState(Infinity);

  useLayoutEffect(() => {
    const el = wrapper.current!, row = measure.current!;
    const widths = Array.from(row.children, chip => parseFloat(getComputedStyle(chip).width));
    const plusWidth = widths.pop()!;
    el.dataset.naturalWidth = String(rowWidth(widths));
    setMetrics({ widths, plusWidth });
  }, [labels]);

  useLayoutEffect(() => {
    const el = wrapper.current!;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const count = metrics ? chipsThatFit(metrics.widths, width, metrics.plusWidth) : chips.length;
  const hidden = chips.slice(count);
  const shown = hidden.length ? [...chips.slice(0, count), overflowChip(hidden)] : chips;
  return (
    <div ref={wrapper} data-natural-width="0" className="relative flex w-full min-w-0 shrink-0 items-center gap-1 overflow-hidden">
      {shown.map(chip => {
        const overflow = chip.label.startsWith("+");
        return (
          <Tip key={overflow ? "overflow" : chip.label} text={chip.title}>
            <button type="button" style={overflow ? { width: WARNING_OVERFLOW_WIDTH } : undefined}
              className={cn(CHIP, CHIP_TONE[chip.tone], "outline-(--cm-focus) focus-visible:outline-2 focus-visible:-outline-offset-2", overflow && "justify-center px-0")}>
              {!overflow && <TriangleAlert aria-hidden="true" className="size-3.5" />}
              {chip.label}
            </button>
          </Tip>
        );
      })}
      <div ref={measure} aria-hidden="true" className="invisible pointer-events-none absolute inset-0 flex gap-1 overflow-hidden">
        {chips.map(chip => (
          <span key={chip.label} className={CHIP}><TriangleAlert className="size-3.5" />{chip.label}</span>
        ))}
        <span className={cn(CHIP, "px-0")} style={{ width: WARNING_OVERFLOW_WIDTH }}>+{chips.length}</span>
      </div>
    </div>
  );
}

/** The view's zoom: out, the log slider (whole pair → 2 bars), in, and back to the opening view. */
export function ZoomControls({ bars, max, onZoom, onReset, canReset }: { bars: number; max: number; onZoom(bars: number): void; onReset(): void; canReset: boolean }) {
  const zoomText = viewZoomText(bars, max);
  return (
    <div role="group" aria-label={CONTROL_COPY.zoom} className={cn(CLUSTER, "gap-0.5 pl-0.5 pr-2.5")}>
      <Tip text={`${CONTROL_COPY.zoomOut} · ${CONTROL_COPY.zoomWheel}`}>
        <Button type="button" size="icon-xs" variant="ghost" aria-label={CONTROL_COPY.zoomOut} disabled={bars === max}
          onClick={() => onZoom(zoomStep(bars, 1, max))} className={press}>
          <ZoomOut aria-hidden="true" className="size-4" />
        </Button>
      </Tip>
      <Slider min={0} max={1} step={0.005} value={[viewZoomToSlider(bars, max)]} onValueChange={([s]) => onZoom(sliderToViewZoom(s, max))}
        aria-label={CONTROL_COPY.zoom} aria-valuetext={zoomText} className="mx-1 w-[84px]" />
      <Tip text={`${CONTROL_COPY.zoomIn} · ${CONTROL_COPY.zoomWheel}`}>
        <Button type="button" size="icon-xs" variant="ghost" aria-label={CONTROL_COPY.zoomIn} disabled={bars <= VIEW_MIN_BARS}
          onClick={() => onZoom(zoomStep(bars, -1, max))} className={press}>
          <ZoomIn aria-hidden="true" className="size-4" />
        </Button>
      </Tip>
      <Tip text={CONTROL_COPY.zoomReset}>
        <Button type="button" size="icon-xs" variant="ghost" aria-label={CONTROL_COPY.zoomReset} disabled={!canReset}
          onClick={onReset} className={press}>
          <ZoomReset aria-hidden="true" className="size-4" />
        </Button>
      </Tip>
      <Hairline />
      <span aria-hidden="true" className={cn(LEGEND, "ml-2 font-mono tabular-nums")}>{zoomText}</span>
    </div>
  );
}
