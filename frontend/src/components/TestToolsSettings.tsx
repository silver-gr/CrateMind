// Settings › «Σύστημα» › «Εργαλεία δοκιμών» (macOS desktop app only, where the probe runs): one switch, off by default,
// that shows the hardware checks under it. Today that is the headphone output check (CueProbeSection), which the owner
// runs once at his controller; nobody else needs to see it.
import { cueProbeSupported } from "../lib/cueProbe";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { usePref } from "../lib/prefs";
import { anchorDomId } from "../lib/settingsSections";
import { CueProbeSection } from "./CueProbeSection";
import { SettingsCard, SettingToggle } from "./settings/SettingRow";

export const TEST_TOOLS_LABEL = "Εμφάνιση εργαλείων δοκιμών";
export const TEST_TOOLS_HELP = "Δείχνει από κάτω δοκιμές για το hardware, όπως τον έλεγχο εξόδου ακουστικών με το Mixtrack. Χρειάζονται μόνο για δοκιμές της εφαρμογής. Με τον διακόπτη ανοιχτό φαίνεται και, στο προφίλ DJ, η επιλογή «Σχεδιασμός» στην «Εμφάνιση», που είναι ακόμη δοκιμή.";

export function TestToolsSettings() {
  const [on, setOn] = usePref("testTools");
  if (!cueProbeSupported(isDesktopRuntime(), document.documentElement.dataset.nativeHost)) return null;
  return (
    <>
      <SettingsCard id={anchorDomId("test-tools")} title="Εργαλεία δοκιμών">
        <SettingToggle label={TEST_TOOLS_LABEL} help={TEST_TOOLS_HELP} checked={on} onCheckedChange={setOn} />
      </SettingsCard>
      {on && <CueProbeSection />}
    </>
  );
}
