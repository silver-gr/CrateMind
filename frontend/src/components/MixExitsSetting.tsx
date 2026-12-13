import { mixExitOf, type MixExit } from "../lib/mixPoint";
import { usePref } from "../lib/prefs";
import { ChoiceGroup, SettingRow } from "./settings/SettingRow";

const LABEL = "Έξοδος του deck που παίζει";
const OPTIONS: readonly { value: MixExit; label: string }[] = [
  { value: "break", label: "Break" },
  { value: "drop16", label: "16 bars στο Drop" },
  { value: "drop32", label: "32 bars στο Drop" },
  { value: "outro", label: "Κλείσιμο" },
];

export function MixExitsSetting() {
  const [helper] = usePref("mixPointHelper");
  const [exit, setExit] = usePref("mixExits");
  return (
    <SettingRow label={LABEL} help="Πού θέλεις να μπει το μπάσο του επόμενου track. Πάτησε το όνομα της εξόδου για να περάσεις στην επόμενη. Από το βέλος δίπλα στο «Cue για drop» διαλέγεις πότε επιστρέφει το μπάσο, ακόμη και σε Groove.">
      <ChoiceGroup ariaLabel={LABEL} value={mixExitOf(exit)} onChange={setExit} options={OPTIONS} disabled={!helper} />
    </SettingRow>
  );
}
