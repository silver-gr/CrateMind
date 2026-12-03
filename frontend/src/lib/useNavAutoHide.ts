import { useEffect, useState, type RefObject } from "react";
import { hasOpenSurface } from "./keyboardGuard";
import { NAV_EDGE_ZONE, NAV_FIRST_PEEK_MS, NAV_HIDE_DELAY_MS, NAV_SHOW_DWELL_MS, nearEdge, type NavBarPosition } from "./navBar";

/**
 * Whether the auto-hiding navigation bar is hidden now. It shows when the pointer rests for a moment within a few px of
 * its edge (never during a drag, so a scrollbar or a knob dragged to the edge does not call it, and never under a
 * dialog or menu), stays while the pointer or the keyboard focus (Tab, not a click) is on it, and hides a moment after
 * both left.
 * `zone` is the box the bar lives in (its edges are the trigger edges), `panel` the bar itself. Listeners only: nothing
 * runs per frame, and nothing at all with auto-hide off.
 */
export function useNavAutoHide(enabled: boolean, position: NavBarPosition, zone: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!enabled) { setHidden(false); return; }
    let showTimer = 0;
    let hideTimer = 0;
    let isHidden = false;
    const set = (next: boolean) => { isHidden = next; setHidden(next); };
    // Keyboard focus only: a clicked item keeps the focus in some engines, and that must not hold the bar open.
    const focused = () => Boolean(panel.current?.querySelector(":focus-visible"));
    const keep = () => { window.clearTimeout(hideTimer); hideTimer = 0; };
    const show = () => { keep(); if (isHidden) set(false); };
    const hideLater = (ms = NAV_HIDE_DELAY_MS) => {
      if (isHidden || hideTimer) return;
      hideTimer = window.setTimeout(() => { hideTimer = 0; if (!focused()) set(true); }, ms);
    };
    const cancelShow = () => { window.clearTimeout(showTimer); showTimer = 0; };
    const onMove = (event: PointerEvent) => {
      const bar = panel.current;
      if (!isHidden && bar && event.target instanceof Node && bar.contains(event.target)) { cancelShow(); keep(); return; }
      // Hidden on a side: most moves are nowhere near that edge, so they read no layout.
      if (isHidden && position !== "bottom" && (position === "left" ? event.clientX > NAV_EDGE_ZONE : event.clientX < window.innerWidth - NAV_EDGE_ZONE)) { cancelShow(); return; }
      const box = zone.current?.getBoundingClientRect();
      const near = Boolean(box) && event.buttons === 0 && !hasOpenSurface() && nearEdge(position, box!, event.clientX, event.clientY);
      if (!near) { cancelShow(); hideLater(); return; }
      if (!isHidden) { keep(); return; }
      if (!showTimer) showTimer = window.setTimeout(() => { showTimer = 0; show(); }, NAV_SHOW_DWELL_MS);
    };
    // The pointer left the window (an edge bar is where it usually leaves from): no more moves will come.
    const onLeave = () => { cancelShow(); hideLater(); };
    const onFocusIn = (event: FocusEvent) => { if (event.target instanceof Element && panel.current?.contains(event.target) && event.target.matches(":focus-visible")) show(); };
    const onFocusOut = () => hideLater();
    set(false);
    hideLater(NAV_FIRST_PEEK_MS);
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      cancelShow();
      keep();
    };
  }, [enabled, position, zone, panel]);
  return enabled && hidden;
}
