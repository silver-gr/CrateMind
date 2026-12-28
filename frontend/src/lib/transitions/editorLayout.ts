import { DECK_DEFAULT_HEIGHT } from "../playerLayout";
import { stageHeight } from "./dualWaveform";

/** The header: the title, the unsaved mark, undo and redo, «Επαναφορά σε Αυτόματο», «Αποθήκευση» and the close button. */
export const HEADER_HEIGHT = 56;
/** The body's padding above the overview, below the band and at its sides. */
export const BODY_PAD_TOP = 14;
export const BODY_PAD_BOTTOM = 16;
export const BODY_PAD_X = 20;
/** Both tracks in full: two 36 px trays, 20 px apart. A track's 48 px card stands in the corner the other track's row
 *  leaves free: the outgoing one low at the left, the incoming one high at the right. */
export const OVERVIEW_HEIGHT = 92;
/** The round preview button, on the rail. */
export const PLAY_SIZE = 32;
export const OVERVIEW_GAP = 12;
export const BAND_GAP = 14;
/** The band's top padding under its hairline. */
export const BAND_PAD_TOP = 14;
/** The options column: «Ρυθμίσεις» (20), 10, four 32 px rows 8 px apart, 10, the switches' row (2 + 28). Compact: the
 *  heading goes and the switches stack (2 × 28 + 4), which comes to the same height. */
export const OPTIONS_HEIGHT = 20 + 10 + (4 * 32 + 3 * 8) + 10 + 2 + 28;
/** The hairline, the padding and the options column (taller than the picker). */
export const BAND_HEIGHT = 1 + BAND_PAD_TOP + OPTIONS_HEIGHT;
/** The four selects, «Ταίριασμα tempo» and «Χρονισμός από τη δομή», to the right of the picker (with its 16 px padding and hairline). */
export const OPTIONS_WIDTH = 420;
/** Under this editor width (a container query on the dialog) the options column narrows and the picker drops its sketches. */
export const COMPACT_BELOW = 1100;
export const OPTIONS_WIDTH_COMPACT = 304;
export const EDITOR_MAX_WIDTH = 1920;
/** 16 px less each since the overview grew by 32 (2026-12-28), so the editor is as tall as it was at every window. */
export const LANE_TALL = 274;
export const LANE_MAX = 228;
export const LANE_MIN = 84;
/** The dialog's 1 px border, top and bottom, inside its height. */
export const DIALOG_BORDER = 2;
const EDITOR_GUTTER = 16;
/** Clearance for a two-line toast and its offset from the window's corner. */
export const TOAST_BAND = 104;
export const EDITOR_TOP = "calc(var(--cm-titlebar-height) + 1rem)";

export const editorHeight = (lane: number) =>
  HEADER_HEIGHT + BODY_PAD_TOP + BODY_PAD_BOTTOM + OVERVIEW_HEIGHT + OVERVIEW_GAP + stageHeight(lane) + BAND_GAP + BAND_HEIGHT + DIALOG_BORDER;

/** Use tall lanes when the default dock fits below the editor. Otherwise fit the lanes down to their scroll floor. */
export function editorFit(windowHeight: number, titlebar: number) {
  const room = Math.max(0, windowHeight - titlebar - 2 * EDITOR_GUTTER);
  const lane = windowHeight >= titlebar + EDITOR_GUTTER + editorHeight(LANE_TALL) + DECK_DEFAULT_HEIGHT
    ? LANE_TALL
    : Math.max(LANE_MIN, Math.min(LANE_MAX, Math.floor((room - editorHeight(0)) / 2)));
  return { height: Math.min(editorHeight(lane), room), lane, scroll: room < editorHeight(LANE_MIN) };
}
