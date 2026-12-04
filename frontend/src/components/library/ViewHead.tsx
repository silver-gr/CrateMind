import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** The slim head of a Library view, in the place a page's header had: its title, an optional count, an optional
 *  subtitle that may wrap, and its actions at the right. Inset 24 px, as the views' `px-6` bodies. */
export function ViewHead({ title, count, subtitle, actions, className }: {
  title: ReactNode;
  count?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header data-view-head className={cn("flex shrink-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 px-6 pt-3 pb-3", className)}>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="min-w-0 truncate text-ui leading-5 font-semibold text-cm-text">{title}</h1>
          {count !== undefined && count !== null && <span data-view-count className="shrink-0 text-xs leading-5 tabular-nums text-cm-muted">{count}</span>}
        </div>
        {subtitle && <p className="mt-0.5 text-xs leading-5 text-pretty text-cm-muted">{subtitle}</p>}
      </div>
      {actions && <div data-view-actions className="flex shrink-0 flex-wrap items-center justify-end gap-2">{actions}</div>}
    </header>
  );
}
