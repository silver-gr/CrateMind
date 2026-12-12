import { useEffect, useRef, type ComponentType } from "react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { cn } from "../../lib/cn";
import {
  AudioWaveform,
  Disc3,
  HardDrive,
  LibraryIcon,
  Palette,
  SlidersHorizontal,
  Tags,
  Volume2,
} from "../../lib/icons";
import type { SettingsSection, SettingsSectionId } from "../../lib/settingsSections";

const ICONS: Record<SettingsSectionId, ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean }>> = {
  general: SlidersHorizontal,
  appearance: Palette,
  decks: Disc3,
  audio: Volume2,
  library: LibraryIcon,
  analysis: AudioWaveform,
  metadata: Tags,
  system: HardDrive,
};

/** A small dot over a section's icon, with the words a screen reader hears instead. */
export interface SectionMark {
  tone: "amber" | "rose";
  label: string;
}

const MARK_TONE = { amber: "bg-cm-amber", rose: "bg-cm-rose" } as const;

/**
 * The Settings window's toolbar: one button per section, icon over a short label, the current one lit. A Radix tablist
 * (arrow keys, Home, End), so it must sit inside the page's `Tabs.Root`. `dimmed` sections are the ones a search left
 * out; they stay reachable. Centred while it fits, scrolling sideways (current button kept in view) when it does not.
 */
export function SettingsToolbar({
  sections,
  current,
  dimmed,
  marks,
}: {
  sections: readonly SettingsSection[];
  current: SettingsSectionId;
  dimmed?: ReadonlySet<SettingsSectionId>;
  marks?: Partial<Record<SettingsSectionId, SectionMark>>;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const viewport = viewportRef.current;
    const active = activeRef.current;
    if (!viewport || !active) return;
    const bounds = viewport.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    // Move only this strip sideways; scrollIntoView can also move the fixed dialog and the page behind it.
    if (tab.left < bounds.left) viewport.scrollLeft += tab.left - bounds.left;
    else if (tab.right > bounds.right) viewport.scrollLeft += tab.right - bounds.right;
  }, [current]);

  return (
    <div ref={viewportRef} className="overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <TabsPrimitive.List aria-label="Ενότητες ρυθμίσεων" className="mx-auto flex w-max gap-0.5 px-3 pt-1 pb-2">
        {sections.map(section => {
          const Icon = ICONS[section.id];
          const active = section.id === current;
          const mark = marks?.[section.id];
          return (
            <TabsPrimitive.Trigger
              key={section.id}
              ref={active ? activeRef : undefined}
              value={section.id}
              data-slot="tabs-trigger"
              className={cn(
                "relative flex h-[52px] min-w-[66px] shrink-0 cursor-pointer flex-col items-center justify-center gap-[5px] rounded-[10px] px-2.5 text-cm-muted outline-none",
                "transition-[color,background-color,box-shadow,opacity] duration-150 hover:bg-cm-hover hover:text-cm-text focus-visible:ring-2",
                "data-[state=active]:bg-cm-cyan/10 data-[state=active]:text-cm-cyan data-[state=active]:shadow-[inset_0_0_0_1px_oklch(from_var(--cm-cyan)_l_c_h/0.22)]",
                dimmed?.has(section.id) && "opacity-40",
              )}
            >
              <Icon aria-hidden className="size-[19px] shrink-0" strokeWidth={1.75} />
              <span className="text-2xs leading-none font-medium whitespace-nowrap">{section.label}</span>
              {mark && (
                <>
                  <span aria-hidden className={cn("absolute top-[7px] left-[calc(50%+7px)] size-1.5 rounded-full ring-2 ring-cm-glass-strong", MARK_TONE[mark.tone])} />
                  <span className="sr-only">, {mark.label}</span>
                </>
              )}
            </TabsPrimitive.Trigger>
          );
        })}
      </TabsPrimitive.List>
    </div>
  );
}
