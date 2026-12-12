import type { ComponentType, ReactNode } from "react";
import { cn } from "../../lib/cn";

/** Designed empty state: glyph + title + opinionated copy + optional action. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className,
  titleClassName,
  celebrate = false,
}: {
  icon?: ComponentType<{ className?: string }>;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  titleClassName?: string;
  /** Rare success moment (e.g. a queue confirmed empty): the glyph pops in and its ring pulses twice. Off by default. */
  celebrate?: boolean;
}) {
  return (
    <div
      className={cn(
        "relative flex flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border border-dashed border-cm-border px-6 py-12 text-center",
        className,
      )}
    >
      {Icon && (
        <div
          className={cn(
            "mb-1 grid size-11 place-items-center rounded-xl ring-1 ring-inset",
            celebrate
              ? "cm-celebrate bg-cm-chartreuse/12 text-cm-chartreuse ring-cm-chartreuse/25"
              : "bg-cm-contrast/6 text-cm-muted ring-cm-contrast/10",
          )}
        >
          <Icon className="size-5" />
        </div>
      )}
      <div className={cn("text-base font-semibold text-balance text-cm-text", titleClassName)}>{title}</div>
      {children && <div className="max-w-sm text-xs leading-relaxed text-pretty text-cm-muted">{children}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
