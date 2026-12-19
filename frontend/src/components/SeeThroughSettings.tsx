import { SettingRow, SettingsCard } from "./settings/SettingRow";
import { Button } from "./ui/button";
import { Slider } from "./ui/slider";
import { Tip } from "./ui/tooltip";
import { RotateCcw, TriangleAlert } from "../lib/icons";
import { getPref, setPref, usePref } from "../lib/prefs";
import { holdSeeThroughTuning, useSeeThroughOn } from "../lib/seeThrough";
import { SEE_THROUGH_DEFAULTS, SOLID_MAX, readabilityWarnings, type SeeThroughLevels } from "../lib/seeThroughLevels";

type Row = { key: keyof SeeThroughLevels; label: string; help: string; max?: number };

/** The Mac see-through's surfaces, in the order they stand on screen (the owner, 2026-12-13: "each one gets a value slider"). */
const SEE_THROUGH_ROWS: Row[] = [
  { key: "solid", label: "Σελίδα", max: SOLID_MAX,
    help: "Ό,τι ήταν συμπαγές: οι σελίδες, ο πίνακας των Αρχείων και τα sets, η γραμμή κάτω από τις κυματομορφές και ο μίκτης. Ως 90%." },
  { key: "title", label: "Επάνω μπάρα",
    help: "Με τα φόντα Line Spiral και Prismatic Burst · Prism ακολουθεί τις πλαϊνές στήλες." },
  { key: "columns", label: "Πλαϊνές στήλες και decks",
    help: "Οι πλαϊνές στήλες, η μπάρα πλοήγησης στο πλάι και τα decks κάτω. Τα έντονα φόντα (ProjectM, Heatwave κ.ά.) αφήνουν να φανεί περισσότερο. Ποτέ λιγότερο διάφανα από τη σελίδα." },
  { key: "bar", label: "Μπάρα προβολών των Αρχείων",
    help: "Και οι γραμμές «Μετρητής φράσεων» και προτάσεων κάτω από τα decks. Ποτέ λιγότερο διάφανη από τη σελίδα." },
  { key: "cards", label: "Κάρτες και πεδία",
    help: "Κάρτες, πεδία και κεφαλίδες πινάκων, ακόμη και στα πλαϊνά πάνελ. Η ίδια ρύθμιση ισχύει και για τα ανοιχτά μενού, τις λίστες επιλογής και τα αναδυόμενα πλαίσια." },
  { key: "lanes", label: "Κυματομορφές decks", help: "Η οθόνη με τις δύο κυματομορφές." },
];

const CLEAR_LANES_ROW: Row = {
  key: "lanesClear", label: "Διαφανές πάνελ κυματομορφών",
  help: "Όσο είναι ανοιχτό το «Διαφανές πάνελ κυματομορφών» (κουμπί κάτω από τις κυματομορφές): πόσο φαίνεται το φόντο της εφαρμογής μέσα από αυτές.",
};

/** One slider's value back to its default (the owner, 2026-12-14: a reset on each slider, an icon with a tooltip, no text). */
function resetLevel(key: keyof SeeThroughLevels) {
  setPref("seeThrough", { ...getPref("seeThrough"), [key]: SEE_THROUGH_DEFAULTS[key] });
}

function LevelRow({ row, value, warning }: { row: Row; value: number; warning?: string }) {
  const text = `${value}%`;
  const fallback = SEE_THROUGH_DEFAULTS[row.key];
  const isDefault = value === fallback;
  return (
    <SettingRow label={row.label} help={warning ? <>
      {row.help}
      <span data-readability-warning className="mt-1 flex items-start gap-1.5 text-cm-amber">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />{warning}
      </span>
    </> : row.help}>
      <div className="flex w-69 items-center gap-3">
        {/* Each move is written at once: the window behind changes as the slider moves (its overlay steps aside meanwhile). */}
        <Slider min={0} max={row.max ?? 100} step={1} value={[value]} aria-label={row.label} aria-valuetext={text}
          onPointerDown={holdSeeThroughTuning}
          onValueChange={([next]) => setPref("seeThrough", { ...getPref("seeThrough"), [row.key]: next })} />
        <span className="w-9 shrink-0 text-right font-mono text-2xs tabular-nums text-cm-text">{text}</span>
        {/* As the FX buttons' rows (FxButtonSettings): disabled, with no tooltip, while the slider is at its default. */}
        <Tip text={`Επαναφορά στο ${fallback}%`} off={isDefault}>
          <Button variant="outline" size="xs" className="w-6 shrink-0 px-0" aria-label={`Επαναφορά: ${row.label}, ${fallback}%`}
            disabled={isDefault} onClick={() => resetLevel(row.key)}>
            <RotateCcw aria-hidden="true" className="size-3.5" />
          </Button>
        </Tip>
      </div>
    </SettingRow>
  );
}

/**
 * Settings › «Εμφάνιση» › «Διαφάνεια»: how much each surface lets through, in percent. The Mac app's see-through rows
 * show only where the window is see-through; the clear lanes' row acts in every host.
 */
export function SeeThroughSettings() {
  const [levels] = usePref("seeThrough");
  const on = useSeeThroughOn();
  const rows = on ? [...SEE_THROUGH_ROWS, CLEAR_LANES_ROW] : [CLEAR_LANES_ROW];
  const warnings = on ? readabilityWarnings(levels) : {};
  const changed = rows.some(row => levels[row.key] !== SEE_THROUGH_DEFAULTS[row.key]);
  const reset = () => {
    const next = { ...getPref("seeThrough") };
    for (const row of rows) next[row.key] = SEE_THROUGH_DEFAULTS[row.key];
    setPref("seeThrough", next);
  };
  return (
    <SettingsCard
      title="Διαφάνεια"
      description={on
        ? "Πόσο αφήνει να φανεί η επιφάνεια εργασίας κάθε μέρος του παραθύρου: 0% συμπαγές, 100% εντελώς διάφανο. Αλλάζει όσο σέρνεις."
        : "0% συμπαγές, 100% εντελώς διάφανο."}
      action={changed ? <Button variant="ghost" size="sm" onClick={reset}>Επαναφορά</Button> : undefined}>
      {rows.map(row => <LevelRow key={row.key} row={row} value={levels[row.key]} warning={warnings[row.key]} />)}
    </SettingsCard>
  );
}
