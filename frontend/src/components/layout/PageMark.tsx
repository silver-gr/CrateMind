import { useLocation } from "react-router-dom";

/** The pages that carry the mark (the owner, 2026-12-03): the four the app is worked in. */
export const PAGE_MARK_ROUTES = ["/dashboard", "/library", "/sets", "/tag"] as const;

export const hasPageMark = (pathname: string): boolean =>
  PAGE_MARK_ROUTES.some(route => pathname === route || pathname.startsWith(`${route}/`));

/**
 * The brand symbol as a faint mark behind the page (the owner's pick of 2026-12-04 from rendered placements: the symbol
 * alone, bottom right, slightly cut by the page's edge, plain ink at 7%). It shares the page's grid cell in AppShell and
 * stands before <main> in the document, unpositioned, so the page's own ground and everything on it paint over it; it
 * takes no pointer and no room. Drawn from `/logo-mark.svg` as a mask (index.css `.cm-page-mark`), so it follows the theme's ink.
 */
export function PageMark() {
  const { pathname } = useLocation();
  if (!hasPageMark(pathname)) return null;
  return (
    <div aria-hidden="true" data-page-mark className="pointer-events-none flex min-h-0 min-w-0 items-end justify-end overflow-hidden [grid-area:2/2]">
      <span className="cm-page-mark -mr-[60px] -mb-[70px] block aspect-square h-[min(420px,80%)] shrink-0 bg-cm-contrast opacity-[0.07] light:opacity-[0.05]" />
    </div>
  );
}
