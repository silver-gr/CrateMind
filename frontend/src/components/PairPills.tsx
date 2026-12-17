import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useReducedMotionConfig } from "motion/react";
import { cn } from "../lib/cn";
import { ChevronLeft, ChevronRight } from "../lib/icons";

/**
 * A pair row's pills, at the row's right end: at most 450 px wide, on one line. What does not fit is cut off with a fade
 * and no scrollbar, and an arrow stands on each side that has more. It opens at its right end, where the BPM and the key are.
 */
export default function PairPills({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [more, setMore] = useState({ left: false, right: false });
  const reduce = useReducedMotionConfig();

  const read = () => {
    const el = box.current;
    if (!el) return;
    const room = el.scrollWidth - el.clientWidth;
    const left = room > 1 && el.scrollLeft > 1, right = room > 1 && el.scrollLeft < room - 1;
    atEnd.current = !right;
    setMore(was => (was.left === left && was.right === right ? was : { left, right }));
  };
  // Fires once on observe, then whenever the row's width or its pills change.
  useLayoutEffect(() => {
    if (!box.current || !line.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const el = box.current;
      if (el && atEnd.current && el.scrollWidth > el.clientWidth) el.scrollLeft = el.scrollWidth;
      read();
    });
    observer.observe(box.current);
    observer.observe(line.current);
    return () => observer.disconnect();
  }, []);

  const move = (by: 1 | -1) => {
    const el = box.current;
    el?.scrollBy({ left: by * Math.max(80, el.clientWidth - 60), behavior: reduce ? "auto" : "smooth" });
  };
  // The fade is clear under the arrow itself.
  const mask = more.left || more.right
    ? `linear-gradient(to right, ${more.left ? "transparent 18px, black 44px" : "black 0"}, ${more.right ? "black calc(100% - 44px), transparent calc(100% - 18px)" : "black 100%"})`
    : undefined;
  return (
    <div data-pair-pills className="relative max-w-[450px] min-w-0">
      <div ref={box} onScroll={read} style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        className="cm-no-scrollbar overflow-x-auto overscroll-x-contain">
        <div ref={line} className="flex w-max items-center gap-1.5">{children}</div>
      </div>
      {more.left && <Arrow side="left" onClick={() => move(-1)} />}
      {more.right && <Arrow side="right" onClick={() => move(1)} />}
    </div>
  );
}

function Arrow({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button type="button" onClick={onClick} aria-label={side === "left" ? "Προηγούμενες ενδείξεις" : "Επόμενες ενδείξεις"}
      className={cn("absolute inset-y-0 grid w-5 cursor-pointer place-items-center rounded-md text-cm-muted transition-colors hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan",
        side === "left" ? "left-0" : "right-0")}>
      <Icon aria-hidden className="size-4" />
    </button>
  );
}
