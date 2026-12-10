/**
 * Where a tip of «Τι νέο στην 1.0» may stand: the control it talks about, if the user can see it, and the bubble's box
 * beside it. Used only by components/TourCoach.tsx; placeBubble is pure (tests/tour.test.ts).
 */

export interface Box { left: number; top: number; width: number; height: number }

/** The element's visible part, or null: one walk up to <body> for `inert`, opacity 0 and clipping ancestors. */
export function visiblePart(el: HTMLElement): Box | null {
  if (!el.isConnected || el.getClientRects().length === 0) return null;
  const own = getComputedStyle(el);
  if (own.visibility === "hidden") return null;
  const rect = el.getBoundingClientRect();
  let left = rect.left, top = rect.top, right = rect.right, bottom = rect.bottom;
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
    if (node.hasAttribute("inert")) return null;
    const style = node === el ? own : getComputedStyle(node);
    if (style.opacity === "0") return null;
    if (node !== el && (style.overflowX !== "visible" || style.overflowY !== "visible")) {
      const clip = node.getBoundingClientRect();
      left = Math.max(left, clip.left); top = Math.max(top, clip.top);
      right = Math.min(right, clip.right); bottom = Math.min(bottom, clip.bottom);
    }
  }
  left = Math.max(left, 0); top = Math.max(top, 0);
  right = Math.min(right, window.innerWidth); bottom = Math.min(bottom, window.innerHeight);
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null;
}

/**
 * The first element matching `selector` that the user can see: connected, at least one client rect, computed visibility
 * not "hidden", and, in one walk from the element up to <body>: no `inert` attribute, no computed opacity of "0" (the
 * element itself included), and the element's rect cut down to every ancestor whose overflow is not "visible". What is
 * left, cut to the viewport too, must have a positive width and height.
 */
export function findAnchor(selector: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  let found: NodeListOf<HTMLElement>;
  try { found = document.querySelectorAll<HTMLElement>(selector); } catch { return null; }
  for (const el of found) if (visiblePart(el)) return el;
  return null;
}

const GAP = 10;
const MARGIN = 12;

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

const clamp = (value: number, size: number, room: number): number => Math.min(Math.max(value, MARGIN), room - size - MARGIN);

/**
 * Where the bubble goes beside its anchor: below, else above, else right, else left (the first that fits with a 10 px gap
 * and a 12 px margin inside the viewport). On the other axis it is centred on the anchor and clamped to the margins. A side
 * fits only when the bubble's box does not intersect `keepOut` (the dock). Null when no side fits (dock it). Pure.
 */
export function placeBubble(
  anchor: Box, bubble: { width: number; height: number }, viewport: { width: number; height: number }, keepOut: Box | null,
): { left: number; top: number; side: "bottom" | "top" | "right" | "left" } | null {
  const { width, height } = bubble;
  const across = clamp(anchor.left + anchor.width / 2 - width / 2, width, viewport.width);
  const along = clamp(anchor.top + anchor.height / 2 - height / 2, height, viewport.height);
  const sides = [
    { side: "bottom", left: across, top: anchor.top + anchor.height + GAP },
    { side: "top", left: across, top: anchor.top - GAP - height },
    { side: "right", left: anchor.left + anchor.width + GAP, top: along },
    { side: "left", left: anchor.left - GAP - width, top: along },
  ] as const;
  for (const place of sides) {
    const box = { left: place.left, top: place.top, width, height };
    const inside = box.left >= MARGIN && box.top >= MARGIN
      && box.left + width <= viewport.width - MARGIN && box.top + height <= viewport.height - MARGIN;
    if (inside && !(keepOut && overlaps(box, keepOut))) return { left: place.left, top: place.top, side: place.side };
  }
  return null;
}
