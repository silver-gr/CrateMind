import type { HTMLAttributes } from "react";
import { cn } from "../../lib/cn";

/** Base translucent surface. `strong` for the more opaque variant.
 *  Radius rule: the panel is rounded-2xl (16 px, the same as rounded-xl in this theme), so a box nested in it is rounded-lg
 *  (12 px): one bordered box with hairlines between its rows, never one box as round as the panel per row. */
export function GlassPanel({
  className,
  strong,
  ...props
}: HTMLAttributes<HTMLDivElement> & { strong?: boolean }) {
  return <div className={cn(strong ? "glass-strong" : "glass", "rounded-2xl", className)} {...props} />;
}
