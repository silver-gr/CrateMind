// The transition editor's fixed size (the owner, 2026-12-10: "significantly short, e.g. 550px"). Pure: the dialog does
// not load under bun, so its numbers live here, and every height is a constant, never the window's.
import { STAGE_HEIGHT } from "./dualWaveform";

/** The header: the title, «Επαναφορά σε Αυτόματο», «Αποθήκευση» and the close button. */
export const HEADER_HEIGHT = 48;
/** The body's padding above and below the two columns. */
export const BODY_PAD_Y = 12;
/** Both tracks in full, with each track's tag drawn over its end. */
export const OVERVIEW_HEIGHT = 48;
/** The round preview button. */
export const PLAY_SIZE = 36;
/** Space between the overview and the stage. The preview button's old 36 px row went to the lanes (the owner,
 *  2026-12-12: "Lanes grow"), less this gap. */
export const OVERVIEW_GAP = 8;
/** The left column: presets, the four selects, «Ταίριασμα tempo» and «Χρονισμός από τη δομή». */
export const LEFT_COLUMN_WIDTH = 304;
/** The dialog's 1 px border, top and bottom, inside its height. */
export const DIALOG_BORDER = 2;
export const EDITOR_HEIGHT = HEADER_HEIGHT + 2 * BODY_PAD_Y + OVERVIEW_HEIGHT + OVERVIEW_GAP + STAGE_HEIGHT + DIALOG_BORDER;
/** Room kept free under the editor for the toasts in the window's corner: a two-line toast (about 80 px) and its 16 px offset. */
export const TOAST_BAND = 104;

/** The editor's height: its own, or less in a window too short for it (the body then scrolls). */
export const EDITOR_HEIGHT_CSS = `min(${EDITOR_HEIGHT}px, calc(100dvh - var(--cm-titlebar-height) - 2rem))`;
/** Its top: centred under the title bar when there is room, raised so `TOAST_BAND` stays free under it, never above the
 *  title bar + 16 px. */
export const EDITOR_TOP = `max(calc(var(--cm-titlebar-height) + 1rem), min(calc((100dvh + var(--cm-titlebar-height) - ${EDITOR_HEIGHT}px) / 2), calc(100dvh - ${EDITOR_HEIGHT + TOAST_BAND}px)))`;
