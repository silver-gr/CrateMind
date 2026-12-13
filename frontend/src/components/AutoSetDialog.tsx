import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { apiMessage } from "../lib/facets";
import { Spline } from "../lib/icons";
import {
  DEFAULT_PLAN_FORM, DRIFT_CHOICES, DRIFT_LABEL, PLAYED_CHOICES, PLAYED_LABEL, SET_PLAN_ARCS, SET_PLAN_ARC_HINT,
  SET_PLAN_ARC_LABEL, defaultPlanTitle, energyBandName, planArc, planArcText, planClock, planKey, planReasonText,
  planRequest, planShortText, planSummaryText, type LengthKind, type PlanForm,
} from "../lib/setPlan";
import type { DJSet, SetPlan, SetPlanArc, Track } from "../lib/types";
import { Button } from "./ui/button";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

/** A track the plan may start (or end) on, with where it comes from: the selection, a deck, the open set. */
export interface PlanStart { key: string; label: string; track: Track }

const trackName = (track: { title?: string | null; artist?: string | null; file_name?: string | null }) =>
  [track.artist, track.title || track.file_name].filter(Boolean).join(" – ");

const NO_END = "none";

interface FormProps {
  form: PlanForm;
  starts: readonly PlanStart[];
  onChange: (form: PlanForm) => void;
}

/** The planner's options, in Greek. Every change is handed up whole. */
export function AutoSetForm({ form, starts, onChange }: FormProps) {
  const set = (patch: Partial<PlanForm>) => onChange({ ...form, ...patch });
  const startKey = starts.find(start => start.track.id === form.startId)?.key ?? "";
  const ends = starts.filter(start => start.track.id !== form.startId);
  const endKey = ends.find(start => start.track.id === form.endId)?.key ?? NO_END;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block space-y-1.5">
        <span className="micro-caption text-cm-faint">Αρχικό track</span>
        {starts.length ? (
          <Select value={startKey} onValueChange={key => {
            const id = starts.find(start => start.key === key)?.track.id ?? null;
            set({ startId: id, endId: form.endId === id ? null : form.endId });
          }}>
            <SelectTrigger aria-label="Αρχικό track" className="h-9 w-full min-w-0 [&>span]:truncate"><SelectValue placeholder="Διάλεξε…" /></SelectTrigger>
            <SelectContent>
              {starts.map(start => <SelectItem key={start.key} value={start.key}>{start.label}: {trackName(start.track)}</SelectItem>)}
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm text-cm-muted">Διάλεξε ένα track στη λίστα ή φόρτωσέ το σε deck· από εκεί ξεκινά το set.</p>
        )}
      </label>
      <label className="block space-y-1.5">
        <span className="micro-caption text-cm-faint">Τελικό track (προαιρετικό)</span>
        <Select value={endKey} onValueChange={key => set({ endId: ends.find(start => start.key === key)?.track.id ?? null })}
          disabled={!ends.length}>
          <SelectTrigger aria-label="Τελικό track" className="h-9 w-full min-w-0 [&>span]:truncate"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_END}>Χωρίς τελικό track</SelectItem>
            {ends.map(start => <SelectItem key={start.key} value={start.key}>{start.label}: {trackName(start.track)}</SelectItem>)}
          </SelectContent>
        </Select>
      </label>
      <div className="space-y-1.5">
        <span className="micro-caption block text-cm-faint">Διάρκεια</span>
        <div className="flex items-center gap-2">
          <ChoiceSwitch<LengthKind> value={form.lengthKind} ariaLabel="Μονάδα διάρκειας" className="shrink-0 flex-nowrap"
            options={[{ value: "minutes", label: "Λεπτά" }, { value: "tracks", label: "Tracks" }]}
            onChange={lengthKind => set({ lengthKind })} />
          <Input inputMode="numeric" aria-label={form.lengthKind === "minutes" ? "Λεπτά" : "Αριθμός tracks"} className="h-8 font-mono" wrapperClassName="w-24"
            value={form.lengthKind === "minutes" ? form.minutes : form.tracks}
            onChange={event => set(form.lengthKind === "minutes" ? { minutes: event.target.value } : { tracks: event.target.value })} />
        </div>
      </div>
      <label className="block space-y-1.5">
        <span className="micro-caption text-cm-faint">Καμπύλη ενέργειας</span>
        <Select value={form.arc} onValueChange={arc => set({ arc: arc as SetPlanArc })}>
          <SelectTrigger aria-label="Καμπύλη ενέργειας" className="h-9 w-full min-w-0"><SelectValue /></SelectTrigger>
          <SelectContent>
            {SET_PLAN_ARCS.map(arc => <SelectItem key={arc} value={arc}>{SET_PLAN_ARC_LABEL[arc]}</SelectItem>)}
          </SelectContent>
        </Select>
        <span className="block text-xs text-cm-faint">{SET_PLAN_ARC_HINT[form.arc]}</span>
      </label>
      <div className="space-y-1.5">
        <span className="micro-caption block text-cm-faint">Απόκλιση BPM από το αρχικό</span>
        <ChoiceSwitch value={form.drift} ariaLabel="Απόκλιση BPM"
          options={DRIFT_CHOICES.map(value => ({ value, label: DRIFT_LABEL[value] }))} onChange={drift => set({ drift })} />
        <span className="block text-xs text-cm-faint">Κάθε μετάβαση αλλάζει το πολύ 4% (μισό ή διπλό tempo μετρά ως ίδιο).</span>
      </div>
      <div className="space-y-1.5">
        <span className="micro-caption block text-cm-faint">Έξω τα παιγμένα πρόσφατα</span>
        <ChoiceSwitch value={form.played} ariaLabel="Έξω τα παιγμένα πρόσφατα"
          options={PLAYED_CHOICES.map(value => ({ value, label: PLAYED_LABEL[value] }))} onChange={played => set({ played })} />
      </div>
      <fieldset className="space-y-1.5 sm:col-span-2">
        <legend className="micro-caption text-cm-faint">Να μείνουν έξω</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-cm-text">
          <Check checked={form.excludeInSets} onChange={excludeInSets => set({ excludeInSets })}>Όσα είναι ήδη σε κάποιο set</Check>
          <Check checked={form.approvedOnly} onChange={approvedOnly => set({ approvedOnly })}>Όλα εκτός από τα εγκεκριμένα και τα banger</Check>
          <Check checked={form.energyRatedOnly} onChange={energyRatedOnly => set({ energyRatedOnly })}>Όσα δεν έχουν βαθμολογία ενέργειας</Check>
        </div>
        <p className="text-xs text-cm-faint">Τα αποσυρμένα και τα «απόφυγε» δεν μπαίνουν ποτέ, ούτε ο ίδιος καλλιτέχνης δύο φορές στη σειρά.</p>
      </fieldset>
    </div>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2">
      <input type="checkbox" className="size-4 shrink-0 accent-cm-cyan" checked={checked} onChange={event => onChange(event.target.checked)} />
      {children}
    </label>
  );
}

/** The arc as a small curve: the target band per position (dashed) and each rated track's band (dots). */
export function PlanArcCurve({ plan }: { plan: SetPlan }) {
  const { target, actual } = planArc(plan.rows);
  const n = plan.rows.length;
  // 2 units in from each side, so the first and last dots are not cut by the edge.
  const x = (i: number) => (n > 1 ? 2 + (i / (n - 1)) * 96 : 50);
  const y = (band: number) => 36 - ((band - 1) / 4) * 32;
  const line = target.map((band, i) => (band ? `${x(i)},${y(band)}` : null)).filter(Boolean).join(" ");
  return (
    <figure className="space-y-1">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-14 w-full" role="img"
        aria-label="Καμπύλη ενέργειας: η ζώνη-στόχος κάθε θέσης και η ενέργεια των tracks που έχουν βαθμολογία">
        {[1, 2, 3, 4, 5].map(band => (
          <line key={band} x1="0" x2="100" y1={y(band)} y2={y(band)} stroke="var(--color-cm-border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
        <polyline points={line} fill="none" stroke="var(--color-cm-cyan)" strokeWidth="1.5" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        {actual.map((band, i) => band ? (
          <line key={i} data-plan-dot x1={x(i)} x2={x(i)} y1={y(band)} y2={y(band)} stroke="var(--color-cm-violet)" strokeWidth="7"
            strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        ) : null)}
      </svg>
      <figcaption className="flex gap-4 text-2xs text-cm-faint">
        <span><span aria-hidden="true" className="text-cm-cyan">╌</span> ζώνη-στόχος</span>
        <span><span aria-hidden="true" className="text-cm-violet">●</span> ενέργεια του track</span>
      </figcaption>
    </figure>
  );
}

/** A plan: its summary, the arc, and every row with the reasons it stands there. */
export function SetPlanView({ plan, withEnd }: { plan: SetPlan; withEnd: boolean }) {
  const short = planShortText(plan.summary, withEnd);
  return (
    <section aria-label="Σχέδιο set" className="space-y-3">
      <p className="text-sm font-semibold text-cm-text">{planSummaryText(plan.summary)}</p>
      {short && <p role="status" className="text-sm text-cm-amber">{short}</p>}
      <PlanArcCurve plan={plan} />
      <p className="text-xs text-cm-faint">{planArcText(plan.summary)}</p>
      <ol className="divide-y divide-cm-border rounded-lg border border-cm-border">
        {plan.rows.map((row, i) => (
          <li key={row.track_id} data-plan-row className="space-y-1 px-3 py-2">
            <div className="flex min-w-0 items-baseline gap-3">
              <span className="w-6 shrink-0 text-right font-mono text-xs text-cm-faint">{i + 1}</span>
              <span className="w-14 shrink-0 font-mono text-xs text-cm-faint">{planClock(row.start_seconds)}</span>
              <span className="min-w-0 flex-1 truncate text-sm text-cm-text">{trackName(row)}</span>
              <span className="shrink-0 font-mono text-xs text-cm-muted">{row.bpm ? Math.round(row.bpm) : "—"}</span>
              <span className="w-9 shrink-0 font-mono text-xs text-cm-muted">{planKey(row)}</span>
              <span className="w-16 shrink-0 truncate text-xs text-cm-muted" title="Ενέργεια του track · ζώνη-στόχος">
                {energyBandName(row.energy_band)}
              </span>
              <span className="w-8 shrink-0 text-right font-mono text-xs text-cm-cyan" title="Ταίριασμα με το προηγούμενο (0–100)">
                {row.match ?? ""}
              </span>
            </div>
            {i === 0 ? (
              <p className="pl-[5.75rem] text-2xs text-cm-faint">Αρχή του set · στόχος: {energyBandName(row.target_band)}</p>
            ) : (
              <p className="pl-[5.75rem] text-2xs leading-4 text-cm-faint">
                στόχος: {energyBandName(row.target_band)} · {row.reasons.map(planReasonText).join(" · ")}
              </p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The tracks a plan may start or end on (the selection, the decks, the open set's last). */
  starts: readonly PlanStart[];
  onCreated: (set: DJSet) => void;
  returnFocus?: HTMLElement | null;
}

/** «Αυτόματο set…»: plan a whole set from a start track, read why each track is there, save it as a NEW set. */
export default function AutoSetDialog({ open, onOpenChange, starts, onCreated, returnFocus }: Props) {
  const [form, setForm] = useState<PlanForm>(DEFAULT_PLAN_FORM);
  const [plan, setPlan] = useState<SetPlan | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState<"plan" | "create" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Every change of the form or opening moves it on, so a plan that answers for older options is dropped.
  const planAsk = useRef(0);

  // Each opening starts on the first offered track (the selection before a deck) and on no plan.
  useEffect(() => {
    if (!open) return;
    planAsk.current += 1;
    setForm(current => ({ ...current, startId: starts[0]?.track.id ?? null, endId: null }));
    setPlan(null);
    setError(null);
    setTitle(defaultPlanTitle(new Date()));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  function change(next: PlanForm) { planAsk.current += 1; setForm(next); setPlan(null); setError(null); }

  async function makePlan() {
    const body = planRequest(form);
    if (typeof body === "string") { setError(body); return; }
    const ask = ++planAsk.current;
    setBusy("plan");
    setError(null);
    try {
      const made = await api.planSet(body);
      if (ask === planAsk.current) setPlan(made);
    } catch (e) {
      if (ask === planAsk.current) setError(apiMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function create() {
    if (!plan || !title.trim()) return;
    setBusy("create");
    try {
      const created = await api.createSetFromPlan({
        title: title.trim(), track_ids: plan.rows.map(row => row.track_id), arc: form.arc,
        target_duration: Math.max(1, Math.round(plan.summary.duration_seconds / 60)),
      });
      toast.success(`Δημιουργήθηκε το set «${created.title}» με ${plan.rows.length} κομμάτια`);
      onCreated(created);
      onOpenChange(false);
    } catch (e) {
      toast.error("Δεν ήταν δυνατή η δημιουργία του set", { description: apiMessage(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open={open} returnFocus={returnFocus} onOpenChange={next => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Spline aria-hidden="true" className="size-5 text-cm-cyan" />Αυτόματο set</DialogTitle>
          <DialogDescription>
            Ένα νέο set από ένα αρχικό track: κάθε επόμενο το διαλέγει η ίδια βαθμολογία με τις προτάσεις, πάνω σε μια καμπύλη ενέργειας. Κανένα υπάρχον set δεν αλλάζει.
          </DialogDescription>
        </DialogHeader>
        <div className="scroll-fade-y min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          <AutoSetForm form={form} starts={starts} onChange={change} />
          {error && <p role="alert" className="text-sm text-cm-rose">{error}</p>}
          {plan && <SetPlanView plan={plan} withEnd={form.endId !== null} />}
        </div>
        <DialogFooter className="flex-wrap items-center gap-2">
          {plan && (
            <Input aria-label="Όνομα του νέου set" value={title} onChange={event => setTitle(event.target.value)}
              className="h-9 min-w-48 flex-1" />
          )}
          <Button type="button" variant="outline" disabled={busy !== null} onClick={() => onOpenChange(false)}>Κλείσιμο</Button>
          {!plan && (
            <Button type="button" disabled={busy !== null || form.startId === null} onClick={() => { void makePlan(); }}>
              {busy === "plan" ? "Σχεδίαση…" : "Σχεδίασε set"}
            </Button>
          )}
          {plan && (
            <Button type="button" disabled={busy !== null || !title.trim() || plan.rows.length < 2} onClick={() => { void create(); }}>
              {busy === "create" ? "Δημιουργία…" : "Δημιουργία set"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
