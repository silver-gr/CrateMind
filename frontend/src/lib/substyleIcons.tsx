import { forwardRef, type ReactNode } from "react";
import type { AppIcon, AppIconProps } from "./icons";

/**
 * One glyph per sub-genre of the taste profile (SUBSTYLES in components/ProfileEditor.tsx), drawn here in the pack's
 * line style (24 px box, stroke 1.5, round ends; solid parts where the idea is a solid: the full sun, the dark half,
 * the slit pupil). Claude drew them on 2026-12-04, when the owner gave it a free hand ("leave your mark"). The three
 * Full-On marks and Twilight are one family (sun, sunrise, moon, half and half); the rest stand alone. They take an
 * icon's props. Each is drawn in its sub-genre's colour (SUBSTYLE_HUE; the owner asked for one on 2026-12-04) unless
 * given a `color`: `color="inherit"` is the text colour. Exported through lib/icons.ts as SUBSTYLE_ICON.
 */
/**
 * Each sub-genre's hue on the OKLCH wheel, chosen for what the style is (and so its glyph): saffron for Goa, violet
 * for Psytrance (the scene's colour, and the app's), deep blue for Prog-psy, sun yellow for Full-On with a sunrise
 * orange and a night indigo beside it, dusk pink for Twilight, crimson for Darkpsy, green for Forest, electric cyan
 * for Hi-Tech, acid lime for Psycore, a quiet teal for Zenonesque. No two are nearer than 20 degrees. The lightness
 * and chroma are the theme's (`--cm-substyle-ink` in index.css: a darker set on light), so the twelve read as one set.
 */
export const SUBSTYLE_HUE: Record<string, number> = {
  "goa": 72, "psytrance": 300, "prog-psy": 245, "full-on": 95, "morning-full-on": 50, "night-full-on": 275,
  "twilight": 335, "darkpsy": 25, "forest": 150, "hi-tech": 205, "psycore": 125, "zenonesque": 178,
};

/** A sub-genre's colour in the current theme, or nothing for a value outside the list. */
export const substyleColor = (key: string): string | undefined =>
  key in SUBSTYLE_HUE ? `oklch(var(--cm-substyle-ink) ${SUBSTYLE_HUE[key]})` : undefined;

function glyph(key: string, body: ReactNode): AppIcon {
  // The colour goes in `style`: a presentation attribute cannot hold a var().
  const Icon = forwardRef<SVGSVGElement, AppIconProps>(({ size = 24, color, stroke: _stroke, strokeWidth = 1.5, title: _title, style, ...props }, ref) => (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" data-substyle-icon={key} style={{ color: color ?? substyleColor(key), ...style }} {...props}>
      {body}
    </svg>
  ));
  Icon.displayName = `Substyle(${key})`;
  return Icon as AppIcon;
}

export const SUBSTYLE_ICON: Record<string, AppIcon> = {
  // a lotus on the water: the root, and its eastern scales
  "goa": glyph("goa", <><path d="M12 4.2c-2.6 3 -2.6 9 0 12.3c2.6 -3.3 2.6 -9.3 0 -12.3z" /><path d="M9.6 14.9c-2.9 -.6 -5.2 -3 -5.9 -6.5c1.9 .1 3.6 .8 4.8 1.9" /><path d="M14.4 14.9c2.9 -.6 5.2 -3 5.9 -6.5c-1.9 .1 -3.6 .8 -4.8 1.9" /><path d="M6.5 19.6h11" /></>),
  // the spiral, the scene's own sign
  "psytrance": glyph("psytrance", <><path d="M13.5 12a1.5 1.5 0 0 0 -3 0a3 3 0 0 0 6 0a4.5 4.5 0 0 0 -9 0a6 6 0 0 0 12 0a7.5 7.5 0 0 0 -13.6 -4.4" /></>),
  // a wave that builds, slowly
  "prog-psy": glyph("prog-psy", <><path d="M3 12L3.2 11.9L3.5 11.7L3.8 11.6L4 11.4L4.2 11.3L4.5 11.2L4.8 11.2L5 11.2L5.2 11.3L5.5 11.5L5.8 11.7L6 12L6.2 12.3L6.5 12.7L6.8 13L7 13.3L7.2 13.5L7.5 13.6L7.8 13.6L8 13.5L8.2 13.3L8.5 13L8.8 12.5L9 12L9.2 11.4L9.5 10.9L9.8 10.3L10 9.9L10.2 9.6L10.5 9.4L10.8 9.4L11 9.6L11.2 10L11.5 10.5L11.8 11.2L12 12L12.2 12.8L12.5 13.7L12.8 14.4L13 15.1L13.2 15.5L13.5 15.7L13.8 15.7L14 15.4L14.2 14.8L14.5 14.1L14.8 13.1L15 12L15.2 10.9L15.5 9.8L15.8 8.8L16 7.9L16.2 7.4L16.5 7.1L16.8 7.2L17 7.6L17.2 8.3L17.5 9.3L17.8 10.6L18 12L18.2 13.4L18.5 14.9L18.8 16.1L19 17.1L19.2 17.8L19.5 18.1L19.8 18L20 17.5L20.2 16.6L20.5 15.3L20.8 13.7L21 12" /></>),
  // the sun at its peak: a full disc
  "full-on": glyph("full-on", <><circle cx="12" cy="12" r="3.6" fill="currentColor" stroke="none" /><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M6.1 6.1l1.3 1.3M16.6 16.6l1.3 1.3M17.9 6.1l-1.3 1.3M7.4 16.6l-1.3 1.3" /></>),
  // sunrise
  "morning-full-on": glyph("morning-full-on", <><path d="M3 17h18M7 17a5 5 0 0 1 10 0M12 6.5v2.3M5.1 10.1l1.6 1.6M18.9 10.1l-1.6 1.6M8.5 20.5h7" /></>),
  // a moon with a bolt
  "night-full-on": glyph("night-full-on", <><path d="M10.6 3.6a8.6 8.6 0 1 0 9.6 11.9a6.9 6.9 0 0 1 -9.6 -11.9z" /><path d="M18.3 3.2l-2.6 3.7h3.1l-2.6 3.7" /></>),
  // half sun, half dark
  "twilight": glyph("twilight", <><path d="M12 6.4a5.6 5.6 0 0 0 0 11.2" /><path d="M12 6.4a5.6 5.6 0 0 1 0 11.2z" fill="currentColor" /><path d="M2.6 12h1.8M5.3 5.3l1.3 1.3M5.3 18.7l1.3 -1.3M12 2.6v1.6M12 19.8v1.6" /></>),
  // an eye in the dark, slit pupil
  "darkpsy": glyph("darkpsy", <><path d="M2.8 12c2.4 -4 5.4 -6 9.2 -6s6.8 2 9.2 6c-2.4 4 -5.4 6 -9.2 6s-6.8 -2 -9.2 -6z" /><path d="M12 7.9c1.5 1.9 1.5 6.3 0 8.2c-1.5 -1.9 -1.5 -6.3 0 -8.2z" fill="currentColor" stroke="none" /></>),
  // a mushroom
  "forest": glyph("forest", <><path d="M4.2 12.2c0 -4.6 3.5 -8.2 7.8 -8.2s7.8 3.6 7.8 8.2z" /><path d="M10 12.2c0 2.2 -.4 4 -.9 5.6c-.3 1.2 .5 2.2 1.6 2.2h2.6c1.1 0 1.9 -1 1.6 -2.2c-.5 -1.6 -.9 -3.4 -.9 -5.6" /><g fill="currentColor" stroke="none"><circle cx="9.3" cy="8.6" r="1.1" /><circle cx="14.4" cy="7.4" r=".9" /><circle cx="15.6" cy="10.2" r=".6" /></g></>),
  // circuit traces: fast, exact
  "hi-tech": glyph("hi-tech", <><path d="M3 6h6.5l3 3h3.9M3 12h5.4M3 18h6.5l3 -3h3.9" /><path d="M19.4 9a1.5 1.5 0 1 1 -3 0a1.5 1.5 0 0 1 3 0zM11.4 12a1.5 1.5 0 1 1 -3 0a1.5 1.5 0 0 1 3 0zM19.4 15a1.5 1.5 0 1 1 -3 0a1.5 1.5 0 0 1 3 0z" /></>),
  // a blast
  "psycore": glyph("psycore", <><path d="M10.9 3.5L13.1 8.8L16.3 7.6L14.9 10.9L20.2 12.8L15 13.8L15.1 16.8L12.4 15.2L9.3 20.1L9.7 14.3L5.8 14.2L8.6 11.7L5.3 7.9L10.3 9.4z" strokeLinejoin="miter" strokeMiterlimit={6} strokeWidth={1.3} /><circle cx="12" cy="12.1" r="1.1" fill="currentColor" stroke="none" /></>),
  // a brush ring and one dot: minimal, with a groove
  "zenonesque": glyph("zenonesque", <><path d="M19.6 8L19 7L18.3 6.2L17.6 5.4L16.7 4.8L15.7 4.2L14.7 3.8L13.7 3.6L12.6 3.4L11.5 3.4L10.4 3.5L9.4 3.8L8.4 4.2L7.4 4.7L6.5 5.4L5.7 6.1L5 7L4.5 7.9L4 8.8L3.7 9.9L3.5 10.9L3.4 12L3.5 13.1L3.7 14.2L4 15.2L4.5 16.2L5.1 17.1L5.8 17.9L6.6 18.7L7.5 19.3L8.4 19.8L9.4 20.2L10.5 20.5L11.6 20.6L12.7 20.6L13.8 20.4L14.8 20.1L15.8 19.7L16.8 19.2L17.6 18.5L18.4 17.8L17.8 17.2L17.1 17.9L16.3 18.5L15.4 18.9L14.5 19.3L13.6 19.5L12.6 19.6L11.6 19.6L10.7 19.5L9.8 19.2L8.9 18.8L8.1 18.4L7.3 17.8L6.7 17.1L6.1 16.4L5.6 15.6L5.2 14.7L5 13.8L4.8 12.9L4.8 12L4.9 11.1L5.1 10.2L5.4 9.4L5.8 8.6L6.3 7.9L6.9 7.2L7.6 6.7L8.3 6.2L9.1 5.8L9.9 5.5L10.8 5.4L11.6 5.3L12.5 5.4L13.3 5.5L14.1 5.8L14.8 6.1L15.5 6.6L16.1 7.1L16.7 7.7L17.1 8.4L17.5 9.1z" fill="currentColor" stroke="none" /><circle cx="12.2" cy="12.3" r="1.5" fill="currentColor" stroke="none" /></>),
};
