// Settings › «Σύστημα» › «Ενημερώσεις», desktop app only (Windows and the Mac): the app's own updater
// (lib/appUpdate.ts, the shell's update_flow.rs): the switch «Αυτόματες ενημερώσεις», the state, «Έλεγχος τώρα» and
// «Εγκατάσταση τώρα». On the Mac the help adds that an install needing the administrator's password waits for
// «Εγκατάσταση τώρα», and a copy run from the DMG says to move it to the Applications folder.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  UPDATE_AUTO_HELP, UPDATE_AUTO_LABEL, UPDATE_MAC_PASSWORD_HELP, INSTALL_NOW, checkNow, installNow, mayCheckNow, updateAnnouncement,
  updateRow, useAppUpdate, type UpdateState,
} from "../lib/appUpdate";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { Info, RefreshCw } from "../lib/icons";
import { anchorDomId } from "../lib/settingsSections";
import { isMacPlatform } from "../lib/settingsWindow";
import { usePref } from "../lib/prefs";
import { SettingRow, SettingsCard, SettingToggle } from "./settings/SettingRow";
import { Button } from "./ui/button";
import { StatusMark } from "./ui/StatusMark";

/** A check on demand turns its ring for at least this long: the answer can come in a fraction of a second, and a ring
 *  that only flashed would not show that anything was asked. */
export const MIN_CHECK_MS = 700;

export function UpdateSettings() {
  if (isDesktopRuntime()) return <AppUpdateSettings />;
  return null;
}

/** The help under the switch: the Mac's adds the password line. */
export function updateAutoHelp(mac: boolean): string {
  return mac ? `${UPDATE_AUTO_HELP} ${UPDATE_MAC_PASSWORD_HELP}` : UPDATE_AUTO_HELP;
}

/** Every write is the shell's: the page only asks. `mac` and `state` default to the platform and the shell's state
 *  (tests pass their own). */
export function AppUpdateSettings({ mac = isMacPlatform(), state: given }: { mac?: boolean; state?: UpdateState | null } = {}) {
  const [on, setOn] = usePref("updateCheck");
  const live = useAppUpdate();
  const state = given === undefined ? live : given;
  const [pressed, setPressed] = useState(false);
  const [now, setNow] = useState(() => Date.now() / 1000);
  // «Έλεγχος τώρα» comes back a minute after the last check without a new state from the shell.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 5000);
    return () => window.clearInterval(timer);
  }, []);
  const row = updateRow(state, pressed);
  // The live region says the phase, never each step of a download; the visible words carry the percent.
  const announce = state?.phase === "downloading" ? updateAnnouncement(state) : row.label;
  const check = () => {
    setPressed(true);
    window.setTimeout(() => setPressed(false), MIN_CHECK_MS);
    checkNow().catch((error: unknown) => toast.error((error as Error).message));
  };
  const available = state !== null && state.phase !== "unavailable";
  // Why this app cannot update itself is a note, in a box with the info mark, on the heading's line at its right (the
  // owner, 2026-12-08); there is then no state row.
  const unavailable = state?.phase === "unavailable";
  // The outer box takes the line's free width (so the heading keeps its own) and holds the note at its right end; a long
  // note wraps inside it.
  const note = unavailable && (
    <span className="flex min-w-0 flex-1 justify-end">
      <span data-update-phase="unavailable" data-update-note
        className="flex min-w-0 items-start gap-2 rounded-lg border border-cm-cyan/35 bg-[color-mix(in_oklch,var(--cm-cyan)_12%,var(--cm-bg-2))] px-3 py-2 text-ui leading-5 text-cm-text">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-cm-cyan" />
        <span role="status">{row.label}</span>
      </span>
    </span>
  );
  return (
    <SettingsCard id={anchorDomId("updates")} title="Ενημερώσεις" action={note || undefined}>
      <SettingToggle label={UPDATE_AUTO_LABEL} help={updateAutoHelp(mac)} checked={on} onCheckedChange={setOn} />
      {!unavailable && (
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
      )}
    </SettingsCard>
  );
}
