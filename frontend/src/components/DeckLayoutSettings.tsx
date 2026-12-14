import { usePref } from "../lib/prefs";
import { ChoiceGroup, SettingRow } from "./settings/SettingRow";

export function DeckLayoutSettings() {
  const [layout, setLayout] = usePref("deckViewLayout");
  return (
    <SettingRow label="Κυματομορφές στην κορυφή"
      help="Με δύο decks. «Ολόκληρα tracks»: κάθε track ολόκληρο σε όλο το πλάτος, με τα μέρη του (π.χ. «Groove 16») από πάνω για το deck A και από κάτω για το deck B· η «μικρή κυματομορφή» είναι τότε αυτή. Κάθε deck δείχνει χρόνο, key, BPM, φράση, play, Sync και loop σε μια οθόνη δίπλα στα pads του. Οι κυματομορφές που κυλούν μικραίνουν και μπαίνουν δίπλα δίπλα από κάτω, με τα κουμπιά τους ανάμεσα και τον «Μετρητή φράσεων» όταν είναι ανοιχτός και χωράει. Με τα decks κρυμμένα, τα στοιχεία τους επιστρέφουν σε μια γραμμή πάνω από τις κυματομορφές.">
      <ChoiceGroup ariaLabel="Κυματομορφές στην κορυφή" value={layout} onChange={setLayout}
        options={[{ value: "lanes", label: "Κυλιόμενες" }, { value: "tracks", label: "Ολόκληρα tracks" }]} />
    </SettingRow>
  );
}
