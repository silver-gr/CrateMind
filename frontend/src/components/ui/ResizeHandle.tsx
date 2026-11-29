import type { HTMLAttributes } from "react";
import { cn } from "../../lib/cn";
import { TipWithKey } from "./PanelToggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export interface ResizeHandleProps extends HTMLAttributes<HTMLDivElement> {
  orientation: "vertical" | "horizontal";
  isDragging?: boolean;
  onDoubleClick?: () => void;
  ariaLabel?: string;
  /**
   * A side panel's handle: a click folds the panel and a drag resizes it (the press is told apart in useResizable's `onClick`).
   * The tooltip then says both and the right-click reset, on the side given, with the shortcut when the panel has one (the
   * app sidebar's Cmd+B, a page's right panel's Cmd+.).
   */
  collapse?: { side: "left" | "right"; shortcut?: string };
}

/** The two lines of a collapsing handle's tooltip. */
export const HANDLE_CLICK_TIP = "Κλικ για σύμπτυξη";
export const HANDLE_DRAG_TIP = "Σύρε για αλλαγή πλάτους";
export const HANDLE_RESET_TIP = "Δεξί κλικ για αρχικό πλάτος";

/**
 * Visual drag handle for resizing sidebars and panels.
 * Features an expanded touch/pointer hitbox and high-visibility
 * neon cyan glow during hover/active dragging.
 * Stays transparent at rest to avoid duplicate borders.
 */
export function ResizeHandle({
  orientation,
  isDragging = false,
  className,
  ariaLabel = "Αλλαγή μεγέθους",
  collapse,
  ...props
}: ResizeHandleProps) {
  const isVertical = orientation === "vertical";

  const handle = (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={orientation}
      aria-label={ariaLabel}
      title={collapse ? undefined : "Σύρετε για αλλαγή μεγέθους · διπλό ή δεξί κλικ για επαναφορά"}
      className={cn(
        "group flex touch-none select-none items-center justify-center transition-colors focus-visible:outline-none",
        isVertical ? "w-3 cursor-col-resize" : "h-3 cursor-row-resize",
        className,
      )}
      {...props}
    >
      {/* Hairline indicator: transparent when idle, glows neon cyan on hover/drag */}
      <div
        className={cn(
          "transition-[opacity,background-color,box-shadow,width,height] duration-150 rounded-full",
          isVertical ? "w-[2px] h-full group-hover:w-[3px]" : "h-[2px] w-full group-hover:h-[3px]",
          isDragging
            ? "bg-cm-cyan shadow-[0_0_12px_var(--color-cm-cyan)] opacity-100"
            : "bg-transparent group-hover:bg-cm-cyan/70 group-hover:shadow-[0_0_8px_var(--color-cm-cyan)] opacity-0 group-hover:opacity-100 group-focus-visible:bg-cm-cyan group-focus-visible:opacity-100",
        )}
      />

      {/* Centered micro grip pip for visual affordance on hover/drag */}
      <div
        className={cn(
          "pointer-events-none absolute rounded-full bg-cm-cyan transition-[opacity,box-shadow,scale] duration-150",
          isVertical ? "h-6 w-1" : "h-1 w-6",
          isDragging
            ? "scale-110 opacity-100 shadow-[0_0_10px_var(--color-cm-cyan)]"
            : "opacity-0 group-hover:opacity-100 group-hover:scale-100 group-focus-visible:opacity-100 group-focus-visible:scale-100 scale-75",
        )}
      />
    </div>
  );
  if (!collapse) return handle;
  // Nothing while a drag runs: the bubble would trail the handle.
  return (
    <Tooltip open={isDragging ? false : undefined}>
      <TooltipTrigger asChild>{handle}</TooltipTrigger>
      <TooltipContent side={collapse.side}>
        <TipWithKey shortcut={collapse.shortcut}>{HANDLE_CLICK_TIP}</TipWithKey>
        <span className="block whitespace-nowrap text-cm-muted">{HANDLE_DRAG_TIP}</span>
        <span className="block whitespace-nowrap text-cm-muted">{HANDLE_RESET_TIP}</span>
      </TooltipContent>
    </Tooltip>
  );
}

export default ResizeHandle;
