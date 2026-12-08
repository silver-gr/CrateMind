// Settings › «Σύστημα» › «Ενημερώσεις», desktop app only. Windows: the app's own updater (lib/appUpdate.ts, the shell's
// update_flow.rs): the switch «Αυτόματες ενημερώσεις», the state, «Έλεγχος τώρα» and «Εγκατάσταση τώρα». The Mac keeps
// the daily notice of a newer release (lib/updateCheck.ts) until its own updater lands.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { APP_VERSION } from "../lib/appInfo";
import {
  UPDATE_AUTO_HELP, UPDATE_AUTO_LABEL, INSTALL_NOW, checkNow, installNow, mayCheckNow, updateAnnouncement, updateRow, useAppUpdate,
} from "../lib/appUpdate";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { ArrowDownCircle, RefreshCw } from "../lib/icons";
import { anchorDomId } from "../lib/settingsSections";
import { isMacPlatform } from "../lib/settingsWindow";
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
  if (updateCheckSupported()) return <MacUpdateSettings />;
  if (isDesktopRuntime() && !isMacPlatform()) return <AppUpdateSettings />;
  return null;
}

/** Windows: the app's own updater. Every write is the shell's: the page only asks. */
export function AppUpdateSettings() {
  const [on, setOn] = usePref("updateCheck");
  const state = useAppUpdate();
  const [pressed, setPressed] = useState(false);
  const [now, setNow] = useState(() => Date.now() / 1000);
  // «Έλεγχος τώρα» comes back a minute after the last check without a new state from the shell.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 5000);
    return () => window.clearInterval(timer);
  }, []);
  const row = updateRow(state, pressed);
  // The live region says the phase, never each 5% step of a download; the visible words carry the percent.
  const announce = state?.phase === "downloading" ? updateAnnouncement(state) : row.label;
  const check = () => {
    setPressed(true);
    window.setTimeout(() => setPressed(false), MIN_CHECK_MS);
    checkNow().catch((error: unknown) => toast.error((error as Error).message));
  };
  const available = state !== null && state.phase !== "unavailable";
  return (
    <SettingsCard id={anchorDomId("updates")} title="Ενημερώσεις">
      <SettingToggle label={UPDATE_AUTO_LABEL} help={UPDATE_AUTO_HELP} checked={on} onCheckedChange={setOn} />
      <SettingRow
        mark={row.mark ? <StatusMark size={16} status={row.mark} progress={row.progress} srText="" /> : undefined}
        label={<>
          <span role="status" className="sr-only">{announce}</span>
          <span aria-hidden={announce === row.label || undefined} data-update-phase={state?.phase ?? "none"}>{row.label}</span>
        </>}
        help={row.help ?? undefined}
      >
        {row.install && (
          <Button size="sm" onClick={() => { void installNow(); }}>
            <RefreshCw aria-hidden="true" className="size-4" />{INSTALL_NOW}
          </Button>
        )}
        {available && <Button variant="outline" size="sm" disabled={pressed || !mayCheckNow(state, now)} onClick={check}>Έλεγχος τώρα</Button>}
      </SettingRow>
    </SettingsCard>
  );
}

function MacUpdateSettings() {
  const [on, setOn] = usePref("updateCheck");
  const record = useUpdateRecord();
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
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
    <SettingsCard id={anchorDomId("updates")} title="Ενημερώσεις">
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
