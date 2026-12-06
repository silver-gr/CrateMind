import type { ComponentProps } from "react";
import { Input } from "./input";
import { Search } from "../../lib/icons";
import { cn } from "../../lib/cn";

/** The app's plain search field: an Input with a faint magnifier in front. `size="sm"` is the 32 px field of a side panel.
 *  `wrapperClassName` sizes the field in its row (a width, `flex-1`, `hidden`). The Library's query bar keeps its own
 *  markup, because it holds chips. */
export function SearchField({ size, className, wrapperClassName, ...props }: Omit<ComponentProps<typeof Input>, "size"> & { size?: "sm" }) {
  const sm = size === "sm";
  return (
    <span data-slot="search-field" className={cn("relative block min-w-0", wrapperClassName)}>
      <Search aria-hidden="true" className={cn("pointer-events-none absolute top-1/2 z-10 -translate-y-1/2 text-cm-faint", sm ? "left-2.5 size-3.5" : "left-3 size-4")} />
      <Input autoComplete="off" autoCorrect="off" spellCheck={false} {...props} className={cn(sm ? "h-8 pl-8 text-sm md:text-sm" : "pl-9", className)} />
    </span>
  );
}
