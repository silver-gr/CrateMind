import type { CSSProperties } from "react";
import { cn } from "../../lib/cn";
import { SlidersHorizontal, Zap } from "../../lib/icons";
import { useFxRackStore } from "../../lib/fxRack";
import { CONTROL_COPY, PRESET_BLURBS, PRESET_LABELS } from "../../lib/transitions/copy";
import { PRESET_GRID, PRESET_GROUPS, PRESET_PICKER_HEIGHT, presetHue, presetInk } from "../../lib/transitions/presetGroups";
import type { Preset } from "../../lib/transitions/types";
import { Tip } from "../ui/tooltip";

export function presetColor(preset: Preset): string {
  const hue = presetHue(preset);
  return hue === undefined ? "var(--cm-text)" : `oklch(var(${presetInk(preset)}) ${hue})`;
}

type CellPreset = Exclude<Preset, "custom">;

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
        style={{ "--preset": presetColor(preset) } as CSSProperties}
        className={cn(
          "group/preset flex min-w-0 flex-col items-start rounded-lg border px-2 pt-1 text-left text-cm-text outline-none transition-[background-color,border-color,box-shadow,scale] duration-150 focus-visible:ring-2 focus-visible:ring-ring motion-safe:active:scale-[0.97]",
          pressed
            ? "border-(--preset) bg-(--preset)/22"
            : "border-(--preset)/25 bg-(--preset)/12 hover:border-(--preset)/50 hover:bg-(--preset)/18",
          ariaDisabled && "cursor-not-allowed opacity-50",
        )}
      >
        <span className={cn("flex w-full items-center gap-1.5 text-xs", pressed ? "font-semibold" : "font-medium")}>
          {preset === "auto" && <Zap aria-hidden="true" className="size-3 shrink-0" />}
          {preset !== "auto" && preset !== "none" && (
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full bg-(--preset)" />
          )}
          <span className="min-w-0 truncate">{PRESET_LABELS[preset]}</span>
        </span>
        <span className={cn("line-clamp-2 text-2xs", pressed ? "text-cm-text" : "text-cm-muted group-hover/preset:text-cm-text")}>
          {PRESET_BLURBS[preset]}
        </span>
      </button>
    </Tip>
  );
}

/** The editor scopes opening focus to this group. A locked Auto cell still calls onChange so the editor can explain the lock. */
export function TransitionPresets({ value, onChange, autoLocked = false }: { value: Preset; onChange(p: Preset): void; autoLocked?: boolean }) {
  const fx = useFxRackStore().available;
  const tips: Partial<Record<CellPreset, string>> = {
    auto: autoLocked ? CONTROL_COPY.autoLocked : undefined,
    echo_out: fx ? CONTROL_COPY.echoOut : CONTROL_COPY.echoNoFx,
    long_blend: CONTROL_COPY.longBlend,
    lull_drop: CONTROL_COPY.lullDrop,
    band_by_band: CONTROL_COPY.bandByBand,
  };
  return (
    <div role="group" aria-label={CONTROL_COPY.presets} data-transition-presets
      className="flex h-full flex-col gap-1.5" style={{ height: PRESET_PICKER_HEIGHT }}>
      <div className="grid min-h-0 grid-flow-col grid-cols-5 grid-rows-[repeat(3,58px)] gap-1.5">
        {PRESET_GRID.flat().map(p => (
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
      <div className="grid h-5 grid-cols-5 gap-1.5">
        {PRESET_GROUPS.map(({ label, hue }, i) => (
          <div key={label} className="flex min-w-0 items-center gap-1.5 px-2">
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: `oklch(var(--cm-substyle-ink) ${hue})` }} />
            <span className="micro-caption truncate text-cm-muted">{label}</span>
            {i === PRESET_GROUPS.length - 1 && value === "custom" && (
              <button type="button" data-preset="custom" aria-pressed="true"
                className="ml-auto flex h-full shrink-0 items-center gap-1 rounded-full border border-cm-text bg-cm-text/22 px-1.5 text-2xs font-semibold text-cm-text outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <SlidersHorizontal aria-hidden="true" className="size-3 shrink-0" />
                {PRESET_LABELS.custom}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
