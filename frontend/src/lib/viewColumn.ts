/**
 * The centred column of a Library view (the 1,024 px list and its head, 48 px wider for the list's side padding),
 * placed with a rounded left margin. Auto margins centre by half: when the room left over is an odd number of pixels
 * every box of the view stands on half a pixel, and on a 1x display its text can draw soft
 * (.claude/rules/whole-pixels.md; measured on «Διπλότυπα» at 2301 px, 2026-12-30).
 */
export const VIEW_COLUMN = "ml-[max(0px,round(down,calc((100%_-_64rem)/2),1px))] max-w-5xl";
export const VIEW_HEAD_COLUMN = "ml-[max(0px,round(down,calc((100%_-_67rem)/2),1px))] w-full max-w-[67rem]";
