// Settings › «Σύστημα» › «Ενημερώσεις» (Mac app only): the daily check's switch, what the last check found and a
// check on demand. Logic and words: lib/updateCheck.ts.
import { useState } from "react";
import { toast } from "sonner";
import { APP_VERSION } from "../lib/appInfo";
import { ArrowDownCircle } from "../lib/icons";
import { usePref } from "../lib/prefs";
import {
  MIN_CHECK_MS, announceUpdate, checkForUpdate, openReleasePage, updateCheckSupported, updateRowState, updateStatusText,
  updateWaiting, useUpdateRecord, type UpdateRowState,
} from "../lib/updateCheck";
import { SettingRow, SettingsCard, SettingToggle } from "./settings/SettingRow";
import { Button } from "./ui/button";
import { StatusMark, type StatusMarkStatus } from "./ui/StatusMark";

export const UPDATE_CHECK_HELP = "Μία φορά τη μέρα η εφαρμογή ρωτά το GitHub ποια είναι η τελευταία έκδοση του CrateMind. Δεν στέλνεται τίποτα από τη συλλογή σου, και τίποτα δεν κατεβαίνει ή εγκαθίσταται μόνο του.";
export const UPDATE_CHECKING = "Έλεγχος για νέα έκδοση…";
export const UPDATE_CHECKING_HELP = "Η εφαρμογή ρωτά το GitHub ποια είναι η τελευταία έκδοση.";
export const UPDATE_FAILED = "Ο έλεγχος δεν έγινε";

/** The row's ring: dashes before any check, a turning arc during one, a check or a cross for how it ended. A newer
 *  version shows a download arrow instead (the Mac app downloads nothing itself: «Σελίδα λήψης» opens the page). */
const MARK: Record<Exclude<UpdateRowState, "waiting">, StatusMarkStatus> = { never: "pending", checking: "running", current: "done", failed: "failed" };

export function UpdateSettings() {
  const [on, setOn] = usePref("updateCheck");
  const record = useUpdateRecord();
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (!updateCheckSupported()) return null;
  const state = updateRowState(record, checking, failure !== null);
  const check = () => {
    setChecking(true);
    setFailure(null);
    const seen = new Promise<void>(resolve => { window.setTimeout(resolve, MIN_CHECK_MS); });
    checkForUpdate()
      .then(
        found => seen.then(() => { if (updateWaiting(found)) announceUpdate(found); else toast.success("Έχεις την τελευταία έκδοση του CrateMind."); }),
        error => seen.then(() => { setFailure((error as Error).message); toast.error((error as Error).message); }),
      )
      .finally(() => setChecking(false));
  };
  const label = state === "checking" ? UPDATE_CHECKING
    : state === "failed" ? UPDATE_FAILED
    : state === "waiting" && record ? `Διαθέσιμη η έκδοση ${record.version}`
    : `Έκδοση ${APP_VERSION}`;
  const help = state === "checking" ? UPDATE_CHECKING_HELP
    : state === "failed" ? `${failure} ${updateStatusText(record)}`
    : updateStatusText(record);
  return (
    <SettingsCard title="Ενημερώσεις">
      <SettingToggle label="Έλεγχος για νέα έκδοση κάθε μέρα" help={UPDATE_CHECK_HELP} checked={on} onCheckedChange={setOn} />
      <SettingRow
        // The words beside the mark say the state, and the row announces their change. The mark stands before both
        // lines and the buttons are centred on them (the owner, 2026-12-04: the help hung under the mark with a gap).
        mark={state === "waiting"
          ? <ArrowDownCircle aria-hidden="true" className="size-4 shrink-0 text-cm-cyan" />
          : <StatusMark size={16} status={MARK[state]} srText="" />}
        label={<span role="status" data-update-state={state}>{label}</span>}
        help={help}
      >
        {updateWaiting(record) && <Button variant="outline" size="sm" onClick={() => openReleasePage(record)}>Σελίδα λήψης</Button>}
        <Button variant="outline" size="sm" disabled={checking} onClick={check}>Έλεγχος τώρα</Button>
      </SettingRow>
    </SettingsCard>
  );
}
