// The song structure on the decks, after djay Pro 6's «Waveforms» settings: Settings › «Εμφάνιση» › «Κυματομορφές» gets
// the six rows of `WaveformStructureSettings`, and Decks › «Mixer» the one row of `FactsPartSetting`. Each returns bare
// rows (SettingsCard draws its hairlines between its direct children). Every choice is read defensively: anything stored
// but the non-default literal reads as the default.
import { usePref } from "../lib/prefs";
import { SECTION_COLOURS_HELP, SECTION_COLOURS_LABEL } from "../lib/sectionSpans";
import { ChoiceGroup, SettingRow, SettingToggle } from "./settings/SettingRow";

const COLOURS = [{ value: "frequency" as const, label: "Συχνότητες" }, { value: "sections" as const, label: "Μέρη" }];

export function WaveformStructureSettings() {
  const [overviewColor, setOverviewColor] = usePref("overviewColor");
  const [overviewBlocks, setOverviewBlocks] = usePref("overviewBlocks");
  const [laneColor, setLaneColor] = usePref("laneColor");
  const [sections, setSections] = usePref("waveformSections");
  const [laneBarNumbers, setLaneBarNumbers] = usePref("laneBarNumbers");
  const [waveformFollowEq, setWaveformFollowEq] = usePref("waveformFollowEq");
  return (
    <>
      <SettingRow
        label="Χρώμα στις μικρές κυματομορφές"
        help="Συχνότητες: τα «Χρώματα κυματομορφής». Μέρη: κάθε μέρος στο χρώμα του, αχνότερα όταν η δομή δεν είναι σίγουρη. Ένα κομμάτι χωρίς μετρημένη δομή μένει στις συχνότητες."
      >
        <ChoiceGroup ariaLabel="Χρώμα στις μικρές κυματομορφές" value={overviewColor === "frequency" ? "frequency" : "sections"} onChange={setOverviewColor} options={COLOURS} />
      </SettingRow>
      <SettingRow
        label="Χρώμα στις μεγάλες κυματομορφές"
        help="Συχνότητες: τα «Χρώματα κυματομορφής», που ακολουθούν και το EQ. Μέρη: κάθε μέρος στο χρώμα του· τότε το χρώμα δεν ακολουθεί το EQ."
      >
        <ChoiceGroup ariaLabel="Χρώμα στις μεγάλες κυματομορφές" value={laneColor === "sections" ? "sections" : "frequency"} onChange={setLaneColor} options={COLOURS} />
      </SettingRow>
      <SettingToggle label={SECTION_COLOURS_LABEL} help={SECTION_COLOURS_HELP} checked={sections} onCheckedChange={setSections} />
      <SettingToggle
        label="Γραμμή φράσεων"
        help="Κάτω από τη μικρή κυματομορφή κάθε deck, ένα κουτί για κάθε φράση (συνήθως 16 bars), στο χρώμα του μέρους της· κάθε μέρος γράφει το όνομά του στην αρχή του, όπου χωράει, και η φράση που παίζει φωτίζεται. Κλικ σε κουτί: το deck πηγαίνει στην αρχή της φράσης· σε deck που παίζει, με το «Q» ανοιχτό κρατά τη φάση του beat. Χρειάζεται μετρημένη δομή και beatgrid. Παίρνει 16 px ύψος."
        checked={overviewBlocks === true}
        onCheckedChange={setOverviewBlocks}
      />
      <SettingToggle
        label="Η κυματομορφή ακολουθεί το EQ"
        help="Στις μεγάλες κυματομορφές των δύο decks: όσο χαμηλώνεις LOW, MID ή HIGH, το χρώμα αυτής της ζώνης σβήνει και η κυματομορφή ξεθωριάζει. Το σχήμα της δεν αλλάζει."
        checked={waveformFollowEq}
        onCheckedChange={setWaveformFollowEq}
      />
      <SettingRow
        label="Αρίθμηση bars"
        help="Ανά φράση: κάθε φράση μετρά από το 1, και τα bars πριν από το πρώτο μετρούν αρνητικά (−2, −1). Συνεχής: 1, 2, 3… από την αρχή του κομματιού."
      >
        <ChoiceGroup
          ariaLabel="Αρίθμηση bars"
          value={laneBarNumbers === "continuous" ? "continuous" : "phrase"}
          onChange={setLaneBarNumbers}
          options={[{ value: "phrase", label: "Ανά φράση" }, { value: "continuous", label: "Συνεχής" }]}
        />
      </SettingRow>
    </>
  );
}

export function FactsPartSetting() {
  const [factsPartView, setFactsPartView] = usePref("factsPartView");
  return (
    <SettingRow
      label="Ένδειξη μέρους"
      help="Στη γραμμή κάτω από τις κυματομορφές, για κάθε deck: «14/16 · Drop» λέει σε ποιο bar της φράσης βρίσκεται και σε ποιο μέρος· «16 bars → Break» μετρά τα bars ως το επόμενο μέρος. Και στα δύο, το νούμερο γίνεται κεχριμπαρί στα τελευταία 8 bars του μέρους. Χωρίς μετρημένη δομή, μετρά ως το επόμενο μέρος ή την επόμενη φράση."
    >
      <ChoiceGroup
        ariaLabel="Ένδειξη μέρους"
        value={factsPartView === "countdown" ? "countdown" : "phrase"}
        onChange={setFactsPartView}
        options={[{ value: "phrase", label: "14/16 · Drop" }, { value: "countdown", label: "16 bars → Break" }]}
      />
    </SettingRow>
  );
}
