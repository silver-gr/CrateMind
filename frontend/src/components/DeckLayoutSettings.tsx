import { usePref } from "../lib/prefs";
import { ChoiceGroup, SettingRow } from "./settings/SettingRow";

export function DeckLayoutSettings() {
  const [layout, setLayout] = usePref("deckViewLayout");
  return (
    <SettingRow label="Κυματομορφές στην κορυφή"
      help="Με δύο decks. «Ολόκληρα tracks»: κάθε track ολόκληρο σε όλο το πλάτος, με τα μέρη του (π.χ. «Groove 16») από πάνω για το deck A και από κάτω για το deck B· η «μικρή κυματομορφή» είναι τότε αυτή. Οι κυματομορφές που κυλούν μικραίνουν και μπαίνουν κάτω από τα στοιχεία των decks, με τον «Μετρητή φράσεων» ανάμεσά τους όταν είναι ανοιχτός και χωράει.">
      <ChoiceGroup ariaLabel="Κυματομορφές στην κορυφή" value={layout} onChange={setLayout}
        options={[{ value: "lanes", label: "Κυλιόμενες" }, { value: "tracks", label: "Ολόκληρα tracks" }]} />
    </SettingRow>
  );
}
