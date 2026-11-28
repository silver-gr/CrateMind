import { useId } from "react";
import { KEY_WHEEL_SOURCES, KEY_WHEEL_SOURCE_LABELS, type KeyWheelSource } from "../lib/keyWheelSource";
import { ListEnd, MousePointerClick, Play } from "../lib/icons";

// One glyph per source, the same in both places the switch is used: the playing track, the selected row, the set's last track.
const SOURCE_ICONS = { playing: Play, selection: MousePointerClick, last: ListEnd } as const;

export default function KeyWheelSourceControl({ value, keys, unavailable, onChange, legend = "Πηγή key για αρμονική συμβατότητα" }: {
  legend?: string;
  value: KeyWheelSource | null;
  keys: Record<KeyWheelSource, string | null>;
  unavailable: Record<KeyWheelSource, string>;
  onChange: (source: KeyWheelSource) => void;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{legend}</legend>
      <div className="grid grid-cols-3 overflow-hidden rounded-lg border surface-field">
        {KEY_WHEEL_SOURCES.map(source => { const Icon = SOURCE_ICONS[source]; return (
          <label key={source} title={keys[source] ? `${KEY_WHEEL_SOURCE_LABELS[source]} · ${keys[source]}` : unavailable[source]}
            className="relative min-w-0 border-r border-cm-border last:border-r-0">
            <input type="radio" name={name} value={source} checked={value === source}
              disabled={!keys[source]} onChange={() => onChange(source)}
              onClick={() => { if (value === source) onChange(source); }}
              aria-label={keys[source] ? `${KEY_WHEEL_SOURCE_LABELS[source]} · ${keys[source]}` : `${KEY_WHEEL_SOURCE_LABELS[source]} · ${unavailable[source]}`}
              className="peer sr-only" />
            <span className="flex min-h-9 min-w-0 cursor-pointer items-center justify-center gap-1 px-1.5 text-[11px] font-medium text-cm-muted transition-colors peer-checked:bg-cm-cyan/15 peer-checked:text-cm-cyan peer-focus-visible:ring-2 peer-focus-visible:ring-inset peer-focus-visible:ring-cm-cyan peer-disabled:cursor-default peer-disabled:opacity-40 hover:bg-cm-cyan/5">
              <Icon aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{KEY_WHEEL_SOURCE_LABELS[source]}</span>
            </span>
          </label>
        ); })}
      </div>
    </fieldset>
  );
}
