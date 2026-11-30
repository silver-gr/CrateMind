import { FX_BUTTON_LABELS } from "../fxButtons";
import { presetById } from "../fxRack/presets";
import type { MenuEntry } from "./entries";

export const FX_BUTTON_MENU_LABEL = "Βάλε στο κουμπί FX";

/** Right-click on an effect in a deck's effect list: a label, then the six buttons in printed order, each with the
 * effect it holds now («ECHO · Echo») and a check where it holds this one. Choosing a button puts this effect on it
 * (a checked one changes nothing). */
export function fxButtonMenuEntries(id: string, presets: readonly string[], assign: (button: number, id: string) => void): MenuEntry[] {
  return [
    { type: "label", label: FX_BUTTON_MENU_LABEL },
    ...FX_BUTTON_LABELS.map((label, i): MenuEntry => ({
      type: "check",
      label: `${label} · ${presetById(presets[i])?.name ?? presets[i]}`,
      checked: presets[i] === id,
      onSelect: () => assign(i, id),
    })),
  ];
}
