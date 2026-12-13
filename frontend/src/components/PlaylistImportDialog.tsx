import { memo, useEffect, useMemo, useId, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { AnalyzeBpmDialog } from "./AnalyzeBpmDialog";
import { useCapabilities } from "../lib/capabilities";
import { api } from "../lib/api";
import { Archive, CheckCircle2, FileAudio, ListMusic, Loader2, TriangleAlert, Upload } from "../lib/icons";
import { errorStatus } from "../lib/labels";
import {
  PLAYLIST_STATUS, playlistCounts, playlistMatched, playlistName, playlistSuccess, playlistTrackIds, readPlaylistFile,
  type PlaylistCreated, type PlaylistPreview, type PlaylistTarget,
} from "../lib/playlistImport";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";

interface Props {
  defaultTarget: PlaylistTarget;
  onClose: () => void;
  onImported: (result: PlaylistCreated) => void;
}

const ROWS_PER_PAGE = 100;
const number = (value: number) => value.toLocaleString("el-GR");
const failure = (error: unknown) => error instanceof Error ? error.message : "Δεν ήταν δυνατή η εισαγωγή. Δοκίμασε ξανά.";

/** Bounded rendering keeps large playlists readable without thousands of DOM rows at once. */
export const PlaylistPreviewList = memo(function PlaylistPreviewList({ preview }: { preview: PlaylistPreview }) {
  const [shown, setShown] = useState(ROWS_PER_PAGE);
  const [skippedOnly, setSkippedOnly] = useState(false);
  const skipped = useMemo(() => preview.entries.filter(entry => !playlistMatched(entry)), [preview]);
  const entries = skippedOnly ? skipped : preview.entries;
  const seen = new Set<number>();
  return (
    <>
      {skipped.length > 0 && skipped.length < preview.entries.length && (
        <label className="flex cursor-pointer items-center gap-2 text-xs text-cm-muted">
          <input type="checkbox" checked={skippedOnly} onChange={event => {
            setSkippedOnly(event.target.checked);
            setShown(ROWS_PER_PAGE);
          }} /> Μόνο παραλείψεις
        </label>
      )}
      <div key={String(skippedOnly)} className="min-h-0 overflow-y-auto overscroll-contain rounded-lg border border-cm-border" style={{ maxHeight: "clamp(7rem, 100dvh - 37rem, 15rem)" }}
        role="region" aria-label="Διαδρομές της λίστας" tabIndex={0}>
        <ol className="divide-y divide-cm-border">
          {entries.slice(0, shown).map((entry, index) => {
            const matched = playlistMatched(entry);
            const duplicate = matched && seen.has(entry.track_id!);
            if (matched) seen.add(entry.track_id!);
            const Icon = matched ? CheckCircle2 : TriangleAlert;
            return (
              <li key={`${entry.line}-${index}`} className="flex gap-2.5 px-3 py-2.5 text-xs">
                <Icon aria-hidden="true" className={`mt-0.5 size-3.5 shrink-0 ${matched ? "text-cm-cyan" : "text-cm-muted"}`} />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="break-all font-mono text-cm-text" dir="auto">{entry.path}</p>
                  {matched && entry.status === "relative" && entry.matched_path && (
                    <p className="break-all text-cm-muted">Στη συλλογή: <span className="font-mono" dir="auto">{entry.matched_path}</span></p>
                  )}
                  <p className="text-cm-muted">Γραμμή {number(entry.line)} · {PLAYLIST_STATUS[entry.status]}{duplicate ? " · Επανάληψη" : ""}</p>
                </div>
              </li>
            );
          })}
        </ol>
        {shown < entries.length && (
          <div className="border-t border-cm-border p-2 text-center">
            <Button type="button" variant="ghost" size="sm" onClick={() => setShown(value => value + ROWS_PER_PAGE)}>
              Περισσότερες διαδρομές ({number(shown)} από {number(entries.length)})
            </Button>
          </div>
        )}
      </div>
    </>
  );
});

export function PlaylistImportDialog({ defaultTarget, onClose, onImported }: Props) {
  const id = useId();
  const canAnalyze = useCapabilities().analysis;
  const [analyze, setAnalyze] = useState(false);
  const [created, setCreated] = useState<PlaylistCreated | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const revision = useRef(0);
  const submitting = useRef(false);
  const [target, setTarget] = useState<PlaylistTarget>(defaultTarget);
  const [name, setName] = useState("");
  const [filename, setFilename] = useState("");
  const [text, setText] = useState<string | null>(null);
  const [preview, setPreview] = useState<PlaylistPreview | null>(null);
  const [phase, setPhase] = useState<"idle" | "reading" | "previewing" | "creating">("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; revision.current++; };
  }, []);
  const current = (request: number) => alive.current && revision.current === request;
  const counts = useMemo(() => preview ? playlistCounts(preview) : null, [preview]);
  const busy = phase !== "idle";
  const creating = phase === "creating";
  const count = counts ? target === "set" ? counts.matched : counts.unique : 0;
  const canCreate = !busy && count > 0 && !!name.trim() && text !== null && preview !== null;

  function close() {
    if (submitting.current) return;
    revision.current++;
    onClose();
  }

  async function choose(file: File) {
    if (submitting.current) return;
    const request = ++revision.current;
    setFilename(file.name);
    setName(playlistName(file.name));
    setText(null);
    setPreview(null);
    setError(null);
    setNotice(null);
    setPhase("reading");
    try {
      const contents = await readPlaylistFile(file);
      if (!current(request)) return;
      setText(contents);
      setPhase("previewing");
      const result = await api.previewPlaylist(contents);
      if (current(request)) setPreview(result);
    } catch (cause) {
      if (current(request)) setError(failure(cause));
    } finally {
      if (current(request)) setPhase("idle");
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canCreate || submitting.current || text === null || !preview) return;
    submitting.current = true;
    const request = revision.current;
    setPhase("creating");
    setError(null);
    setNotice(null);
    try {
      const result = await api.createPlaylist({ text, target, name: name.trim(), token: preview.token });
      if (!current(request)) return;
      toast.success(playlistSuccess(result));
      if (analyze && canAnalyze) setCreated(result);
      else onImported(result);
    } catch (cause) {
      if (!current(request)) return;
      if (errorStatus(cause) === 409) {
        setPreview(null);
        setPhase("previewing");
        try {
          const updated = await api.previewPlaylist(text);
          if (current(request)) {
            setPreview(updated);
            setNotice("Η συλλογή άλλαξε. Έλεγξε ξανά την προεπισκόπηση πριν από τη δημιουργία.");
          }
        } catch (refreshError) {
          if (current(request)) {
            setNotice(null);
            setError(failure(refreshError));
          }
        }
      } else setError(failure(cause));
    } finally {
      submitting.current = false;
      if (current(request)) setPhase("idle");
    }
  }

  // The list has already been saved. Closing or cancelling analysis still opens that list.
  if (created && preview) {
    return <AnalyzeBpmDialog open scope={{ trackIds: playlistTrackIds(preview) }}
      onOpenChange={open => { if (!open) onImported(created); }} onDone={() => {}} />;
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-3 overflow-hidden p-5 sm:max-w-xl" showCloseButton={!creating}
        onEscapeKeyDown={event => { if (submitting.current) event.preventDefault(); }}
        onInteractOutside={event => { if (submitting.current) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>Εισαγωγή λίστας M3U8 ή M3U</DialogTitle>
          <DialogDescription>Εισάγονται μόνο κομμάτια που υπάρχουν ήδη στη συλλογή σου.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-h-0 flex-col gap-3">
          <div className="-mx-1 min-h-0 space-y-3 overflow-y-auto overscroll-contain px-1 py-1">
            <div className="flex min-w-0 items-center gap-3 rounded-xl border border-dashed border-cm-border p-3">
              <FileAudio aria-hidden="true" className="size-6 shrink-0 text-cm-muted" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={filename}>{filename || "Επίλεξε μια λίστα"}</p>
                <p id={`${id}-file-help`} className="text-xs text-cm-muted">UTF-8 · έως 8 MiB και 10.000 κομμάτια</p>
              </div>
              <input ref={fileInput} type="file" accept=".m3u,.m3u8" hidden disabled={creating}
                onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void choose(file); }} />
              <Button type="button" variant="outline" size="sm" disabled={creating} aria-describedby={`${id}-file-help`}
                onClick={() => fileInput.current?.click()}><Upload aria-hidden="true" />{filename ? "Αλλαγή" : "Επιλογή αρχείου"}</Button>
            </div>
            <fieldset disabled={creating} aria-describedby={`${id}-target-help`}>
              <legend className="sr-only">Δημιουργία ως</legend>
              <div className="grid grid-cols-2 gap-2">
                {([{ value: "set", label: "Νέο set", Icon: ListMusic }, { value: "crate", label: "Νέο crate", Icon: Archive }] as const).map(option => (
                  <label key={option.value} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-sm transition-colors ${target === option.value ? "border-cm-cyan/40 bg-cm-cyan/10" : "border-cm-border hover:bg-cm-contrast/5"}`}>
                    <input type="radio" name={`${id}-target`} value={option.value} checked={target === option.value}
                      onChange={() => setTarget(option.value)} className="accent-cm-cyan" />
                    <option.Icon className="size-4" aria-hidden="true" />{option.label}
                  </label>
                ))}
              </div>
              <p id={`${id}-target-help`} className="mt-2 text-xs leading-relaxed text-cm-muted">
                {target === "set" ? "Κρατά τη σειρά της λίστας και τις επαναλήψεις."
                  : "Κρατά κάθε κομμάτι μία φορά, με τη σειρά της συλλογής."}
              </p>
            </fieldset>
            <div className="block space-y-2 text-sm font-medium">
              <label htmlFor={`${id}-name`}>{target === "set" ? "Τίτλος set" : "Όνομα crate"}</label>
              <Input id={`${id}-name`} required maxLength={255} value={name} disabled={creating} placeholder={target === "set" ? "Όνομα νέου set" : "Όνομα νέου crate"}
                onChange={event => setName(event.target.value)} />
            </div>
            {busy && <p role="status" className="flex items-center gap-2 text-sm text-cm-muted"><Loader2 className="size-4 animate-spin" aria-hidden="true" />
              {phase === "reading" ? "Ανάγνωση αρχείου…" : phase === "previewing" ? "Αντιστοίχιση κομματιών…" : "Δημιουργία λίστας…"}
            </p>}
            {error && <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
            {notice && <p role="status" className="rounded-lg border border-cm-border p-3 text-sm text-cm-muted">{notice}</p>}
            {preview && counts && (
              <section aria-label="Προεπισκόπηση εισαγωγής" className="space-y-3">
                <dl className="grid grid-cols-2 gap-2 rounded-lg bg-cm-contrast/5 px-3 py-2 text-center sm:grid-cols-4">
                  {[{ label: "Εγγραφές", value: counts.total }, { label: "Βρέθηκαν", value: counts.matched },
                    { label: "Παραλείπονται", value: counts.skipped }, { label: "Επαναλήψεις", value: counts.duplicates }].map(item => (
                    <div key={item.label} className="flex flex-col-reverse"><dt className="text-2xs text-cm-muted sm:text-xs">{item.label}</dt><dd className="text-lg font-semibold tabular-nums">{number(item.value)}</dd></div>
                  ))}
                </dl>
                {counts.matched === 0 && <p role="status" className="text-sm text-cm-muted">Δεν βρέθηκε κανένα κομμάτι. Έλεγξε ότι η λίστα αντιστοιχεί στη συλλογή σου.</p>}
                {preview.entries.length > 0 && <PlaylistPreviewList key={preview.token} preview={preview} />}
                {count > 0 && <p role="status" className="text-xs text-cm-muted">Στο {target} θα {count === 1 ? "μπει 1 κομμάτι" : `μπουν ${number(count)} κομμάτια`}.</p>}
              </section>
            )}
          </div>
          <div className="shrink-0 space-y-3 border-t border-cm-border pt-3">
            {canAnalyze && counts && count > 0 && (
              <label className="flex cursor-pointer items-start gap-2.5 text-sm font-medium">
                <input type="checkbox" checked={analyze} disabled={creating} className="mt-1 shrink-0"
                  onChange={event => setAnalyze(event.target.checked)} />
                <span>Ανάλυση μετά την εισαγωγή
                  <span className="block text-xs font-normal text-cm-muted">Θα επιβεβαιώσεις το εύρος BPM για {counts.unique === 1 ? "1 κομμάτι" : `${number(counts.unique)} διαφορετικά κομμάτια`}.</span>
                </span>
              </label>
            )}
            <DialogFooter className="flex-row justify-end">
              <Button type="button" variant="outline" disabled={creating} onClick={close}>Ακύρωση</Button>
              <Button type="submit" disabled={!canCreate}>{creating ? "Δημιουργία…" : `Δημιουργία ${target}`}</Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
