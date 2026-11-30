/** The app's one show rule: the layout snaps, the content fades in. `starting:` is @starting-style, which
 *  fires on mount and when the element (or an ancestor) leaves `display: none`; hiding stays instant, so
 *  nothing ever waits. Opacity only: never put it on a column whose size other things follow, and mind that
 *  WebKit drops a backdrop blur inside an element while its opacity is below 1. */
export const FADE_IN = "motion-safe:transition-opacity motion-safe:duration-(--cm-dur-fast) ease-out motion-safe:starting:opacity-0";
