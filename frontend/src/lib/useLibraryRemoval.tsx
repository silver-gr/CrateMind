// «Αφαίρεση από τη συλλογή», one flow for every place that offers it (the Library's track and selection menus,
// Settings › «Συλλογή», Duplicates): count first (a dry run), a dialog that names what goes with the tracks, then
// the write for exactly that count. Records only; the backend never touches a file. The words live in
// lib/libraryRemoval.ts.
import { useCallback, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { toast } from "sonner";
import { BulkConfirmDialog } from "../components/names/BulkConfirmDialog";
import { api } from "./api";
import { isDesktopRuntime, nativeAction } from "./desktopRuntime";
import { captureDialogOpener } from "./dialogFocus";
import { apiMessage, notifyFacetsChanged } from "./facets";
import { TASK_RESULT_TOAST } from "./labels";
import {
  NOTHING_REMOVED,
  NOTHING_TO_REMOVE,
  announceTracksRemoved,
  BACKUP_LEAD,
  backupBundleName,
  removalConfirm,
  removedTitle,
  shortBackupPath,
  type RemovalConfirm,
  type RemovalSubject,
} from "./libraryRemoval";
import { usePlayer } from "./player";
import { followRemovalInMix, forgetRemovedTracks } from "./removedTracks";
import type { LibraryRemovalRequest, LibraryRemovalResult, LibraryRemovalScope } from "./types";

function scopeOf(subject: RemovalSubject): LibraryRemovalScope {
  if (subject.scope === "folder") return { scope: "folder", root_key: subject.root_key };
  if (subject.scope === "tracks") return { scope: "tracks", track_ids: subject.track_ids };
  return { scope: "missing" };
}

export interface LibraryRemoval {
  /** Counts what `subject` would remove and opens the dialog; a refusal or an empty count is a toast. */
  request(subject: RemovalSubject): Promise<void>;
  /** True while a count or a write is on its way. */
  busy: boolean;
  /** Render once in the place that calls `request`. */
  dialog: ReactNode;
}

/** `onRemoved` runs after a write that removed something, once the pages were told (TRACKS_REMOVED). */
export function useLibraryRemoval(onRemoved?: (result: LibraryRemovalResult) => void): LibraryRemoval {
  const { slots } = usePlayer();
  const [counting, setCounting] = useState(false);
  const [writing, setWriting] = useState(false);
  const [pending, setPending] = useState<{ subject: RemovalSubject; expected: number; digest: string; text: RemovalConfirm; opener: HTMLElement | null } | null>(null);
  const live = useRef({ slots, onRemoved });
  live.current = { slots, onRemoved };

  const body = useCallback((subject: RemovalSubject, rest: Pick<LibraryRemovalRequest, "dry_run" | "expected" | "digest">): LibraryRemovalRequest => {
    const { A, B } = live.current.slots;
    const decks = [A.track?.id, B.track?.id].filter((id): id is number => id != null);
    return { ...scopeOf(subject), deck_track_ids: decks, ...rest };
  }, []);

  const request = useCallback(async (subject: RemovalSubject) => {
    const opener = captureDialogOpener();
    setCounting(true);
    try {
      const dry = await api.removeFromLibrary(body(subject, { dry_run: true }));
      if (dry.count === 0) toast.info(NOTHING_TO_REMOVE);
      else setPending({ subject, expected: dry.count, digest: dry.digest, text: removalConfirm(subject, dry), opener });
    } catch (reason) {
      toast.error(apiMessage(reason));
    } finally {
      setCounting(false);
    }
  }, [body]);

  async function confirm() {
    if (!pending) return;
    setWriting(true);
    try {
      const done = await api.removeFromLibrary(body(pending.subject, { expected: pending.expected, digest: pending.digest }));
      if (done.removed === 0) {
        toast.info(NOTHING_REMOVED);
      } else {
        forgetRemovedTracks(done.track_ids);
        announceTracksRemoved(done.track_ids, done.set_ids);
        void followRemovalInMix(done.set_ids);
        notifyFacetsChanged(); // the filter panels' counts and the tag lists
        const backup = done.backup;
        toast.success(removedTitle(done.removed), {
          // One row: the path cut to «…/backups/<bundle>», never broken inside, and this toast a little wider than
          // the others' 560 px cap, for the button beside it (the owner, 2026-12-10).
          description: backup ? <>{BACKUP_LEAD} <span className="whitespace-nowrap">{shortBackupPath(backup)}</span></> : undefined,
          style: { "--cm-toast-cap": "680px" } as CSSProperties,
          // The backup's folder, as the export toasts offer theirs (desktop only: the shell opens it).
          action: backup && isDesktopRuntime()
            ? { label: "Εμφάνιση στον φάκελο", onClick: () => void nativeAction("reveal_path", { backup: backupBundleName(backup) }).catch(reason => toast.error((reason as Error).message)) }
            : undefined,
          ...TASK_RESULT_TOAST,
        });
        if (done.warning) toast.warning(done.warning, TASK_RESULT_TOAST);
        live.current.onRemoved?.(done);
      }
    } catch (reason) {
      toast.error(apiMessage(reason));
    } finally {
      setWriting(false);
      setPending(null);
    }
  }

  const dialog = (
    <BulkConfirmDialog
      confirm={pending?.text ?? null}
      returnFocus={pending?.opener}
      busy={writing}
      danger
      onCancel={() => setPending(null)}
      onConfirm={() => void confirm()}
    />
  );
  return { request, busy: counting || writing, dialog };
}
