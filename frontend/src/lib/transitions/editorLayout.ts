import { DECK_DEFAULT_HEIGHT } from "../playerLayout";
import { stageHeight } from "./dualWaveform";

/** The header: the title, «Επαναφορά σε Αυτόματο», «Αποθήκευση» and the close button. */
export const HEADER_HEIGHT = 48;
/** The body's padding above the overview and below the controls. */
export const BODY_PAD_Y = 12;
/** Both tracks in full, with each track's tag drawn over its end. */
export const OVERVIEW_HEIGHT = 48;
/** The round preview button. */
export const PLAY_SIZE = 40;
export const OVERVIEW_GAP = 8;
export const BAND_GAP = 12;
export const BAND_HEIGHT = 212;
/** The four selects, «Ταίριασμα tempo» and «Χρονισμός από τη δομή», to the right of the presets. */
export const OPTIONS_WIDTH = 304;
export const EDITOR_MAX_WIDTH = 1920;
export const LANE_TALL = 290;
export const LANE_MAX = 244;
export const LANE_MIN = 150;
/** The dialog's 1 px border, top and bottom, inside its height. */
export const DIALOG_BORDER = 2;
const EDITOR_GUTTER = 16;
/** Clearance for a two-line toast and its offset from the window's corner. */
export const TOAST_BAND = 104;
export const EDITOR_TOP = "calc(var(--cm-titlebar-height) + 1rem)";

export const editorHeight = (lane: number) =>
  HEADER_HEIGHT + 2 * BODY_PAD_Y + OVERVIEW_HEIGHT + OVERVIEW_GAP + stageHeight(lane) + BAND_GAP + BAND_HEIGHT + DIALOG_BORDER;

/** Use tall lanes when the default dock fits below the editor. Otherwise fit the lanes down to their scroll floor. */
export function editorFit(windowHeight: number, titlebar: number) {
  const room = Math.max(0, windowHeight - titlebar - 2 * EDITOR_GUTTER);
  const lane = windowHeight >= titlebar + EDITOR_GUTTER + editorHeight(LANE_TALL) + DECK_DEFAULT_HEIGHT
    ? LANE_TALL
    : Math.max(LANE_MIN, Math.min(LANE_MAX, Math.floor((room - editorHeight(0)) / 2)));
  return { height: Math.min(editorHeight(lane), room), lane, scroll: room < editorHeight(LANE_MIN) };
}
