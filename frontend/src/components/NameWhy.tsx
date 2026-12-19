/** «Γιατί αυτό το όνομα»: why a track shows the name it shows. Mounted in the inspector's «Στοιχεία αρχείου»
 *  (ProfileEditor); loaded from `GET /api/names/tracks/{id}` when that section opens (at once anywhere else).
 *  `onChanged` tells the host that a correction, an undo or an «Εντάξει» changed the track's shown name, so it
 *  can load the track again. With «Καθαρά ονόματα» off the block shows nothing. Pure logic: lib/nameWhy.ts. */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { apiMessage } from "../lib/facets";
import { Pencil } from "../lib/icons";
import {
  correctionProblem,
  correctionStart,
  fieldLabel,
  FOLDER_LABEL,
  groupSteps,
  nameLine,
  noRowText,
  rawLines,
  ruleLabel,
  shownArtist,
  splitLine,
  statusLine,
  undoLabel,
  UNREADABLE_TEXT,
  whyActions,
} from "../lib/nameWhy";
import type { NameStatus, NameWhy as NameWhyData } from "../lib/types";
import type { ChipTone } from "../lib/queryChips";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FileFact } from "./TrackFileFacts";
import { SmartChip } from "./ui/SmartChip";

const STATUS_TONE: Record<NameStatus, ChipTone> = { sure: "muted", look: "amber", open: "rose", none: "muted", hand: "cyan" };

export type Draft = { artist: string; title: string };

export interface NameWhyViewProps {
  why: NameWhyData;
  busy?: boolean;
  /** The open correction form, or null. */
  draft?: Draft | null;
  onDraft?: (draft: Draft | null) => void;
  onSave?: (draft: Draft) => void;
  onUndo?: () => void;
  onAccept?: () => void;
  /** «Είναι ένας καλλιτέχνης» / «Είναι δύο καλλιτέχνες» for the track's artist folder. */
  onSplit?: (value: "one" | "two") => void;
}

/** The block itself, without loading (tests render it with a hand-made payload). */
export function NameWhyView({ why, busy = false, draft = null, onDraft, onSave, onUndo, onAccept, onSplit }: NameWhyViewProps) {
  const correctRef = useRef<HTMLButtonElement>(null);
  const closedByKey = useRef(false);
  useEffect(() => {
    // Escape closed the form: the focus goes back to «Διόρθωση», which is mounted again by now.
    if (!draft && closedByKey.current) {
      closedByKey.current = false;
      correctRef.current?.focus();
    }
  }, [draft]);
  if (!why.on) return null;
  const actions = whyActions(why);
  const status = statusLine(why);
  const split = splitLine(why);
  const problem = draft ? correctionProblem(why, draft.artist, draft.title) : null;
  return (
    <section aria-label="Γιατί αυτό το όνομα" className="space-y-2.5 text-ui wrap-anywhere text-cm-text">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <h3 className="text-ui leading-5 font-semibold text-cm-text">Γιατί αυτό το όνομα</h3>
        {status && why.status && <SmartChip className="max-w-full whitespace-normal" tone={STATUS_TONE[why.status]}>{status}</SmartChip>}
        {why.accepted && <SmartChip tone="chartreuse">Εντάξει</SmartChip>}
      </div>
      {!why.has_row ? (
        <p>{noRowText(why)}</p>
      ) : (
        <dl className="space-y-2">
          <div>
            <dt className="sr-only">Όνομα</dt>
            <dd className="select-text text-sm font-medium">{nameLine(shownArtist(why), why.title)}</dd>
          </div>
          {why.open_question && <FileFact label="Ερώτηση">{why.open_question}</FileFact>}
          {groupSteps(why.steps).map((group, i) => (
            <div key={group.label ?? `rest-${i}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <dt className={group.label ? "micro-label text-cm-muted" : "sr-only"}>{group.label ?? "Στοιχεία"}</dt>
              {group.label === FOLDER_LABEL && why.folder && <dd className="select-text font-medium">{why.folder}</dd>}
              {group.steps.map((step, j) => (
                <dd key={`${step.rule}-${j}`} className="w-full text-xs leading-relaxed text-pretty text-cm-muted">
                  {step.text} {step.rule && <span className="inline-block text-2xs font-medium">{ruleLabel(step.rule)}</span>}
                </dd>
              ))}
            </div>
          ))}
          {why.facts.map((fact, i) => <FileFact key={`${fact.label}-${i}`} label={fact.label}>{fact.value}</FileFact>)}
          {why.folder && !why.steps.some(s => fieldLabel(s.field) === FOLDER_LABEL) && <FileFact label={FOLDER_LABEL}>{why.folder}</FileFact>}
          {split && (
            <div>
              <dt className="micro-label text-cm-muted">{split.label}</dt>
              <dd className="flex flex-wrap items-center gap-1.5">
                <span>{split.value}</span>
                <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => onSplit?.(split.next)}>{split.button}</Button>
              </dd>
            </div>
          )}
        </dl>
      )}
      {why.has_row && (
        <p>
          <span className="block text-xs text-cm-muted">Με κλειστά τα καθαρά ονόματα</span>
          <span className="select-text font-medium">{nameLine(why.off_artist, why.off_title)}</span>
        </p>
      )}
      {why.change && (
        <p>
          <span className="block text-xs text-cm-muted">Πριν την τελευταία αλλαγή</span>
          <span className="select-text font-medium">{nameLine(why.change.prev_artist, why.change.prev_title)}</span>
          {why.change.cause_text && <> ({why.change.cause_text})</>}
        </p>
      )}
      {why.note && <p>{why.note}</p>}
      {(actions.accept || actions.correct || actions.undo) && !draft && (
        <div className="flex flex-wrap gap-1.5">
          {actions.accept && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onAccept}>Εντάξει</Button>}
          {actions.correct && (
            <Button ref={correctRef} type="button" size="sm" variant="outline" disabled={busy} onClick={() => onDraft?.(correctionStart(why))}>
              <Pencil aria-hidden="true" />
              Διόρθωση
            </Button>
          )}
          {actions.undo && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onUndo}>{undoLabel(why)}</Button>}
        </div>
      )}
      {draft && (
        <form
          className="space-y-1.5"
          onSubmit={e => {
            e.preventDefault();
            if (!problem) onSave?.(draft);
          }}
          onKeyDown={e => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            closedByKey.current = true;
            onDraft?.(null);
          }}
        >
          <Input autoFocus aria-label="Καλλιτέχνης" placeholder="Καλλιτέχνης" value={draft.artist} disabled={busy}
            onChange={e => onDraft?.({ ...draft, artist: e.target.value })} onClear={() => onDraft?.({ ...draft, artist: "" })} />
          <Input aria-label="Τίτλος" placeholder="Τίτλος" value={draft.title} disabled={busy}
            onChange={e => onDraft?.({ ...draft, title: e.target.value })} onClear={() => onDraft?.({ ...draft, title: "" })} />
          {problem && <p className="text-cm-faint">{problem}</p>}
          <div className="flex gap-1.5">
            <Button type="submit" size="sm" disabled={busy || problem !== null}>Αποθήκευση</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onDraft?.(null)}>Άκυρο</Button>
          </div>
        </form>
      )}
      {why.raw.state !== null && (
        <div className="space-y-2 border-t border-cm-border pt-3">
          <h4 className="text-ui leading-5 font-semibold text-cm-text">Tags αρχείου</h4>
          <dl className="space-y-1.5">
            {rawLines(why.raw).map(line => <FileFact key={line.label} label={line.label}>{line.value}</FileFact>)}
          </dl>
          {why.raw.state === "unreadable" && <p>{UNREADABLE_TEXT}</p>}
        </div>
      )}
    </section>
  );
}

/** Opens with its `<details>` parent; true when there is none. */
function useOpenWithDetails(ref: RefObject<HTMLElement | null>): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const details = ref.current?.closest("details");
    if (!details) {
      setOpen(true);
      return;
    }
    const sync = () => setOpen(details.open);
    sync();
    details.addEventListener("toggle", sync);
    return () => details.removeEventListener("toggle", sync);
  }, [ref]);
  return open;
}

export function NameWhy({ trackId, onChanged, className }: { trackId: number; onChanged?: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const open = useOpenWithDetails(ref);
  const [why, setWhy] = useState<NameWhyData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setWhy(await api.nameWhy(trackId));
      setFailed(null);
    } catch (error) {
      setFailed(apiMessage(error));
    }
  }, [trackId]);

  useEffect(() => {
    setWhy(null);
    setDraft(null);
    setFailed(null);
  }, [trackId]);

  useEffect(() => {
    if (open && why === null && failed === null) void load();
  }, [open, why, failed, load]);

  const act = async (write: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await write();
      toast.success(done);
      setDraft(null);
      await load();
      onChanged?.();
    } catch (error) {
      toast.error(apiMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={ref} className={className}>
      {failed && <p className="text-cm-muted">Η εξήγηση του ονόματος δεν φορτώθηκε: {failed}</p>}
      {why && (
        <NameWhyView
          why={why}
          busy={busy}
          draft={draft}
          onDraft={setDraft}
          onSave={d => void act(() => api.correctTrackName(trackId, d.artist.trim(), d.title.trim()), "Η διόρθωση αποθηκεύτηκε.")}
          onUndo={() => {
            const id = why.decision?.id;
            if (id !== undefined) void act(() => api.undoNameAnswer(id), "Αναιρέθηκε.");
          }}
          onAccept={() => void act(() => api.acceptNames({ track_ids: [trackId], dry_run: false }), "Σημειώθηκε ως εντάξει.")}
          onSplit={value => void act(() => api.splitTrackArtist(trackId, value), "Σημειώθηκε· η λίστα καλλιτεχνών ενημερώνεται σε λίγο.")}
        />
      )}
    </div>
  );
}
