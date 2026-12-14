import { useId, useRef } from "react";
import { cn } from "../../lib/cn";
import { EQ_LABELS, FILTER_LABELS, MIX_COPY, PRESET_LABELS, VOLUME_LABELS, loopLabel } from "../../lib/transitions/copy";
import { EQ_CURVES, FAMILY_KEY, FILTER_CURVES, LOOP_BEATS, VOLUME_CURVES, type LoopBeats, type TransitionParams as Params } from "../../lib/transitions/types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

interface Option { value: string; label: string; disabled?: boolean }
type CurveKey = "volume_curve" | "eq_curve" | "filter_curve";
/** A curve as the lanes draw it. */
export type CurveFamily = "volume" | "eq" | "filter";

const opts = <K extends string>(keys: readonly K[], labels: Record<K, string>): Option[] => keys.map(k => ({ value: k, label: labels[k] }));

/** The three curve rows; `family` is the colour the waveform draws that curve in (volume blue, EQ amber, filter magenta). */
export const PARAM_FIELDS: readonly { key: CurveKey; curve: CurveFamily; label: string; family: string; options: Option[] }[] = [
  { key: "volume_curve", curve: "volume", label: MIX_COPY.volume, family: "bg-cm-blue", options: opts(VOLUME_CURVES, VOLUME_LABELS) },
  { key: "eq_curve", curve: "eq", label: MIX_COPY.eq, family: "bg-cm-amber", options: opts(EQ_CURVES, EQ_LABELS) },
  { key: "filter_curve", curve: "filter", label: MIX_COPY.filter, family: "bg-cm-magenta", options: opts(FILTER_CURVES, FILTER_LABELS) },
];

/** Shown first in a row whose family holds a hand-shaped line. */
const CUSTOM_OPTION: Option = { value: "custom", label: PRESET_LABELS.custom, disabled: true };

/** «Χωρίς loop» then 1..16 beats; a loop longer than the window (4 beats per bar) is disabled, as the backend rejects it. */
export function loopOptions(bars: number): Option[] {
  return [
    { value: "none", label: loopLabel(null), disabled: false },
    ...LOOP_BEATS.map(b => ({ value: String(b), label: loopLabel(b), disabled: b > 4 * bars })),
  ];
}

function Field({ label, family, lit = false, value, options, disabled, onValue, onFocusRow }: {
  label: string; family: string; lit?: boolean; value: string; options: Option[]; disabled: boolean; onValue(v: string): void;
  /** The row is pointed at, focused or open (true), or none of them any more (false). */
  onFocusRow?(on: boolean): void;
}) {
  const id = useId();
  const current = options.find(o => o.value === value)?.label ?? "";
  // The open list is a portal outside the row: the row stays "on" until it closes, whatever the pointer does meanwhile.
  const held = useRef({ over: false, focus: false, open: false });
  const report = (patch: Partial<typeof held.current>) => {
    Object.assign(held.current, patch);
    onFocusRow?.(held.current.over || held.current.focus || held.current.open);
  };
  return (
    <div className="flex h-8 min-w-0 items-center gap-2.5" onPointerEnter={() => report({ over: true })} onPointerLeave={() => report({ over: false })}
      onFocus={() => report({ focus: true })} onBlur={() => report({ focus: false })}>
      <label htmlFor={id} className={cn("flex w-18 shrink-0 items-center gap-2 text-ui", lit ? "font-semibold text-cm-text" : "text-cm-muted")}>
        <span aria-hidden="true" className={cn("h-4 w-[3px] shrink-0 rounded-[2px]", family)}></span>{label}
      </label>
      <Select value={value} onValueChange={onValue} disabled={disabled} onOpenChange={open => report({ open })}>
        <SelectTrigger id={id} size="sm" className="w-full min-w-0 flex-1 text-ui">
          <SelectValue>{current}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map(o => <SelectItem key={o.value} value={o.value} disabled={o.disabled}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Volume / EQ / filter curve and loop selects, one per row with the caption outside at its left (its bar the colour of
 *  that curve's line on the lanes; `lit`, the family lit on the lanes, sets its caption in ink). Emits patches only; the
 *  editor decides when that makes the preset «Προσαρμογή». */
export function TransitionParams({ value, onChange, onFocusCurve, lit = null }: {
  value: Params; onChange(patch: Partial<Params>): void;
  lit?: CurveFamily | null;
  /** The curve whose row is pointed at, focused or open, for the lanes to fade the others; null when none is. */
  onFocusCurve?(curve: CurveFamily | null): void;
}) {
  const cut = value.preset === "none";
  // A family with a line shaped by hand reads «Προσαρμογή» (not choosable); choosing any name drops its lines.
  const shaped = (curve: CurveFamily) => {
    const shape = value.curve_points?.[FAMILY_KEY[curve]];
    return !!(shape?.out?.length || shape?.in?.length);
  };
  return (
    <div className="flex flex-col gap-2">
      {PARAM_FIELDS.map(f => {
        const custom = shaped(f.curve);
        return (
          <Field key={f.key} label={f.label} family={f.family} lit={lit === f.curve} value={custom ? "custom" : value[f.key]}
            options={custom ? [CUSTOM_OPTION, ...f.options] : f.options} disabled={cut}
            onValue={v => { if (v !== "custom") onChange({ [f.key]: v } as Partial<Params>); }}
            onFocusRow={onFocusCurve && (on => onFocusCurve(on ? f.curve : null))} />
        );
      })}
      <Field label={MIX_COPY.loop} family="bg-cm-chartreuse" value={value.loop_beats == null ? "none" : String(value.loop_beats)}
        options={loopOptions(value.bars)} disabled={cut}
        onValue={v => onChange({ loop_beats: v === "none" ? null : (Number(v) as LoopBeats) })} />
    </div>
  );
}
