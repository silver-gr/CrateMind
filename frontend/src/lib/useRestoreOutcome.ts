import { useEffect } from "react";
import { toast } from "sonner";
import { api } from "./api";
import { outcomeText } from "./backups";
import { isDesktopRuntime } from "./desktopRuntime";
import { TASK_RESULT_TOAST } from "./labels";

/**
 * Desktop app, once per start: if the start-up carried out (or could not carry out) a requested backup restore, say
 * so in a toast that stays until it is closed; closing it tells the backend the outcome was read. A failed read
 * shows nothing: the outcome stays for the next start.
 */
export function useRestoreOutcome(): void {
  useEffect(() => {
    if (!isDesktopRuntime()) return;
    let active = true;
    api.backups().then(overview => {
      if (!active || !overview.outcome) return;
      const text = outcomeText(overview.outcome, overview.backups);
      const read = () => { void api.dismissRestoreOutcome().catch(() => {}); };
      (text.ok ? toast.success : toast.error)(text.title, { description: text.description, ...TASK_RESULT_TOAST, onDismiss: read });
    }).catch(() => {});
    return () => { active = false; };
  }, []);
}
