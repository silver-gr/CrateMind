import { useId } from "react";
import { COLOR_PALETTES, setColorPalette, useColorPalette } from "../../lib/colorPalette";
import { Check } from "../../lib/icons";
import { useTheme } from "../../lib/theme";

// Each miniature resolves the actual palette in the active appearance, including the two deck colours.
const bars = [5, 9, 17, 12, 8, 14, 11, 6, 4, 8, 6, 11, 15, 20, 13, 16, 11, 8, 14, 9, 6, 10, 5];

export function PalettePicker() {
  const chosen = useColorPalette();
  const [theme] = useTheme();
  const group = useId();
  return (
    <div data-setting-row className="min-w-0 px-4 py-3" role="radiogroup" aria-labelledby={group}>
      <div id={group} className="mb-2 text-ui font-medium text-cm-text">Χρωματική παλέτα</div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(112px,1fr))] gap-2">
        {COLOR_PALETTES.map(({ id, label }) => (
          <label key={id} className="relative min-w-0 cursor-pointer">
            <input type="radio" name={group} value={id} checked={chosen === id}
              onChange={() => setColorPalette(id)} className="peer sr-only" />
            <span className="flex flex-col overflow-hidden rounded-lg border border-cm-border bg-cm-bg-2 text-cm-muted hover:border-cm-border-hi peer-checked:border-cm-cyan peer-checked:text-cm-text peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-cm-cyan">
              <span aria-hidden="true" data-palette={id} data-theme={theme}
                className="flex h-10 items-center gap-0.5 border-b border-cm-border bg-cm-panel px-2">
                {bars.map((height, i) => <span key={i} className="flex-1 rounded-full"
                  style={{ height, background: i < 8 ? "var(--cm-deck-a)" : i < 12 ? "var(--cm-part-break)" : i < 18 ? "var(--cm-violet)" : "var(--cm-deck-b)" }} />)}
              </span>
              <span className="flex min-h-8 items-center justify-between gap-1 px-2 text-xs font-medium">
                {label}
                {id === chosen && <Check aria-hidden className="size-4 shrink-0 text-cm-cyan" />}
              </span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
