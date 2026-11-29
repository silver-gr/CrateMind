import { preferenceStorage } from "./preferenceStorage";
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

export interface UseResizableOptions {
  direction: "horizontal" | "vertical";
  initial: number;
  min: number;
  max: number;
  storageKey?: string;
  /**
   * If true, dragging in the negative direction (left/up) INCREASES the size.
   * Typical for right-docked sidebars (drag handle is on left)
   * or bottom-docked players (drag handle is on top).
   */
  reverse?: boolean;
  /**
   * A press on the handle that ends without moving more than CLICK_SLOP_PX is a click: the size stays as it was and this runs
   * (a side panel folds). With it the double-click reset is given up, as the first click already hides the handle; Enter on
   * the focused handle still resets the size.
   */
  onClick?: () => void;
}

/** A clickable handle's double-click: nothing (the first click already folded the panel). */
const NO_RESET = () => {};

/** How far a press may travel and still be a click. */
export const CLICK_SLOP_PX = 4;

/** Whether a press that travelled `travel` px (its farthest point from the start, either way) was a click, not a drag. */
export function pressIsClick(travel: number): boolean {
  return Math.abs(travel) <= CLICK_SLOP_PX;
}

export function useResizable({
  direction,
  initial,
  min,
  max,
  storageKey,
  reverse = false,
  onClick,
}: UseResizableOptions) {
  const click = useRef(onClick);
  click.current = onClick;
  const clickable = Boolean(onClick);
  const [size, setSize] = useState<number>(() => {
    if (typeof window === "undefined" || !storageKey) return initial;
    try {
      const stored = preferenceStorage.getItem(storageKey);
      if (stored !== null) {
        const parsed = Number(stored);
        if (!Number.isNaN(parsed) && parsed >= min && parsed <= max) {
          return parsed;
        }
      }
    } catch {
      /* ignore storage error */
    }
    return initial;
  });

  const [isDragging, setIsDragging] = useState(false);
  const sizeRef = useRef(size);
  sizeRef.current = size;

  const persist = useCallback(
    (newSize: number) => {
      if (!storageKey || typeof window === "undefined") return;
      try {
        preferenceStorage.setItem(storageKey, String(newSize));
      } catch {
        /* ignore */
      }
    },
    [storageKey],
  );

  const reset = useCallback(() => {
    setSize(initial);
    persist(initial);
  }, [initial, persist]);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent) => {
      // Primary button only
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      setIsDragging(true);
      const startCoord = direction === "horizontal" ? e.clientX : e.clientY;
      const startSize = sizeRef.current;

      const cursor = direction === "horizontal" ? "col-resize" : "row-resize";
      document.body.style.cursor = cursor;
      document.body.style.userSelect = "none";

      let latestSize = startSize;
      // A Control-press is the Mac's right-click: it can still drag, but its release never hides the panel.
      const clickAction = e.ctrlKey ? null : click.current;
      // The farthest the press went from its start: within the slop it resizes nothing, and its release is a click.
      let travel = 0;

      function onPointerMove(ev: PointerEvent) {
        const currentCoord = direction === "horizontal" ? ev.clientX : ev.clientY;
        travel = Math.max(travel, Math.abs(currentCoord - startCoord));
        if (clickAction && pressIsClick(travel)) return;
        const delta = (currentCoord - startCoord) * (reverse ? -1 : 1);
        const clamped = Math.round(Math.max(min, Math.min(max, startSize + delta)));
        latestSize = clamped;
        setSize(clamped);
      }

      function onPointerUp() {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        setIsDragging(false);
        if (clickAction && pressIsClick(travel)) { clickAction(); return; }
        persist(latestSize);
      }

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
    },
    [direction, min, max, reverse, persist],
  );

  // Keyboard path for the separator: arrows step (growing the way a drag would), Home/End go to the limits, Enter resets.
  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent) => {
      const grow = direction === "horizontal" ? "ArrowRight" : "ArrowDown";
      const shrink = direction === "horizontal" ? "ArrowLeft" : "ArrowUp";
      let next: number;
      if (e.key === grow || e.key === shrink) next = sizeRef.current + ((e.key === grow) !== reverse ? 16 : -16);
      else if (e.key === "Home") next = min;
      else if (e.key === "End") next = max;
      else if (e.key === "Enter") next = initial;
      else return;
      e.preventDefault();
      next = Math.max(min, Math.min(max, next));
      setSize(next);
      persist(next);
    },
    [direction, reverse, min, max, initial, persist],
  );

  // Sync back to storage whenever size changes externally if needed
  useEffect(() => {
    sizeRef.current = size;
  }, [size]);

  return {
    size,
    setSize,
    isDragging,
    reset,
    handleProps: {
      onPointerDown,
      onDoubleClick: clickable ? NO_RESET : reset,
      onKeyDown,
      "aria-valuenow": size,
      "aria-valuemin": min,
      "aria-valuemax": max,
    },
  };
}
