/** Settings › «Metadata» › «Παλιά πεδία»: the three optional conversions from retired profile fields (backend
 *  api/taste_conversions.py). DJ profile only: pages/Settings.tsx mounts it under `libraryProfile === "dj"`.
 *  Every press counts first (a dry run), the dialog names what will be written, and only its button writes.
 *  The words live in lib/tasteConversions.ts. */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { captureDialogOpener } from "../lib/dialogFocus";
import { FACETS_CHANGED, apiMessage, notifyFacetsChanged } from "../lib/facets";
import { Loader2 } from "../lib/icons";
import { TASK_RESULT_TOAST } from "../lib/labels";
import { answerDate } from "../lib/names";
import { announceProfile, announceTrackTags } from "../lib/profileUpdates";
import { anchorDomId } from "../lib/settingsSections";
import {
  BATCH_NOTHING_LEFT,
  CARD_DESCRIPTION,
  CARD_TITLE,
  COPY_BUTTON,
  NOTHING_TO_COPY,
  NOTHING_TO_UNDO,
  NOTHING_WRITTEN,
  NO_TRACKS,
  UNDO_BUTTON,
  backupLine,
  batchLine,
  blockedNote,
  conversionPatches,
  missingNotes,
  rowHelp,
  rowLabel,
  runConfirm,
  runTitle,
  tagTrackIds,
  tracksText,
  undoConfirm,
  undoTitle,
  vocabularyName,
  type ConfirmText,
} from "../lib/tasteConversions";
import type { TasteConversion, TasteConversionBatch, TasteConversionKind, TasteConversionsOverview } from "../lib/types";
import { BulkConfirmDialog } from "./names/BulkConfirmDialog";
import { SettingRow, SettingsCard } from "./settings/SettingRow";
import { LoadingLine } from "./ui/LoadingLine";
import { Button } from "./ui/button";

const DJ = { profile: "dj" } as const;

/** What the last write or undo of a row did, shown under it until the section is left. */
export type ConversionResults = Partial<Record<TasteConversionKind, { title: string; backup: string }>>;

type Pending =
  | { type: "run"; kind: TasteConversionKind; expected: number; text: ConfirmText; opener: HTMLElement | null }
  | { type: "undo"; kind: TasteConversionKind; batchId: number; expected: number; text: ConfirmText; opener: HTMLElement | null };

function announce(result: Parameters<typeof conversionPatches>[0]): void {
  const patches = conversionPatches(result);
  if (patches === "facets") {
    notifyFacetsChanged();
    announceTrackTags(tagTrackIds(result)); // the Library's open inspector reads the track's tags again
  } else for (const { trackId, patch } of patches) announceProfile(trackId, patch);
}

export function OldFieldConversions() {
  const [overview, setOverview] = useState<TasteConversionsOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The button whose count is being fetched: `run:<kind>` or `undo:<batch id>`. */
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [writing, setWriting] = useState(false);
  const [results, setResults] = useState<ConversionResults>({});

  const refresh = useCallback(async () => {
    try {
      setOverview(await api.tasteConversions());
      setLoadError(null);
    } catch (reason) {
      setLoadError(apiMessage(reason));
    }
  }, []);

  useEffect(() => {
    void refresh();
    // The vocabulary was loaded or edited in «Λεξιλόγια», just above: the «Διάλειμμα» row follows.
    const onFacets = () => { void refresh(); };
    window.addEventListener(FACETS_CHANGED, onFacets);
    return () => window.removeEventListener(FACETS_CHANGED, onFacets);
  }, [refresh]);

  async function startRun(conversion: TasteConversion) {
    const opener = captureDialogOpener();
    setBusy(`run:${conversion.kind}`);
    try {
      const dry = await api.runTasteConversion(conversion.kind, { ...DJ, dry_run: true });
      if (dry.count === 0) {
        toast.info(NOTHING_TO_COPY);
        await refresh();
      } else {
        setPending({
          type: "run", kind: conversion.kind, expected: dry.count, opener,
          text: runConfirm(conversion.kind, dry.count, dry.parts, vocabularyName(conversion)),
        });
      }
    } catch (reason) {
      toast.error(apiMessage(reason));
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function startUndo(batch: TasteConversionBatch) {
    const opener = captureDialogOpener();
    setBusy(`undo:${batch.id}`);
    try {
      const dry = await api.undoTasteConversion(batch.id, { ...DJ, dry_run: true });
      if (dry.count === 0) {
        toast.info(NOTHING_TO_UNDO);
        await refresh();
      } else {
        const vocabulary = vocabularyName(overview?.conversions.find(item => item.kind === batch.kind));
        setPending({
          type: "undo", kind: batch.kind, batchId: batch.id, expected: dry.count, opener,
          text: undoConfirm(batch.kind, dry.count, dry.kept, vocabulary),
        });
      }
    } catch (reason) {
      toast.error(apiMessage(reason));
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    if (!pending) return;
    setWriting(true);
    try {
      let title: string | null = null;
      let backup: string | null = null;
      if (pending.type === "run") {
        const done = await api.runTasteConversion(pending.kind, { ...DJ, expected: pending.expected });
        if (done.written > 0) {
          announce(done);
          title = runTitle(done.written);
          backup = done.backup;
        }
      } else {
        const done = await api.undoTasteConversion(pending.batchId, { ...DJ, expected: pending.expected });
        announce(done);
        title = undoTitle(done.cleared, done.kept);
        backup = done.backup;
      }
      if (title === null) {
        toast.info(NOTHING_WRITTEN);
      } else {
        const description = backup ? backupLine(backup) : undefined;
        toast.success(title, { description, ...TASK_RESULT_TOAST });
        setResults(current => ({ ...current, [pending.kind]: { title: title!, backup: backup ?? "" } }));
      }
    } catch (reason) {
      toast.error(apiMessage(reason));
    } finally {
      setWriting(false);
      setPending(null);
      await refresh();
    }
  }

  return <OldFieldsAnchor>{body()}</OldFieldsAnchor>;

  function body() {
    if (loadError && !overview) {
      return <SettingsCard title={CARD_TITLE}><p role="alert" className="px-4 py-1.5 text-xs text-cm-rose">{loadError}</p></SettingsCard>;
    }
    // No short card first: the line is invisible for 200 ms, so a local answer shows the whole block at once.
    if (!overview) return <LoadingLine />;
    return (
      <>
        <OldFieldConversionsView
          overview={overview}
          busy={busy}
          results={results}
          onRun={conversion => void startRun(conversion)}
          onUndo={batch => void startUndo(batch)}
        />
        <BulkConfirmDialog
          confirm={pending?.text ?? null}
          returnFocus={pending?.opener}
          busy={writing}
          onCancel={() => setPending(null)}
          onConfirm={() => void confirm()}
        />
      </>
    );
  }
}

/** The block's anchor, in the page from the first render (loading and error included): Settings looks for it once,
 *  when the window opens on `?section=old-fields`, and gives up if it is not there. */
export function OldFieldsAnchor({ children }: { children: ReactNode }) {
  return <div id={anchorDomId("old-fields")} className="scroll-mt-3">{children}</div>;
}

/** The card for one overview; separate from the fetching so it renders in tests. */
export function OldFieldConversionsView({
  overview,
  busy = null,
  results = {},
  onRun,
  onUndo,
}: {
  overview: TasteConversionsOverview;
  busy?: string | null;
  results?: ConversionResults;
  onRun: (conversion: TasteConversion) => void;
  onUndo: (batch: TasteConversionBatch) => void;
}) {
  return (
    <SettingsCard title={CARD_TITLE} description={CARD_DESCRIPTION}>
      {overview.conversions.map(conversion => {
        const blocked = blockedNote(conversion);
        const batches = overview.batches.filter(batch => batch.kind === conversion.kind);
        const result = results[conversion.kind];
        const counting = busy === `run:${conversion.kind}`;
        return (
          <SettingRow
            key={conversion.kind}
            label={rowLabel(conversion.kind, vocabularyName(conversion))}
            help={
              <>
                {rowHelp(conversion)}
                {blocked && <span className="mt-1 block text-cm-amber">{blocked}</span>}
                {missingNotes(conversion).map(note => <span key={note} className="mt-1 block text-cm-amber">{note}</span>)}
                {batches.map(batch => (
                  <span key={batch.id} data-conversion-batch className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>{batchLine(batch, answerDate(batch.created_at))}</span>
                    {batch.undo_count > 0
                      ? (
                        <Button type="button" variant="outline" size="xs" disabled={busy !== null} onClick={() => onUndo(batch)}>
                          {busy === `undo:${batch.id}` && <Loader2 aria-hidden className="motion-safe:animate-spin" />}
                          {UNDO_BUTTON}
                        </Button>
                      )
                      : <span>{BATCH_NOTHING_LEFT}</span>}
                  </span>
                ))}
                {result && (
                  <span role="status" className="mt-1.5 block text-xs text-cm-text">
                    {result.title}{result.backup ? `. ${backupLine(result.backup)}` : ""}
                  </span>
                )}
              </>
            }
          >
            {!blocked && (conversion.count > 0
              ? (
                <>
                  <span className="font-mono text-xs tabular-nums text-cm-text">{tracksText(conversion.count)}</span>
                  <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => onRun(conversion)}>
                    {counting && <Loader2 aria-hidden className="motion-safe:animate-spin" />}
                    {COPY_BUTTON}
                  </Button>
                </>
              )
              : <span className="text-xs text-cm-faint">{NO_TRACKS}</span>)}
          </SettingRow>
        );
      })}
    </SettingsCard>
  );
}
