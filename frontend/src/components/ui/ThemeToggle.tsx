import type { MouseEvent } from "react";
import { flushSync } from "react-dom";
import { setThemeAnimated, useTheme } from "../../lib/theme";
import { Sun, Moon } from "../../lib/icons";
import { cn } from "../../lib/cn";
import { footerIconButtonClass } from "../../lib/footerControlStyles";
import { BarIcon, useIconPlay } from "../layout/BarIcons";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

interface ThemeToggleProps {
  className?: string;
  /** Tooltip side: "bottom" in the top bar. */
  tooltipSide?: "top" | "right" | "bottom";
}

/**
 * ThemeToggle (Night Void ⇄ Solar Void)
 *
 * Implements CrateMind's daylight inversion switch as an icon-only button.
 */
export function ThemeToggle({ className, tooltipSide = "top" }: ThemeToggleProps) {
  const [theme] = useTheme();
  const isDark = theme === "dark";
  // The new theme opens as a circle from the button centre (keyboard activation included).
  const toggle = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setThemeAnimated(isDark ? "light" : "dark", r.left + r.width / 2, r.top + r.height / 2, flushSync);
  };

  const glyph = useIconPlay();

  const label = isDark ? "Ηλιακό Φως (Solar Void)" : "Νυχτερινό Κενό (Night Void)";

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={toggle}
          {...glyph.hover}
          aria-label={`Εναλλαγή σε ${label}`}
          className={cn(
            footerIconButtonClass,
            className,
          )}
        >
          <BarIcon ref={glyph.icon} icon={isDark ? Sun : Moon} className="h-4 w-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}>
        <p className="text-xs">Εναλλαγή σε {label}</p>
      </TooltipContent>
    </Tooltip>
  );
}
