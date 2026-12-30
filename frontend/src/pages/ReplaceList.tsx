import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { announceExport } from "../lib/exportDone";
import { QUALITY_LABEL, QUALITY_TONE, qualityTitle, type QualityVerdict } from "../lib/fileQuality";
import {
  KIND_LABEL, PRIORITY_LABEL, STATE_LABEL, SUSPECT_VERDICTS, firstGroups, groupRows, lengthText, listSummary, previewCount,
  previewReason, previewReasonTitle, rowVerdict, storeLinks, verdictText,
  visibleRows, withIgnored, type PreviewList, type PreviewRow, type ReplaceGroupBy, type ReplaceKind,
  type ReplaceList as ReplaceListData, type ReplaceRow, type ReplaceState,
  type ReplaceStore, type ReplaceUsage, type SuspectVerdict,
} from "../lib/replaceList";
import { REPLACE_ITEM } from "../lib/replaceFile";
import { useReplaceFile } from "../lib/useReplaceFile";
import { VIEW_COLUMN, VIEW_HEAD_COLUMN } from "../lib/viewColumn";
import { holdWholeWidth } from "../lib/wholeWidth";
import type { LibraryViewProps } from "../lib/libraryViews";
import { ViewHead } from "../components/library/ViewHead";
import { GlassPanel } from "../components/ui/GlassPanel";
import { SectionHeader } from "../components/ui/SectionHeader";
import { LoadingLine } from "../components/ui/LoadingLine";
import { EmptyState } from "../components/ui/EmptyState";
import { EmptyLibraryGate } from "../components/EmptyLibrary";
import { SmartChip } from "../components/ui/SmartChip";
import { ChoiceSwitch } from "../components/ui/ChoiceSwitch";
import { Button } from "@/components/ui/button";
import { Download, ExternalLink, Eye, EyeOff, Hourglass, Replace } from "../lib/icons";

/** Rows drawn before «Εμφάνιση περισσότερων»: whole groups up to about this many rows, and as many more per press. */
const PAGE_ROWS = 150;

/** The row as the quality helpers read a track. */
function asTrack(row: ReplaceRow) {
  return {
    quality: rowVerdict(row), quality_cutoff_hz: row.cutoff_hz, quality_clips: row.clips, quality_errors: row.errors,
    codec: row.codec, extension: row.extension ?? "", quality_kbps: row.kbps, bitrate: row.bitrate,
  };
}

function VerdictChip({ row }: { row: ReplaceRow }) {
  if (row.state === "pending") {
    return (
      <SmartChip tone="muted" icon={Hourglass} title="Το αρχείο άλλαξε από την τελευταία μέτρηση: η επόμενη ανάλυση «Ανάλυση · μόνο νέα» το μετρά ξανά.">
        {verdictText(row)}
      </SmartChip>
    );
  }
  const verdict = rowVerdict(row) as QualityVerdict | null;
  if (!verdict || !(verdict in QUALITY_LABEL)) return null;
  return (
    <SmartChip tone={row.state === "replaced" ? "muted" : QUALITY_TONE[verdict]} title={qualityTitle(asTrack(row))}>
      {row.state === "replaced" ? verdictText(row) : QUALITY_LABEL[verdict]}
    </SmartChip>
  );
}

/** One file of the list (exported for tests/replaceList.test.tsx). */
export function ReplaceRowView({ row, stores, byArtist, onOpen, onIgnore, busy }: {
  row: ReplaceRow;
  stores: readonly ReplaceStore[];
  byArtist: boolean;
  onOpen: (id: number) => void;
  onIgnore: (row: ReplaceRow, ignored: boolean) => void;
  busy: boolean;
}) {
  const name = byArtist ? row.title || "—" : [row.artist, row.title].filter(Boolean).join(" — ") || "—";
  const links = storeLinks(stores, row.search);
  return (
    <div data-replace-row={row.id} className="grid grid-cols-[1fr_auto] items-start gap-x-4 gap-y-1 px-3 py-2">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <button type="button" onClick={() => onOpen(row.id)} title={row.folder}
            className="min-w-0 truncate text-left text-sm text-cm-text hover:text-cm-cyan focus-visible:text-cm-cyan focus-visible:outline-none">
            {name}
          </button>
          <VerdictChip row={row} />
          <span className="text-xs text-cm-muted">
            <span className={row.priority === 1 ? "font-medium text-cm-cyan" : "text-cm-muted"}>
              Προτεραιότητα: {PRIORITY_LABEL[row.priority].toLocaleLowerCase("el")}
            </span>
            {row.reasons.length > 0 && ` · ${row.reasons.join(", ")}`}
          </span>
        </div>
        {links.length > 0 && row.state !== "replaced" && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs" aria-label="Αναζήτηση σε καταστήματα">
            <span className="inline-flex items-center gap-1 text-cm-faint"><ExternalLink className="size-3.5" aria-hidden />Αναζήτηση:</span>
            {links.map(link => (
              <a key={link.store} href={link.url} target="_blank" rel="noopener noreferrer"
                aria-label={`Αναζήτηση στο ${link.name}: ${row.search}`}
                className="text-cm-cyan underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none">
                {link.name}
              </a>
            ))}
          </div>
        )}
      </div>
      {(row.state === "replace" || row.state === "ignored") && (
        <Button variant="ghost" size="xs" disabled={busy} onClick={() => onIgnore(row, row.state === "replace")}
          className="text-cm-muted">
          {row.state === "replace" ? <EyeOff /> : <Eye />}
          {row.state === "replace" ? "Αγνόησε" : "Επαναφορά"}
        </Button>
      )}
    </div>
  );
}

/** One file of «Πιθανά previews» (exported for tests/replaceList.test.tsx): its name and length, why it looks like a
 *  cut, the store searches, and «Αντικατάσταση αρχείου…» when the full version is already in the collection. */
export function PreviewRowView({ row, stores, onOpen, onReplace }: {
  row: PreviewRow;
  stores: readonly ReplaceStore[];
  onOpen: (id: number) => void;
  onReplace: (row: PreviewRow) => void;
}) {
  const name = [row.artist, row.title].filter(Boolean).join(" — ") || "—";
  const links = row.kind === "library" ? [] : storeLinks(stores, row.search);
  return (
    <div data-preview-row={row.id} className="grid grid-cols-[1fr_auto] items-start gap-x-4 gap-y-1 px-3 py-2">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <button type="button" onClick={() => onOpen(row.id)} title={row.folder}
            className="min-w-0 truncate text-left text-sm text-cm-text hover:text-cm-cyan focus-visible:text-cm-cyan focus-visible:outline-none">
            {name}
          </button>
          <span className="font-mono text-xs tabular-nums text-cm-muted">{lengthText(row.duration)}</span>
          <SmartChip tone={row.kind === "word" ? "muted" : "amber"} title={previewReasonTitle(row)}>{previewReason(row)}</SmartChip>
          <span className="text-xs text-cm-muted">
            <span className={row.priority === 1 ? "font-medium text-cm-cyan" : "text-cm-muted"}>
              Προτεραιότητα: {PRIORITY_LABEL[row.priority].toLocaleLowerCase("el")}
            </span>
            {row.reasons.length > 0 && ` · ${row.reasons.join(", ")}`}
          </span>
        </div>
        {links.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs" aria-label="Αναζήτηση σε καταστήματα">
            <span className="inline-flex items-center gap-1 text-cm-faint"><ExternalLink className="size-3.5" aria-hidden />Αναζήτηση:</span>
            {links.map(link => (
              <a key={link.store} href={link.url} target="_blank" rel="noopener noreferrer"
                aria-label={`Αναζήτηση στο ${link.name}: ${row.search}`}
                className="text-cm-cyan underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none">
                {link.name}
              </a>
            ))}
          </div>
        )}
      </div>
      {row.kind === "library" && row.other_id != null && (
        <Button ref={holdWholeWidth} variant="ghost" size="xs" onClick={() => onReplace(row)} className="text-cm-cyan">
          <Replace />{REPLACE_ITEM}
        </Button>
      )}
    </div>
  );
}

const QUALITY_LEAD = "Τα αρχεία που ο έλεγχος ποιότητας βρήκε ύποπτα, πρώτα όσα παίζεις: bangers, εγκεκριμένα και όσα παίχτηκαν τους τελευταίους 3 μήνες. "
  + "Οι σύνδεσμοι ανοίγουν αναζήτηση στον browser σου· το CrateMind δεν αλλάζει, δεν μετακινεί και δεν σβήνει κανένα αρχείο.";
const PREVIEWS_LEAD = "Αρχεία που μοιάζουν με κομμένη εκδοχή ενός μεγαλύτερου κομματιού: η πλήρης έκδοση είναι ήδη στη συλλογή, "
  + "μια πηγή σου έχει το ίδιο κομμάτι με μεγαλύτερη διάρκεια, ή το λέει το όνομά τους. Είναι ενδείξεις, όχι βεβαιότητα· πρώτα όσα παίζεις.";

/**
 * The Library's «Λίστα αντικατάστασης» view: the files the quality check calls suspect, the ones played most first,
 * grouped by artist or folder, each with store searches that open in the browser on a click. It does not follow the
 * Library's search. Nothing here touches a file: «Αγνόησε» only keeps a file off the list.
 */
export default function ReplaceList({ onOpenTrack }: Partial<Pick<LibraryViewProps, "onOpenTrack">> = {}) {
  const [data, setData] = useState<ReplaceListData | null>(null);
  const [failed, setFailed] = useState(false);
  const [state, setState] = useState<ReplaceState>("replace");
  const [groupBy, setGroupBy] = useState<ReplaceGroupBy>("artist");
  const [usage, setUsage] = useState<ReplaceUsage>("all");
  const [verdicts, setVerdicts] = useState<ReadonlySet<SuspectVerdict>>(new Set());
  const [limit, setLimit] = useState(PAGE_ROWS);
  const [busy, setBusy] = useState(false);
  // The second list, «Πιθανά previews»: read beside the first, so its count stands on the switch from the start.
  const [kind, setKind] = useState<ReplaceKind>("quality");
  const [previews, setPreviews] = useState<PreviewList | null>(null);
  const loadPreviews = useCallback(() => api.previewList().then(setPreviews, () => setPreviews({ rows: [], stores: [] })), []);
  useEffect(() => { void loadPreviews(); }, [loadPreviews]);
  // «Αντικατάσταση αρχείου…» on a preview whose full version is in the collection; the list is read again after it.
  const replacing = useReplaceFile(() => void loadPreviews());

  const load = useCallback(() => api.replaceList().then(answer => { setData(answer); setFailed(false); }, () => setFailed(true)), []);
  useEffect(() => { void load(); }, [load]);
  // A new filter starts at the top of the list again.
  useEffect(() => setLimit(PAGE_ROWS), [state, groupBy, usage, verdicts, kind]);

  const rows = useMemo(() => (data ? visibleRows(data.rows, { state, verdicts, usage }) : []), [data, state, verdicts, usage]);
  const groups = useMemo(() => groupRows(rows, groupBy), [rows, groupBy]);
  const shown = useMemo(() => firstGroups(groups, limit), [groups, limit]);
  const shownCount = shown.reduce((sum, group) => sum + group.rows.length, 0);
  // The export writes what the page lists under the filters, in its order: every group, not only the drawn ones.
  const orderedIds = useMemo(() => groups.flatMap(group => group.rows.map(row => row.id)), [groups]);

  // The answer names the rows whose mark changed: the list follows them here, with no new read of the whole list.
  const apply = (ids: number[], ignored: boolean) => setData(prev => (prev ? withIgnored(prev, ids, ignored) : prev));

  async function ignore(row: ReplaceRow, ignored: boolean) {
    setBusy(true);
    try {
      apply((await api.ignoreQuality([row.id], ignored)).track_ids, ignored);
      const name = row.title || row.artist || "το αρχείο";
      if (ignored) {
        toast.success(`«${name}»: δεν θα εμφανίζεται πια στη λίστα.`, {
          description: "Μια αλλαγή μόνο στα tags δεν το φέρνει πίσω· ένα αρχείο άλλης διάρκειας στη θέση του μετριέται από την αρχή.",
          action: {
            label: "Αναίρεση",
            onClick: () => void api.ignoreQuality([row.id], false).then(answer => apply(answer.track_ids, false),
              error => toast.error((error as Error).message)),
          },
        });
      } else {
        toast.success(`«${name}»: ξανά στη λίστα αντικατάστασης.`);
      }
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function exportList(format: "csv" | "markdown") {
    if (orderedIds.length === 0) return;
    setBusy(true);
    try {
      const answer = await api.exportReplaceList({ format, group: groupBy, track_ids: orderedIds });
      announceExport(answer.path, `Η λίστα γράφτηκε (${answer.count.toLocaleString("el-GR")} αρχεία)`);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const toggleVerdict = (verdict: SuspectVerdict) => setVerdicts(prev => {
    const next = new Set(prev);
    if (next.has(verdict)) next.delete(verdict); else next.add(verdict);
    return next;
  });
  const byVerdict = state === "replace" || state === "ignored" || state === "pending";

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {replacing.dialog}
      <ViewHead
        className={VIEW_HEAD_COLUMN}
        title="Λίστα αντικατάστασης"
        count={kind === "previews" ? (previews ? previewCount(previews.rows.length) : undefined)
          : data ? `${rows.length.toLocaleString("el-GR")} αρχεία` : undefined}
        subtitle={kind === "previews" ? PREVIEWS_LEAD : QUALITY_LEAD}
        actions={kind === "previews" ? undefined : (
          <>
            <Button variant="outline" size="sm" disabled={busy || orderedIds.length === 0} onClick={() => void exportList("csv")}>
              <Download />Εξαγωγή CSV
            </Button>
            <Button variant="outline" size="sm" disabled={busy || orderedIds.length === 0} onClick={() => void exportList("markdown")}>
              <Download />Εξαγωγή Markdown
            </Button>
          </>
        )}
      />
      {/* pb-24: nothing ends under the Library's floating buttons. */}
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5 pb-24 scroll-fade-y">
        <div className={`${VIEW_COLUMN} space-y-4`}>
          <ChoiceSwitch<ReplaceKind> ariaLabel="Ποια λίστα" value={kind} onChange={setKind}
            options={(["quality", "previews"] as const).map(value => ({
              value,
              label: value === "previews" && previews ? `${KIND_LABEL[value]} (${previews.rows.length.toLocaleString("el-GR")})` : KIND_LABEL[value],
            }))} />
          {kind === "previews" ? (
            previews === null ? <LoadingLine label="Φόρτωση λίστας…" />
              : previews.rows.length === 0 ? (
                <EmptyState icon={Replace} title="Κανένα πιθανό preview">
                  Κανένα αρχείο δεν μοιάζει με κομμένη εκδοχή: δεν βρέθηκε μεγαλύτερη έκδοση στη συλλογή ή στις πηγές σου, ούτε «preview» σε όνομα.
                </EmptyState>
              ) : (
                <>
                  <div data-preview-list className="divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border bg-cm-contrast/[0.03]">
                    {previews.rows.slice(0, limit).map(row => (
                      <PreviewRowView key={row.id} row={row} stores={previews.stores} onOpen={id => onOpenTrack?.(id)}
                        onReplace={chosen => { if (chosen.other_id != null) replacing.request(chosen.id, chosen.other_id); }} />
                    ))}
                  </div>
                  {limit < previews.rows.length && (
                    <div className="flex justify-center">
                      <Button variant="outline" size="sm" onClick={() => setLimit(value => value + PAGE_ROWS)}>
                        Εμφάνιση περισσότερων ({(previews.rows.length - limit).toLocaleString("el-GR")} ακόμη)
                      </Button>
                    </div>
                  )}
                </>
              )
          ) : data === null ? (
            failed ? <p className="text-sm text-cm-rose">Η λίστα δεν φορτώθηκε. Δοκίμασε ξανά σε λίγο.</p>
              : <LoadingLine label="Φόρτωση λίστας…" />
          ) : (
            <>
              <p data-replace-summary className="text-xs text-cm-muted">{listSummary(data)}</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <ChoiceSwitch<ReplaceState> ariaLabel="Ποια αρχεία" value={state} onChange={setState}
                  options={(["replace", "pending", "ignored", "replaced"] as const).map(value => ({
                    value, label: `${STATE_LABEL[value]} (${data.counts[value].toLocaleString("el-GR")})`,
                  }))} />
                <ChoiceSwitch<ReplaceUsage> ariaLabel="Χρήση" value={usage} onChange={setUsage}
                  options={[{ value: "all", label: "Όλα" }, { value: "high", label: "Μόνο υψηλή προτεραιότητα" }]} />
                <ChoiceSwitch<ReplaceGroupBy> ariaLabel="Ομαδοποίηση" value={groupBy} onChange={setGroupBy}
                  options={[{ value: "artist", label: "Ανά καλλιτέχνη" }, { value: "folder", label: "Ανά φάκελο" }]} />
              </div>
              {byVerdict && (
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Ποιότητα">
                  {SUSPECT_VERDICTS.map(verdict => (
                    <SmartChip key={verdict} tone={QUALITY_TONE[verdict]} active={verdicts.has(verdict)} onClick={() => toggleVerdict(verdict)}>
                      {QUALITY_LABEL[verdict]}
                      {state === "replace" ? ` ${data.verdicts[verdict].toLocaleString("el-GR")}` : ""}
                    </SmartChip>
                  ))}
                </div>
              )}
              {data.rows.length === 0 && data.measured === 0 && data.unmeasured > 0 ? (
                <EmptyLibraryGate>
                  <EmptyState icon={Replace} title="Ο έλεγχος ποιότητας δεν έχει τρέξει ακόμη">
                    Τρέξε «Ανάλυση · μόνο νέα» από τις Ρυθμίσεις › «Συλλογή»: μετρά κάθε αρχείο μία φορά και η λίστα γεμίζει.
                  </EmptyState>
                </EmptyLibraryGate>
              ) : rows.length === 0 ? (
                <EmptyState icon={Replace} title="Κανένα αρχείο εδώ">
                  {state === "replace" ? "Τίποτα για αντικατάσταση με αυτά τα φίλτρα." : "Δεν υπάρχει αρχείο σε αυτή την κατάσταση."}
                </EmptyState>
              ) : (
                <>
                  {shown.map(group => (
                    <GlassPanel key={group.key} data-replace-group={group.key} className="p-4">
                      <SectionHeader right={
                        <span className="text-xs tabular-nums text-cm-muted">
                          {group.rows.length.toLocaleString("el-GR")} {group.rows.length === 1 ? "αρχείο" : "αρχεία"}
                          {group.high > 0 && ` · ${group.high.toLocaleString("el-GR")} υψηλής προτεραιότητας`}
                        </span>
                      }>
                        <span className="break-all">{group.label}</span>
                      </SectionHeader>
                      <div className="divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border bg-cm-contrast/[0.03]">
                        {group.rows.map(row => (
                          <ReplaceRowView key={row.id} row={row} stores={data.stores} byArtist={groupBy === "artist"} busy={busy}
                            onOpen={id => onOpenTrack?.(id)} onIgnore={(r, ignored) => void ignore(r, ignored)} />
                        ))}
                      </div>
                    </GlassPanel>
                  ))}
                  {shownCount < rows.length && (
                    <div className="flex justify-center">
                      <Button variant="outline" size="sm" onClick={() => setLimit(value => value + PAGE_ROWS)}>
                        Εμφάνιση περισσότερων ({(rows.length - shownCount).toLocaleString("el-GR")} ακόμη)
                      </Button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
