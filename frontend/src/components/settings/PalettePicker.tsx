import { useEffect, useId, useRef, useState } from "react";
import {
  COLOR_PALETTES, secondAccent, setColorPalette, setCustomAccents, useColorPalette, useCustomAccents,
} from "../../lib/colorPalette";
import { DEFAULT_ACCENTS, normalizeHex } from "../../lib/customPalette";
import { ArrowLeftRight, Check, RotateCcw } from "../../lib/icons";
import { useTheme } from "../../lib/theme";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";

// Each miniature resolves the actual palette in the active appearance, including the two deck colours.
const bars = [5, 9, 17, 12, 8, 14, 11, 6, 4, 8, 6, 11, 15, 20, 13, 16, 11, 8, 14, 9, 6, 10, 5];

function AccentField({ label, value, onPick }: { label: string; value: string; onPick: (color: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const errorId = useId();
  const invalid = draft !== null && !normalizeHex(draft);
  useEffect(() => () => clearTimeout(timer.current), []);

  function commit(text: string) {
    clearTimeout(timer.current);
    const color = normalizeHex(text);
    if (color && color !== value) onPick(color);
    setDraft(null);
  }
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <span className="relative size-8 shrink-0 overflow-hidden rounded-md border border-cm-border-hi focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-cm-cyan"
          style={{ backgroundColor: normalizeHex(draft) ?? value }}>
          <input type="color" aria-label={label} value={normalizeHex(draft) ?? value}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            onChange={event => {
              // Keep the swatch live while dragging. Repaint the full waveform once the picker settles.
              const next = event.target.value.toUpperCase();
              setDraft(next);
              clearTimeout(timer.current);
              timer.current = setTimeout(() => commit(next), 120);
            }}
            onBlur={event => commit(event.currentTarget.value)} />
        </span>
        <Input aria-label={label + " · HEX"} aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined}
          value={draft ?? value} className="h-8 font-mono text-ui md:text-ui" autoCapitalize="off" autoComplete="off" spellCheck={false}
          onFocus={event => event.currentTarget.select()}
          onChange={event => {
            const text = event.target.value;
            setDraft(text);
            if (/^#?[\da-f]{6}$/i.test(text)) commit(text);
          }}
          onBlur={event => commit(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === "Escape" && draft !== null) {
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (!invalid) event.currentTarget.blur();
            }
          }} />
      </div>
      {invalid && <p id={errorId} className="mt-1 text-xs text-cm-rose">Γράψε 3 ή 6 ψηφία HEX.</p>}
    </div>
  );
}

function CustomEditor() {
  const pair = useCustomAccents();
  const second = secondAccent(pair);
  return (
    <div className="mt-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1.5">
        <span className="text-xs font-medium text-cm-muted">Βασικό · Deck A</span>
        <div className="col-start-3 flex flex-wrap items-center justify-between gap-1 text-xs font-medium text-cm-muted">
          Δεύτερο · Deck B
          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <Switch size="sm" checked={pair.automatic} aria-label="Αυτόματο δεύτερο χρώμα"
              onCheckedChange={automatic => setCustomAccents({ ...pair, automatic })} />
            Αυτόματο
          </label>
        </div>
        <AccentField label="Βασικό χρώμα" value={pair.primary} onPick={primary => setCustomAccents({ ...pair, primary })} />
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Αντιστροφή χρωμάτων" title="Αντιστροφή χρωμάτων"
          onClick={() => setCustomAccents({ primary: second, secondary: pair.primary, automatic: false })}>
          <ArrowLeftRight aria-hidden />
        </Button>
        <AccentField label="Δεύτερο χρώμα" value={second}
          onPick={secondary => setCustomAccents({ ...pair, secondary, automatic: false })} />
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-cm-muted">
        <span>Η φωτεινότητα προσαρμόζεται στο θέμα για ευανάγνωστες ενδείξεις.</span>
        <Button type="button" size="xs" variant="ghost" onClick={() => setCustomAccents(DEFAULT_ACCENTS)}>
          <RotateCcw aria-hidden /> Επαναφορά
        </Button>
      </div>
    </div>
  );
}

export function PalettePicker() {
  const active = useColorPalette();
  const chosen = active.startsWith("custom-") ? "custom" : active;
  const [theme] = useTheme();
  const group = useId();
  return (
    <div data-setting-row className="min-w-0 px-4 py-3">
      <div id={group} className="mb-2 text-ui font-medium text-cm-text">Χρωματική παλέτα</div>
      <div role="radiogroup" aria-labelledby={group} className="grid grid-cols-[repeat(auto-fit,minmax(112px,1fr))] gap-2">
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
      {chosen === "custom" && <CustomEditor />}
    </div>
  );
}
