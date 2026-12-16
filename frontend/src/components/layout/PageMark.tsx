import { lazy, Suspense, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { useColorPalette } from "../../lib/colorPalette";
import { usePref } from "../../lib/prefs";
import { type Theme, useTheme } from "../../lib/theme";

// The neon mark is WebGL2 and its own chunk: the plain mark shows until it is in, and where it cannot run.
const NeonLogo = lazy(() => import("../ui/NeonLogo"));

/** The pages that carry the mark (the owner, 2026-12-03): the four the app is worked in. */
export const PAGE_MARK_ROUTES = ["/library", "/sets", "/tag"] as const;

export const hasPageMark = (pathname: string): boolean =>
  PAGE_MARK_ROUTES.some(route => pathname === route || pathname.startsWith(`${route}/`));

/* The logo's share of its box: the rest is room for the lit tube's halo. */
const MARK_SCALE = 0.86;
/* How far round the pointer the tube lights, in the component's own unit: about a third of the mark, so the light
   travels over it with the pointer (the component's 1.5 lit the whole mark at once). */
const MARK_GLOW = 0.55;
/* A crisp tube: at the component's 0.25 the symbol's bars and nodes ran together. */
const MARK_SOFTNESS = 0.05;
/* The mark's own hover (the owner, 2026-12-09: "every 20 seconds simulate the hover effect moving around the logo
   triggering the effect over 7s fading off by moving away from the logo"): a tour every 20 s, 7 s long. */
export const MARK_TOUR_EVERY_S = 20;
export const MARK_TOUR_S = 7;

/**
 * The neon look per theme: the resting ink and its strength (the plain mark's 7% and 5%), how strong the lit part is, and
 * the tube's colours from the hottest, at the pointer, to the coolest: the brand's cyan through blue to violet. On light
 * there is no white core, which would vanish into the page.
 */
const NEON: Record<Theme, { ink: string; rest: number; lit: number; colors: string[] }> = {
  dark: { ink: "#ffffff", rest: 0.07, lit: 0.62, colors: ["#f0fdff", "#a5f3fc", "#67e8f9", "#22d3ee", "#60a5fa", "#8b5cf6", "#5b21b6", "#2e1065"] },
  light: { ink: "#14161a", rest: 0.05, lit: 0.55, colors: ["#0891b2", "#0ea5e9", "#2563eb", "#4f46e5", "#7c3aed", "#6d28d9", "#4c1d95", "#2e1065"] },
};

/**
 * The brand symbol as a faint mark behind the page (the owner's pick of 2026-12-04 from rendered placements: the symbol
 * alone, bottom right, slightly cut by the page's edge, plain ink at 7%). It shares the page's grid cell in AppShell and
 * stands before <main> in the document, unpositioned, so the page's own ground and everything on it paint over it; it
 * takes no pointer and no room.
 *
 * Since later that day (the owner: "do something sexier … some react bits show-y stuff") it is a neon tube
 * (components/ui/NeonLogo.tsx, React Bits): the same faint ink at rest, lit in the brand's colours around the pointer
 * while it is over the mark's box, with one flare across it when the mark first appears, and every 20 seconds its own
 * pointer circles it for 7 seconds and moves away (2026-12-09). It draws a frame only while something moves. The plain
 * mark, drawn from `/logo-mark.svg` as a mask (index.css `.cm-page-mark`), shows whenever the tube is unlit (2026-12-17: a
 * resting WebGL canvas costs the compositor at every page update), until the chunk loads and where WebGL2 is missing.
 *
 * `decksTop` («Decks στην κορυφή»): the page's grid cell is the fourth row then, under the decks (AppShell).
 */
export function PageMark({ decksTop = false }: { decksTop?: boolean }) {
  const { pathname } = useLocation();
  const [theme] = useTheme();
  const palette = useColorPalette();
  const [reduceMotion] = usePref("reduceMotion");
  // The WebGL texture is built from literal CSS colours. Resolve the same stops as the wordmark.
  const colors = useMemo(() => {
    if (palette === "quiet" || typeof document === "undefined") return NEON[theme].colors;
    const style = getComputedStyle(document.documentElement);
    const action = style.getPropertyValue("--cm-cyan").trim();
    const secondary = style.getPropertyValue("--cm-violet").trim();
    const tail = style.getPropertyValue(theme === "dark" ? "--cm-bg-2" : "--cm-text").trim();
    return theme === "dark" ? [NEON.dark.ink, action, secondary, tail] : [action, secondary, tail];
  }, [theme, palette]);
  const [plain, setPlain] = useState(false);
  if (!hasPageMark(pathname)) return null;
  const neon = NEON[theme] ?? NEON.dark;
  const still = (
    <div className="flex size-full items-center justify-center">
      <span className="cm-page-mark block size-[86%] bg-cm-contrast opacity-[0.07] light:opacity-[0.05]" />
    </div>
  );
  return (
    <div aria-hidden="true" data-page-mark className={decksTop
      ? "pointer-events-none flex min-h-0 min-w-0 items-end justify-end overflow-hidden [grid-area:4/2]"
      : "pointer-events-none flex min-h-0 min-w-0 items-end justify-end overflow-hidden [grid-area:2/2]"}>
      <div className="-mr-[94px] -mb-[104px] aspect-square h-[min(488px,93%)] shrink-0">
        {plain ? still : (
          <Suspense fallback={still}>
            <NeonLogo src="/logo-mark.svg" scale={MARK_SCALE} baseColor={neon.ink} colors={colors} opacity={neon.lit} restOpacity={neon.rest / neon.lit}
              radius={MARK_GLOW} softness={MARK_SOFTNESS} idle="none" igniteOnClick={false} igniteOnShow intro={false} plain={still} still={reduceMotion} tourEvery={MARK_TOUR_EVERY_S} tourSeconds={MARK_TOUR_S}
              onUnsupported={() => setPlain(true)} />
          </Suspense>
        )}
      </div>
    </div>
  );
}
