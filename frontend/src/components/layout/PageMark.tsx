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

/* The picture's share of its box: the rest is room for the lit tube's halo. */
const MARK_SCALE = 0.86;
/* How far round the pointer the tube lights, in the component's own unit: about a third of the mark, so the light
   travels over it with the pointer (the component's 1.5 lit the whole mark at once). */
const MARK_GLOW = 0.55;
/* The halo's edge: softer than the 0.05 the lines themselves had, crisper than the component's 0.25, which dimmed it. */
const MARK_SOFTNESS = 0.15;
/* The mark's own hover (the owner, 2026-12-09: "every 20 seconds simulate the hover effect moving around the logo
   triggering the effect over 7s fading off by moving away from the logo"): a tour every 20 s, 7 s long. */
export const MARK_TOUR_EVERY_S = 20;
export const MARK_TOUR_S = 7;

/**
 * The glow per theme: how strong it is, and its colours from the hottest, at the pointer, to the coolest: the brand's
 * cyan through blue to violet. On light there is no white core, which would vanish into the page.
 */
const NEON: Record<Theme, { lit: number; colors: string[] }> = {
  dark: { lit: 1, colors: ["#f0fdff", "#a5f3fc", "#67e8f9", "#22d3ee", "#60a5fa", "#8b5cf6", "#5b21b6", "#2e1065"] },
  light: { lit: 0.55, colors: ["#0891b2", "#0ea5e9", "#2563eb", "#4f46e5", "#7c3aed", "#6d28d9", "#4c1d95", "#2e1065"] },
};

/**
 * The mark behind the page: the owner's picture of 2026-12-20 (the brain as a mixer beside the record, `/page-mark.webp`),
 * bottom right and slightly cut by the page's edge, where the faint brand symbol stood since 2026-12-04. It shares the
 * page's grid cell in AppShell and stands before <main> in the document, unpositioned, so the page's own ground and
 * everything on it paint over it; it takes no pointer and no room.
 *
 * The picture rests at 40% (10% in the light theme). Its glow is a second picture behind it (the owner, 2026-12-20: "a
 * glow not on it but on a 2nd picture that appears behind it for the glow effect and its duration"): a neon tube
 * (components/ui/NeonLogo.tsx, React Bits) drawn from `/page-mark-glow.png`, the picture's coloured lines widened into a
 * soft halo. It shows only while something lights it: round the pointer while it is over the mark's box, one flare when
 * the mark first appears, and every 20 seconds its own pointer circles it for 7 seconds and moves away (2026-12-09).
 * For as long as it shows, the picture itself is stronger, 50% (30% in light): NeonLogo marks its root `data-lit` and
 * index.css (`.cm-page-mark-picture`) follows. The canvas is in the layout only while lit (2026-12-17: a resting WebGL
 * canvas costs the compositor at every page update); the picture alone shows until the chunk loads and where WebGL2
 * is missing.
 *
 * `decksTop` («Decks στην κορυφή»): the page's grid cell is the fourth row then, under the decks (AppShell).
 */
export function PageMark({ decksTop = false }: { decksTop?: boolean }) {
  const { pathname } = useLocation();
  if (!hasPageMark(pathname)) return null;
  return (
    <div aria-hidden="true" data-page-mark className={decksTop
      ? "pointer-events-none flex min-h-0 min-w-0 items-end justify-end overflow-hidden [grid-area:4/2]"
      : "pointer-events-none flex min-h-0 min-w-0 items-end justify-end overflow-hidden [grid-area:2/2]"}>
      {/* One grid cell for both layers: the glow first, so the picture lies over it, and neither is positioned. */}
      <div className="-mr-[94px] -mb-[104px] grid aspect-square h-[min(488px,93%)] shrink-0"><LitMark /></div>
    </div>
  );
}

/** The picture and its glow, one over the other in the one grid cell of the box around them. */
export function LitMark() {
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
    return theme === "dark" ? ["#ffffff", action, secondary, tail] : [action, secondary, tail];
  }, [theme, palette]);
  const [plain, setPlain] = useState(false);
  const neon = NEON[theme] ?? NEON.dark;
  return (
    <>
      {!plain && (
        <div className="cm-page-mark-glow size-full min-h-0 [grid-area:1/1]">
          <Suspense fallback={null}>
            <NeonLogo src="/page-mark-glow.png" scale={MARK_SCALE} colors={colors} opacity={neon.lit} restOpacity={0}
              radius={MARK_GLOW} softness={MARK_SOFTNESS} idle="none" igniteOnClick={false} igniteOnShow intro={false} plain={<span />} still={reduceMotion} tourEvery={MARK_TOUR_EVERY_S} tourSeconds={MARK_TOUR_S}
              onUnsupported={() => setPlain(true)} />
          </Suspense>
        </div>
      )}
      <div className="flex size-full items-center justify-center [grid-area:1/1]">
        <img src="/page-mark.webp" alt="" draggable={false} className="cm-page-mark-picture block size-[86%]" />
      </div>
    </>
  );
}
