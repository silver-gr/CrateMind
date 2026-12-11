import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { apiMessage } from "../lib/facets";
import { Pin } from "../lib/icons";
import {
  DEFAULT_REORDER, SHIFT_CHOICES, moveLabel, moveText, nothingBetter, rowName, statLines, stepText, stepsInto, tooFewFree,
  type OrderProposal, type ReorderOptions, type ReorderRow, type ReorderStep, type ShiftChoice,
} from "../lib/setReorder";
import type { DJSet } from "../lib/types";
import { Button } from "./ui/button";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { LoadingLine } from "./ui/LoadingLine";
import { Switch } from "./ui/switch";
import { Tip } from "./ui/tooltip";

/** How long an option change waits for the next one before it asks (the first question of an opening goes at once). */
export const OPTION_PAUSE_MS = 300;

interface Props {
  /** The open set; null keeps the dialog closed. */
  target: { id: number; title: string } | null;
  onClose: () => void;
  /** The new set was saved: the page opens it. */
  onSaved: (set: DJSet) => void;
}

/** «Βελτίωση σειράς»: the proposal for the open set, with its options; saves only as a new set. */
export default function SetReorderDialog({ target, onClose, onSaved }: Props) {
  const [options, setOptions] = useState<ReorderOptions>(DEFAULT_REORDER);
  const [proposal, setProposal] = useState<OrderProposal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const setId = target?.id ?? null;
  // The first question of an opening goes at once; an option change waits OPTION_PAUSE_MS for the next one, so
  // quick pin clicks send one search, not a queue of them.
  const asked = useRef(false);

  // Closing forgets the session, so the next opening (of this set or another) starts on the defaults with one request.
  useEffect(() => {
    if (setId === null) { setOptions(DEFAULT_REORDER); setProposal(null); setError(null); setLoading(false); asked.current = false; }
  }, [setId]);

  useEffect(() => {
    if (setId === null) return;
    // A newer question, or the closing, aborts this one: a late answer never lands.
    const ask = new AbortController();
    setLoading(true);
    setError(null);
    const wait = asked.current ? OPTION_PAUSE_MS : 0;
    asked.current = true;
    const timer = setTimeout(() => {
      api.orderProposal(setId, options, ask.signal)
        .then(answer => { if (!ask.signal.aborted) setProposal(answer); })
        .catch(e => { if (!ask.signal.aborted) setError(apiMessage(e)); })
        .finally(() => { if (!ask.signal.aborted) setLoading(false); });
    }, wait);
    return () => { clearTimeout(timer); ask.abort(); };
  }, [setId, options]);

  async function save() {
    if (!target || !proposal || saving) return;
    setSaving(true);
    try {
      const rows = proposal.order.map(index => proposal.rows[index]);
      const created = await api.saveOrderAsNewSet(target.id, rows.map(r => r.position), rows.map(r => r.track_id));
      toast.success(`Αποθηκεύτηκε το νέο set «${created.title}»`, { description: "Το αρχικό set έμεινε όπως ήταν." });
      onSaved(created);
    } catch (e) {
      toast.error("Δεν ήταν δυνατή η αποθήκευση της νέας σειράς", { description: apiMessage(e) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={target !== null} onOpenChange={open => { if (!open && !saving) onClose(); }}>
      {/* Centred by its auto margins, not the shared half-way translate: 88vh is rarely whole pixels, and a box moved by
          half a pixel drew every line of its text soft. */}
      <DialogContent className="inset-0 m-auto flex h-fit max-h-[88vh] translate-x-0 translate-y-0 flex-col sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Βελτίωση σειράς</DialogTitle>
          <DialogDescription>
            Μια σειρά με πιο ομαλές μεταβάσεις (key, BPM, στυλ), που κρατά το σχήμα του set: την καμπύλη ενέργειας
            και BPM. Το set σου δεν αλλάζει· η νέα σειρά αποθηκεύεται ως νέο set.
          </DialogDescription>
        </DialogHeader>
        <SetReorderView proposal={proposal} options={options} onOptions={setOptions} loading={loading} error={error} />
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Κλείσιμο</Button>
          <Button type="button" disabled={saving || loading || error !== null || !proposal || nothingBetter(proposal)} onClick={() => void save()}>
            {saving ? "Αποθήκευση…" : "Αποθήκευση ως νέο set"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ViewProps {
  proposal: OrderProposal | null;
  options: ReorderOptions;
  onOptions: (next: ReorderOptions) => void;
  loading: boolean;
  error: string | null;
}

/** The dialog's body: options, the four numbers and the two orders. No portal, so a test renders it in place. */
export function SetReorderView({ proposal, options, onOptions, loading, error }: ViewProps) {
  const pinned = new Set(options.pinned);
  const togglePin = (position: number) => onOptions({
    ...options, pinned: pinned.has(position) ? options.pinned.filter(p => p !== position) : [...options.pinned, position],
  });
  const lastRow = proposal ? proposal.rows.length - 1 : -1;
  const fixed = (row: number) => options.keepEnds && (row === 0 || row === lastRow);
  // The new order shows what it was made with, not the options a newer question is still computing.
  const madePinned = new Set(proposal?.pinned ?? []);
  const madeFixed = (row: number) => !!proposal?.keep_ends && (row === 0 || row === lastRow);
  return (
    // flex-auto, never flex-1, here and on the lists: the dialog is h-fit, and WebKit counts a 0% basis as 0 there, so with
    // flex-1 the Mac app drew the dialog as tall as its header and spilled the numbers and lists out under it (measured in a
    // WKWebView: 0 px against 396 px). An auto basis gives both engines the content's height, capped by max-h-[88vh].
    <div className="flex min-h-0 flex-auto flex-col gap-4" aria-busy={loading || undefined}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <label className="flex items-center gap-2 text-sm text-cm-text">
          <Switch checked={options.keepEnds} onCheckedChange={keepEnds => { if (keepEnds !== options.keepEnds) onOptions({ ...options, keepEnds }); }} />
          Πρώτο και τελευταίο track στη θέση τους
        </label>
        <div className="flex items-center gap-2 text-sm text-cm-text">
          <span>Μετακίνηση έως</span>
          <ChoiceSwitch<ShiftChoice> ariaLabel="Μετακίνηση έως" value={options.shift} options={SHIFT_CHOICES}
            onChange={shift => { if (shift !== options.shift) onOptions({ ...options, shift }); }} />
        </div>
        <p className="text-xs text-cm-faint">Η καρφίτσα κρατά ένα κομμάτι στη θέση του.</p>
      </div>

      {error ? <p role="alert" className="text-sm text-cm-rose">Δεν ήταν δυνατός ο υπολογισμός: {error}</p>
        : !proposal ? <LoadingLine label="Υπολογισμός νέας σειράς…" className="py-6" />
          : (
            <>
              {/* shrink-0: a box that clips (overflow-hidden) may shrink to nothing in a flex column, and with a long set
                  the lists took the room and cut the values off, leaving the four captions. */}
              <dl className="grid shrink-0 grid-cols-2 gap-px overflow-hidden rounded-lg border border-cm-border bg-cm-border sm:grid-cols-4" data-reorder-stats>
                {statLines(proposal).map(line => (
                  <div key={line.id} className="flex flex-col bg-cm-panel px-3 py-2.5" data-stat={line.id}>
                    <dt className="text-2xs text-cm-faint">{line.label}</dt>
                    <dd className="mt-0.5 tabular-nums">
                      <span data-stat-value className={`block truncate text-xl leading-7 font-semibold ${line.better === true ? "text-cm-cyan" : line.better === false ? "text-cm-rose" : "text-cm-text"}`}>
                        {line.after}
                      </span>
                      <span className="block truncate text-2xs text-cm-muted">
                        {line.before !== null ? <>πριν: {line.before}</> : line.detail ?? "\u00a0"}
                      </span>
                    </dd>
                  </div>
                ))}
              </dl>
              {nothingBetter(proposal) && (
                <p role="status" className="text-sm text-cm-muted">
                  {tooFewFree(proposal)
                    ? "Λιγότερα από δύο κομμάτια μένουν ελεύθερα να μετακινηθούν: ξεκαρφίτσωσε κάποιο ή άφησε ελεύθερα το πρώτο και το τελευταίο."
                    : "Δεν βρέθηκε καλύτερη σειρά με αυτές τις επιλογές: το set μένει όπως είναι."}
                </p>
              )}
              <div className={`grid min-h-0 flex-auto grid-cols-1 gap-4 overflow-y-auto md:grid-cols-2 ${loading ? "opacity-60" : ""}`}>
                <OrderColumn head="Τώρα" rows={proposal.rows} order={proposal.rows.map(r => r.row)}
                  steps={stepsInto(proposal.transitions_before)} pinned={pinned} fixed={fixed} onPin={togglePin} />
                <OrderColumn head="Νέα σειρά" rows={proposal.rows} order={proposal.order}
                  steps={stepsInto(proposal.transitions_after)} pinned={madePinned} fixed={madeFixed} showMoves />
              </div>
            </>
          )}
    </div>
  );
}

interface ColumnProps {
  head: string;
  rows: ReorderRow[];
  order: number[];
  steps: (ReorderStep | null)[];
  pinned: Set<number>;
  fixed: (row: number) => boolean;
  onPin?: (position: number) => void;
  showMoves?: boolean;
}

/** Every row of both lists: 36 px, the pin button (24 px) included. */
export const ROW_HEIGHT = "h-9";

function OrderColumn({ head, rows, order, steps, pinned, fixed, onPin, showMoves }: ColumnProps) {
  return (
    <section aria-label={head} className="min-w-0">
      <h3 className="micro-label mb-1.5 text-cm-muted">{head}</h3>
      <ol className="divide-y divide-cm-border rounded-lg border border-cm-border">
        {order.map((index, at) => {
          const row = rows[index];
          const step = steps[at];
          const held = pinned.has(row.position) || fixed(index);
          const move = showMoves ? moveLabel(index, at) : null;
          const name = rowName(row);
          return (
            // One fixed height in both lists (ROW_HEIGHT), whatever a row holds, so row N of «Τώρα» stands level with
            // row N of «Νέα σειρά»: the pin button made the left rows 4 px taller.
            <li key={`${index}`} className={`${ROW_HEIGHT} flex items-center gap-2 px-2 ${move ? "bg-cm-cyan/[0.05]" : ""}`} data-row={index} data-moved={move ? "" : undefined}>
              <span className="w-6 shrink-0 text-right font-mono text-2xs tabular-nums text-cm-faint">{at + 1}</span>
              <StepMark step={step} />
              <span className="min-w-0 flex-1 truncate text-ui text-cm-text" title={name}>{name}</span>
              <span className="shrink-0 font-mono text-2xs tabular-nums text-cm-muted">{row.key ?? "—"} · {row.bpm ? Math.round(row.bpm * 10) / 10 : "—"}</span>
              {move && (
                <Tip text={moveText(index, at)}>
                  <span className="w-8 shrink-0 text-right font-mono text-2xs font-semibold text-cm-cyan">
                    {move}<span className="sr-only"> ({moveText(index, at)})</span>
                  </span>
                </Tip>
              )}
              {showMoves && !move && <span className="w-8 shrink-0" aria-hidden="true" />}
              {onPin ? (fixed(index) ? (
                // A disabled button gets no pointer events for a bubble: it keeps its reason as a native title.
                <Button type="button" size="icon-xs" variant="ghost" aria-pressed={held} disabled
                  aria-label={`Καρφιτσωμένο: ${name}`} title="Το πρώτο και το τελευταίο μένουν στη θέση τους"
                  className="text-cm-cyan disabled:pointer-events-auto disabled:cursor-not-allowed">
                  <Pin />
                </Button>
              ) : (
                <Tip text={held ? "Ξεκαρφίτσωμα" : "Καρφίτσωμα στη θέση του"}>
                  <Button type="button" size="icon-xs" variant="ghost" aria-pressed={held}
                    aria-label={`${held ? "Ξεκαρφίτσωμα" : "Καρφίτσωμα στη θέση του"}: ${name}`}
                    className={held ? "text-cm-cyan" : "text-cm-faint"} onClick={() => onPin(row.position)}>
                    <Pin />
                  </Button>
                </Tip>
              )) : held ? <Pin aria-label="καρφιτσωμένο" className="size-3 shrink-0 text-cm-faint" /> : <span className="w-3 shrink-0" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function StepMark({ step }: { step: ReorderStep | null }) {
  if (!step) return <span className="size-2 shrink-0" aria-hidden="true" />;
  const tone = step.compatible === null ? "bg-cm-faint/40" : step.compatible ? "bg-cm-cyan" : "bg-cm-rose";
  const text = stepText(step);
  return (
    <Tip text={text}>
      <span className="relative flex size-2 shrink-0">
        <span className={`size-2 rounded-full ${tone} ${step.jump ? "ring-2 ring-cm-amber/70" : ""}`} aria-hidden="true" />
        <span className="sr-only">{text}</span>
      </span>
    </Tip>
  );
}
