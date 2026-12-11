import { preferenceStorage } from "./preferenceStorage";
import { useCallback, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";

export interface UseResizableOptions {
  direction: "horizontal" | "vertical";
  initial: number;
  min: number;
  max: number;
  storageKey?: string;
  /** A caller-derived pixel size, with a commit callback for the value it persists. */
  controlled?: { size: number; onCommit(size: number): void };
  /**
   * If true, dragging in the negative direction (left/up) INCREASES the size.
   * Typical for right-docked sidebars (drag handle is on left)
   * or bottom-docked players (drag handle is on top).
   */
  reverse?: boolean;
  /**
   * A press on the handle that ends without moving more than CLICK_SLOP_PX is a click: the size stays as it was and this runs
   * (a side panel folds). With it the double-click reset is given up, as the first click already hides the handle; a
   * right-click on the handle (every handle, clickable or not) and Enter on the focused handle reset the size.
   */
  onClick?: () => void;
  /**
   * A cap below `max` that may change between renders (the room a window leaves; the Library's set column). A drag, the
   * arrows, Home and End stay under it; a stored size above it is kept (it is checked against `max`), so a wider width
   * survives a narrow window, and a press that never moves stores the size as it was.
   */
  limit?: number;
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
  controlled,
  reverse = false,
  onClick,
  limit,
}: UseResizableOptions) {
  const cap = limit === undefined ? max : Math.max(min, Math.min(max, limit));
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
  const visibleSize = controlled && !isDragging ? controlled.size : size;
  const sizeRef = useRef(visibleSize);
  sizeRef.current = visibleSize;
  const commit = useRef(controlled?.onCommit);
  commit.current = controlled?.onCommit;

  const persist = useCallback(
    (newSize: number) => {
      if (commit.current) { commit.current(newSize); return; }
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
      // A plain primary press only: a right-click or a Control-press (the Mac's right-click) resets the size instead
      // (onContextMenu below), so it must start no drag whose release would store the old size over the reset.
      if (e.button !== 0 || e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();

      setSize(sizeRef.current);
      setIsDragging(true);
      const startCoord = direction === "horizontal" ? e.clientX : e.clientY;
      const startSize = Math.min(cap, sizeRef.current);

      const cursor = direction === "horizontal" ? "col-resize" : "row-resize";
      document.body.style.cursor = cursor;
      document.body.style.userSelect = "none";

      let latestSize = sizeRef.current;
      const clickAction = click.current;
      // The farthest the press went from its start: within the slop it resizes nothing, and its release is a click.
      let travel = 0;

      function onPointerMove(ev: PointerEvent) {
        const currentCoord = direction === "horizontal" ? ev.clientX : ev.clientY;
        travel = Math.max(travel, Math.abs(currentCoord - startCoord));
        if (clickAction && pressIsClick(travel)) return;
        const delta = (currentCoord - startCoord) * (reverse ? -1 : 1);
        const clamped = Math.round(Math.max(min, Math.min(cap, startSize + delta)));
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
        if (commit.current && latestSize === startSize) return;
        persist(latestSize);
      }

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
    },
    [direction, min, cap, reverse, persist],
  );

  // Keyboard path for the separator: arrows step (growing the way a drag would), Home/End go to the limits, Enter resets.
  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent) => {
      const grow = direction === "horizontal" ? "ArrowRight" : "ArrowDown";
      const shrink = direction === "horizontal" ? "ArrowLeft" : "ArrowUp";
      let next: number;
      if (e.key === grow || e.key === shrink) next = Math.min(cap, sizeRef.current) + ((e.key === grow) !== reverse ? 16 : -16);
      else if (e.key === "Home") next = min;
      else if (e.key === "End") next = cap;
      else if (e.key === "Enter") next = initial;
      else return;
      e.preventDefault();
      // Enter stores `initial`, as a right-click's reset does; the other keys stay under the cap.
      next = e.key === "Enter" ? Math.max(min, Math.min(max, next)) : Math.max(min, Math.min(cap, next));
      setSize(next);
      persist(next);
    },
    [direction, reverse, min, max, cap, initial, persist],
  );

  // A right-click on the handle puts the size back to its default (what a double-click did before a click came to fold
  // side panels). It never reaches a context menu around the handle.
  const onContextMenu = useCallback(
    (e: ReactMouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      reset();
    },
    [reset],
  );

  return {
    size: visibleSize,
    setSize,
    isDragging,
    reset,
    handleProps: {
      onPointerDown,
      onDoubleClick: clickable ? NO_RESET : reset,
      onContextMenu,
      onKeyDown,
      "aria-valuenow": Math.min(cap, visibleSize),
      "aria-valuemin": min,
      "aria-valuemax": cap,
    },
  };
}
