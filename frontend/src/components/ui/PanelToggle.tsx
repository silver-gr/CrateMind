import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { PanelLeft, PanelRight } from "../../lib/icons";
import { Kbd } from "./KeyboardHint";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/** The 24 px icon button of a panel's own header (hover, press and focus as the top bar's icon buttons). */
export const panelToggleButton = "flex size-6 shrink-0 items-center justify-center rounded-md text-cm-muted transition hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan motion-safe:active:scale-[0.94] [&_svg]:size-3.5";

/** A tooltip's line with its shortcut after it. */
export function TipWithKey({ children, shortcut }: { children: ReactNode; shortcut?: string }) {
  return <span className="flex items-center gap-2 whitespace-nowrap">{children}{shortcut && <Kbd>{shortcut}</Kbd>}</span>;
}

/**
 * The button that shows or hides a side panel: in the panel's own header (it hides), in the top bar and on the sidebar's rail
 * (it shows and hides). One glyph per side, whatever the state, as a window's sidebar button. `label` is the tooltip and the
 * accessible name («Απόκρυψη φίλτρων»); with `pressed` (the top bar) the name is the panel's `title` and the state is
 * aria-pressed, so the name does not change with the state.
 */
export function PanelToggle({ side, label, title, pressed, shortcut, onToggle, tooltipSide = "bottom", className }: {
  side: "left" | "right";
  label: string;
  title?: string;
  pressed?: boolean;
  shortcut?: string;
  onToggle: () => void;
  tooltipSide?: "top" | "right" | "bottom" | "left";
  className?: string;
}) {
  const Icon = side === "left" ? PanelLeft : PanelRight;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" onClick={onToggle} aria-label={title ?? label} aria-pressed={pressed}
          aria-keyshortcuts={shortcut ? (shortcut.startsWith("⌘") ? `Meta+${shortcut.slice(1)}` : shortcut.replace("Ctrl", "Control")) : undefined}
          data-panel-toggle={side}
          className={cn(panelToggleButton, pressed && "bg-cm-contrast/8 text-cm-text", className)}>
          <Icon aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}><TipWithKey shortcut={shortcut}>{label}</TipWithKey></TooltipContent>
    </Tooltip>
  );
}
