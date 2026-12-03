import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** A section head (`micro-label`, sentence case) with an optional right-aligned slot. */
export function SectionHeader({
  children,
  right,
  className,
}: {
  children: ReactNode;
  right?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-3 flex items-center justify-between gap-3", className)}>
      <h2 className="micro-label text-cm-faint">{children}</h2>
      {right}
    </div>
  );
}
