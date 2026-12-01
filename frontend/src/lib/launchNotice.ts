import { useEffect } from "react";
import { toast } from "sonner";
import { api } from "./api";
import { TASK_RESULT_TOAST } from "./labels";

export const LAUNCH_BACKUP_TITLE = "Το σημερινό αντίγραφο ασφαλείας δεν έγινε";

/** The backend's Greek reason why today's launch backup was not made (`/api/health` › `launch_backup_warning`), or null. */
export function launchBackupWarning(health: unknown): string | null {
  const value = (health as { launch_backup_warning?: unknown } | null)?.launch_backup_warning;
  return typeof value === "string" && value.trim() ? value : null;
}

let asked = false;

/** Once per page load: when the library opened without today's backup, say so until the user closes the note. */
export function useLaunchBackupWarning(): void {
  useEffect(() => {
    if (asked) return;
    asked = true;
    api.health().then(health => {
      const reason = launchBackupWarning(health);
      if (reason) toast.warning(LAUNCH_BACKUP_TITLE, { ...TASK_RESULT_TOAST, description: reason });
    }).catch(() => { asked = false; });
  }, []);
}
