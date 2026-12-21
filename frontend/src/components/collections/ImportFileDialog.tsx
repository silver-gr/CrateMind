import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import {
  ACTION_LABEL, FILE_ROUTE, FILE_SERVICES, MAX_FILE_BYTES, NEW_ACCOUNT, TOO_LARGE, actionLabel, askLabel, canApply, canCheck, continuedLines,
  countLines, olderChoices, olderLabel, optionLabel, overlapLabel, positions, snapshotLabel, waitForImport, type FileService, type ImportPreview,
  type ImportReport, type LikesSnapshot, type StreamingAccount,
} from "../../lib/fileImport";
import { FileAudio, Loader2, Upload } from "../../lib/icons";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";

const failure = (error: unknown) => (error instanceof Error ? error.message : "Η εισαγωγή δεν έγινε. Δοκίμασε ξανά.");
const LABEL = "block text-xs leading-4 font-medium text-cm-muted";

/**
 * «Εισαγωγή αρχείου…»: a file the user downloaded himself, checked (nothing written), previewed and applied
 * (backend services/streaming_sync/imports.py). The switches start off: nothing is taken that he did not choose.
 * After the first check the service's older accounts are one choice, «Συνέχεια παλιότερου λογαριασμού», with nothing
 * chosen; a row checks again with the same file, and «Εφαρμογή» waits for a choice. An account that already continues
 * one gets a line naming it instead.
 * One column, every line on a whole-pixel line height, the selects and legends full width and the buttons and switch
 * labels a fixed width, so each box stands on whole pixels at any window size (.claude/rules/whole-pixels.md).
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
  const busy = phase !== "idle";
  const format = FILE_SERVICES.find(s => s.value === service)!;
  const mine = accounts.filter(a => a.service === service);
  // The continued account's own Likes stop counting as Likes anyway: it is not offered beside it.
  const continuedLabels = preview?.continued?.label.split(" · ") ?? [];
  const offered = snapshots.filter(snapshot => !continuedLabels.includes(snapshot.account));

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

  function clear() { setPreview(null); setAnswers({}); setConfirmOlder(false); setError(""); }
  function changed() { clear(); setContinues(null); }

  async function runCheck(choice: string) {
    if (!file || busy || !canCheck({ file, accountId, newLabel, likes, lists })) return;
    setPhase("checking");
    clear();
    try {
      setPreview(await api.checkFileImport({ service, accountId, newLabel, likes, lists, supersedes, continues: choice, file }));
      setCheckedWith(choice);
    } catch (cause) {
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
      // A large import outlasts one request: after a 202 its state is asked for until the report or a refusal.
      const result = await waitForImport(await api.applyFileImport(previewId, answers, confirmOlder), () => api.fileImportState(previewId));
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
          <section aria-label="Αναφορά εισαγωγής" className="min-h-0 space-y-3 overflow-y-auto text-sm leading-5" data-import-report>
            <p className="font-medium">Η εισαγωγή έγινε · {format.label} · {report.account}</p>
            <ul className="space-y-1 text-cm-muted">{countLines(report.counts).map(line => <li key={line}>{line}</li>)}</ul>
            <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
              {report.lists.map(list => (
                <li key={list.collection_id} className="space-y-1 px-3 py-2">
                  <div className="flex gap-3">
                    <span className="min-w-0 flex-1 truncate">{list.name}</span>
                    <span className="w-24 shrink-0 text-right text-cm-muted">{positions(list.positions)}</span>
                  </div>
                  <p className="text-cm-muted">{ACTION_LABEL[list.action]}</p>
                </li>
              ))}
            </ul>
            <p className="text-xs leading-4 text-cm-muted">Πριν από την εισαγωγή κρατήθηκε αντίγραφο ασφαλείας («Πριν από εισαγωγή αρχείου υπηρεσίας»).</p>
            <DialogFooter className="flex-row justify-end"><Button className="w-32" onClick={() => onOpenChange(false)}>Κλείσιμο</Button></DialogFooter>
          </section>
        ) : (
          <form onSubmit={check} className="flex min-h-0 flex-col gap-4">
            <div className="-mx-1 min-h-0 space-y-4 overflow-y-auto overscroll-contain px-1 py-1">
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
                <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm leading-5">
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
                        <label className="flex cursor-pointer items-center gap-2 text-sm leading-5">
                          <input type="checkbox" className="accent-cm-cyan" disabled={busy} checked={supersedes.includes(snapshot.id)}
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
              {phase === "checking" && <p role="status" className="flex items-center gap-2 text-sm leading-5 text-cm-muted"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Έλεγχος αρχείου…</p>}
              {error && <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-sm leading-5 text-destructive">{error}</p>}
              {preview && (
                <section aria-label="Τι θα γίνει" className="space-y-3 text-sm leading-5" data-import-preview>
                  {preview.overlap.accounts.some(entry => !entry.older) && (
                    <div className="space-y-2" data-import-overlap>
                      <p className={LABEL}>Πόσα από τα κομμάτια του αρχείου έχει ήδη κάθε λογαριασμός {format.label}</p>
                      <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
                        {preview.overlap.accounts.filter(entry => !entry.older).map((entry, index) => (
                          <li key={index} className="truncate px-3 py-2">{overlapLabel(entry, preview.overlap.total)}</li>
                        ))}
                      </ul>
                      <p className="text-xs leading-4 text-cm-muted">Το αρχείο δεν λέει σε ποιον λογαριασμό ανήκει· αυτός με τα περισσότερα κοινά είναι μάλλον ο σωστός.</p>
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
                              {/* 16 px in a 20 px line: centred on whole pixels (the 13 px default is not). */}
                              <input type="radio" name={`${id}-continues`} className="m-0 size-4 shrink-0 accent-cm-cyan" disabled={busy}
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
                  {preview.continued && (
                    <ul className="space-y-1 text-cm-muted" data-import-continued>
                      {continuedLines(preview.continued).map(line => <li key={line}>{line}</li>)}
                    </ul>
                  )}
                  <ul className="space-y-1 text-cm-muted">{countLines(preview.counts).map(line => <li key={line}>{line}</li>)}</ul>
                  <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
                    {preview.lists.map(list => (
                      <li key={list.index} className="space-y-2 px-3 py-2">
                        <div className="flex gap-3">
                          <span className="min-w-0 flex-1 truncate">{list.name}</span>
                          {/* A fixed column, so neither span sits on the fraction a text-sized one leaves. */}
                          <span className="w-24 shrink-0 text-right text-cm-muted">{positions(list.positions)}</span>
                        </div>
                        <p className={list.action === "ask" ? "font-medium" : "text-cm-muted"}>{actionLabel(list)}</p>
                        {list.action === "ask" && (
                          <Select value={answers[String(list.index)] ?? ""} disabled={busy}
                            onValueChange={value => setAnswers(current => ({ ...current, [String(list.index)]: value }))}>
                            <SelectTrigger className="w-full" aria-label={`${list.name}: ${askLabel(list)}`}><SelectValue placeholder="Διάλεξε…" /></SelectTrigger>
                            <SelectContent>
                              {list.options.map(option => <SelectItem key={option.value} value={option.value}>{optionLabel(option)}</SelectItem>)}
                              <SelectItem value="new">Νέα λίστα</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      </li>
                    ))}
                  </ul>
                  {preview.supersedes_kept && <p className="text-cm-muted">Τα Likes του αρχείου δεν διαβάστηκαν ολόκληρα, οπότε τα παλιότερα μένουν Likes.</p>}
                  {preview.older_likes && (
                    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-cm-border p-3">
                      <input type="checkbox" className="mt-1 accent-cm-cyan" checked={confirmOlder} disabled={busy}
                        onChange={event => setConfirmOlder(event.target.checked)} />
                      <span>Τα Likes του αρχείου είναι παλιότερα από όσα υπάρχουν ή δεν έχουν ημερομηνίες. Ναι, να αντικαταστήσουν τα Likes.</span>
                    </label>
                  )}
                  <p className="text-xs leading-4 text-cm-muted" data-import-wait>Σε μεγάλη συλλογή η εφαρμογή παίρνει λίγα λεπτά: τα κομμάτια του αρχείου ταιριάζονται ξανά με τη συλλογή. Άφησε το παράθυρο ανοιχτό.</p>
                </section>
              )}
            </div>
            <DialogFooter className="shrink-0 flex-row justify-end border-t border-cm-border pt-4">
              {preview ? (
                <>
                  <Button type="button" variant="outline" className="w-32" disabled={busy} onClick={changed}>Πίσω</Button>
                  <Button type="button" className="w-32" disabled={busy || !canApply(preview, answers, confirmOlder, continues)} onClick={apply} data-import-apply>
                    {phase === "applying" ? "Εφαρμογή…" : "Εφαρμογή"}
                  </Button>
                </>
              ) : (
                <Button type="submit" className="w-32" disabled={busy || !canCheck({ file, accountId, newLabel, likes, lists })} data-import-check>
                  {phase === "checking" ? "Έλεγχος…" : "Έλεγχος"}
                </Button>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
