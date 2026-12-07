// «Αναίρεση» of a bulk edit: the toast of a bulk edit that changed something offers it, and one request puts back
// what that edit changed (backend services/bulk_edit.py `undo_batch`: only where a track still holds what the edit
// wrote, so a value changed since stays). The words and the flow live here; BulkTagBar only calls them.
import { toast } from "sonner";
import { api } from "./api";
import { apiMessage, notifyFacetsChanged } from "./facets";
import type { BatchUndoResult } from "./types";

/** How long the bulk edit's toast offers «Αναίρεση». */
export const BULK_UNDO_MS = 10_000;

const n = (value: number) => value.toLocaleString("el-GR");

/** The edit's toast: the tracks the write changed (the backend's `changed`), counted as the undo's toast counts. */
export function bulkAppliedText(changed: number): string {
  if (changed === 0) return "Δεν άλλαξε κανένα κομμάτι: είχαν ήδη αυτές τις τιμές.";
  return changed === 1 ? "Ενημερώθηκε 1 κομμάτι" : `Ενημερώθηκαν ${n(changed)} κομμάτια`;
}

/** What the undo's toast says: the tracks put back, and the tracks where a later change was left alone. */
export function bulkUndoneText({ restored, kept }: Pick<BatchUndoResult, "restored" | "kept">): { message: string; description?: string } {
  if (restored === 0) return { message: "Δεν αναιρέθηκε τίποτα: οι τιμές έχουν αλλάξει από τότε." };
  const message = `Αναιρέθηκε η μαζική αλλαγή σε ${restored === 1 ? "1 κομμάτι" : `${n(restored)} κομμάτια`}`;
  if (kept === 0) return { message };
  return {
    message,
    description: kept === 1
      ? "Σε 1 κομμάτι κάποιες τιμές έμειναν όπως είναι, γιατί άλλαξαν μετά."
      : `Σε ${n(kept)} κομμάτια κάποιες τιμές έμειναν όπως είναι, γιατί άλλαξαν μετά.`,
  };
}

type Notify = {
  loading: (message: string, options: { id: string }) => unknown;
  success: (message: string, options: { id: string; description?: string }) => unknown;
  error: (message: string, options: { id: string }) => unknown;
};

/**
 * Undo one bulk edit and say what happened in one toast. The profile fields and the tracks whose tags changed are
 * announced by `api.undoBatchEdit`; the vocabularies' counts and the caller's list follow here.
 */
export async function undoBulkEdit(
  batchId: number,
  after: () => void | Promise<void>,
  send: (batchId: number) => Promise<BatchUndoResult> = api.undoBatchEdit,
  notify: Notify = toast,
  facetsChanged: () => void = notifyFacetsChanged,
): Promise<void> {
  const id = `bulk-undo-${batchId}`;
  notify.loading("Αναίρεση…", { id });
  try {
    const result = await send(batchId);
    const { message, description } = bulkUndoneText(result);
    notify.success(message, { id, description });
    if (result.restored === 0) return;
    facetsChanged();
    await after();
  } catch (error) {
    notify.error(apiMessage(error), { id });
  }
}
