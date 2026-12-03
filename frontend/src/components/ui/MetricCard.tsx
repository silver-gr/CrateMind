import type { ComponentType, ReactNode } from "react";
import { cn } from "../../lib/cn";
import type { ChipTone } from "../../lib/queryChips";
import { TEXT } from "../../lib/tones";
import { Skeleton } from "./skeleton";
import { AnimatedNumber } from "./AnimatedNumber";

/** Big-number stat card. Becomes a button when `onClick` is provided. */
export function MetricCard({
  value,
  label,
  hint,
  icon: Icon,
  tone = "cyan",
  onClick,
  footer,
  className,
  title,
  animate = true,
  loading = false,
  countId,
}: {
  value: ReactNode;
  loading?: boolean;
  label: ReactNode;
  hint?: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  tone?: ChipTone;
  onClick?: () => void;
  footer?: ReactNode;
  className?: string;
  /** A longer explanation as the card's native tooltip, for a card too small to print it. */
  title?: string;
  /** Count-up the value when it is a number (default true). Strings render as-is. */
  animate?: boolean;
  /** Remembers the number while the app runs (`AnimatedNumber`'s `id`): a return to the page counts only a change. */
  countId?: string;
}) {
  const Comp: "button" | "div" = onClick ? "button" : "div";
  return (
    <Comp
      onClick={onClick}
      title={title}
      aria-busy={loading}
      className={cn(
        "glass group relative block overflow-hidden rounded-2xl p-4 text-left",
        onClick && "lift cursor-pointer",
        className,
      )}
    >
      <div className="relative flex items-start justify-between gap-2">
        <div className="text-3xl font-semibold tabular-nums leading-none tracking-[-0.02em] text-cm-text">
          {loading ? <Skeleton aria-label="Φόρτωση αριθμού" className="h-9 w-24 bg-cm-line/15" /> : animate && typeof value === "number" ? <AnimatedNumber value={value} id={countId} /> : value}
        </div>
        {Icon && (
          <span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded-md bg-current/10 ring-1 ring-current/25 ring-inset", TEXT[tone])}>
            <Icon className="size-3.5" />
          </span>
        )}
      </div>
      <div className="relative mt-2.5 text-ui font-medium text-cm-muted">{label}</div>
      {hint && <div className="relative mt-0.5 text-xs text-cm-faint">{hint}</div>}
      {footer && <div className="relative mt-2">{footer}</div>}
    </Comp>
  );
}
