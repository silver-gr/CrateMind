// Settings › «Σύστημα» › «Ενημερώσεις» (Mac app only): the daily check's switch, what the last check found and a
// check on demand. Logic and words: lib/updateCheck.ts.
import { useState } from "react";
import { toast } from "sonner";
import { APP_VERSION } from "../lib/appInfo";
import { usePref } from "../lib/prefs";
import { announceUpdate, checkForUpdate, openReleasePage, updateCheckSupported, updateStatusText, updateWaiting, useUpdateRecord } from "../lib/updateCheck";
import { SettingRow, SettingsCard, SettingToggle } from "./settings/SettingRow";
import { Button } from "./ui/button";

export const UPDATE_CHECK_HELP = "Μία φορά τη μέρα η εφαρμογή ρωτά το GitHub ποια είναι η τελευταία έκδοση του CrateMind. Δεν στέλνεται τίποτα από τη βιβλιοθήκη σου, και τίποτα δεν κατεβαίνει ή εγκαθίσταται μόνο του.";

export function UpdateSettings() {
  const [on, setOn] = usePref("updateCheck");
  const record = useUpdateRecord();
  const [busy, setBusy] = useState(false);
  if (!updateCheckSupported()) return null;
  const check = () => {
    setBusy(true);
    checkForUpdate()
      .then(found => { if (updateWaiting(found)) announceUpdate(found); else toast.success("Έχεις την τελευταία έκδοση του CrateMind."); })
      .catch(error => { toast.error((error as Error).message); })
      .finally(() => setBusy(false));
  };
  return (
    <SettingsCard title="Ενημερώσεις">
      <SettingToggle label="Έλεγχος για νέα έκδοση κάθε μέρα" help={UPDATE_CHECK_HELP} checked={on} onCheckedChange={setOn} />
      <SettingRow
        label={updateWaiting(record) ? `Διαθέσιμη η έκδοση ${record.version}` : `Έκδοση ${APP_VERSION}`}
        help={updateStatusText(record)}
      >
        {updateWaiting(record) && <Button variant="outline" size="sm" onClick={() => openReleasePage(record)}>Σελίδα λήψης</Button>}
        <Button variant="outline" size="sm" disabled={busy} onClick={check}>Έλεγχος τώρα</Button>
      </SettingRow>
    </SettingsCard>
  );
}
