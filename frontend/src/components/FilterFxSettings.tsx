import { usePref } from "../lib/prefs";
import { FILTER_FX_HELP, FILTER_FX_LABEL, FILTER_FX_OPTIONS, filterFxChoice } from "../lib/filterFx";
import { ChoiceGroup, SettingRow } from "./settings/SettingRow";

/** Settings › Decks › «Mixer»: «FILTER με εφέ», one choice per deck. The FX host reads the two preferences on its poll (lib/fxRackHost.ts). */
export function FilterFxSettings() {
  const [a, setA] = usePref("filterFxA");
  const [b, setB] = usePref("filterFxB");
  return (
    <SettingRow label={FILTER_FX_LABEL} help={FILTER_FX_HELP}>
      {([["A", a, setA], ["B", b, setB]] as const).map(([deck, value, set]) => (
        <span key={deck} className="flex items-center gap-1.5">
          <span className="micro-caption text-cm-faint">{`Deck ${deck}`}</span>
          <ChoiceGroup ariaLabel={`${FILTER_FX_LABEL}, Deck ${deck}`} value={filterFxChoice(value)} onChange={set} options={FILTER_FX_OPTIONS} />
        </span>
      ))}
    </SettingRow>
  );
}
