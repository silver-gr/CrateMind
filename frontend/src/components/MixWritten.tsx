import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { apiMessage } from "../lib/facets";
import { elapsedText } from "../lib/fileImport";
import { Loader2 } from "../lib/icons";
import {
  basic, citationText, elapsed, exactText, metricText, more, panelDate,
  type Debrief, type PracticeItem, type WritingPreview,
} from "../lib/mixDebrief";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

const labels = { ...basic, ...more };

export function PracticeNotes({ items, data }: { items: PracticeItem[]; data: Debrief }) {
  return <section className="space-y-2">
    <h3 className="text-ui leading-5 font-semibold">Κείμενο από γλωσσικό μοντέλο</h3>
    <ol className="divide-y divide-cm-border">
      {items.map(item => {
        const row = data.rows[item.transition - 1], start = row.metrics.start;
        return <li key={item.transition + item.metric} className="space-y-1 py-3">
          <p className="text-xs leading-5 text-cm-muted tabular-nums" title={exactText(item.metric, item.value)}>
            Μετάβαση {item.transition} · {start != null && elapsed(start) + " · "}{citationText(item.metric, item.value, row.reference)}
          </p>
          <p className="text-sm leading-5">{item.exercise}</p>
        </li>;
      })}
    </ol>
  </section>;
}

type Sent = WritingPreview["transitions"][number];
/** One deck of a transition as it is sent: its part, and which of its two names the tags confirmed. */
function sentDeck(row: Sent, side: "a" | "b") {
  const deck = side.toUpperCase(), tags = row[side];
  const part = row.outgoing === deck ? " · εξερχόμενο" : row.incoming === deck ? " · εισερχόμενο" : "";
  const name = !tags ? "χωρίς όνομα: τα tags δεν επιβεβαιώνουν καλλιτέχνη και τίτλο"
    : tags.artist && tags.title ? tags.artist + " - " + tags.title
    : tags.title ? "τίτλος «" + tags.title + "» (ο καλλιτέχνης δεν επιβεβαιώνεται από τα tags)"
    : "καλλιτέχνης «" + tags.artist + "» (ο τίτλος δεν επιβεβαιώνεται από τα tags)";
  return "Deck " + deck + part + " · " + name;
}

export function OutgoingRequest({ preview }: { preview: WritingPreview }) {
  return <section className="space-y-4">
    <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-y-1 break-all text-ui leading-5">
      <dt className="text-cm-muted">Πάροχος</dt><dd>{preview.destination}</dd>
      <dt className="text-cm-muted">Μοντέλο</dt><dd>{preview.model}</dd>
    </dl>
    <p className="text-ui leading-5">Θα σταλούν οι οδηγίες και οι μετρήσεις που βλέπεις εδώ, με όσους καλλιτέχνες και τίτλους επιβεβαιώνουν τα tags. Αλλαγές που δεν ακούγονται μένουν έξω. Οι τιμές εδώ είναι στρογγυλεμένες, το αίτημα έχει τις ακριβείς. Δεν στέλνονται ήχος, διαδρομές αρχείων ή η καταγραφή.</p>
    <div className="space-y-1">
      <h3 className="text-ui leading-5 font-semibold">Μετρήσεις ανά μετάβαση</h3>
      <ol aria-label="Δεδομένα του session" className="divide-y divide-cm-border border-y border-cm-border">
        {preview.transitions.map(row => <li key={row.transition} className="space-y-2 py-3 text-xs leading-5">
          <div className="break-words">
            <p className="font-medium tabular-nums">Μετάβαση {row.transition}
              {row.metrics.start != null && row.metrics.end != null && " · " + elapsed(row.metrics.start) + "–" + elapsed(row.metrics.end)}</p>
            <p>{sentDeck(row, "a")}</p>
            <p>{sentDeck(row, "b")}</p>
          </div>
          <dl className="grid grid-cols-[repeat(2,round(down,calc((100%_-_16px)/2),1px))] gap-x-4 gap-y-2 tabular-nums sm:grid-cols-[repeat(4,round(down,calc((100%_-_48px)/4),1px))]">
            {Object.entries(row.metrics).filter(([k]) => k !== "start" && k !== "end").map(([k, v]) => <div key={k} title={exactText(k, v)}>
              <dt className="text-cm-muted">{labels[k as keyof typeof labels]}</dt><dd>{metricText(k, v)}</dd>
            </div>)}
          </dl>
        </li>)}
      </ol>
    </div>
    <div className="space-y-1">
      <h3 className="text-ui leading-5 font-semibold">Οδηγίες προς το μοντέλο</h3>
      <p aria-label="Οδηγίες προς το μοντέλο" className="select-text text-xs leading-5 break-words whitespace-pre-line text-cm-muted">{preview.instructions}</p>
    </div>
    <details className="text-xs leading-5">
      <summary className="cursor-pointer">Ολόκληρο το αίτημα (JSON)</summary>
      <pre aria-label="Ακριβές περιεχόμενο αποστολής" dir="ltr"
        className="mt-1 select-text rounded-lg border border-cm-border p-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{preview.body}</pre>
    </details>
    <p className="text-xs leading-5 text-cm-muted">Το κλειδί API χρησιμοποιείται για τη σύνδεση και δεν εμφανίζεται εδώ.</p>
  </section>;
}

/** The time since the work started, as m:ss; only this line redraws while it runs. */
function Elapsed() {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  return <>{elapsedText(now - start)}</>;
}

/** The body while the app or the model works. As `LoadingLine`, it shows only after 200 ms. Centred with rounding. */
export function Working({ label }: { label: string }) {
  return <div data-mix-working className="relative h-48 animate-in fade-in-0 duration-150 delay-200 fill-mode-backwards">
    <div className="absolute inset-x-0 top-16 space-y-3 text-center">
      <Loader2 aria-hidden="true" className="ml-[round(down,calc(50%_-_10px),1px)] block size-5 text-cm-muted motion-safe:animate-spin" />
      <div className="space-y-1">
        <p role="status" className="text-sm leading-5 font-medium">{label}</p>
        <p aria-hidden="true" className="text-sm leading-5 text-cm-muted tabular-nums"><Elapsed /></p>
      </div>
    </div>
  </div>;
}

/** In the pressed button, at a fixed place, so its label does not move: 16 px in a 32 px button. */
const spinner = <Loader2 aria-hidden="true" className="absolute top-2 left-3 motion-safe:animate-spin" />;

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
          {busy ? <Working key={busy} label={busy === "local" ? "Ετοιμάζεται η προεπισκόπηση…" : "Αναμονή απάντησης από το μοντέλο…"} />
            : preview ? <OutgoingRequest preview={preview} /> : saved && <PracticeNotes items={saved} data={data}/>}
          {preview && saved && <p className="text-xs leading-5 text-cm-muted">Το νέο κείμενο θα αντικαταστήσει το προηγούμενο αν επαληθευτούν οι μετρήσεις.</p>}
        </div>
        <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-cm-border px-6 py-3">
          <Button size="sm" className="w-28" variant="ghost" onClick={() => { setOpen(false); setPreview(null); }}>
            {preview ? "Ακύρωση" : "Κλείσιμο"}
          </Button>
          {available && (preview || busy === "send" ?
            <Button size="sm" className="relative w-56 disabled:opacity-100" disabled={busy !== null} onClick={() => void send()}>
              {busy && spinner}Αποστολή στο μοντέλο</Button> :
            <Button size="sm" className="relative w-56 disabled:opacity-100" disabled={busy !== null} variant="outline" onClick={() => void prepare()}>
              {busy && spinner}Νέο κείμενο…</Button>)}
        </footer>
      </DialogContent>
    </Dialog>
  </>;
}
