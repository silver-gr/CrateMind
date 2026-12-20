import { useRef } from "react";
import {
  KEPT_NOTE,
  LIST_EMPTY,
  LIST_HELP,
  PIN_UNREADABLE,
  RESTARTING,
  RESTART_BY_HAND,
  backupDate,
  backupFacts,
  pendingLine,
  restoreConfirm,
  type BackupBundle,
  type BackupsOverview,
} from "../lib/backups";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { SettingRow } from "./settings/SettingRow";

/** The rows for one overview; in a file of their own (no player, no audio engine) so they render in tests. */
export function BackupListView({ overview, restart = null, onAsk, onReveal }: {
  overview: BackupsOverview;
  /** Set once a restore was asked for in this window: the app is restarting, or the user must restart it. */
  restart?: "automatic" | "manual" | null;
  onAsk: (bundle: BackupBundle) => void;
  onReveal: (bundle: BackupBundle) => void;
}) {
  const waiting = overview.pending !== null || restart !== null;
  const status = restart === "automatic" ? RESTARTING
    : restart === "manual" ? RESTART_BY_HAND
    : overview.pending ? pendingLine(overview.pending) : null;
  const newest = overview.backups[0];
  return (
    <>
      <SettingRow
        label="Αντίγραφα που υπάρχουν"
        help={
          <>
            {overview.backups.length > 0 ? LIST_HELP : LIST_EMPTY}
            {overview.pin_unreadable && <span role="alert" className="mt-1.5 block text-cm-amber">{PIN_UNREADABLE}</span>}
            {status && <span role="status" className="mt-1.5 block text-cm-cyan">{status}</span>}
          </>
        }
      >
        {newest && <Button type="button" variant="outline" size="sm" onClick={() => onReveal(newest)}>Άνοιγμα φακέλου</Button>}
      </SettingRow>
      {overview.backups.map(bundle => (
        <SettingRow
          key={bundle.name}
          label={<span className="tabular-nums">{backupDate(bundle.created_at)}</span>}
          help={
            <>
              {backupFacts(bundle)}
              {bundle.kept && <span className="mt-0.5 block">{KEPT_NOTE}</span>}
            </>
          }
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={waiting}
            title={waiting ? "Περιμένει ήδη μια επαναφορά." : undefined}
            className="disabled:pointer-events-auto disabled:cursor-not-allowed"
            onClick={() => onAsk(bundle)}
          >
            Επαναφορά…
          </Button>
        </SettingRow>
      ))}
    </>
  );
}

/** «Επαναφορά…»: says what happens and what this bundle brings back; focus starts on «Ακύρωση». */
export function RestoreDialog({ bundle, libraryHasIdentity, busy, onCancel, onConfirm }: {
  /** null keeps the dialog closed. */
  bundle: BackupBundle | null;
  libraryHasIdentity: boolean;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const text = bundle ? restoreConfirm(bundle, libraryHasIdentity) : null;
  return (
    <Dialog open={bundle !== null} onOpenChange={open => { if (!open && !busy) onCancel(); }}>
      <DialogContent showCloseButton={false} onOpenAutoFocus={event => {
        event.preventDefault();
        cancel.current?.focus();
      }}>
        <DialogHeader>
          <DialogTitle>{text?.title}</DialogTitle>
          <DialogDescription>{text?.paragraphs[0]}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-xs leading-relaxed text-pretty text-cm-muted">
          {text?.paragraphs.slice(1).map(paragraph => <p key={paragraph}>{paragraph}</p>)}
          {text?.warning && <p className="text-cm-amber">{text.warning}</p>}
        </div>
        <DialogFooter>
          <Button ref={cancel} className="sm:w-28" variant="outline" disabled={busy} onClick={onCancel}>Ακύρωση</Button>
          <Button className="sm:w-64" variant="soft" disabled={busy} onClick={onConfirm}>
            {busy ? "Έλεγχος και αντίγραφο της σημερινής…" : text?.button}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
