import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api } from "../../lib/api";
import {
  FILE_ROUTE, FILE_SERVICES, MAX_FILE_BYTES, NEW_ACCOUNT, TOO_LARGE, askLabel, canApply, canCheck, elapsedText, firstAnswer,
  olderChoices, olderLabel, optionLabel, overlapLabel, previewFigures, previewNotes, previewRows, reportFigures, reportRows,
  snapshotLabel, summaryLine, unchangedLine, waitForImport, type Figures, type FileService, type ImportPreview, type ImportReport,
  type LikesSnapshot, type StreamingAccount, type TableRow, type TableRows,
} from "../../lib/fileImport";
import { ChevronDown, ChevronRight, FileAudio, Loader2, Upload } from "../../lib/icons";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";

const failure = (error: unknown) => (error instanceof Error ? error.message : "Η εισαγωγή δεν έγινε. Δοκίμασε ξανά.");
const LABEL = "block text-xs leading-4 font-medium text-cm-muted";
// The scrolling body: no visible scrollbar (the app's rule for lists), and room for focus rings at its edges.
const BODY = "cm-no-scrollbar -mx-1 min-h-0 space-y-4 overflow-y-auto overscroll-contain px-1 py-1 text-sm leading-5";
const FOOTER = "shrink-0 flex-row justify-end border-t border-cm-border pt-4";
// While it works the body keeps its room but hides after the same 200 ms the spinner waits, so a quick answer shows
// neither; it comes back at once.
const HIDDEN = "invisible [transition:visibility_0s_200ms]";
// 16 px in a 20 px line: centred on whole pixels (the 13 px default is not).
const TICK = "m-0 size-4 shrink-0 accent-cm-cyan";

/**
 * «Εισαγωγή αρχείου…»: a file the user downloaded himself, checked (nothing written), previewed and applied
 * (backend services/streaming_sync/imports.py). The switches start off: nothing is taken that he did not choose.
 * Two steps: the form, then, after a check, the form folded into one line and the preview from the top of the body
 * («Πίσω» returns to the form, its values kept). After the first check the service's older accounts are one choice,
 * «Συνέχεια παλιότερου λογαριασμού», with nothing chosen; a row checks again with the same file, and «Εφαρμογή» waits
 * for a choice. An account that already continues one gets a line naming it instead.
 * While the file is read or the import runs, the body shows a spinner in its middle and the pressed button one at its
 * left. Every line on a whole-pixel line height, the selects, legends and table cells full or fixed widths and the
 * buttons a fixed width, so each box stands on whole pixels at any window size (.claude/rules/whole-pixels.md).
 */
export function ImportFileDialog({ open, onOpenChange, onImported }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: (report: ImportReport) => void;
}) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [service, setService] = useState<FileService>("spotify");
  const [accounts, setAccounts] = useState<StreamingAccount[]>([]);
  const [accountId, setAccountId] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [snapshots, setSnapshots] = useState<LikesSnapshot[]>([]);
  const [supersedes, setSupersedes] = useState<string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [likes, setLikes] = useState(false);
  const [lists, setLists] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [confirmOlder, setConfirmOlder] = useState(false);
  const [continues, setContinues] = useState<string | null>(null);   // null until he picks a row
  const [checkedWith, setCheckedWith] = useState("");               // what the shown preview continues
  const [report, setReport] = useState<ImportReport | null>(null);
  const [phase, setPhase] = useState<"idle" | "checking" | "applying">("idle");
  const [error, setError] = useState("");
  const alert = useRef<HTMLParagraphElement>(null);
  const busy = phase !== "idle";
  const format = FILE_SERVICES.find(s => s.value === service)!;
  const mine = accounts.filter(a => a.service === service);
  // The continued account's own Likes stop counting as Likes anyway: it is not offered beside it.
  const continuedLabels = preview?.continued?.label.split(" · ") ?? [];
  const offered = snapshots.filter(snapshot => !continuedLabels.includes(snapshot.account));
  const summary = preview ? summaryLine(service, preview.account, file?.name ?? "") : "";

  useEffect(() => {
    if (!open) return;
    setPreview(null); setReport(null); setError(""); setFile(null); setLikes(false); setLists(false); setSupersedes([]); setContinues(null);
    let live = true;
    api.streamingAccounts().then(r => { if (live) setAccounts(r.accounts); }).catch(e => { if (live) setError(failure(e)); });
    return () => { live = false; };
  }, [open]);

  useEffect(() => {
    setAccountId(current => (mine.some(a => a.id === current) ? current : mine[0]?.id ?? NEW_ACCOUNT));
  }, [service, accounts]);

  useEffect(() => {
    if (!open || !accountId) return;
    let live = true;
    setSupersedes([]);
    api.likesSnapshots(service)
      .then(r => { if (live) setSnapshots(r.items); })
      .catch(() => { if (live) setSnapshots([]); });
    return () => { live = false; };
  }, [open, service, accountId]);

  // A refusal shows at the end of the form, by the button: brought into view when the form scrolls.
  useEffect(() => { if (error) alert.current?.scrollIntoView({ block: "nearest" }); }, [error]);

  function clear() { setPreview(null); setAnswers({}); setConfirmOlder(false); setError(""); }
  function changed() { clear(); setContinues(null); }

  async function runCheck(choice: string) {
    if (!file || busy || !canCheck({ file, accountId, newLabel, likes, lists })) return;
    setPhase("checking");
    setError("");
    try {
      // The shown preview stays, hidden under the spinner, until the new one replaces it: the step does not flip back.
      const next = await api.checkFileImport({ service, accountId, newLabel, likes, lists, supersedes, continues: choice, file });
      setPreview(next); setAnswers({}); setConfirmOlder(false);
      setCheckedWith(choice);
    } catch (cause) {
      clear();
      setError(failure(cause));
    } finally {
      setPhase("idle");
    }
  }

  function check(event: FormEvent) {
    event.preventDefault();
    setContinues(null);
    void runCheck("");
  }

  function choose(value: string) {
    setContinues(value);
    if (value !== checkedWith) void runCheck(value);
  }

  async function apply() {
    if (!preview || busy || !canApply(preview, answers, confirmOlder, continues)) return;
    setPhase("applying");
    setError("");
    const previewId = preview.preview_id;
    try {
      // A large import outlasts one request: after a 202 its state is asked for until the report or a refusal. A first
      // request that never reached the backend may still have started it, and says so.
      const result = await waitForImport(await firstAnswer(api.applyFileImport(previewId, answers, confirmOlder)), () => api.fileImportState(previewId));
      setReport(result);
      setPreview(null);
      onImported(result);
    } catch (cause) {
      setPreview(null);  // a preview is used once; a refusal asks for a new check
      setError(failure(cause));
    } finally {
      setPhase("idle");
    }
  }

  const ask = (row: TableRow) => {
    const list = row.list;
    if (list?.action !== "ask") return null;
    return (
      <div className="mt-2">
        <Select value={answers[String(list.index)] ?? ""} disabled={busy}
          onValueChange={value => setAnswers(current => ({ ...current, [String(list.index)]: value }))}>
          <SelectTrigger className="w-full" size="sm" aria-label={`${list.name}: ${askLabel(list)}`}><SelectValue placeholder={askLabel(list)} /></SelectTrigger>
          <SelectContent>
            {list.options.map(option => <SelectItem key={option.value} value={option.value}>{optionLabel(option)}</SelectItem>)}
            <SelectItem value="new">Νέα λίστα</SelectItem>
          </SelectContent>
        </Select>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={value => { if (!busy) onOpenChange(value); }}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-4 overflow-hidden p-5 sm:max-w-xl" showCloseButton={!busy}
        onEscapeKeyDown={event => { if (busy) event.preventDefault(); }}
        onInteractOutside={event => { if (busy) event.preventDefault(); }} data-import-file>
        <DialogHeader>
          <DialogTitle className="leading-7">Εισαγωγή αρχείου</DialogTitle>
          <DialogDescription className="leading-5">
            {FILE_ROUTE} Τα αρχεία μουσικής σου δεν αλλάζουν και τίποτα δεν στέλνεται πουθενά.
          </DialogDescription>
        </DialogHeader>
        {report ? (
          <>
            <section aria-label="Αναφορά εισαγωγής" className={BODY} data-import-report>
              <p className="font-medium">Η εισαγωγή έγινε · {format.label} · {report.account}</p>
              <FigureRows figures={reportFigures(report)} />
              <ListTable rows={reportRows(report)} />
              <p className="text-xs leading-4 text-cm-muted">Πριν από την εισαγωγή κρατήθηκε αντίγραφο ασφαλείας («Πριν από εισαγωγή αρχείου υπηρεσίας»).</p>
            </section>
            <DialogFooter className={FOOTER}><Button className="w-36" onClick={() => onOpenChange(false)}>Κλείσιμο</Button></DialogFooter>
          </>
        ) : (
          <form onSubmit={check} className="flex min-h-0 flex-col gap-4">
            <div className="relative flex min-h-0 flex-col">
              {/* A new step starts at the top of the body. */}
              <div key={preview ? "preview" : "form"} className={cn(BODY, busy && HIDDEN)}>
                {preview ? (
                  <section aria-label="Τι θα γίνει" className="space-y-4" data-import-preview>
                    <p className="flex items-center gap-2 text-cm-muted" data-import-summary>
                      <FileAudio aria-hidden="true" className="size-4 shrink-0" />
                      <span className="min-w-0 flex-1 truncate" title={summary}>{summary}</span>
                    </p>
                    {preview.overlap.accounts.some(entry => !entry.older) && (
                      <div className="space-y-2" data-import-overlap>
                        <p className={LABEL}>Πόσα από τα κομμάτια του αρχείου έχει ήδη κάθε λογαριασμός {format.label}</p>
                        <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
                          {preview.overlap.accounts.filter(entry => !entry.older).map((entry, index) => (
                            <li key={index} className="truncate px-3 py-2">{overlapLabel(entry, preview.overlap.total)}</li>
                          ))}
                        </ul>
                        <p className="text-xs leading-4 text-balance text-cm-muted">Το αρχείο δεν λέει σε ποιον λογαριασμό ανήκει· αυτός με τα περισσότερα κοινά είναι μάλλον ο σωστός.</p>
                      </div>
                    )}
                    {olderChoices(preview).length > 0 && (
                      <fieldset className="min-w-0 space-y-2" data-import-continue>
                        <legend className={cn(LABEL, "w-full")}>Συνέχεια παλιότερου λογαριασμού</legend>
                        <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
                          {[{ value: "", title: "Κανένας (νέες λίστες)", detail: "" }, ...olderChoices(preview).map(entry => ({
                            value: String(entry.number), ...olderLabel(entry, preview.overlap),
                          }))].map(row => (
                            <li key={row.value}>
                              <label className="flex cursor-pointer items-center gap-2 px-3 py-2">
                                <input type="radio" name={`${id}-continues`} className={TICK} disabled={busy}
                                  checked={continues === row.value} onChange={() => choose(row.value)} />
                                {/* Two block lines of 20 and 16 px that fill the row; the detail wraps, so nothing is cut off. */}
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate">{row.title}</span>
                                  {row.detail && <span className="block text-xs leading-4 text-cm-muted">{row.detail}</span>}
                                </span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      </fieldset>
                    )}
                    <FigureRows figures={previewFigures(preview)} notes={previewNotes(preview)} />
                    {preview.older_likes && (
                      <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-cm-border p-3">
                        <input type="checkbox" className={cn(TICK, "mt-0.5")} checked={confirmOlder} disabled={busy}
                          onChange={event => setConfirmOlder(event.target.checked)} />
                        <span className="min-w-0 flex-1">Τα Likes του αρχείου είναι παλιότερα από όσα υπάρχουν ή δεν έχουν ημερομηνίες. Ναι, να αντικαταστήσουν τα Likes.</span>
                      </label>
                    )}
                    <ListTable key={preview.preview_id} rows={previewRows(preview)} ask={ask} />
                  </section>
                ) : (
                  <>
                    <div className="space-y-2">
                      <label className={LABEL} id={`${id}-service`}>Υπηρεσία</label>
                      <Select value={service} disabled={busy} onValueChange={value => { setService(value as FileService); setFile(null); changed(); }}>
                        <SelectTrigger className="w-full" aria-labelledby={`${id}-service`}><SelectValue /></SelectTrigger>
                        <SelectContent>{FILE_SERVICES.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <label className={LABEL} id={`${id}-account`}>Λογαριασμός</label>
                      <Select value={accountId} disabled={busy} onValueChange={value => { setAccountId(value); changed(); }}>
                        <SelectTrigger className="w-full" aria-labelledby={`${id}-account`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {mine.map(a => <SelectItem key={a.id} value={a.id}>{a.label}</SelectItem>)}
                          <SelectItem value={NEW_ACCOUNT}>Νέος λογαριασμός…</SelectItem>
                        </SelectContent>
                      </Select>
                      {accountId === NEW_ACCOUNT && (
                        <Input aria-label="Όνομα νέου λογαριασμού" placeholder="Όνομα λογαριασμού, π.χ. Προσωπικός" maxLength={80}
                          value={newLabel} disabled={busy} onChange={event => { setNewLabel(event.target.value); changed(); }} />
                      )}
                    </div>
                    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-dashed border-cm-border p-3">
                      <FileAudio aria-hidden="true" className="size-5 shrink-0 text-cm-muted" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm leading-5 font-medium" title={file?.name}>{file?.name || "Διάλεξε το αρχείο"}</p>
                        <p className="text-xs leading-4 text-cm-muted">{format.format}</p>
                      </div>
                      <input ref={fileInput} type="file" accept={format.accept} hidden disabled={busy}
                        onChange={event => {
                          const picked = event.currentTarget.files?.[0];
                          event.currentTarget.value = "";
                          if (!picked) return;
                          changed();
                          // Refused here, before the upload spools a file the backend would refuse anyway.
                          if (picked.size > MAX_FILE_BYTES) { setFile(null); setError(TOO_LARGE); } else setFile(picked);
                        }} />
                      <Button type="button" variant="outline" size="sm" className="w-44 shrink-0 justify-start" disabled={busy} onClick={() => fileInput.current?.click()}>
                        <Upload aria-hidden="true" />{file ? "Αλλαγή" : "Επιλογή αρχείου…"}
                      </Button>
                    </div>
                    <fieldset className="space-y-2">
                      <legend className={cn(LABEL, "w-full")}>Τι θα πάρεις από το αρχείο</legend>
                      <div className="flex flex-wrap gap-x-5 gap-y-2">
                        <label className="flex w-28 cursor-pointer items-center gap-2"><Switch size="sm" checked={likes} disabled={busy}
                          onCheckedChange={value => { setLikes(value); changed(); }} />Likes</label>
                        <label className="flex w-28 cursor-pointer items-center gap-2"><Switch size="sm" checked={lists} disabled={busy}
                          onCheckedChange={value => { setLists(value); changed(); }} />Λίστες</label>
                      </div>
                    </fieldset>
                    {likes && offered.length > 0 && (
                      <fieldset className="space-y-2">
                        <legend className={cn(LABEL, "w-full")}>Συνεχίζει τα παλιότερα στοιχεία;</legend>
                        <p className="text-xs leading-4 text-cm-muted">Όσες διαλέξεις δεν μετρούν πια ως Likes και μένουν στο ιστορικό.</p>
                        <ul className="space-y-1">
                          {offered.map(snapshot => (
                            <li key={snapshot.id}>
                              <label className="flex cursor-pointer items-center gap-2">
                                <input type="checkbox" className={TICK} disabled={busy} checked={supersedes.includes(snapshot.id)}
                                  onChange={event => {
                                    const on = event.target.checked;
                                    setSupersedes(current => on ? [...current, snapshot.id] : current.filter(value => value !== snapshot.id));
                                    changed();
                                  }} />
                                <span className="min-w-0 flex-1 truncate">{snapshotLabel(service, snapshot)}</span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      </fieldset>
                    )}
                    {error && <p ref={alert} role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-destructive">{error}</p>}
                  </>
                )}
              </div>
              {busy && <Working applying={phase === "applying"} />}
            </div>
            <DialogFooter className={FOOTER}>
              {preview ? (
                <>
                  <Button type="button" variant="outline" className="w-36" disabled={busy} onClick={changed}>Πίσω</Button>
                  <Button type="button" className={cn("relative w-36", phase === "applying" && "disabled:opacity-100")} aria-busy={phase === "applying" || undefined}
                    disabled={busy || !canApply(preview, answers, confirmOlder, continues)} onClick={apply} data-import-apply>
                    {phase === "applying" && <ButtonSpinner />}Εφαρμογή
                  </Button>
                </>
              ) : (
                <Button type="submit" className={cn("relative w-36", phase === "checking" && "disabled:opacity-100")} aria-busy={phase === "checking" || undefined}
                  disabled={busy || !canCheck({ file, accountId, newLabel, likes, lists })} data-import-check>
                  {phase === "checking" && <ButtonSpinner />}Έλεγχος
                </Button>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The pressed button while it works: a spinner at its left, its label where it was (a fixed-width button centres it),
 * and its colour kept while the other buttons are off. 16 px in a 36 px button: 10 px from its top. */
function ButtonSpinner() {
  return <Loader2 aria-hidden="true" className="absolute top-2.5 left-4 motion-safe:animate-spin" />;
}

/** The body while the file is read or the import runs, over the content it hides (which keeps its room, so nothing
 * moves when it ends): a spinner in the middle and what is going on under it. Like `LoadingLine` it shows only after
 * 200 ms, so a quick answer never flashes it. Centred with rounding: a box on half a pixel draws soft in WebKit. */
function Working({ applying }: { applying: boolean }) {
  return (
    <div className="absolute inset-0 animate-in fade-in-0 duration-150 delay-200 fill-mode-backwards" data-import-working>
      <div className="absolute inset-x-0 top-[round(50%,1px)] translate-y-[round(-50%,1px)] space-y-3 px-6 text-center">
        <Loader2 aria-hidden="true" className="ml-[round(down,calc(50%_-_10px),1px)] block size-5 text-cm-muted motion-safe:animate-spin" />
        <div role="status" className="space-y-1">
          <p className="text-sm leading-5 font-medium">{applying ? "Γίνεται η εισαγωγή…" : "Διαβάζω το αρχείο…"}</p>
          {applying && (
            <>
              <p aria-hidden="true" className="text-sm leading-5 text-cm-muted" data-import-elapsed><Elapsed /></p>
              <p className="text-xs leading-4 text-balance text-cm-muted">Σε μεγάλη συλλογή η εφαρμογή παίρνει λίγα λεπτά: τα κομμάτια του αρχείου ταιριάζονται ξανά με τη συλλογή. Άφησε το παράθυρο ανοιχτό.</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** The time since the import started, as m:ss; only this line redraws while it runs. */
function Elapsed() {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  return <>{elapsedText(now - start)}</>;
}

/** The figures, one line per group under a fixed head column, and the quiet lines a figure cannot carry. */
function FigureRows({ figures, notes = [] }: { figures: Figures[]; notes?: string[] }) {
  return (
    <div className="space-y-2" data-import-figures>
      <dl className="grid grid-cols-[112px_minmax(0,1fr)] gap-x-3 gap-y-1">
        {figures.map(group => (
          <Fragment key={group.head}>
            <dt className="text-cm-muted">{group.head}</dt>
            <dd>{group.text}</dd>
          </Fragment>
        ))}
      </dl>
      {notes.length > 0 && <ul className="space-y-1 text-xs leading-4 text-cm-muted">{notes.map(note => <li key={note}>{note}</li>)}</ul>}
    </div>
  );
}

/** The lists, one 32 px line each: the name filling the rest, then fixed columns for what happens and the positions
 * (old → new right-aligned, so the arrows and the new counts line up). A question's select sits under its line. The
 * unchanged lists fold behind one line that opens them. It scrolls with the body, with no scrollbar. */
function ListTable({ rows, ask }: { rows: TableRows; ask?: (row: TableRow) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <ul className="divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border text-ui leading-5" data-import-lists>
      {rows.rows.map(row => <ListRow key={row.key} row={row}>{ask?.(row)}</ListRow>)}
      {rows.unchanged.length > 0 && (
        <li>
          <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} data-import-fold
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-cm-muted transition-colors hover:bg-cm-contrast/8 hover:text-cm-text focus-visible:bg-cm-contrast/8 focus-visible:text-cm-text focus-visible:outline-none">
            <Chevron aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{unchangedLine(rows.unchanged.length)}</span>
          </button>
        </li>
      )}
      {open && rows.unchanged.map(row => <ListRow key={row.key} row={row} />)}
    </ul>
  );
}

function ListRow({ row, children }: { row: TableRow; children?: ReactNode }) {
  return (
    <li className="px-3 py-1.5">
      <div className="flex gap-3" title={row.hover}>
        <span className="min-w-0 flex-1 truncate">{row.name}</span>
        <span className="w-28 shrink-0 truncate text-cm-muted">{row.word}</span>
        <span className="w-16 shrink-0 text-right text-cm-muted">{row.from}</span>
        <span className="w-14 shrink-0 text-right">{row.to}</span>
      </div>
      {children}
    </li>
  );
}
