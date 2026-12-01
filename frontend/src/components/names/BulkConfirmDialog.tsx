import { useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Button } from "../ui/button";

/** The confirmation of a bulk action, after its dry run counted the tracks; focus starts on Cancel.
 *  A removal adds what goes with the tracks (`lines` under `linesTitle`), an amber `warning` and a closing `note`. */
export function BulkConfirmDialog({ confirm, busy, onCancel, onConfirm }: {
  /** null keeps the dialog closed. */
  confirm: {
    title: string; text: string; button: string;
    linesTitle?: string; lines?: string[]; warning?: string | null; note?: string;
  } | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={confirm !== null} onOpenChange={open => { if (!open && !busy) onCancel(); }}>
      <DialogContent showCloseButton={false} onOpenAutoFocus={event => {
        event.preventDefault();
        cancel.current?.focus();
      }}>
        <DialogHeader>
          <DialogTitle>{confirm?.title}</DialogTitle>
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
          <Button variant="soft" disabled={busy} onClick={onConfirm}>{busy ? "Γίνεται…" : confirm?.button}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
