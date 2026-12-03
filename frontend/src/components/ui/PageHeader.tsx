import type { ComponentType, ReactNode } from "react";
import { cn } from "../../lib/cn";

/**
 * The one page header: icon tile, the title in the display face, optional count and subtitle, actions on the right,
 * on the page's own ground with a hairline under it. Put it above the page's scroll area, or pass `sticky` when the page itself scrolls.
 */
export function PageHeader({
  icon: Icon,
  title,
  count,
  subtitle,
  actions,
  sticky,
  className,
}: {
  icon?: ComponentType<{ className?: string }>;
  title: ReactNode;
  count?: number | string | null;
  subtitle?: ReactNode;
  actions?: ReactNode;
  sticky?: boolean;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "cm-page-header z-40 flex min-h-16 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-cm-border bg-cm-bg px-6 py-3",
        sticky ? "sticky top-0" : "relative",
        className,
      )}
    >
      {Icon && (
        <div aria-hidden className="grid size-8 shrink-0 place-items-center rounded-md bg-cm-contrast/6 text-cm-muted ring-1 ring-cm-contrast/10 ring-inset">
          <Icon className="size-4" />
        </div>
      )}
      {/* At least 16rem for the title: wide actions wrap under it instead of squeezing the subtitle to a word a line. */}
      <div className="min-w-64 flex-1">
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="title-display text-xl leading-7 text-balance text-cm-text">
            {title}
          </h1>
          {count != null && (
            <span className="shrink-0 rounded-full border border-cm-contrast/10 bg-cm-contrast/5 px-2 py-0.5 font-mono text-xs text-cm-muted tabular-nums">
              {typeof count === "number" ? count.toLocaleString("el-GR") : count}
            </span>
          )}
        </div>
        {subtitle && <p className="max-w-3xl text-xs leading-5 text-pretty text-cm-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
