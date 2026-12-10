import type { CSSProperties } from "react";
import { cn } from "../../lib/cn";
import { SlidersHorizontal, Zap } from "../../lib/icons";
import { useFxRackStore } from "../../lib/fxRack";
import { CONTROL_COPY, PRESET_LABELS } from "../../lib/transitions/copy";
import type { Preset } from "../../lib/transitions/types";
import { Tip } from "../ui/tooltip";

/** Auto first, the named presets, «Χωρίς μετάβαση», then «Προσαρμογή» last (only while custom): two columns of eight
 *  rows hold 15 chips and 16 alike, so its arrival moves no other chip under the pointer. */
export const PRESET_ORDER = ["auto", "fade", "rise", "blend", "wave", "melt", "slam", "dissolve", "surge", "afterglow", "echo_out", "long_blend", "lull_drop", "band_by_band", "none", "custom"] as const satisfies readonly Preset[];

/**
 * Each preset's own hue (the owner, 2026-12-10: "a different color for each transition preset"), on the sub-genre glyphs'
 * theme ink (`--cm-substyle-ink`: lightness and chroma per theme). Names, not curve families: none within 20° of the
 * playhead's cyan (205° dark, 232° light) or the danger rose (18°), and grid neighbours, across and down, at least 36° apart.
 */
export const PRESET_HUE: Partial<Record<Preset, number>> = {
  auto: 291, fade: 255, rise: 80, blend: 327, wave: 140, melt: 273, slam: 40, dissolve: 345, surge: 100, afterglow: 160,
  echo_out: 180, long_blend: 309, lull_drop: 60, band_by_band: 120,
};

/** Every other hue in hue order: drawn on the second ink (0.06 darker in dark, lighter in light), because hues 18° apart
 *  («Ξεθώριασμα» and «Λιώσιμο», «Ανάμειξη» and «Διάλυση») read alike on one lightness (seen 2026-12-10). */
const SORTED_HUES = Object.values(PRESET_HUE).sort((a, b) => a - b);
const altInk = (hue: number) => SORTED_HUES.indexOf(hue) % 2 === 1;

/** A preset's colour: its hue on the theme ink; «Χωρίς μετάβαση» faint, «Προσαρμογή» the text colour. */
export function presetColor(p: Preset): string {
  if (p === "none") return "var(--cm-faint)";
  if (p === "custom") return "var(--cm-text)";
  const hue = PRESET_HUE[p] ?? 0;
  return `oklch(var(${altInk(hue) ? "--cm-preset-ink-alt" : "--cm-substyle-ink"}) ${hue})`;
}

const ICONS: Partial<Record<Preset, typeof Zap>> = { auto: Zap, custom: SlidersHorizontal };

/** One preset: tinted in its colour with a dot of it, filled deeper with a ring and bold text while pressed. The text
 *  stays the app's text colour, so its contrast never depends on a hue. */
function PresetChip({ preset, pressed, ariaDisabled, title, onClick }: {
  preset: Preset; pressed: boolean; ariaDisabled: boolean; title?: string; onClick(): void;
}) {
  const Icon = ICONS[preset];
  return (
    <Tip text={title}>
      <button
        type="button"
        aria-pressed={pressed}
        aria-disabled={ariaDisabled || undefined}
        onClick={onClick}
        style={{ "--preset": presetColor(preset) } as CSSProperties}
        className={cn(
          "flex h-7 w-full min-w-0 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium text-cm-text outline-none transition-[background-color,border-color,box-shadow,scale] duration-150 focus-visible:ring-2 focus-visible:ring-ring motion-safe:active:scale-[0.97]",
          pressed
            ? "border-(--preset)/70 bg-(--preset)/22 font-semibold ring-1 ring-(--preset)/45"
            : "border-(--preset)/25 bg-(--preset)/12 hover:border-(--preset)/50 hover:bg-(--preset)/18",
          ariaDisabled && "cursor-not-allowed opacity-50",
        )}
      >
        {Icon
          ? <Icon aria-hidden="true" className="size-3 shrink-0 text-(--preset)" />
          : <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full bg-(--preset)" />}
        <span className="min-w-0 truncate">{PRESET_LABELS[preset]}</span>
      </button>
    </Tip>
  );
}

/** The presets: two columns of toggle chips, each in its own colour. `data-transition-presets` is the editor's
 *  initial-focus target. `autoLocked` (a saved non-Auto row): the Auto chip is aria-disabled with a hint; its click still
 *  reaches `onChange`. The hand presets say what they do in their title; without the FX rack «Έξοδος με echo» says it
 *  plays as a plain cut. */
export function TransitionPresets({ value, onChange, autoLocked = false }: { value: Preset; onChange(p: Preset): void; autoLocked?: boolean }) {
  const fx = useFxRackStore().available;
  const titles: Partial<Record<Preset, string>> = {
    auto: autoLocked ? CONTROL_COPY.autoLocked : undefined,
    echo_out: fx ? CONTROL_COPY.echoOut : CONTROL_COPY.echoNoFx,
    long_blend: CONTROL_COPY.longBlend,
    lull_drop: CONTROL_COPY.lullDrop,
    band_by_band: CONTROL_COPY.bandByBand,
  };
  return (
    <div role="group" aria-label={CONTROL_COPY.presets} data-transition-presets className="grid grid-cols-2 gap-1">
      {PRESET_ORDER.filter(p => p !== "custom" || value === "custom").map(p => (
        <PresetChip
          key={p}
          preset={p}
          pressed={p === value}
          ariaDisabled={p === "auto" && autoLocked}
          title={titles[p]}
          onClick={() => { if (p !== value) onChange(p); }}
        />
      ))}
    </div>
  );
}
