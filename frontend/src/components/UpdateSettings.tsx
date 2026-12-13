// Settings › «Σύστημα» › «Ενημερώσεις», desktop app only.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  UPDATE_AUTO_HELP, UPDATE_AUTO_LABEL, UPDATE_DOWNLOAD_HELP, UPDATE_DOWNLOAD_LABEL, UPDATE_MAC_PASSWORD_HELP,
  DOWNLOAD_AND_INSTALL, checkNow, upgrade, mayCheckNow, updateAnnouncement,
  updateRow, useAppUpdate, type UpdateState,
} from "../lib/appUpdate";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { Download, Info, RefreshCw } from "../lib/icons";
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

/** The help under the switch: the Mac adds a password note. */
export function updateDownloadHelp(mac: boolean): string {
  return mac ? `${UPDATE_DOWNLOAD_HELP} ${UPDATE_MAC_PASSWORD_HELP}` : UPDATE_DOWNLOAD_HELP;
}

/** Every write is the shell's: the page only asks. `mac` and `state` default to the platform and the shell's state
 *  (tests pass their own). */
export function AppUpdateSettings({ mac = isMacPlatform(), state: given }: { mac?: boolean; state?: UpdateState | null } = {}) {
  const [autoCheck, setAutoCheck] = usePref("updateCheck");
  const [autoDownload, setAutoDownload] = usePref("updateDownload");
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
  const announce = updateAnnouncement(state) || row.label;
  const check = () => {
    setPressed(true);
    window.setTimeout(() => setPressed(false), MIN_CHECK_MS);
    checkNow().catch((error: unknown) => toast.error((error as Error).message));
  };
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
      <SettingToggle label={UPDATE_AUTO_LABEL} help={UPDATE_AUTO_HELP} checked={autoCheck} onCheckedChange={setAutoCheck} />
      <SettingToggle label={UPDATE_DOWNLOAD_LABEL} help={updateDownloadHelp(mac)} checked={autoDownload} onCheckedChange={setAutoDownload} />
      {!unavailable && (
        <SettingRow
          mark={row.mark ? <StatusMark size={16} status={row.mark} progress={row.progress} srText="" /> : undefined}
          label={<>
            <span role="status" className="sr-only">{announce}</span>
            <span aria-hidden={announce === row.label || undefined} data-update-phase={state?.phase ?? "none"}>{row.label}</span>
          </>}
          help={row.help ?? undefined}
        >
          {row.action && (
            <Button size="sm" onClick={() => { void upgrade(); }}>
              {row.action === DOWNLOAD_AND_INSTALL
                ? <Download aria-hidden className="size-4" />
                : <RefreshCw aria-hidden className="size-4" />}
              {row.action}
            </Button>
          )}
          {state?.phase === "idle" && <Button variant="outline" size="sm" disabled={pressed || !mayCheckNow(state, now)} onClick={check}>Έλεγχος τώρα</Button>}
        </SettingRow>
      )}
    </SettingsCard>
  );
}
