import type { ReactNode } from "react";
import type { AppIcon as LucideIcon } from "../../lib/icons";
import type { PanelSide } from "../../lib/pagePanels";
import { cn } from "../../lib/cn";
import { PanelLeft, PanelRight } from "../../lib/icons";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { Keys } from "./KeyboardHint";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/** The 24 px icon button of a panel's own header (hover, press and focus as the top bar's icon buttons). */
export const panelToggleButton = "flex size-[28px] shrink-0 items-center justify-center rounded-md text-cm-muted transition hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan motion-safe:active:scale-[0.94] [&_svg]:size-[18px]";

/** A tooltip's line with its shortcut after it. */
export function TipWithKey({ children, shortcut }: { children: ReactNode; shortcut?: string }) {
  return <span className="flex items-center gap-2 whitespace-nowrap">{children}{shortcut && <Keys combo={shortcut} />}</span>;
}

/**
 * The button that shows or hides a side panel: in the top bar and on the sidebar's rail. One glyph per side (or the panel's
 * own `icon`), whatever the state; in the top bar a shown panel's glyph is cyan on a cyan tint, a hidden one's muted on no fill. `label` is the tooltip and the
 * accessible name («Απόκρυψη φίλτρων»); with `pressed` (the top bar) the name is the panel's `title` and the state is
 * aria-pressed, so the name does not change with the state.
 */
export function PanelToggle({ side, icon, label, title, pressed, shortcut, onToggle, tooltipSide = "bottom", className }: {
  side: PanelSide;
  /** The panel's own glyph in place of the side's panel glyph. */
  icon?: LucideIcon;
  label: string;
  title?: string;
  pressed?: boolean;
  shortcut?: string;
  onToggle: () => void;
  tooltipSide?: "top" | "right" | "bottom" | "left";
  className?: string;
}) {
  const Icon = icon ?? (side === "left" ? PanelLeft : PanelRight);
  // The glyph moves under the pointer and on a press (components/layout/BarIcons.tsx).
  const glyph = useIconPlay();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" onClick={() => { glyph.play(); onToggle(); }} {...glyph.hover} aria-label={title ?? label} aria-pressed={pressed}
          aria-keyshortcuts={shortcut ? (shortcut.startsWith("⌘") ? `Meta+${shortcut.slice(1)}` : shortcut.replace("Ctrl", "Control")) : undefined}
          data-panel-toggle={side}
          className={cn(panelToggleButton, pressed && "bg-cm-cyan/15 text-cm-cyan hover:bg-cm-cyan/25 hover:text-cm-cyan", className)}>
          <BarIcon ref={glyph.icon} icon={Icon} nudge={side === "left" ? -1 : 1} />
        </button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}><TipWithKey shortcut={shortcut}>{label}</TipWithKey></TooltipContent>
    </Tooltip>
  );
}
