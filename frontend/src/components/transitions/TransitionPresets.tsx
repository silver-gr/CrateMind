import type { CSSProperties } from "react";
import { cn } from "../../lib/cn";
import { SlidersHorizontal } from "../../lib/icons";
import { useFxRackStore } from "../../lib/fxRack";
import { CONTROL_COPY, PRESET_BLURBS, PRESET_LABELS, presetHeading } from "../../lib/transitions/copy";
import { PICKER_HEADING_GAP, PRESET_COLUMNS, PRESET_PICKER_HEIGHT, PRESET_SKETCH, type CellPreset } from "../../lib/transitions/presetGroups";
import type { NamedPreset, Preset } from "../../lib/transitions/types";
import { Tip } from "../ui/tooltip";

/** A type's 24 × 12 sketch: the outgoing line faint, the incoming one in its group's colour (`--group`). */
function PresetSketch({ preset }: { preset: CellPreset }) {
  const { out, in: inn, dashed } = PRESET_SKETCH[preset];
  const dash = dashed ? "2 2" : undefined;
  return (
    <svg width="24" height="12" viewBox="0 0 24 12" aria-hidden="true" className="shrink-0 fill-none @max-[1100px]/editor:hidden">
      <polyline points={out} strokeWidth={1.5} strokeDasharray={dash} className="stroke-cm-faint" />
      <polyline points={inn} strokeWidth={1.5} strokeDasharray={dash} className="stroke-(--group)" />
    </svg>
  );
}

function PresetCell({ preset, pressed, ariaDisabled, tip, onClick }: {
  preset: CellPreset; pressed: boolean; ariaDisabled: boolean; tip: string; onClick(): void;
}) {
  return (
    <Tip text={tip}>
      <button
        type="button"
        data-preset={preset}
        aria-pressed={pressed}
        aria-disabled={ariaDisabled || undefined}
        onClick={onClick}
        className={cn(
          "flex h-8.5 min-w-0 items-center gap-2 rounded-lg px-2.5 text-left text-ui outline-none transition-[background-color,color,box-shadow,scale] duration-150 focus-visible:ring-2 focus-visible:ring-ring motion-safe:active:scale-[0.97] @max-[1100px]/editor:px-1.5",
          pressed
            ? "bg-(--cm-selected) font-semibold text-cm-text inset-ring inset-ring-cm-cyan"
            : "text-cm-muted hover:bg-(--cm-hover) hover:text-cm-text",
          ariaDisabled && "cursor-not-allowed opacity-50",
        )}
      >
        <PresetSketch preset={preset} />
        <span className="min-w-0 truncate">{PRESET_LABELS[preset]}</span>
      </button>
    </Tip>
  );
}

/** The editor scopes opening focus to this group. A locked Auto cell still calls onChange so the editor can explain the lock.
 *  `resolved` is the type Auto plays, named in the heading («Αυτόματο → Ανάμειξη»). */
export function TransitionPresets({ value, onChange, autoLocked = false, resolved = null }: {
  value: Preset; onChange(p: Preset): void; autoLocked?: boolean; resolved?: NamedPreset | null;
}) {
  const fx = useFxRackStore().available;
  const tips: Partial<Record<CellPreset, string>> = {
    auto: autoLocked ? CONTROL_COPY.autoLocked : undefined,
    echo_out: fx ? CONTROL_COPY.echoOut : CONTROL_COPY.echoNoFx,
    long_blend: CONTROL_COPY.longBlend,
    lull_drop: CONTROL_COPY.lullDrop,
    band_by_band: CONTROL_COPY.bandByBand,
  };
  const heading = presetHeading(value, resolved);
  return (
    <div role="group" aria-label={CONTROL_COPY.presets} data-transition-presets
      className="flex min-w-0 flex-col" style={{ height: PRESET_PICKER_HEIGHT, gap: PICKER_HEADING_GAP }}>
      <div data-preset-heading className="flex h-5 min-w-0 shrink-0 items-baseline gap-2.5 overflow-hidden whitespace-nowrap">
        <span className="micro-label shrink-0 text-cm-muted">{CONTROL_COPY.presets}</span>
        <span className="shrink-0 text-ui font-semibold text-cm-text">{heading.name}</span>
        <span className="min-w-0 truncate text-ui text-cm-faint">{heading.blurb}</span>
        {value === "custom" && (
          <button type="button" data-preset="custom" aria-pressed="true"
            className="ml-auto flex h-5 shrink-0 items-center gap-1 self-center rounded-full border border-cm-text bg-cm-text/22 px-1.5 text-2xs font-semibold text-cm-text outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <SlidersHorizontal aria-hidden="true" className="size-3 shrink-0" />
            {PRESET_LABELS.custom}
          </button>
        )}
      </div>
      <div className="grid min-h-0 grid-cols-6 gap-3 @max-[1100px]/editor:gap-1.5">
        {PRESET_COLUMNS.map(column => (
          <div key={column.label} data-preset-column className="flex min-w-0 flex-col gap-0.5"
            style={{ "--group": `var(${column.token})` } as CSSProperties}>
            <span className="flex h-5 min-w-0 items-center gap-1.5 px-2.5 text-2xs text-cm-faint @max-[1100px]/editor:px-1.5">
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-(--group)" />
              <span className="truncate">{column.label}</span>
            </span>
            {column.members.map(p => (
              <PresetCell
                key={p}
                preset={p}
                pressed={p === value}
                ariaDisabled={p === "auto" && autoLocked}
                tip={tips[p] ?? PRESET_BLURBS[p]}
                onClick={() => { if (p !== value) onChange(p); }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
