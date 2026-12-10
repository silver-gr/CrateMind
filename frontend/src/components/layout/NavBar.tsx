import { useRef, type ReactElement, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { NavLink } from "react-router-dom";
import { cn } from "../../lib/cn";
import { Search } from "../../lib/icons";
import { NAV_BAR_WIDTH, type NavBarPosition } from "../../lib/navBar";
import { useSeeThroughOn } from "../../lib/seeThrough";
import { isMacPlatform, openSettingsFromClick, SETTINGS_PATH } from "../../lib/settingsWindow";
import { useWindowOpen } from "../../lib/openWindows";
import { useNavAutoHide } from "../../lib/useNavAutoHide";
import { TipWithKey } from "../ui/PanelToggle";
import { Tip } from "../ui/tooltip";
import { AnimatedNavIcon, NAV_ICON_SHAPES, SEARCH_SHAPE, type NavIconHandle, type Shape } from "./NavIcons";

type NavIcon = typeof Search;
export type NavBarItem = { to: string; label: string; short: string; icon: NavIcon };
export type NavBarGroup = { items: NavBarItem[] };

/* An item is its icon in a tile over a one-word caption. The page you are on has the tile in the selection tint
   and its caption in cyan, and so has «Αναζήτηση» or «Ρυθμίσεις» while its window is open (`data-open`); nothing
   else is coloured. The full page name is the item's accessible name; no tooltip, not even the native one (the owner,
   2026-12-03): the caption names the page. The horizontal bar at the bottom is icons only (the owner, 2026-12-04:
   an 18 px icon over an 11 px caption looked wrong there): a 36 px tile per page, its full name in the app's tooltip. */
const ITEM = "group/nav flex w-[62px] shrink-0 flex-col items-center gap-px rounded-lg py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cm-cyan";
const ICON_ITEM = "group/nav flex shrink-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan";
const TILE = "flex size-9 items-center justify-center rounded-lg text-cm-muted transition-colors duration-150 group-hover/nav:bg-cm-contrast/8 group-hover/nav:text-cm-text group-aria-[current=page]/nav:bg-cm-cyan/15 group-aria-[current=page]/nav:text-cm-cyan group-data-open/nav:bg-cm-cyan/15 group-data-open/nav:text-cm-cyan";
const CAPTION = "max-w-full truncate text-2xs leading-4 text-cm-muted transition-colors duration-150 group-hover/nav:text-cm-text group-aria-[current=page]/nav:font-medium group-aria-[current=page]/nav:text-cm-cyan group-data-open/nav:font-medium group-data-open/nav:text-cm-cyan";

function Face({ icon: Icon, short, small, shape, iconRef }: { icon: NavIcon; short: string; small: boolean; shape?: Shape; iconRef?: Ref<NavIconHandle> }) {
  const size = small ? "size-4.5" : "size-6.75";
  return (
    <>
      <span className={TILE}>{shape ? <AnimatedNavIcon ref={iconRef} shape={shape} className={size} /> : <Icon className={size} aria-hidden="true" />}</span>
      {!small && <span className={CAPTION}>{short}</span>}
    </>
  );
}

export interface NavBarProps {
  groups: NavBarGroup[];
  position: NavBarPosition;
  autoHide: boolean;
  onSearch: () => void;
  /** The brand mark, drawn only at the start of the horizontal bar (the owner, 2026-12-04: as the old floating bar had). */
  logo?: ReactNode;
}

/** The bar's items: the app's pages by group with a hairline between groups, then search. */
export function NavBarEntries({ groups, vertical, onSearch }: Pick<NavBarProps, "groups" | "onSearch"> & { vertical: boolean }) {
  const paletteOpen = useWindowOpen("palette");
  const settingsOpen = useWindowOpen("settings");
  // Each icon plays while the pointer is on its item and again on a click (NavIcons.tsx); one stable ref per item.
  const handles = useRef(new Map<string, NavIconHandle>());
  const refs = useRef(new Map<string, (handle: NavIconHandle | null) => void>());
  const refFor = (key: string) => {
    let set = refs.current.get(key);
    if (!set) {
      set = handle => { if (handle) handles.current.set(key, handle); else handles.current.delete(key); };
      refs.current.set(key, set);
    }
    return set;
  };
  const play = (key: string) => handles.current.get(key)?.play();
  const playOn = (key: string) => ({ onMouseEnter: () => play(key), onMouseLeave: () => handles.current.get(key)?.rest() });
  const line = (key: string) => <span key={key} aria-hidden className={vertical ? "my-1 h-px w-8 shrink-0 bg-cm-contrast/10" : "mx-1 h-6 w-px shrink-0 self-center bg-cm-contrast/10"} />;
  const itemClass = vertical ? ITEM : ICON_ITEM;
  // Icons only: the name shows in a tooltip over the bar. With captions there is none.
  const named = (key: string, name: ReactNode, node: ReactElement) => (vertical ? node : <Tip key={key} text={name}>{node}</Tip>);
  return (
    <>
      {groups.flatMap((group, at) => [
        ...(at > 0 ? [line(`line-${at}`)] : []),
        ...group.items.map(item => named(item.to, item.label, (
          <NavLink key={item.to} to={item.to} onClick={event => { play(item.to); openSettingsFromClick(event, item.to); }} aria-label={item.label} className={itemClass}
            data-open={item.to === SETTINGS_PATH && settingsOpen ? "" : undefined} {...playOn(item.to)}>
            <Face icon={item.icon} short={item.short} small={!vertical} shape={NAV_ICON_SHAPES[item.to]} iconRef={refFor(item.to)} />
          </NavLink>
        ))),
      ])}
      {line("line-end")}
      {named("search", <TipWithKey shortcut={isMacPlatform() ? "⌘K" : "Ctrl+K"}>Αναζήτηση</TipWithKey>, (
        <button type="button" onClick={() => { play("search"); onSearch(); }} aria-label="Αναζήτηση (⌘K)" data-tour="palette" className={itemClass}
          data-open={paletteOpen ? "" : undefined} {...playOn("search")}><Face icon={Search} short="Αναζήτηση" small={!vertical} shape={SEARCH_SHAPE} iconRef={refFor("search")} /></button>
      ))}
    </>
  );
}

/* A pinned side strip: flat, running the height its place gives it, framed like the boxes it stands beside (the owner,
   2026-12-04, to finish the see-through look): the lanes' hairline along its top and its inner edge, and its inner top
   corner rounded, the mirror of the lanes' screen's corner next to it (`STRIP_EDGE`). Its items stand in
   the middle of its height; in a window too short for them the list scrolls (with no scrollbar: 80 px has no room for
   one), and the inner box's auto margins keep its top reachable then, which `justify-center` would not. The column
   appears in one step and its items fade in together (`cm-rail-in`, index.css). */
const STRIP = "flex shrink-0 flex-col items-center bg-cm-bg-2/40 backdrop-blur-xl";
/* The strip is 80 px (65 for an hour on 2026-12-04; the owner: the pinned size "was fine", only the floating bar is
   thinner): the 62 px item stands 9 px in on both sides, so the 36 px tile is on whole pixels. */
const STRIP_EDGE = { left: "rounded-tr-2xl", right: "rounded-tl-2xl" } as const;
/* The frame is a layer of its own, so that its top line can fade out towards the window's edge (the owner, 2026-12-04:
   nothing for the first 20 px from the edge, whole from 40 px; later that day "a little more gradual": 10 to 60 px): a
   mask on the strip itself would fade its items too. */
const STRIP_FRAME = { left: "rounded-tr-2xl border-t border-r", right: "rounded-tl-2xl border-t border-l" } as const;
const STRIP_FRAME_FADE = { left: "linear-gradient(to right, transparent 10px, #000 60px)", right: "linear-gradient(to left, transparent 10px, #000 60px)" } as const;
function StripFrame({ side }: { side: "left" | "right" }) {
  const fade = STRIP_FRAME_FADE[side];
  return <span aria-hidden data-nav-strip-frame className={cn("pointer-events-none absolute inset-0 border-cm-border-hi", STRIP_FRAME[side])} style={{ maskImage: fade, WebkitMaskImage: fade }} />;
}
const STRIP_LIST = "cm-rail-in flex min-h-0 w-full flex-1 flex-col items-center overflow-y-auto overflow-x-hidden scroll-fade-y [scrollbar-width:none]";
const STRIP_ITEMS = "my-auto flex flex-col items-center gap-0.5 py-2";
/* See-through (the Mac app, pinned on a side): no fill or blur of its own, as the title bar it continues; the app's
   background, thinned by index.css, is what shows on both. */
const SEE_THROUGH = "bg-transparent backdrop-blur-none";
/* The floating bar (pinned at the bottom, or any auto-hiding one): a raised rounded panel. */
const PANEL = "cm-nav-panel pointer-events-auto max-h-full max-w-full rounded-2xl border border-cm-contrast/10 bg-cm-bg-2/85 shadow-cm-3 backdrop-blur-xl [scrollbar-width:none] motion-safe:transition-[opacity,translate] motion-safe:duration-(--cm-dur-fast) ease-out motion-safe:starting:opacity-0";
/* On a side the floating panel is 65 px (the owner's measure, 2026-12-04: 62 px items, one pixel, the border; the
   pinned strip keeps its 80), and its first tile stands as far from
   the panel's top as from its sides, 14 px, with the last caption's text the same from the bottom (the owner,
   2026-12-04: "space on the sides but none at the top and bottom, gotta make that even"). */
const PANEL_PAD = { side: "pt-3 pr-0 pb-2.5 pl-px", bottom: "p-1.5" } as const;
/* Hidden, it is off its edge, faded out, and takes no pointer. */
const HIDDEN: Record<NavBarPosition, string> = {
  left: "pointer-events-none -translate-x-[calc(100%+0.5rem)] opacity-0",
  right: "pointer-events-none translate-x-[calc(100%+0.5rem)] opacity-0",
  bottom: "pointer-events-none translate-y-[calc(100%+0.5rem)] opacity-0",
};
/* The bottom bar stands 5 px over the dock (the owner, 2026-12-04; the other edges keep the area's 8 px). */
const ZONE: Record<NavBarPosition, string> = { left: "items-center justify-start", right: "items-center justify-end", bottom: "items-end justify-center pb-[5px]" };

/**
 * The app's navigation (since 2026-12-03, the owner's choice; the full sidebar, its icons-only floating bar and its icon
 * rail are all gone): icons with a caption under each, on the right, the left or the bottom (Settings › «Εμφάνιση»),
 * pinned or auto-hiding. Where it stands and what the shell leaves for it is `navPlacement` (lib/navBar.ts). It carries
 * no logo.
 */
/* Where the floating bar's area ends. A bar on a side centres in what is really there: when the column on its side (a
   page's panel) runs on beside the dock to the window's bottom, so does its area (AppShell writes --cm-nav-bottom-left
   and -right: 0 then, else the dock's height); the bottom bar always stands over the dock. */
const DOCK_TOP = "var(--cm-player-height, 64px)";
/* The bottom bar centres on the page column, between the side panels (the owner, 2026-12-04: over the mixer, which
   stands at that column's centre whenever the dock spans it; centred on the window it sat off the mixer beside a
   panel). AppShell measures the column into --cm-solid-left and --cm-solid-width; a bar on a side keeps the window. */
const PAGE_COLUMN = { left: "var(--cm-solid-left, 0px)", right: "auto", width: "var(--cm-solid-width, 100%)" };
const ZONE_BOTTOM: Record<NavBarPosition, string> = {
  left: `var(--cm-nav-bottom-left, ${DOCK_TOP})`,
  right: `var(--cm-nav-bottom-right, ${DOCK_TOP})`,
  bottom: DOCK_TOP,
};

export default function NavBar({ groups, position, autoHide, onSearch, logo }: NavBarProps) {
  const vertical = position !== "bottom";
  const zone = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const hidden = useNavAutoHide(autoHide, position, zone, panel);
  // Pinned on a side in the Mac app, the strip continues the see-through title bar (lib/seeThrough.ts).
  const seeThrough = useSeeThroughOn() && !autoHide && vertical;
  const entries = <NavBarEntries groups={groups} vertical={vertical} onSearch={onSearch} />;

  if (!autoHide && position === "left") {
    return (
      <aside aria-label="Μπάρα πλοήγησης" data-nav-bar="left" style={{ width: NAV_BAR_WIDTH }} className={cn(STRIP, "relative", STRIP_EDGE.left, seeThrough && SEE_THROUGH)}>
        <StripFrame side="left" />
        <nav aria-label="Πλοήγηση" className={STRIP_LIST}><div className={STRIP_ITEMS}>{entries}</div></nav>
      </aside>
    );
  }
  if (typeof document === "undefined") return null;
  if (!autoHide && position === "right") {
    // Fixed at the window's right edge, under the top bar: the shell pads its grid by the strip's width (AppShell).
    return createPortal(
      <aside aria-label="Μπάρα πλοήγησης" data-nav-bar="right" style={{ width: NAV_BAR_WIDTH }} className={cn(STRIP, "fixed top-(--cm-titlebar-height) right-0 bottom-0 z-40", STRIP_EDGE.right, seeThrough && SEE_THROUGH)}>
        <StripFrame side="right" />
        <nav aria-label="Πλοήγηση" className={STRIP_LIST}><div className={STRIP_ITEMS}>{entries}</div></nav>
      </aside>,
      document.body,
    );
  }
  // The page area between the top bar and the dock: the bar floats at its edge, and that edge is auto-hide's trigger.
  return createPortal(
    <div ref={zone} data-nav-bar-zone style={{ bottom: ZONE_BOTTOM[position], ...(vertical ? null : PAGE_COLUMN) }} className={cn("pointer-events-none fixed inset-x-0 top-(--cm-titlebar-height) z-40 flex p-2", ZONE[position])}>
      <aside ref={panel} aria-label="Μπάρα πλοήγησης" data-nav-bar={position} data-auto-hide={autoHide || undefined} data-hidden={hidden || undefined}
        className={cn(PANEL, vertical ? PANEL_PAD.side : PANEL_PAD.bottom, vertical ? "flex flex-col overflow-hidden" : "overflow-x-auto overflow-y-hidden", hidden && HIDDEN[position])}>
        {/* A bar taller than its place scrolls and fades inside the panel: with the fade on the panel itself, its border
            and rounded corners faded away with the list's end (seen in the Mac app, 2026-12-04). */}
        <nav aria-label="Πλοήγηση" className={vertical ? "scroll-fade-y flex min-h-0 flex-col items-center gap-0.5 overflow-y-auto overflow-x-hidden [scrollbar-width:none]" : "flex items-center gap-1"}>
          {!vertical && logo && (
            <>
              <NavLink to="/dashboard" tabIndex={-1} aria-hidden="true" data-nav-logo className="block h-8 w-9 shrink-0">{logo}</NavLink>
              <span aria-hidden className="mx-1 h-6 w-px shrink-0 self-center bg-cm-contrast/10" />
            </>
          )}
          {entries}
        </nav>
      </aside>
    </div>,
    document.body,
  );
}
