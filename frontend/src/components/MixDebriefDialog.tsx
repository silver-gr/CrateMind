import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { backupSize } from "../lib/backups";
import { recordingLog } from "../lib/mixCapture";
import {
  bandName, elapsed, gapName, metricText, numberText, panelDate, playedKey, relationName,
  type Debrief, type DebriefSummary, type Handover, type Journal, type Side,
} from "../lib/mixDebrief";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { LoadingLine } from "./ui/LoadingLine";

const title = "Απολογισμός μίξης";
const compact = "text-xs leading-5 text-cm-muted";
const figures = "font-mono text-xs leading-5 text-cm-text tabular-nums";
const detailColumns = "grid grid-cols-[150px_round(down,calc((100%_-_150px)/2),1px)_minmax(0,1fr)] gap-y-1";
const summaryColumns = "grid grid-cols-[minmax(0,1fr)_112px_108px_105px_106px_98px]";

function Value({ row, name, short = false }: { row: Handover; name: string; short?: boolean }) {
  const value = row.metrics[name];
  if (value != null) return <>{metricText(name, value)}</>;
  const reason = row.missing[name] ?? "δεν υπάρχει μέτρηση";
  return short ? <span className="block font-sans text-cm-muted" title={reason} aria-label={"άγνωστο · " + reason}>άγνωστο</span>
    : <>άγνωστο · {reason}</>;
}

function Details({ row }: { row: Handover }) {
  const pair = (label: string, render: (deck: Side) => ReactNode) => <>
    <dt className="text-cm-muted">{label}</dt>
    <dd className="min-w-0 pr-4">{render("a")}</dd><dd className="min-w-0">{render("b")}</dd>
  </>;
  return <div className="space-y-3 pb-5 pl-7 pr-3 text-xs leading-5">
    {row.partial && <p>Μερική καταγραφή · τα όρια της μετάβασης δεν μετρήθηκαν ολόκληρα.</p>}
    <dl className={detailColumns + " break-words tabular-nums"}>
      {pair("Κομμάτι", s => <>{s.toUpperCase()} · {row.decks[s].artist || "άγνωστο · λείπει ο καλλιτέχνης"} — {row.decks[s].title || "άγνωστο · λείπει ο τίτλος"}</>)}
      {pair("Bar στην αρχή", s => <Value row={row} name={"bar_" + s + "_start"} />)}
      {pair("Bar στο τέλος", s => <Value row={row} name={"bar_" + s + "_end"} />)}
      {pair("Φράση στην αρχή", s => <Value row={row} name={"phrase_" + s + "_start"} />)}
      {pair("Φράση στο τέλος", s => <Value row={row} name={"phrase_" + s + "_end"} />)}
      {pair("Αλλαγή tempo", s => <><Value row={row} name={"tempo_" + s} /> · {row.decks[s].rates.map(n => numberText(n, 4) + "×").join(" → ")}</>)}
      {pair("Τονικότητα", s => [...new Set(row.decks[s].keys.map(playedKey))].join(" → "))}
      {pair("Κινήσεις μίκτη", s => row.decks[s].manual.map(bandName).join(", ") || "καμία")}
      {pair("Αυτοματισμοί", s => row.decks[s].auto.map(bandName).join(", ") || "κανένας")}
    </dl>
    <dl className={detailColumns + " border-t border-cm-border pt-2 tabular-nums"}>
      <dt>Deck αναφοράς</dt><dd>{row.reference.toUpperCase()} · <Value row={row} name="bars" /></dd>
      <dd>Μαζί τα LOW · <Value row={row} name="low" /></dd>
      <dt>Απόκλιση beat</dt><dd className="pr-4"><Value row={row} name="offset" /></dd>
      <dd>Μεταβολή · <Value row={row} name="drift" /></dd>
      <dt>Sync</dt><dd><Value row={row} name="sync" /> {row.sync.length > 0 && "· " + row.sync.join(" / ")}</dd>
      <dd>Σχέση · {row.relations.map(relationName).join(", ")}</dd>
      <dt>Στάθμη από REC</dt><dd className="col-span-2"><Value row={row} name="level" /></dd>
    </dl>
  </div>;
}

function Transition({ row }: { row: Handover }) {
  const [open, setOpen] = useState(false);
  return <div className="border-t border-cm-border">
    <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}
      className={summaryColumns + " w-full items-start rounded-md py-3 text-left hover:bg-cm-contrast/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cm-muted"}>
      <div className="grid min-w-0 grid-cols-[28px_minmax(0,1fr)] pr-3 text-ui leading-5 font-medium">
        <span className="text-center text-cm-muted">{open ? "−" : "+"}</span>
        <div className="min-w-0">
          {(["a", "b"] as const).map(s => <div key={s} className="truncate">
            {s.toUpperCase()} · {row.decks[s].title || "άγνωστο · λείπει ο τίτλος"}{row.decks[s].artist && " — " + row.decks[s].artist}
          </div>)}
        </div>
      </div>
      <div className={figures}>{elapsed(row.metrics.start!)}<br/>{elapsed(row.metrics.end!)}</div>
      {["bars", "offset", "low", "level"].map(key =>
        <div className={figures} key={key}><Value row={row} name={key} short />
          {key === "bars" && row.partial && <div className="font-sans text-cm-muted">μερική</div>}
        </div>)}
    </button>
    {open && <Details row={row} />}
  </div>;
}

const basic = { bars: "Διάρκεια", offset: "Απόκλιση beat", drift: "Μεταβολή απόκλισης",
  sync: "Χρόνος με Sync", low: "Μαζί τα LOW", level: "Στάθμη από REC", tempo_a: "Tempo A", tempo_b: "Tempo B" };
const more = { start: "Αρχή", end: "Τέλος", bar_a_start: "Αρχικό bar A", bar_a_end: "Τελικό bar A",
  bar_b_start: "Αρχικό bar B", bar_b_end: "Τελικό bar B", phrase_a_start: "Φράση A · αρχή",
  phrase_a_end: "Φράση A · τέλος", phrase_b_start: "Φράση B · αρχή", phrase_b_end: "Φράση B · τέλος" };

function Medians({ recent }: { recent: DebriefSummary[] }) {
  const [all, setAll] = useState(false);
  const n = recent.length;
  if (!n) return null;
  const rows = all ? { ...basic, ...more } : basic;
  return <section className="space-y-2 pt-6">
    <div className="flex items-start justify-between">
      <h3 className="min-w-0 flex-1 text-sm leading-8 font-semibold">Διάμεσοι ανά session</h3>
      <Button className="w-48" size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(v => !v)}>
        {all ? "Βασικές μετρήσεις" : "Όλες οι μετρήσεις"}
      </Button>
    </div>
    <p className={compact}>Έως πέντε πρόσφατα session και το επιλεγμένο. Σε παρένθεση φαίνεται το πλήθος των μεταβάσεων με διαθέσιμη μέτρηση.</p>
    <div tabIndex={0} className="cm-no-scrollbar overflow-x-auto">
      <table className="table-fixed border-separate border-spacing-0 text-left text-xs leading-5 tabular-nums"
        style={{ width: "calc(180px + round(down, calc(100% - 180px), " + n + "px))", minWidth: 180 + n * 138 }}>
        <thead><tr className="text-cm-muted"><th scope="col" className="w-[180px] py-2">Μέτρηση</th>
          {recent.map(s => <th key={s.start} scope="col" className="py-2 font-medium">{panelDate(s.start)}<br/>{s.count === 1 ? "1 μετάβαση" : s.count + " μεταβάσεις"}</th>)}</tr></thead>
        <tbody>
          {Object.entries(rows).map(([name, label]) => <tr key={name}>
            <th scope="row" className="border-t border-cm-border py-1 font-normal text-cm-muted">{label}</th>
            {recent.map(s => {
              const m = s.medians[name];
              return <td key={s.start} className="border-t border-cm-border py-1 pr-2 align-top">
                {m?.value != null ? metricText(name, m.value) + " (" + m.n + ")" :
                  s.count ? "άγνωστο · " + (s.missing?.[name]?.join(" · ") || "λείπουν οι μετρήσεις") : "άγνωστο · χωρίς μεταβάσεις"}
              </td>;
            })}
          </tr>)}
          {all && <tr><th scope="row" className="align-top font-normal text-cm-muted">Σχέσεις τονικότητας</th>
            {recent.map(s => <td className="pr-2 align-top" key={s.start}>{Object.entries(s.keys).map(([relation, count]) =>
              <div key={relation}>{relationName(relation)} ({count})</div>)}{!s.count && "άγνωστο · χωρίς μεταβάσεις"}</td>)}</tr>}
          {all && (["a", "b"] as const).flatMap(side => (["manual", "auto"] as const).map(kind =>
            <tr key={side + kind}>
              <th scope="row" className="align-top font-normal text-cm-muted">{kind === "auto" ? "Αυτοματισμοί" : "Μίκτης"} {side.toUpperCase()}</th>
              {recent.map(s => <td key={s.start} className="pr-2 align-top">{!s.count ? "άγνωστο · χωρίς μεταβάσεις" : ["LOW", "MID", "HIGH", "FILTER"].map(b =>
                <div key={b}>{bandName(b)} ({s.movement[side + "_" + kind + "_" + b] ?? 0})</div>)}</td>)}
            </tr>))}
        </tbody>
      </table>
    </div>
  </section>;
}

export function ReportBody({ data }: { data: Debrief }) {
  return <>
    <p className={compact}>Ένδειξη ανά {data.precision_ms} ms · σφάλμα έως {data.noise_ms} ms στο 95% των μετρήσεων με συνθετικούς παλμούς. Θετική απόκλιση σημαίνει ότι το B αργεί σε σχέση με το A.</p>
    <p className={compact}>Η απόσταση από τη φράση είναι αρνητική πριν από τη γραμμή. Η διάρκεια μετριέται στο deck που ακουγόταν πρώτο.</p>
    {(data.gaps.length > 0 || data.unclosed > 0) && <details className="my-3 text-xs leading-5">
      <summary className="cursor-pointer">Κενά καταγραφής · {data.gaps.length} · Τμήματα χωρίς καταγεγραμμένη λήξη · {data.unclosed}</summary>
      {data.gaps.map((g, i) => <p key={i}>{g.start != null ? elapsed((g.start - data.start) / 1000) + " · " : ""}
        {gapName(g.reason)}{g.count != null ? " · " + g.count + " δείγματα" : ""}</p>)}
    </details>}
    {data.rows.length ? <div className="cm-no-scrollbar mt-4 overflow-x-auto" tabIndex={0}>
      <div className="min-w-[812px]">
        <div className={summaryColumns + " pb-2 text-xs leading-5 text-cm-muted"} aria-hidden="true">
          <div className="pl-7">Κομμάτια</div><div>Αρχή / τέλος</div><div>Διάρκεια</div><div>Beat</div><div>Μαζί τα LOW</div><div>Διαφορά LU</div>
        </div>
        {data.rows.map((row, i) => <Transition key={row.start + "-" + i} row={row}/>)}
      </div>
    </div> : <p className="py-6 text-sm leading-5">Δεν καταγράφηκε ταυτόχρονη αναπαραγωγή και στα δύο decks για τουλάχιστον 100 ms.</p>}
    <Medians recent={data.recent}/>
  </>;
}

type Props = { playId?: number; onClose(): void; onDelete?(id: string): void };

export default function MixDebriefDialog({ playId, onClose, onDelete }: Props) {
  const [data, setData] = useState<Debrief | null>(null);
  const [logs, setLogs] = useState<Journal[] | null>(null);
  const [error, setError] = useState("");
  const [ask, setAsk] = useState<Journal | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError(""); setAsk(null); setLogs(null); setData(null);
    const task = playId == null ? api.unlinkedMixLogs(signal).then(files => { if (!signal.aborted) setLogs(files); })
      : api.mixDebrief(playId, signal).then(result => { if (!signal.aborted) { setData(result); setLogs(result.logs); } });
    void task.catch(() => { if (!signal.aborted) setError("Δεν φορτώθηκε η καταγραφή μίξης."); });
    return () => controller.abort();
  }, [playId, revision]);
  async function remove(file: Journal) {
    if (busy) return;
    if (recordingLog() === file.id) { setError("Η καταγραφή βρίσκεται σε εξέλιξη."); return; }
    setBusy(true);
    try {
      await api.deleteMixLog(file);
      onDelete?.(file.id);
      if (playId != null && logs?.length === 1) onClose(); else refresh(v => v + 1);
    } catch { setError("Η καταγραφή άλλαξε ή δεν ήταν διαθέσιμη. Δεν διαγράφηκε."); }
    finally { setBusy(false); }
  }
  return <Dialog open onOpenChange={v => { if (!v && !busy) onClose(); }}>
    <DialogContent data-mix-dialog className="[&_[data-slot=dialog-close]_.sr-only]:top-0 [&_[data-slot=dialog-close]_.sr-only]:left-0 flex max-h-[min(876px,calc(100dvh-40px))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(1060px,calc(100vw-32px))]">
      <header className="shrink-0 border-b border-cm-border px-6 py-4 pr-14">
        <DialogTitle className="leading-6">{playId != null ? title : "Καταγραφές χωρίς session"}</DialogTitle>
        <DialogDescription className="mt-1 text-xs leading-5">
          {data ? panelDate(data.start) + " · " + elapsed((data.end - data.start) / 1000) + " · " + (data.rows.length === 1 ? "1 μετάβαση" : data.rows.length + " μεταβάσεις") +
            " · " + backupSize(data.logs.reduce((sum, f) => sum + f.size, 0)) :
            playId == null ? "Εδώ εμφανίζονται καταγραφές που δεν συνδέονται με το Ιστορικό." : "Οι κινήσεις των decks και του μίκτη."}
        </DialogDescription>
      </header>
      <div className="cm-no-scrollbar min-h-0 overflow-y-auto overscroll-contain px-6 py-4">
        {error && <div role="alert" className="space-y-2 text-sm leading-5"><p>{error}</p>
          <Button size="sm" variant="outline" className="w-40" onClick={() => refresh(v => v + 1)}>Ανανέωση</Button></div>}
        {!error && !logs && <LoadingLine label="Φόρτωση καταγραφής…" />}
        {logs?.some(file => file.id === recordingLog()) &&
          <Button size="sm" className="mb-2 w-52" variant="outline" onClick={() => refresh(v => v + 1)}>Ανανέωση καταγραφής</Button>}
        {data && <ReportBody data={data}/>}
        {logs && logs.length === 0 && <p className={compact}>Δεν υπάρχουν ασύνδετες καταγραφές.</p>}
        {logs?.map(file => <div className="mt-4 border-t border-cm-border pt-4 text-xs leading-5" key={file.id}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-[1_1_280px] leading-8">Τελευταίο δείγμα · {file.last ? panelDate(file.last) : "άγνωστο · χωρίς χρονική σήμανση"} · {backupSize(file.size)}</div>
            <Button data-mix-delete className="w-48" size="sm" variant="outline" onClick={() => setAsk(file)} disabled={busy || recordingLog() === file.id}>
              {recordingLog() === file.id ? "Σε εξέλιξη" : "Διαγραφή καταγραφής"}</Button>
          </div>
          {ask?.id === file.id && <div className="scroll-mb-4 space-y-2 pt-2" role="group" aria-label="Διαγραφή καταγραφής"
            ref={box => { if (box) box.scrollIntoView({ block: "nearest" }); }}>
            <p>Θα διαγραφεί ολόκληρη η καταγραφή. Οι αναπαραγωγές και τα αρχεία ήχου παραμένουν. Παλαιότερα αντίγραφα ασφαλείας μπορεί να περιέχουν την καταγραφή.</p>
            {file.sessions.length > 0 && <p>Επηρεάζονται τα session · {file.sessions.map(panelDate).join(" · ")}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button className="w-28" size="sm" variant="ghost" disabled={busy} onClick={() => setAsk(null)}>Ακύρωση</Button>
              <Button data-mix-confirm className="w-48" size="sm" variant="soft" disabled={busy} onClick={() => void remove(file)}>Οριστική διαγραφή</Button>
            </div>
          </div>}
        </div>)}
      </div>
    </DialogContent>
  </Dialog>;
}
