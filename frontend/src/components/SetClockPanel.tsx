// Set Builder › «Ρολόι βραδιάς»: the set's start time, the slot's end and the overlap of each mix (lib/setClock.ts).
// The plan is a per-device preference per set (`Prefs.setClocks`), written when a field is left or Enter is pressed; the
// rows' times are drawn by SetTimeline.
import { useEffect, useState } from "react";
import { cn } from "../lib/cn";
import { Clock } from "../lib/icons";
import type { SetClockPlan } from "../lib/prefs";
import { OVERLAP_CHOICES, overlapLabel, parseClock, type SetClock } from "../lib/setClock";
import { Button } from "./ui/button";
import { GlassPanel } from "./ui/GlassPanel";
import { Input } from "./ui/input";
import { SectionHeader } from "./ui/SectionHeader";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

export const SET_CLOCK_TITLE = "Ρολόι βραδιάς";
export const SET_CLOCK_HELP = "Γράψε την ώρα που ξεκινάς: κάθε track δείχνει την ώρα που μπαίνει, και όσο παίζει ένα track του set, πόσο μπροστά ή πίσω από το πλάνο είσαι.";
export const BAD_TIME = "Γράψε ώρα σαν 02:00.";
const SLOT_TONE = { over: "text-cm-amber", under: "text-cm-muted", on: "text-cm-chartreuse" } as const;

type Props = {
  plan: SetClockPlan | null;
  clock: SetClock | null;
  /** A new plan for the set, or null to remove it. */
  onChange: (plan: Omit<SetClockPlan, "setId"> | null) => void;
  disabled?: boolean;
};

function TimeField({ label, value, placeholder, onCommit, disabled, optional }: {
  label: string; value: string; placeholder: string; onCommit: (text: string) => boolean; disabled?: boolean; optional?: boolean;
}) {
  const [text, setText] = useState(value);
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(value); setBad(false); }, [value]);
  const commit = () => {
    const trimmed = text.trim();
    if (trimmed === value) { setBad(false); return; }
    const ok = onCommit(trimmed);
    setBad(!ok);
  };
  return (
    <label className="block min-w-0">
      <span className="micro-caption text-cm-faint">{label}{optional && <span className="font-normal"> · προαιρετικό</span>}</span>
      <Input value={text} placeholder={placeholder} inputMode="numeric" disabled={disabled} aria-invalid={bad || undefined}
        className="mt-1 h-8 font-mono tabular-nums" onClear={() => { setText(""); if (value !== "") setBad(!onCommit("")); }}
        onChange={event => setText(event.target.value)} onBlur={commit}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); commit(); } }} />
      {bad && <span role="alert" className="mt-1 block text-2xs text-cm-rose">{BAD_TIME}</span>}
    </label>
  );
}

export function SetClockPanel({ plan, clock, onChange, disabled }: Props) {
  const start = plan?.start ?? "";
  const end = plan?.end ?? "";
  const overlap = plan?.overlap ?? 0;
  const commitStart = (text: string) => {
    if (text === "") { onChange(null); return true; }
    const minutes = parseClock(text);
    if (minutes === null) return false;
    onChange({ start: normalise(minutes), end: plan?.end ?? null, overlap });
    return true;
  };
  const commitEnd = (text: string) => {
    if (text === "") { if (plan) onChange({ ...plan, end: null }); return true; }
    const minutes = parseClock(text);
    if (minutes === null) return false;
    if (!plan) return false;
    onChange({ start: plan.start, end: normalise(minutes), overlap });
    return true;
  };
  return (
    <GlassPanel className="p-4" data-set-clock>
      <SectionHeader>{SET_CLOCK_TITLE}</SectionHeader>
      <div className="grid grid-cols-2 gap-2.5">
        <TimeField label="Έναρξη" value={start} placeholder="02:00" onCommit={commitStart} disabled={disabled} />
        <TimeField label="Τέλος slot" value={end} placeholder="04:00" onCommit={commitEnd} disabled={disabled || !plan} optional />
      </div>
      <div className="mt-2.5">
        <span className="micro-caption text-cm-faint">Επικάλυψη σε κάθε μετάβαση</span>
        <Select value={String(overlap)} disabled={disabled || !plan}
          onValueChange={value => { if (plan) onChange({ start: plan.start, end: plan.end, overlap: Number(value) }); }}>
          <SelectTrigger aria-label="Επικάλυψη σε κάθε μετάβαση" className="mt-1 h-8 w-full text-ui">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {OVERLAP_CHOICES.map(seconds => (
              <SelectItem key={seconds} value={String(seconds)}>{seconds === 0 ? "Χωρίς επικάλυψη" : `${overlapLabel(seconds)} ανά μετάβαση`}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {plan && clock ? (
        <div className="mt-3 space-y-1" data-set-clock-summary>
          <p className="flex items-center gap-1.5 text-ui text-cm-text">
            <Clock aria-hidden="true" className="size-3.5 text-cm-cyan" />
            Τέλος set: <span className="font-mono font-semibold tabular-nums">{clock.approx ? "≈ " : ""}{clock.end}</span>
          </p>
          {clock.slot && <p data-slot-state={clock.slot.kind} className={cn("text-xs", SLOT_TONE[clock.slot.kind])}>{clock.slot.text}</p>}
          {clock.unknown > 0 && (
            <p className="text-2xs text-cm-faint">
              {clock.unknown === 1 ? "1 track δεν έχει διάρκεια" : `${clock.unknown} tracks δεν έχουν διάρκεια`}: οι ώρες μετά από αυτό είναι κατά προσέγγιση («≈»).
            </p>
          )}
          <Button variant="ghost" size="xs" className="-ml-2 text-cm-muted" disabled={disabled} onClick={() => onChange(null)}>
            Καθαρισμός ρολογιού
          </Button>
        </div>
      ) : (
        <p className="mt-3 text-2xs leading-4 text-cm-faint">{SET_CLOCK_HELP}</p>
      )}
    </GlassPanel>
  );
}

const normalise = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
