import { Fragment, useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Button } from "./ui/button";
import { cn } from "../lib/cn";
import { holdWholeWidth } from "../lib/wholeWidth";
import { ArrowUpDown, Folder, Loader2 } from "../lib/icons";
import {
  BACKUP_FIRST, NOTHING_MOVES, OLD_FILE_STAYS, REPLACE_LEAD, REPLACE_MEASURING, REPLACE_TITLE,
  keptOwnLines, leftOutText, moveRows, offsetText,
} from "../lib/replaceFile";
import type { ReplacePreview } from "../lib/types";

function fmtDur(seconds?: number | null) {
  if (!seconds) return "--:--";
  return `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
}

function Copy({ label, track }: { label: string; track: ReplacePreview["old"] }) {
  return (
    <div className="min-w-0 px-3 py-2">
      <div className="flex items-baseline gap-x-2.5">
        <span className="w-12 shrink-0 text-xs leading-5 text-cm-faint">{label}</span>
        <span className="min-w-0 flex-1 truncate text-sm leading-5 text-cm-text">
          <span className="text-cm-muted">{track.artist}</span>
          {track.artist && track.title ? " — " : ""}
          {track.title}
        </span>
        {/* Fixed columns: a box as wide as its text is a fraction of a pixel wide, and so is whatever stands beside it. */}
        <span className="w-11 shrink-0 text-right font-mono text-xs leading-5 tabular-nums text-cm-muted">{fmtDur(track.duration)}</span>
        <span className="w-11 shrink-0 text-right font-mono text-2xs leading-5 uppercase tracking-wide text-cm-faint">{track.extension}</span>
      </div>
      <div className="truncate pl-[58px] font-mono text-2xs leading-4 text-cm-faint" title={track.absolute_path}>
        {track.missing ? "λείπει το αρχείο · " : ""}{track.absolute_path}
      </div>
    </div>
  );
}

/** «Αντικατάσταση αρχείου»: the two copies, what moves from the old one to the new one and where the old audio sits
 *  in the new. While the two files are compared the body shows a spinner in its middle; while the write runs the
 *  button shows one in place of its words (the owner, 2026-12-21). Focus starts on «Ακύρωση». */
export function ReplaceFileDialog({ open, preview, failed, busy, canReveal, returnFocus, onSwap, onReveal, onCancel, onConfirm }: {
  open: boolean;
  /** null while the two files are being compared. */
  preview: ReplacePreview | null;
  /** Why the comparison could not be made; the dialog then offers only «Ακύρωση». */
  failed: string | null;
  busy: boolean;
  canReveal: boolean;
  returnFocus?: HTMLElement | null;
  onSwap: () => void;
  onReveal: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const rows = preview ? moveRows(preview) : [];
  const notes = preview
    ? [offsetText(preview), ...keptOwnLines(preview.kept_own), preview.old.missing ? "" : OLD_FILE_STAYS, BACKUP_FIRST].filter(Boolean)
    : [];
  const leftOut = preview ? leftOutText(preview.left_out) : "";
  return (
    <Dialog open={open} returnFocus={returnFocus} onOpenChange={next => { if (!next && !busy) onCancel(); }}>
      {/* One column that may shrink: a long path is cut with «…» and never widens the window past its frame. */}
      <DialogContent showCloseButton={false} className="grid-cols-[minmax(0,1fr)] sm:max-w-xl" data-replace-file onOpenAutoFocus={event => {
        event.preventDefault();
        cancel.current?.focus();
      }}>
        <DialogHeader>
          <DialogTitle>{REPLACE_TITLE}</DialogTitle>
          <DialogDescription>{REPLACE_LEAD}</DialogDescription>
        </DialogHeader>
        <div className="relative min-h-40 text-sm leading-5" aria-busy={(!preview && !failed) || undefined}>
          {failed ? (
            <p role="alert" className="text-cm-rose">{failed}</p>
          ) : !preview ? (
            // Centred with rounding: a box on half a pixel draws soft in WebKit.
            <div className="absolute inset-x-0 top-[round(50%,1px)] translate-y-[round(-50%,1px)] space-y-3 text-center" data-replace-working>
              <Loader2 aria-hidden="true" className="ml-[round(down,calc(50%_-_10px),1px)] block size-5 text-cm-muted motion-safe:animate-spin" />
              <p role="status" className="text-sm leading-5 text-cm-muted">{REPLACE_MEASURING}</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border bg-cm-contrast/[0.03]">
                <Copy label="Παλιό" track={preview.old} />
                <Copy label="Νέο" track={preview.new} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button ref={holdWholeWidth} variant="outline" size="xs" disabled={busy} onClick={onSwap}><ArrowUpDown />Αντιστροφή</Button>
                {canReveal && !preview.old.missing && (
                  <Button ref={holdWholeWidth} variant="outline" size="xs" onClick={onReveal}><Folder />Εμφάνιση του παλιού στον φάκελο</Button>
                )}
              </div>
              {rows.length === 0 ? <p className="text-cm-muted">{NOTHING_MOVES}</p> : (
                <div className="space-y-1" data-replace-moves>
                  <p className="text-cm-text">Περνούν στο νέο αρχείο</p>
                  <dl className="grid grid-cols-[minmax(0,1fr)_64px] gap-x-4 gap-y-1 text-cm-muted">
                    {rows.map(([what, count]) => (
                      <Fragment key={what}>
                        <dt>{what}</dt>
                        <dd className="text-right tabular-nums text-cm-text">{count}</dd>
                      </Fragment>
                    ))}
                  </dl>
                </div>
              )}
              {leftOut && <p className="text-cm-amber">{leftOut}</p>}
              <ul className="space-y-1 text-xs leading-4 text-cm-muted" data-replace-notes>
                {notes.map(note => <li key={note}>{note}</li>)}
              </ul>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button ref={node => { cancel.current = node; holdWholeWidth(node); }} variant="outline" disabled={busy} onClick={onCancel}>Ακύρωση</Button>
          <Button ref={holdWholeWidth} variant="soft" disabled={busy || !preview} aria-busy={busy || undefined} onClick={onConfirm} className="relative">
            <span className={cn("inline-flex items-center gap-2", busy && "invisible")}>Αντικατάσταση</span>
            {busy && <Loader2 aria-hidden="true" className="absolute motion-safe:animate-spin" />}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
