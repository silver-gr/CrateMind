// «Αντικατάσταση αρχείου», one flow for every place that offers it (a duplicate group's copy, two selected tracks in
// the Library): the dialog compares the two files and says what moves, then one write moves it. Records only; the
// backend never touches a file. The words live in lib/replaceFile.ts.
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { toast } from "sonner";
import { ReplaceFileDialog } from "../components/ReplaceFileDialog";
import { api } from "./api";
import { useCapabilities } from "./capabilities";
import { isDesktopRuntime, nativeAction } from "./desktopRuntime";
import { captureDialogOpener } from "./dialogFocus";
import { apiMessage, notifyFacetsChanged } from "./facets";
import { TASK_RESULT_TOAST } from "./labels";
import { BACKUP_LEAD, announceTracksRemoved, backupBundleName, shortBackupPath } from "./libraryRemoval";
import { usePlayer } from "./player";
import { followRemovalInMix, forgetRemovedTracks } from "./removedTracks";
import { REPLACE_DONE } from "./replaceFile";
import type { ReplacePreview, ReplaceResult } from "./types";

export interface ReplaceFile {
  /** Opens the dialog for moving the work of track `oldId` to track `newId`. */
  request(oldId: number, newId: number): void;
  /** True while the write is on its way. */
  busy: boolean;
  /** Render once in the place that calls `request`. */
  dialog: ReactNode;
}

/** `onReplaced` runs after the write, once the pages were told that the old record is gone (TRACKS_REMOVED). */
export function useReplaceFile(onReplaced?: (result: ReplaceResult) => void): ReplaceFile {
  const { slots } = usePlayer();
  const canReveal = useCapabilities().native_dialogs;
  const [pair, setPair] = useState<{ oldId: number; newId: number; opener: HTMLElement | null } | null>(null);
  const [preview, setPreview] = useState<ReplacePreview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const live = useRef({ slots, onReplaced });
  live.current = { slots, onReplaced };

  // The comparison decodes both files and takes seconds; a swap or a close drops the answer that is on its way.
  useEffect(() => {
    if (!pair) return;
    const stop = new AbortController();
    setPreview(null);
    setFailed(null);
    api.replacePreview(pair.oldId, pair.newId, stop.signal)
      .then(found => { if (!stop.signal.aborted) setPreview(found); })
      .catch(reason => { if (!stop.signal.aborted) setFailed(apiMessage(reason)); });
    return () => stop.abort();
  }, [pair]);

  const request = useCallback((oldId: number, newId: number) => {
    setPair({ oldId, newId, opener: captureDialogOpener() });
  }, []);

  async function confirm() {
    if (!pair) return;
    setWriting(true);
    try {
      const { A, B } = live.current.slots;
      const decks = [A.track?.id, B.track?.id].filter((id): id is number => id != null);
      const done = await api.replaceFile({ old_id: pair.oldId, new_id: pair.newId, deck_track_ids: decks });
      forgetRemovedTracks([done.old_id]);
      announceTracksRemoved([done.old_id], done.set_ids);
      void followRemovalInMix(done.set_ids);
      notifyFacetsChanged();
      const backup = done.backup;
      toast.success(REPLACE_DONE, {
        description: backup ? <>{BACKUP_LEAD} <span className="whitespace-nowrap">{shortBackupPath(backup)}</span></> : undefined,
        style: { "--cm-toast-cap": "680px" } as CSSProperties,
        action: backup && isDesktopRuntime()
          ? { label: "Εμφάνιση στον φάκελο", onClick: () => void nativeAction("reveal_path", { backup: backupBundleName(backup) }).catch(reason => toast.error((reason as Error).message)) }
          : undefined,
        ...TASK_RESULT_TOAST,
      });
      if (done.warning) toast.warning(done.warning, TASK_RESULT_TOAST);
      live.current.onReplaced?.(done);
    } catch (reason) {
      toast.error(apiMessage(reason));
    } finally {
      setWriting(false);
      setPair(null);
    }
  }

  const dialog = (
    <ReplaceFileDialog
      open={pair !== null}
      preview={preview}
      failed={failed}
      busy={writing}
      canReveal={!!canReveal}
      returnFocus={pair?.opener}
      onSwap={() => setPair(current => current && { ...current, oldId: current.newId, newId: current.oldId })}
      onReveal={() => {
        if (pair) void nativeAction("reveal_path", { track_id: pair.oldId }).catch(reason => toast.error((reason as Error).message));
      }}
      onCancel={() => setPair(null)}
      onConfirm={() => void confirm()}
    />
  );
  return { request, busy: writing, dialog };
}
