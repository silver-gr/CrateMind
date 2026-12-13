import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { bpmChangeText, bpmFieldsOf, createOctaveController, isTypedBpm, notifyBpmUpdated, parseTypedBpm, typedUndoPlan, undoPlan, TYPED_BPM_BOUNDS, type BpmAction } from "../lib/bpmUpdates";
import { cn } from "../lib/cn";
import { Hint } from "./ui/tooltip";
import { apiMessage } from "../lib/facets";
import { Pencil, RotateCcw } from "../lib/icons";
import { effectiveBpm } from "../lib/tempo";
import type { BpmUpdate, Track } from "../lib/types";

const SAFE = "Αποθηκεύεται μόνο στο CrateMind, όχι στα tags ή στο djay";
type Action = BpmAction;
type Request = { trackId: number; name: string; before: number | null; source: string | null; action: Action };

const send = ({ trackId, action }: Pick<Request, "trackId" | "action">): Promise<BpmUpdate> =>
  action === "reset" ? api.resetBpm(trackId) : isTypedBpm(action) ? api.setBpmValue(trackId, action.value) : api.setBpmOctave(trackId, action);

function publish(result: BpmUpdate) {
  notifyBpmUpdated(result.track_id, bpmFieldsOf(result));
}

/** Toast «Αναίρεση»: for a manual old value the inverse factor (or, after a typed BPM, that value typed back), else a
 *  reset. It works after the buttons unmount. */
function undo(request: Request) {
  if (request.action === "reset") return;
  const plan = isTypedBpm(request.action) ? null : undoPlan(request.source, request.action);
  const action: Action = plan ? (plan.kind === "reset" ? "reset" : plan.factor) : typedUndoPlan(request.source, request.before);
  send({ trackId: request.trackId, action }).then(publish, error => { toast.error(apiMessage(error)); });
}

function requestFor(track: Track, action: Action): Request {
  const name = `${track.artist ? `${track.artist} – ` : ""}${track.title || track.file_name}`;
  return { trackId: track.id, name, before: effectiveBpm(track), source: track.bpm_consensus_sources ?? null, action };
}

/** Publishes a finished change and toasts it, with «Αναίρεση» for ×½ / ×2. */
function announce(result: BpmUpdate, request: Request) {
  const reset = request.action === "reset";
  publish(result);
  toast.info(bpmChangeText(request.action, request.before, result.effective_bpm), {
    description: (
      <>
        <span className="block truncate text-cm-text/80">{request.name}</span>
        <span className="block">{reset ? "Ισχύει ξανά το αυτόματο BPM." : "Αποθηκεύτηκε μόνο στο CrateMind, όχι στα tags ή στο djay."}</span>
      </>
    ),
    action: reset ? undefined : { label: "Αναίρεση", onClick: () => undo(request) },
  });
}

/** The buttons' change for one press elsewhere (the track menu): same request, toast and «Αναίρεση». */
export function changeBpm(track: Track, action: Action, onDone?: () => void): void {
  const request = requestFor(track, action);
  send(request).then(result => announce(result, request)).then(() => onDone?.(), error => { toast.error(apiMessage(error)); });
}

/** The tracks of a selection one press can change: ×½ and ×2 need a BPM, a reset a BPM set by hand. */
export function bpmTargets(tracks: readonly Track[], action: Action): Track[] {
  return tracks.filter(track => action === "reset" ? !!track.bpm_consensus_sources?.startsWith("manual:") : effectiveBpm(track) != null);
}

const MANY_LABEL: Record<string, string> = { "0.5": "Μισό BPM (×½)", "2": "Διπλό BPM (×2)", reset: "Επαναφορά αυτόματου BPM" };

/**
 * ×½, ×2 or a reset for a whole selection (the selection menu; v1.0 audit, should 32): one request per track, in turn, the
 * same route as the single change, then ONE toast with the counts and one «Αναίρεση» for all of them.
 */
export async function changeBpmMany(tracks: readonly Track[], action: Action, onDone?: (ids: number[]) => void): Promise<void> {
  const requests = bpmTargets(tracks, action).map(track => requestFor(track, action));
  const done: Request[] = [];
  let failed = 0;
  for (const request of requests) {
    try { publish(await send(request)); done.push(request); }
    catch { failed += 1; }
  }
  const skipped = tracks.length - requests.length;
  const notes = [
    failed > 0 ? `Δεν άλλαξαν ${failed.toLocaleString("el-GR")} (σφάλμα).` : null,
    skipped > 0 ? `${skipped.toLocaleString("el-GR")} ${action === "reset" ? "δεν είχαν BPM με το χέρι" : "δεν έχουν BPM"}.` : null,
    action === "reset" ? null : "Αποθηκεύτηκε μόνο στο CrateMind, όχι στα tags ή στο djay.",
  ].filter(Boolean).join(" ");
  if (done.length === 0) { toast.error(`${MANY_LABEL[String(action)]}: δεν άλλαξε κανένα κομμάτι.`, { description: notes || undefined }); return; }
  toast.info(`${MANY_LABEL[String(action)]} σε ${done.length.toLocaleString("el-GR")} ${done.length === 1 ? "κομμάτι" : "κομμάτια"}`, {
    description: notes || undefined,
    action: action === "reset" ? undefined : { label: "Αναίρεση", onClick: () => done.forEach(undo) },
  });
  onDone?.(done.map(request => request.trackId));
}

/** «×½ / ×2» and «Επαναφορά BPM» for one track: deck, «Χαρακτηρισμός tracks» and the Library card. The full-size row
 *  (not the deck's compact one) also has the pencil: a BPM typed by hand, for a track whose tempo no octave fixes. */
export function BpmOctaveButtons({ track, compact = false }: { track: Track; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const halfRef = useRef<HTMLButtonElement>(null);
  const resetRef = useRef<HTMLButtonElement>(null);
  const [controller] = useState(() => createOctaveController<Request>({
    send,
    onDone: (result, request) => {
      setBusy(false);
      // The reset button unmounts once the BPM is automatic again; keep the keyboard focus nearby.
      if (request.action === "reset" && document.activeElement === resetRef.current) halfRef.current?.focus();
      announce(result, request);
    },
    onError: error => {
      setBusy(false);
      toast.error(apiMessage(error));
    },
  }));
  const bpm = effectiveBpm(track);
  const manual = !!track.bpm_consensus_sources?.startsWith("manual:");
  const trigger = (action: Action, event: MouseEvent) => {
    if (busy || event.detail > 1) return; // in flight, or the second click of a double click
    if (controller.trigger(requestFor(track, action))) setBusy(true);
  };
  // The typed BPM: the pencil swaps the buttons for one field; Enter writes, Escape or leaving the field cancels.
  const [typed, setTyped] = useState<string | null>(null);
  const pencilRef = useRef<HTMLButtonElement>(null);
  const backToPencil = useRef(false); // Enter and Escape hand the keyboard focus back to the pencil; a blur does not
  useEffect(() => {
    if (typed == null && backToPencil.current) { backToPencil.current = false; pencilRef.current?.focus(); }
  }, [typed]);
  const closeTyped = () => { backToPencil.current = true; setTyped(null); };
  const submitTyped = (event: FormEvent) => {
    event.preventDefault();
    const value = parseTypedBpm(typed ?? "");
    if (value == null) { toast.error(`Γράψε ένα BPM από ${TYPED_BPM_BOUNDS[0]} έως ${TYPED_BPM_BOUNDS[1]}, π.χ. 174 ή 174,5.`); return; }
    closeTyped();
    if (!busy && controller.trigger(requestFor(track, { value }))) setBusy(true);
  };
  if (typed != null) {
    return (
      <form onSubmit={submitTyped} className="inline-flex items-center gap-1">
        <input
          autoFocus
          inputMode="decimal"
          aria-label="BPM με το χέρι"
          placeholder="BPM"
          value={typed}
          maxLength={6}
          onChange={event => setTyped(event.target.value)}
          onBlur={() => setTyped(null)}
          onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); closeTyped(); } }}
          className="h-6 w-16 rounded-md border border-cm-cyan/40 bg-cm-contrast/5 px-1.5 text-center font-mono text-xs tabular-nums text-cm-text outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan"
        />
      </form>
    );
  }
  const button = cn(
    "inline-flex cursor-pointer items-center justify-center rounded-md border border-cm-contrast/10 bg-cm-contrast/5 font-mono text-cm-muted transition",
    "hover:border-cm-cyan/40 hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan disabled:cursor-default disabled:opacity-40 aria-disabled:cursor-default aria-disabled:opacity-40",
    compact ? "h-5 min-w-5 px-1 text-2xs" : "h-6 min-w-[22px] px-1 text-xs",
  );
  // In flight: aria-disabled, not `disabled`, which would drop the keyboard focus from the pressed button.
  const inFlight = busy || undefined;
  return (
    <span className={cn("inline-flex items-center", compact ? "gap-1" : "flex-wrap gap-px")}>
      <Hint text={SAFE}><button ref={halfRef} type="button" className={button} disabled={bpm == null} aria-disabled={inFlight} onClick={e => trigger(0.5, e)} aria-label="Μισό BPM">×½</button></Hint>
      <Hint text={SAFE}><button type="button" className={button} disabled={bpm == null} aria-disabled={inFlight} onClick={e => trigger(2, e)} aria-label="Διπλό BPM">×2</button></Hint>
      {!compact && (
        <Hint text={`Γράψε το BPM με το χέρι. ${SAFE}`}>
          <button ref={pencilRef} type="button" className={button} aria-disabled={inFlight} aria-label="BPM με το χέρι"
            onClick={() => { if (!busy) setTyped(bpm == null ? "" : String(Math.round(bpm * 100) / 100)); }}>
            <Pencil aria-hidden="true" className="size-3" />
          </button>
        </Hint>
      )}
      {manual && (
        <Hint text={`Επιστροφή στο αυτόματο BPM. ${SAFE}`}>
          <button ref={resetRef} type="button" className={button} aria-disabled={inFlight} onClick={e => trigger("reset", e)} aria-label="Επαναφορά BPM">
            {/* An icon on the card too since 2026-12-10, so the BPM side is at most four small buttons; the name is its label. */}
            <RotateCcw aria-hidden="true" className="size-3" />
          </button>
        </Hint>
      )}
    </span>
  );
}
