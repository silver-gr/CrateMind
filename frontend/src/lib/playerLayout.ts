/** Shared by the resizable app dock and standalone/reference decks. */
export const PLAYER_MIN_HEIGHT = 136;
export const PLAYER_MAX_HEIGHT = 170;
export const PLAYER_DEFAULT_HEIGHT = 170;

/**
 * Two-deck dock bounds. Each deck is a stack over its pads (time row 40, FX line 48, pad box 141, 8 px between) beside its
 * cover and pitch fader, so the default is the height at which the pads are full size: 245 px of stack plus the deck's 16 px
 * of padding and its 1 px top border (1 + 16 + 40 + 8 + 48 + 8 + 141 = 262). Shorter, the pads give up height; taller, the
 * faders get longer and the stack stays centred.
 */
export const DECK_MIN_HEIGHT = 240;
export const DECK_MAX_HEIGHT = 340;
export const DECK_DEFAULT_HEIGHT = 262;
export const DECK_DISPLAY_MIN_HEIGHT = 192;
export const DECK_DISPLAY_DEFAULT_HEIGHT = 214;
export const DECK_DISPLAY_HEIGHT_KEY = "cm:deck-height-display";
/** «Γρήγορη βαθμολογία στα decks»: its 28 px row and the 8 px above it. The dock is this much taller while the switch is on, so the pads keep their size. */
export const DECK_RATING_HEIGHT = 36;

/** The two-deck dock's height: the chosen (stored) height, plus the rating row while its switch is on. */
export const deckDockHeight = (chosen: number, rating: boolean) => chosen + (rating ? DECK_RATING_HEIGHT : 0);

/** Old saved sizes and direct callers must respect the same dock bounds (two decks: up to the tallest dock with the rating row). */
export function playerDockHeight(height: number, twoDeck = false, display = false): number {
  const [min, max, fallback] = twoDeck
    ? [display ? DECK_DISPLAY_MIN_HEIGHT : DECK_MIN_HEIGHT, DECK_MAX_HEIGHT + DECK_RATING_HEIGHT,
      display ? DECK_DISPLAY_DEFAULT_HEIGHT : DECK_DEFAULT_HEIGHT]
    : [PLAYER_MIN_HEIGHT, PLAYER_MAX_HEIGHT, PLAYER_DEFAULT_HEIGHT];
  return Number.isFinite(height) ? Math.max(min, Math.min(max, height)) : fallback;
}

export const DECK_HEIGHT_KEY = "cm:deck-height";
const DECK_HEIGHT_MOVED_KEY = "cm:deck-height-208";
/** The two-deck default while the overview still lived in the dock. */
const OLD_DECK_DEFAULT_HEIGHT = 240;
/** The default of the wide dock (2026-11-27 to 2026-12-05), whose info column stood beside the pads. */
const WIDE_DECK_DEFAULT_HEIGHT = 208;
const DECK_HEIGHT_STACKED_KEY = "cm:deck-height-262";

/**
 * Once each. (1) A stored two-deck height of exactly 240, the default while the overview lived in the dock, was never a choice,
 * so it became 208. (2) The stacked dock (2026-12-05): a stored height under its default was chosen for the wide dock, where it
 * was at or above that dock's default, and would now squeeze the pads, so it becomes the new default (a stored 200 to 239 is
 * outside the new bounds and falls back to it anyway). A taller stored height is kept, and a height set after this ran stays.
 */
export function moveOldDeckHeight(storage: { getItem(key: string): string | null; setItem(key: string, value: string): void }): void {
  if (storage.getItem(DECK_HEIGHT_MOVED_KEY) === null) {
    storage.setItem(DECK_HEIGHT_MOVED_KEY, "1");
    if (storage.getItem(DECK_HEIGHT_KEY) === String(OLD_DECK_DEFAULT_HEIGHT)) storage.setItem(DECK_HEIGHT_KEY, String(WIDE_DECK_DEFAULT_HEIGHT));
  }
  if (storage.getItem(DECK_HEIGHT_STACKED_KEY) !== null) return;
  storage.setItem(DECK_HEIGHT_STACKED_KEY, "1");
  const stored = storage.getItem(DECK_HEIGHT_KEY);
  if (stored !== null && Number(stored) < DECK_DEFAULT_HEIGHT) storage.setItem(DECK_HEIGHT_KEY, String(DECK_DEFAULT_HEIGHT));
}

/**
 * The narrowest dock that shows both decks whole (measured on the real two-deck dock, 2026-12-05): each deck is its 380 px
 * stack (the pads at full size under the time row and the FX line), the 150 px cover and the 48 px pitch fader, 12 px apart,
 * inside 45 px of frame: 647 px, twice, plus the 250 px mixer. Narrower, the cover gives way first (150 to 64 px, gone under a
 * 1,372 px dock); the pads keep their full 380 px down to a 1,220 px dock and only then shrink.
 */
export const DOCK_COLUMN_MIN_WIDTH = 1544;
/** The same dock with 256 px displays in place of its 150 px covers. */
export const DOCK_DISPLAY_COLUMN_MIN_WIDTH = 1756;

/** Which side columns (the nav strip or a page's left panel, and a page's right panel) run beside the dock to the window's bottom. */
export type DockSides = "both" | "left" | "right" | "none";

/**
 * Where the two-deck dock sits, from the page column's width and the two side columns' widths (0 when empty). The dock takes
 * the width it needs (the owner, 2026-12-05: the pads stay full size): a side column runs beside it to the window's bottom
 * only while the dock keeps its minimum width without that column's width; otherwise the column ends above the dock, which
 * spans under it. Both run down when the page column alone is that wide; else one of them, the right panel first (it holds the
 * longer content: the track editor), when the dock under the other one is that wide; else the dock spans the window. A
 * page's left panel follows the same rule as any side column (until 2026-12-05 it always ran to the bottom). One deck is not
 * laid out by this rule: its dock spans the window, beside a page's left panel (`leftPanel`), as before.
 */
export function dockSides(columnWidth: number, leftWidth: number, rightWidth: number, twoDeck: boolean, leftPanel = false, minWidth = DOCK_COLUMN_MIN_WIDTH): DockSides {
  if (!twoDeck) return leftPanel ? "left" : "none";
  if (columnWidth <= 0) return "none";
  if (columnWidth >= minWidth) return "both";
  if (rightWidth > 0 && columnWidth + leftWidth >= minWidth) return "right";
  if (leftWidth > 0 && columnWidth + rightWidth >= minWidth) return "left";
  return "none";
}

/**
 * The narrowest page column beside which the right rail also takes the top row (measured 2026-11-27): the two-deck lanes span only
 * the page column then, and each half of the facts row needs about 284 px for its numbers (bars, tempo, key, time left), so under
 * 720 px they run into the centre cell. Narrower, the rail starts under the top deck panel and the lanes span over it.
 */
export const RAIL_TOP_MIN_COLUMN = 720;
