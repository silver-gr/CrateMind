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
    <SettingRow label={LABEL} help="Πού ζητά πρώτα ο βοηθός να πέσει το drop του επόμενου track. Ένα κλικ στον στόχο του chip περνά στην επόμενη έξοδο.">
      <ChoiceGroup ariaLabel={LABEL} value={mixExitOf(exit)} onChange={setExit} options={OPTIONS} disabled={!helper} />
    </SettingRow>
  );
}
