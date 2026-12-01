import { useState, type CSSProperties } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Tip } from "./ui/tooltip";
import { SettingRow } from "./settings/SettingRow";
import { FxPresetList } from "./FxRackPicker";
import { DEFAULT_FX_BUTTON_PRESETS, FX_BUTTON_LABELS, fxButtonPresets, resetFxButton, setFxButtonPreset } from "../lib/fxButtons";
import { presetById } from "../lib/fxRack/presets";
import { usePref } from "../lib/prefs";
import { RotateCcw } from "../lib/icons";

/**
 * The six FX buttons' effects in Settings › Decks › Controller: one row per printed button, the deck picker's list, and
 * «Επαναφορά» to the printed name's effect. Writes through setFxButtonPreset, so Shift + button and the deck lists
 * agree at once.
 */
export function FxButtonRows() {
  const [saved] = usePref("fxButtonPresets");
  const presets = fxButtonPresets(saved);
  return <>{FX_BUTTON_LABELS.map((label, i) => <FxButtonRow key={label} button={i} presets={presets} />)}</>;
}

function FxButtonRow({ button, presets }: { button: number; presets: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const label = FX_BUTTON_LABELS[button];
  const id = presets[button];
  const name = presetById(id)?.name ?? id;
  const def = DEFAULT_FX_BUTTON_PRESETS[button];
  const isDefault = id === def;
  return (
    <SettingRow label={<>Κουμπί <span className="font-mono">{label}</span></>}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" aria-label={`Εφέ του κουμπιού ${label}: ${name}`} className="w-44 justify-between font-normal">
            <span className="min-w-0 truncate">{name}</span>
            <ChevronDown aria-hidden className="size-3.5 text-cm-muted" />
          </Button>
        </PopoverTrigger>
        {/* The list paints the current effect in the deck colour: here, the app's cyan. */}
        <PopoverContent side="bottom" align="end" collisionPadding={12} className="w-80 overflow-hidden p-0" style={{ "--deck": "var(--cm-cyan)" } as CSSProperties}>
          <FxPresetList presetId={id} noBpm={false} buttons={presets} onChoose={next => { setFxButtonPreset(button, next); setOpen(false); }} />
        </PopoverContent>
      </Popover>
      <Tip text={`Πίσω στο «${presetById(def)?.name ?? def}»`} off={isDefault}>
        <Button variant="outline" size="xs" className="w-6 px-0" aria-label="Επαναφορά" disabled={isDefault} onClick={() => resetFxButton(button)}><RotateCcw aria-hidden="true" className="size-3.5" /></Button>
      </Tip>
    </SettingRow>
  );
}
