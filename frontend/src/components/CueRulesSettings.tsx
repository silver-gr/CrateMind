// Settings › Decks › «Cues και βαθμολογία»: what the empty pads suggest («Τι προτείνουν τα pads»: the mix points of pads
// 5–8, or each part's start, djay's Magic Cue Points) and where the mix points go. Always enabled: «Γρήγορη προετοιμασία»
// reads the two rules whatever «Προτεινόμενα cues από τη δομή» says, and always suggests the mix points.
import { usePref } from "../lib/prefs";
import { CUE_POINT_IDS, cueRulesFrom, type CuePointId } from "../lib/trackStructure";
import { ChoiceGroup, SettingRow } from "./settings/SettingRow";
import { SmartChip } from "./ui/SmartChip";

type PreDrop = "0" | "4" | "8" | "16";

export function CueRulesSettings() {
  const [cuePointsOff, setOff] = usePref("cuePointsOff");
  const [cuePreDrop, setPreDrop] = usePref("cuePreDrop");
  const [cueSuggestMode, setMode] = usePref("cueSuggestMode");
  // Both directions are checked by tsc: the preference's ids are CuePointIds, and a CuePointId[] is a valid preference.
  const stored: readonly CuePointId[] = cuePointsOff;
  const rules = cueRulesFrom({ cuePreDrop, cuePointsOff: stored });
  const toggle = (id: CuePointId) => {
    const next: CuePointId[] = CUE_POINT_IDS.filter(p => (p === id) !== rules.off.has(p));
    setOff(next);
  };
  const preDrop: PreDrop = cuePreDrop === "0" || cuePreDrop === "4" || cuePreDrop === "16" ? cuePreDrop : "8";
  const chipText: Record<CuePointId, string> = {
    "first-bass": "Πρώτο μπάσο · pad 5",
    break: "Break · pad 6",
    "pre-drop": preDrop === "0" ? "Drop · pad 7" : "Πριν το drop · pad 7",
    "last-bass": "Τέλος μπάσου · pad 8",
  };
  return (
    <>
      <SettingRow
        label="Τι προτείνουν τα pads"
        help="Σημεία μίξης: τα pads 5–8 (πρώτο μπάσο, break, πριν το drop, τέλος μπάσου), σε κομμάτια με καθαρή δομή. Μέρη του track: η αρχή κάθε μέρους (εισαγωγή, build-up, drop, break, κλείσιμο) στα άδεια pads, στο χρώμα του μέρους· όταν δεν χωράνε όλα, προηγούνται η αρχή, το πρώτο μπάσο, το κλείσιμο και τα drops. Ένα cue που κρατάς παίρνει το χρώμα του pad του. Η «Γρήγορη προετοιμασία» προτείνει πάντα τα σημεία μίξης."
      >
        <ChoiceGroup
          ariaLabel="Τι προτείνουν τα pads"
          value={cueSuggestMode === "parts" ? "parts" : "mix"}
          onChange={setMode}
          options={[{ value: "mix", label: "Σημεία μίξης" }, { value: "parts", label: "Μέρη του track" }]}
        />
      </SettingRow>
      <SettingRow
        label="Σημεία που προτείνονται"
        help="Ένα σημείο που σβήνεις δεν προτείνεται στα pads και δεν κρατιέται στη «Γρήγορη προετοιμασία». Τα cues που έχεις ήδη κρατήσει μένουν. Ισχύει για τα «Σημεία μίξης» και για τη «Γρήγορη προετοιμασία»."
      >
        {CUE_POINT_IDS.map(id => (
          <SmartChip key={id} tone="muted" active={!rules.off.has(id)} onClick={() => toggle(id)}>{chipText[id]}</SmartChip>
        ))}
      </SettingRow>
      <SettingRow
        label="Cue πριν το drop"
        help="Πόσα bars πριν επιστρέψει το μπάσο μπαίνει το cue του pad 7· «Στο drop»: ακριβώς εκεί που επιστρέφει. Σε break που δεν είναι μακρύτερο από αυτά τα bars, το pad 7 μένει άδειο. Ισχύει για τα «Σημεία μίξης» και για τη «Γρήγορη προετοιμασία»."
      >
        <ChoiceGroup
          ariaLabel="Cue πριν το drop"
          value={preDrop}
          onChange={setPreDrop}
          options={[{ value: "0", label: "Στο drop" }, { value: "4", label: "4 bars" }, { value: "8", label: "8 bars" }, { value: "16", label: "16 bars" }]}
        />
      </SettingRow>
    </>
  );
}
