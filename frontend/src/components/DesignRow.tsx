import { switchDesign, useDesignSwitch, useDesignWaits, type Design } from "../lib/design";
import { ChoiceGroup, SettingRow } from "./settings/SettingRow";

const HELP: Record<Design, string> = {
  classic: "Η «Μία οθόνη» δείχνει decks, λίστα και set μαζί. Ο κλασικός μένει όπως είναι.",
  one: "Φόντο, διαφάνεια, διάταξη και πίνακας από κάτω είναι του κλασικού. Η «Μία οθόνη» έχει τα δικά της στο «Φόντο» της επάνω μπάρας.",
};

// Whole-pixel widths: the choice stands at the row's right edge, and a text's own width would put it between two pixels.
const OPTIONS = [
  { value: "classic", label: <span className="block w-14">Κλασικός</span> },
  { value: "one", label: <span className="block w-16">Μία οθόνη</span> },
] as const;

/** Settings › «Εμφάνιση» › «Σχεδιασμός» (lib/design.ts): off, with the reason, while a switch has to wait. */
export function DesignRow() {
  const { shown, design } = useDesignSwitch();
  return shown ? <Row design={design} /> : null;
}

/** Apart, so that a window without the row follows no mix and no queue. */
function Row({ design }: { design: Design }) {
  const why = useDesignWaits(design === "one" ? "classic" : "one");
  return (
    // 20 px lines: at the help's own 19.5 px every row under this one would stand on half a pixel.
    <SettingRow label="Σχεδιασμός" help={<span className="block leading-5">{why ? `Τώρα δεν αλλάζει: ${why}.` : HELP[design]}</span>}>
      <ChoiceGroup ariaLabel="Σχεδιασμός" value={design} options={OPTIONS} onChange={next => switchDesign(next)} disabled={why !== null} />
    </SettingRow>
  );
}
