import type { ComponentType, ReactNode } from "react";
import { Badge } from "./badge";
import { cn } from "../../lib/cn";
import type { ChipTone } from "../../lib/queryChips";
import { CHIP } from "../../lib/tones";
import { Tip } from "./tooltip";

/** A chosen chip whose tone is "muted": cyan text on the cyan tint. */
export const ACTIVE_MUTED = "border-cm-cyan/50 bg-cm-cyan/15 text-cm-cyan";

/** Tinted pill (shadcn Badge base). Clickable (button) when `onClick` is set, else a static span. */
export function SmartChip({
  children,
  tone = "muted",
  icon: Icon,
  active,
  pressed,
  onClick,
  title,
  ariaDisabled,
  className,
}: {
  children: ReactNode;
  tone?: ChipTone;
  icon?: ComponentType<{ className?: string }>;
  active?: boolean;
  /** Toggle state for assistive tech (`aria-pressed`) when the chip is a button; `active` when left out. */
  pressed?: boolean;
  onClick?: () => void;
  title?: string;
  /** Unavailable but still focusable, so its `title` (the app's tooltip, never a native one) explains why (`aria-disabled`; the click still reaches `onClick`). */
  ariaDisabled?: boolean;
  className?: string;
}) {
  const cls = cn(
    "px-2.5 py-1",
    // On: a muted chip turns cyan (the top bar's panel buttons' tint); a coloured one keeps its colour, filled
    // deeper. A ring, never a glow: a glow is for what is live, not for what is merely on.
    active ? cn(tone === "muted" ? ACTIVE_MUTED : [CHIP[tone], "border-current/50 bg-current/20"], "ring-1 ring-current/45") : CHIP[tone],
    onClick && !ariaDisabled && "cursor-pointer transition-[color,border-color,background-color,box-shadow,scale] duration-150 hover:border-current/50 motion-safe:active:scale-[0.96]",
    ariaDisabled && "cursor-not-allowed opacity-50",
    className,
  );
  const content = (
    <>
      {Icon && <Icon className="h-3 w-3" />}
      {children}
    </>
  );

  if (onClick) {
    return (
      <Tip text={title}>
        <Badge asChild variant="outline" className={cls}>
          <button type="button" onClick={onClick} aria-pressed={pressed ?? active} aria-disabled={ariaDisabled || undefined}>
            {content}
          </button>
        </Badge>
      </Tip>
    );
  }
  return (
    <Tip text={title}>
      <Badge variant="outline" className={cls}>
        {content}
      </Badge>
    </Tip>
  );
}
