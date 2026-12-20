import { useState } from "react";
import { api } from "../lib/api";
import { apiMessage } from "../lib/facets";
import {
  basic, elapsed, metricText, more, panelDate,
  type Debrief, type PracticeItem, type WritingPreview,
} from "../lib/mixDebrief";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { LoadingLine } from "./ui/LoadingLine";

const labels = { ...basic, ...more };

export function PracticeNotes({ items, data }: { items: PracticeItem[]; data: Debrief }) {
  return <section className="space-y-2">
    <h3 className="text-ui leading-5 font-semibold">Κείμενο από γλωσσικό μοντέλο</h3>
    <ol className="divide-y divide-cm-border">
      {items.map(item => {
        const start = data.rows[item.transition - 1].metrics.start;
        return <li key={item.transition + item.metric} className="space-y-1 py-3">
          <p className="text-xs leading-5 text-cm-muted tabular-nums">
            Μετάβαση {item.transition} · {start != null && elapsed(start) + " · "}
            {labels[item.metric]} · {metricText(item.metric, item.value)}
          </p>
          <p className="text-sm leading-5">{item.exercise}</p>
        </li>;
      })}
    </ol>
  </section>;
}

export function OutgoingRequest({ preview }: { preview: WritingPreview }) {
  return <section className="space-y-3">
    <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-y-1 break-all text-ui leading-5">
      <dt className="text-cm-muted">Πάροχος</dt><dd>{preview.destination}</dd>
      <dt className="text-cm-muted">Μοντέλο</dt><dd>{preview.model}</dd>
    </dl>
    <p className="text-ui leading-5">Θα σταλούν οι παρακάτω μετρήσεις, μαζί με τους καλλιτέχνες και τους τίτλους που επιβεβαιώθηκαν από τα tags. Δεν στέλνονται ήχος, διαδρομές αρχείων ή η καταγραφή.</p>
    <ol tabIndex={0} aria-label="Δεδομένα του session"
      className="cm-no-scrollbar max-h-40 divide-y divide-cm-border overflow-y-auto overscroll-contain border-y border-cm-border">
      {preview.transitions.map(row => <li key={row.transition} className="space-y-1 py-2 text-xs leading-5">
        <p className="break-words font-medium">Μετάβαση {row.transition}
          {(["a", "b"] as const).map(s => row[s] && " · " + s.toUpperCase() + " · " +
            [row[s].artist, row[s].title].filter(Boolean).join(" — "))}
        </p>
        <p className="text-cm-muted tabular-nums">
          {Object.entries(row.metrics).map(([k, v]) => labels[k as keyof typeof labels] + " " + metricText(k, v)).join(" · ")}
        </p>
      </li>)}
    </ol>
    <h3 className="text-ui leading-5 font-semibold">Οδηγίες και πλήρες αίτημα</h3>
    <pre tabIndex={0} aria-label="Ακριβές περιεχόμενο αποστολής" dir="ltr"
      className="cm-no-scrollbar max-h-56 select-text overflow-y-auto overscroll-contain rounded-lg border border-cm-border p-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{preview.body}</pre>
    <p className="text-xs leading-5 text-cm-muted">Το κλειδί API χρησιμοποιείται για τη σύνδεση και δεν εμφανίζεται εδώ.</p>
  </section>;
}

/** A separate dialog keeps suggestions out of the measured report. No request on mount. */
export function MixWritten({ data, playId }: { data: Debrief; playId: number }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(data.written);
  const [preview, setPreview] = useState<WritingPreview | null>(null);
  const [busy, setBusy] = useState<"local" | "send" | null>(null);
  const [error, setError] = useState(data.written_error);
  const available = data.can_write && data.rows.length > 0;
  if (!available && !saved && !error) return null;

  async function prepare() {
    setError(undefined);
    setPreview(null);
    setBusy("local");
    try {
      setPreview(await api.previewMixWriting(playId, data.revision));
    } catch (e) {
      setError(apiMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    if (!preview || busy) return;
    setPreview(null);
    setBusy("send");
    try {
      const result = await api.writeMixDebrief(preview.token);
      setSaved(result.written);
    } catch (e) {
      setError(apiMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return <>
    <Button size="xs" className="w-48" variant="outline" data-mix-written onClick={() => {
      setOpen(true);
      if (available && !saved && !busy) void prepare();
    }}>Γραπτός απολογισμός</Button>
    <Dialog open={open} onOpenChange={v => { setOpen(v); if (!v) setPreview(null); }}>
      <DialogContent data-mix-writing className="[&_[data-slot=dialog-close]_.sr-only]:top-0 [&_[data-slot=dialog-close]_.sr-only]:left-0 flex max-h-[calc(100dvh-40px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(760px,calc(100vw-32px))]">
        <header className="shrink-0 border-b border-cm-border px-6 py-4 pr-14">
          <DialogTitle className="leading-6">{preview ? "Προεπισκόπηση αποστολής" : "Γραπτός απολογισμός"}</DialogTitle>
          <DialogDescription className="mt-1 text-xs leading-5">
            {panelDate(data.start)} · {preview ? "Η προεπισκόπηση ισχύει για μία αποστολή μέσα σε πέντε λεπτά." :
              saved && !busy ? "Αποθηκεύτηκε με τις μετρήσεις αυτού του session." : "Ασκήσεις για τη μίξη σου"}
          </DialogDescription>
        </header>
        <div className="cm-no-scrollbar min-h-0 space-y-3 overflow-y-auto overscroll-contain px-6 py-4">
          {error && <p role="alert" className="text-ui leading-5">{error}</p>}
          {busy ? <LoadingLine className="justify-start py-4 leading-5" label={busy === "local" ? "Ετοιμάζεται η προεπισκόπηση…" : "Αναμονή απάντησης από το μοντέλο…"} />
            : preview ? <OutgoingRequest preview={preview} /> : saved && <PracticeNotes items={saved} data={data}/>}
          {preview && saved && <p className="text-xs leading-5 text-cm-muted">Το νέο κείμενο θα αντικαταστήσει το προηγούμενο αν επαληθευτούν οι μετρήσεις.</p>}
        </div>
        <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-cm-border px-6 py-3">
          <Button size="sm" className="w-28" variant="ghost" onClick={() => { setOpen(false); setPreview(null); }}>
            {preview ? "Ακύρωση" : "Κλείσιμο"}
          </Button>
          {available && !busy && (preview ?
            <Button size="sm" className="w-52" onClick={() => void send()}>Αποστολή στο μοντέλο</Button> :
            <Button size="sm" className="w-52" variant="outline" onClick={() => void prepare()}>Νέα προεπισκόπηση</Button>)}
        </footer>
      </DialogContent>
    </Dialog>
  </>;
}
