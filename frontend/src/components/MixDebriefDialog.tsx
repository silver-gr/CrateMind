import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { backupSize } from "../lib/backups";
import { recordingLog } from "../lib/mixCapture";
import {
  bandName, basic, more, elapsed, exactText, gapReport, metricText, numberText, panelDate, phraseText, playedKey, relationName,
  tableColumns, trackLabel,
  type Debrief, type DebriefSummary, type Handover, type Journal, type Side,
} from "../lib/mixDebrief";
import { MixWritten } from "./MixWritten";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { LoadingLine } from "./ui/LoadingLine";

const title = "Απολογισμός μίξης";
const compact = "text-xs leading-5 text-cm-muted";
const figures = "text-xs leading-5 text-cm-text tabular-nums";
const detailColumns = "grid grid-cols-[150px_round(down,calc((100%_-_150px)/2),1px)_minmax(0,1fr)] gap-y-1";
type Columns = ReturnType<typeof tableColumns>["shown"];
/** 283 px or more for the names, 112 px for the times, then a fixed width per column that has a value somewhere. */
const summaryGrid = (columns: Columns) => ({ gridTemplateColumns: `minmax(0,1fr) 112px ${columns.map(c => c.width + "px").join(" ")}` });

function Value({ row, name, short = false }: { row: Handover; name: string; short?: boolean }) {
  const value = row.metrics[name];
  if (value != null) return <>{name.startsWith("phrase") ? phraseText(value, true) : metricText(name, value)}</>;
  const reason = row.missing[name] ?? "δεν υπάρχει μέτρηση";
  return short ? <span className="block text-cm-muted" title={reason} aria-label={"άγνωστο · " + reason}>άγνωστο</span>
    : <>άγνωστο · {reason}</>;
}

function Details({ row }: { row: Handover }) {
  const pair = (label: string, render: (deck: Side) => ReactNode, metric?: (deck: Side) => string) => {
    const exact = (deck: Side) => metric && exactText(metric(deck), row.metrics[metric(deck)]);
    return <>
      <dt className="text-cm-muted">{label}</dt>
      <dd className="min-w-0 pr-4" title={exact("a")}>{render("a")}</dd><dd className="min-w-0" title={exact("b")}>{render("b")}</dd>
    </>;
  };
  const bars = (label: string, name: string, edge: string) =>
    pair(label, s => <Value row={row} name={`${name}_${s}_${edge}`} />, s => `${name}_${s}_${edge}`);
  return <div className="space-y-3 pb-5 pl-7 pr-3 text-xs leading-5">
    {row.partial && <p>Μερική καταγραφή · τα όρια της μετάβασης δεν μετρήθηκαν ολόκληρα.</p>}
    <dl className={detailColumns + " break-words tabular-nums"}>
      {pair("Κομμάτι", s => <>{s.toUpperCase()} · {trackLabel(row.decks[s])}</>)}
      {bars("Bar στην αρχή", "bar", "start")}
      {bars("Bar στο τέλος", "bar", "end")}
      {bars("Φράση στην αρχή", "phrase", "start")}
      {bars("Φράση στο τέλος", "phrase", "end")}
      {pair("Αλλαγή tempo", s => <><Value row={row} name={"tempo_" + s} /> · {row.decks[s].rates.map(n => numberText(n, 4) + "×").join(" → ")}</>)}
      {pair("Τονικότητα", s => [...new Set(row.decks[s].keys.map(playedKey))].join(" → "))}
      {pair("Κινήσεις μίκτη", s => row.decks[s].manual.map(bandName).join(", ") || "καμία")}
      {pair("Αυτοματισμοί", s => row.decks[s].auto.map(bandName).join(", ") || "κανένας")}
    </dl>
    <dl className={detailColumns + " border-t border-cm-border pt-2 tabular-nums"}>
      <dt>Deck αναφοράς</dt><dd title={exactText("bars", row.metrics.bars)}>{row.reference.toUpperCase()} · <Value row={row} name="bars" /></dd>
      <dd title={exactText("low", row.metrics.low)}>Μαζί τα LOW · <Value row={row} name="low" /></dd>
      <dt>Απόκλιση beat</dt><dd className="pr-4"><Value row={row} name="offset" /></dd>
      <dd>Μεταβολή · <Value row={row} name="drift" /></dd>
      <dt>Sync</dt><dd><Value row={row} name="sync" /> {row.sync.length > 0 && "· " + row.sync.join(" / ")}</dd>
      <dd>Σχέση · {row.relations.map(relationName).join(", ")}</dd>
      <dt>Στάθμη από REC</dt><dd className="col-span-2"><Value row={row} name="level" /></dd>
    </dl>
  </div>;
}

function Transition({ row, columns }: { row: Handover; columns: Columns }) {
  const [open, setOpen] = useState(false);
  return <div className="border-t border-cm-border">
    <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}
      style={summaryGrid(columns)} className={"grid w-full items-start rounded-md py-3 text-left hover:bg-cm-contrast/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cm-muted"}>
      <div className="grid min-w-0 grid-cols-[28px_minmax(0,1fr)] pr-3 text-ui leading-5 font-medium">
        <span className="text-center text-cm-muted">{open ? "−" : "+"}</span>
        <div className="min-w-0">
          {(["a", "b"] as const).map(s => <div key={s} className="truncate" title={trackLabel(row.decks[s])}>
            {s.toUpperCase()} · {trackLabel(row.decks[s])}
          </div>)}
        </div>
      </div>
      <div className={figures}>{elapsed(row.metrics.start!)}<br/>{elapsed(row.metrics.end!)}</div>
      {columns.map(({ key }) =>
        <div className={figures} key={key} title={exactText(key, row.metrics[key])}><Value row={row} name={key} short />
          {key === "bars" && row.partial && <div className="text-cm-muted">μερική</div>}
        </div>)}
    </button>
    {open && <Details row={row} />}
  </div>;
}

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
              return <td key={s.start} className="border-t border-cm-border py-1 pr-2 align-top" title={exactText(name, m?.value)}>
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

/** One line that opens: the parts of the report that explain it stay out of the way of the transitions. */
function Fold({ title, children }: { title: string; children: ReactNode }) {
  return <details className="text-xs leading-5">
    <summary className="cursor-pointer">{title}</summary>
    <div className="space-y-1 py-1 pl-4 text-cm-muted tabular-nums">{children}</div>
  </details>;
}

export function ReportBody({ data }: { data: Debrief }) {
  const { shown: columns, notes } = tableColumns(data.rows);
  const gaps = gapReport(data);
  return <>
    <div className="space-y-1">
      {notes.map(note => <p key={note} className={compact}>{note}</p>)}
      {(data.gaps.length > 0 || data.unclosed > 0) && <Fold title={[data.gaps.length > 0 && "Κενά καταγραφής · " + gaps.text,
        data.unclosed > 0 && "Τμήματα χωρίς καταγεγραμμένη λήξη · " + data.unclosed].filter(Boolean).join(" · ")}>
        {data.gaps.length > 0 && <p>Είναι κενά της καταγραφής, όχι του ήχου.{gaps.hidden && " Όσο το παράθυρο είναι κρυφό ή καλυμμένο, το σύστημα αφήνει περίπου μία ένδειξη το δευτερόλεπτο αντί για 20."}</p>}
        {gaps.lines.map(line => <p key={line}>{line}</p>)}
        {data.unclosed > 0 && <p>Σε τμήμα χωρίς λήξη η καταγραφή δεν έκλεισε κανονικά ή συνεχίζεται ακόμη.</p>}
      </Fold>}
      <Fold title="Πώς μετριέται">
        <p>Μετάβαση είναι κάθε φορά που ακούγονταν μαζί και τα δύο decks για τουλάχιστον 100 ms. Η «Αναφορά ηχογράφησης» μετρά κάθε αλλαγή κομματιού μέσα στην εγγραφή, και χωρίς επικάλυψη, οπότε οι δύο αριθμοί μπορεί να διαφέρουν.</p>
        <p>Η διάρκεια μετριέται στο deck που ακουγόταν πρώτο. Τα bars στρογγυλεύονται· η ακριβής τιμή φαίνεται όταν σταθείς πάνω τους.</p>
        <p>Beat ανά {data.precision_ms} ms · σφάλμα έως {data.noise_ms} ms στο 95% των μετρήσεων με συνθετικούς παλμούς. Θετική απόκλιση σημαίνει ότι το B αργεί σε σχέση με το A.</p>
      </Fold>
    </div>
    {data.rows.length ? <div className="cm-no-scrollbar mt-4 overflow-x-auto" tabIndex={0}>
      <div style={{ minWidth: 395 + columns.reduce((sum, c) => sum + c.width, 0) }}>
        <div style={summaryGrid(columns)} className="grid pb-2 text-xs leading-5 text-cm-muted" aria-hidden="true">
          <div className="pl-7">Κομμάτια</div><div>Αρχή / τέλος</div>{columns.map(c => <div key={c.key}>{c.label}</div>)}
        </div>
        {data.rows.map((row, i) => <Transition key={row.start + "-" + i} row={row} columns={columns}/>)}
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
        <div className="flex flex-wrap items-start gap-2">
          <DialogTitle className="min-w-0 flex-[1_1_240px] leading-6">{playId != null ? title : "Καταγραφές χωρίς session"}</DialogTitle>
          {data && playId != null && <MixWritten key={data.revision} data={data} playId={playId} />}
        </div>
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
            <p>Θα διαγραφεί ολόκληρη η καταγραφή μαζί με τυχόν γραπτούς απολογισμούς. Οι αναπαραγωγές και τα αρχεία ήχου παραμένουν. Παλαιότερα αντίγραφα ασφαλείας μπορεί να περιέχουν την καταγραφή.</p>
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
