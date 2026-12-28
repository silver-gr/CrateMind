import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "../lib/cn";

export function ReadingContents({ label, items, current, onSelect, compactOnMobile = false, className }: {
  className?: string;
  label: string;
  items: readonly { id: string; label: ReactNode }[];
  current: string | null;
  onSelect: (id: string) => void;
  compactOnMobile?: boolean;
}) {
  const nav = useRef<HTMLElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const box = nav.current;
    const item = selected.current;
    if (!box?.clientWidth || !item) return;
    const delta = (start: number, size: number, scroll: number, view: number) => {
      if (start < scroll) return start - scroll - 8;
      return Math.max(0, start + size - scroll - view + 8);
    };
    box.scrollBy({
      left: delta(item.offsetLeft, item.offsetWidth, box.scrollLeft, box.clientWidth),
      top: delta(item.offsetTop, item.offsetHeight, box.scrollTop, box.clientHeight),
    });
  }, [current]);

  return (
    <nav ref={nav} aria-label={label} className={cn(
      "relative shrink-0 overscroll-contain sm:w-52 sm:overflow-x-hidden sm:overflow-y-auto sm:border-r sm:border-cm-border sm:px-3 sm:py-4",
      compactOnMobile ? "max-sm:overflow-x-auto max-sm:border-b max-sm:border-cm-border max-sm:p-2" : "hidden sm:block",
      className,
    )}>
      <ol className={cn("sm:space-y-0.5", compactOnMobile && "max-sm:flex max-sm:w-max max-sm:gap-1")}>
        {items.map(item => (
          <li key={item.id}>
            <button type="button" ref={item.id === current ? selected : undefined} onClick={() => onSelect(item.id)}
              aria-current={item.id === current ? "location" : undefined}
              className={cn(
                // Lines of 18 px: `leading-snug` is 17.875 px at this size, and every item under the first stood on a fraction.
                "w-full rounded-md px-2 py-1.5 text-left text-ui leading-[18px] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-cm-cyan",
                item.id === current ? "row-current font-medium text-cm-text" : "text-cm-muted hover:bg-cm-contrast/6 hover:text-cm-text",
              )}>
              {item.label}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
