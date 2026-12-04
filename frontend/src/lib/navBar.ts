// The navigation bar: where it stands and what the shell must leave for it. Pure.
import type { Prefs } from "./prefs";

export type NavBarPosition = Prefs["navBarPosition"];

/** The pinned bar's strip on the left or right edge: a 72 px item and 4 px each side. */
export const NAV_BAR_WIDTH = 65;
/** How far over the dock a toast rises to clear the pinned bottom bar (icons only since 2026-12-04: 50 px tall, 5 px under it, 17 px over it). */
export const NAV_BAR_BOTTOM_LIFT = 72;
/** What a scrolling list that runs under the pinned bottom bar pads by (`--cm-dock-clearance`). */
export const NAV_BAR_BOTTOM_CLEARANCE = "4.5rem";

/** Auto-hide, after React Bits' Dock: the bar comes when the pointer rests at its edge and goes a moment after it leaves. */
export const NAV_EDGE_ZONE = 8;
export const NAV_SHOW_DWELL_MS = 120;
export const NAV_HIDE_DELAY_MS = 600;
/** An auto-hiding bar shows once when it appears (at start, or when it is turned on), so the eye sees where it lives, and then hides. */
export const NAV_FIRST_PEEK_MS = 1600;

export type NavBarKind = "none" | "strip-left" | "strip-right" | "island" | "overlay";

export interface NavPlacement {
  kind: NavBarKind;
  /** The bar takes no column on the left, so a page's left panel may take it. */
  floating: boolean;
  /** Room the shell leaves at its right edge for the pinned right strip. */
  right: number;
  /** Extra room under a toast for the pinned bottom bar. */
  lift: number;
}

/** Hidden: nothing is drawn and nothing is kept for it. */
export const NAV_NONE: NavPlacement = { kind: "none", floating: true, right: 0, lift: 0 };

/**
 * Pinned on the left it is a column of the shell; pinned on the right a strip the shell pads for; pinned at the bottom
 * the floating bar over the dock. With auto-hide it takes no room anywhere: an overlay that slides in from its edge.
 */
export function navPlacement(hidden: boolean, position: NavBarPosition, autoHide: boolean): NavPlacement {
  if (hidden) return NAV_NONE;
  if (autoHide) return { kind: "overlay", floating: true, right: 0, lift: 0 };
  if (position === "left") return { kind: "strip-left", floating: false, right: 0, lift: 0 };
  if (position === "right") return { kind: "strip-right", floating: true, right: NAV_BAR_WIDTH, lift: 0 };
  return { kind: "island", floating: true, right: 0, lift: NAV_BAR_BOTTOM_LIFT };
}

export interface Box { left: number; right: number; top: number; bottom: number }

/** Whether a pointer at (x, y) is inside the bar's area and within `zone` px of the edge the bar hides behind. */
export function nearEdge(position: NavBarPosition, box: Box, x: number, y: number, zone = NAV_EDGE_ZONE): boolean {
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
  if (position === "left") return x <= box.left + zone;
  if (position === "right") return x >= box.right - zone;
  return y >= box.bottom - zone;
}
