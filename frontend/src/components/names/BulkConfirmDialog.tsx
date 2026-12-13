import { useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Button } from "../ui/button";
import { cn } from "../../lib/cn";
import { Loader2, Trash2 } from "../../lib/icons";

/** The confirmation of a bulk action, after its dry run counted the tracks; focus starts on Cancel.
 *  A removal adds what goes with the tracks (`lines` under `linesTitle`), an amber `warning` and a closing `note`, and
 *  is `danger`: a rose frame, a trash mark on the title and the destructive button (the owner, 2026-12-04). While the
 *  action runs, the button keeps its width and shows a spinner in place of its words. */
export function BulkConfirmDialog({ confirm, busy, danger = false, onCancel, onConfirm, onCloseAutoFocus, returnFocus }: {
  /** null keeps the dialog closed. */
  confirm: {
    title: string; text: string; button: string;
    linesTitle?: string; lines?: string[]; warning?: string | null; note?: string;
  } | null;
  busy: boolean;
  /** The action deletes records: the dialog is dressed as the app's other destructive confirmations. */
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  returnFocus?: HTMLElement | null;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={confirm !== null} returnFocus={returnFocus} onOpenChange={open => { if (!open && !busy) onCancel(); }}>
      <DialogContent showCloseButton={false} data-danger={danger || undefined} className={danger ? "border-cm-rose/40" : undefined} onCloseAutoFocus={onCloseAutoFocus} onOpenAutoFocus={event => {
        event.preventDefault();
        cancel.current?.focus();
      }}>
        <DialogHeader>
          <DialogTitle className={danger ? "flex items-center gap-2.5 text-cm-rose" : undefined}>
            {danger && <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-cm-rose/15"><Trash2 className="size-4.5" /></span>}
            {confirm?.title}
          </DialogTitle>
          <DialogDescription>{confirm?.text}</DialogDescription>
        </DialogHeader>
        {(confirm?.linesTitle || confirm?.warning || confirm?.note) && (
          <div className="space-y-2.5 text-sm text-cm-muted">
            {confirm.linesTitle && <p className="text-cm-text">{confirm.linesTitle}</p>}
            {!!confirm.lines?.length && (
              <ul className="list-disc space-y-1 pl-5">
                {confirm.lines.map(line => <li key={line}>{line}</li>)}
              </ul>
            )}
            {confirm.warning && <p className="text-cm-amber">{confirm.warning}</p>}
            {confirm.note && <p>{confirm.note}</p>}
          </div>
        )}
        <DialogFooter>
          <Button ref={cancel} variant="outline" disabled={busy} onClick={onCancel}>Ακύρωση</Button>
          <Button variant={danger ? "destructive" : "soft"} disabled={busy} aria-busy={busy || undefined} onClick={onConfirm} className="relative">
            <span className={cn("inline-flex items-center gap-2", busy && "invisible")}>{danger && <Trash2 aria-hidden="true" />}{confirm?.button}</span>
            {busy && <Loader2 aria-hidden="true" className="absolute motion-safe:animate-spin" />}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
