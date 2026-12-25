import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { Toaster } from "sonner";
import { TooltipProvider } from "../ui/tooltip";
import DeckDock from "../DeckDock";
import DeckViewSlot from "../DeckViewSlot";
import MixConductor from "../MixConductor";
import { useMixInSplit } from "../../lib/mix/mixHost";
import MixStatusStrip, { MixAnnouncer, STRIP_H } from "../MixStatusStrip";
import { useMixStatus } from "../../lib/mix/mixSession";
import { combinedPlayerHeight } from "../../lib/deckView";
import CommandPalette from "../CommandPalette";
import ShortcutsDialog from "../ShortcutsDialog";
import AboutDialog from "../AboutDialog";
import FirstStepsDialog from "../FirstStepsDialog";
import GlossaryDialog from "../GlossaryDialog";
import ReleaseHistoryDialog from "../ReleaseHistoryDialog";
import PrepDialog from "../PrepDialog";
import SetVideoDialog from "../SetVideoDialog";
import VisualsMode from "../visuals/VisualsMode";
import { useVisualsFeed } from "../../lib/visualsFeed";
import AnalysisDialog from "../AnalysisDialog";
import WhatsNewDialog from "../WhatsNewDialog";
import TourCoach from "../TourCoach";
import SettingsDialog from "../SettingsDialog";
import InstallPrompt from "../InstallPrompt";
import Sidebar from "./Sidebar";
import { NAV_NONE, type NavPlacement } from "../../lib/navBar";
import WindowControls from "./WindowControls";
import SoftAuroraBackground from "./SoftAuroraBackground";
import { useResizable } from "../../lib/useResizable";
import { useTheme } from "../../lib/theme";
import { peakLimiterWorkletUrl } from "../../lib/playbackAudio";
import { PLAYER_DEFAULT_HEIGHT, PLAYER_MIN_HEIGHT, PLAYER_MAX_HEIGHT, DECK_DEFAULT_HEIGHT, DECK_HEIGHT_KEY, DECK_MIN_HEIGHT, DECK_MAX_HEIGHT, DECK_DISPLAY_MIN_HEIGHT, DECK_DISPLAY_DEFAULT_HEIGHT, DECK_DISPLAY_HEIGHT_KEY, DOCK_COLUMN_MIN_WIDTH, DOCK_DISPLAY_COLUMN_MIN_WIDTH, RAIL_TOP_MIN_COLUMN, deckDockHeight, dockSides, moveOldDeckHeight } from "../../lib/playerLayout";
import { PageLeftRailContext, PageRailContext } from "../../lib/pageRail";
import { preferenceStorage } from "../../lib/preferenceStorage";
import { useTwoDeck } from "../../lib/player";
import { useDecksFollow, useDesign } from "../../lib/design";
import { usePref } from "../../lib/prefs";
import { cn } from "../../lib/cn";
import { ChevronDown, ChevronUp } from "../../lib/icons";
import { StatusMark } from "../ui/StatusMark";

/** A top panel never stacks on the dock, so its height reports are ignored; resize drags then skip re-rendering the shell and dock. */
const IGNORE_PANEL_HEIGHT = (_px: number) => {};

/** Height of the folded dock: just enough for the arrow that unfolds it. */
const DOCK_COLLAPSED_HEIGHT = 22;
import { useMidiActions } from "../../lib/midiActions";
import { useMaximizer } from "../../lib/useMaximizer";
import { installAudioSleep } from "../../lib/audio/audioSleep";
import { useMasterHostWatcher } from "../../lib/masterHost";
import { useFxRack } from "../../lib/useFxRack";
import { usePlayHistory } from "../../lib/usePlayHistory";
import { useNowPlaying } from "../../lib/useNowPlaying";
import { useOscOut } from "../../lib/useOscOut";
import { useDeckRescue } from "../../lib/useDeckRescue";
import { useAnalyzeOnLoad } from "../../lib/useAnalyzeOnLoad";
import { PageMark } from "./PageMark";
import { useAnyWindowOpen } from "../../lib/openWindows";
import { useNativeWindowTheme, useSeeThroughChrome, useSeeThroughLevels, watchDockCorners } from "../../lib/seeThrough";
import { LAYOUT_MOVED, watchSeeThroughShapes } from "../../lib/seeThroughShapes";
import { useRestoreOutcome } from "../../lib/useRestoreOutcome";
import { useLaunchBackupWarning } from "../../lib/launchNotice";
import { installNativeMenuGuard } from "../../lib/nativeContextMenu";
import { isDesktopRuntime } from "../../lib/desktopRuntime";
import { isMacPlatform } from "../../lib/settingsWindow";
import PwaTitlebar from "./PwaTitlebar";
import NativeMenu from "./NativeMenu";
import TopBar from "./TopBar";
import OneMount from "./OneMount";

/** Stable, so the toaster's key listener is not set again at every render. */
const NO_TOAST_KEY: string[] = [];

/** App chrome: aurora backdrop, sidebar, routed content, page rail, player dock, ⌘K palette, install prompt, toasts. */
export default function AppShell({ children }: { children: ReactNode }) {
  const [theme] = useTheme();
  const [profile] = usePref("libraryProfile");

  // «Μία οθόνη» (lib/design.ts) hides the grid below and draws its own screen: the decks and the mix stay where they are in the
  // tree, and for this shell's own layout there is no two-deck panel then. Only the sound asks for the real answer (`decks`).
  const one = useDesign() === "one";
  useDecksFollow(one);
  const decks = useTwoDeck();
  const twoDeck = decks && !one;
  const [deckLayout] = usePref("deckViewLayout");
  const tracksDock = twoDeck && deckLayout === "tracks";
  // «Decks στην κορυφή»: with two decks the panel, the mix strip and the dock stand under the title bar across the window,
  // the page and its side columns under them. A single player stays at the bottom, so the stack moves up when deck B gets
  // its first track and down when it is ejected. Placement is class strings only: nothing remounts.
  const [decksOnTop] = usePref("decksOnTop");
  const decksTop = twoDeck && decksOnTop;
  useMidiActions();
  useMaximizer();
  // The audio engine sleeps while nothing needs it (lib/audio/audioSleep.ts).
  useEffect(() => installAudioSleep(), []);
  useMasterHostWatcher(decks);
  useFxRack(decks);
  usePlayHistory();
  useNowPlaying();
  useVisualsFeed();
  useOscOut();
  useDeckRescue();
  useAnalyzeOnLoad();
  useSeeThroughChrome();
  useSeeThroughLevels();
  useNativeWindowTheme();
  useRestoreOutcome();
  // The library opened without today's launch backup (backend db.py LaunchBackupFailed): say why, until closed.
  useLaunchBackupWarning();
  // Desktop app: no webview menu («Reload») outside CrateMind's own menus and text.
  useEffect(() => installNativeMenuGuard(), []);
  const single = useResizable({
    direction: "vertical",
    initial: PLAYER_DEFAULT_HEIGHT,
    min: PLAYER_MIN_HEIGHT,
    max: PLAYER_MAX_HEIGHT,
    storageKey: "cm:player-height",
    reverse: true,
  });
  // Before the two-deck height is first read: a stored height from an older dock layout is moved once (lib/playerLayout.ts).
  useState(() => { try { moveOldDeckHeight(preferenceStorage); } catch { /* preferences unavailable: the stored height stays */ } });
  const deckMode = useResizable({
    direction: "vertical",
    initial: DECK_DEFAULT_HEIGHT,
    min: DECK_MIN_HEIGHT,
    max: DECK_MAX_HEIGHT,
    storageKey: DECK_HEIGHT_KEY,
    reverse: !decksTop,
  });
  const displayMode = useResizable({
    direction: "vertical",
    initial: DECK_DISPLAY_DEFAULT_HEIGHT,
    min: DECK_DISPLAY_MIN_HEIGHT,
    max: DECK_MAX_HEIGHT,
    storageKey: DECK_DISPLAY_HEIGHT_KEY,
    reverse: !decksTop,
  });
  const { size: chosenHeight, isDragging: isPlayerDragging, handleProps: playerHandleProps } = twoDeck ? (tracksDock ? displayMode : deckMode) : single;
  // Two decks: the fast rating's row adds its own height while its switch is on, so the pads under it keep their size.
  const [deckRating] = usePref("deckRating");
  const playerHeight = twoDeck ? deckDockHeight(chosenHeight, deckRating) : chosenHeight;

  // Two-deck panel height (waveforms + facts row); at the bottom it sits above the dock and counts as player height.
  const [panelHeight, setPanelHeight] = useState(0);
  const [deckViewPosition] = usePref("deckViewPosition");
  const [dockCollapsed, setDockCollapsed] = usePref("dockCollapsed");
  const dockHeight = dockCollapsed ? DOCK_COLLAPSED_HEIGHT : playerHeight;
  // A running set mix adds its status strip right above the dock.
  // While the Library's set split shows the set mix's controls, the strip above the decks stays out (2026-12-12).
  const mixInSplit = useMixInSplit();
  const mixActive = useMixStatus() !== "idle" && !mixInSplit;
  const stackHeight = dockHeight + (mixActive ? STRIP_H : 0);
  // Only a bottom panel stacks on the dock; bottom-anchored overlays (toasts, sidebar footer) clear both. With the decks on
  // top nothing stands at the window's bottom.
  const totalHeight = decksTop ? 0 : combinedPlayerHeight(stackHeight, twoDeck && deckViewPosition === "bottom" ? panelHeight : 0);

  useEffect(() => {
    document.documentElement.style.setProperty("--cm-player-height", `${one ? 0 : totalHeight}px`);
  }, [one, totalHeight]);

  // The widths of the page column and the two side columns (none depends on where the dock sits: a grid item that spans the
  // flexible page column never sizes the side columns), from which the two-deck dock picks the span it sits in.
  const mainRef = useRef<HTMLElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const [widths, setWidths] = useState({ column: 0, left: 0, right: 0 });
  useLayoutEffect(() => {
    const els = [mainRef.current, leftRef.current, rightRef.current];
    if (els.some(el => !el) || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement.style;
    const measure = () => {
      const [column, left, right] = els.map(el => Math.round(el!.getBoundingClientRect().width));
      // Where the page stands, for the see-through mask (index.css): it keeps the whole background there.
      const page = els[0]!.getBoundingClientRect();
      root.setProperty("--cm-solid-left", `${Math.round(page.left)}px`);
      root.setProperty("--cm-solid-width", `${Math.round(page.width)}px`);
      root.setProperty("--cm-solid-bottom", `${Math.round(page.bottom)}px`);
      // With the decks on top the page starts under them, not under the title bar (index.css reads the title bar's height
      // without it).
      if (decksTop) root.setProperty("--cm-solid-top", `${Math.round(page.top)}px`);
      else root.removeProperty("--cm-solid-top");
      setWidths(prev => (prev.column === column && prev.left === left && prev.right === right ? prev : { column, left, right }));
    };
    measure(); // before the first paint, so the dock never starts in the wrong place
    const observer = new ResizeObserver(measure);
    for (const el of els) observer.observe(el!);
    return () => { observer.disconnect(); root.removeProperty("--cm-solid-top"); };
  }, [decksTop, one]);
  // The dock's rounded top corners, for the see-through (two decks, unfolded: the only dock that has them).
  const dockRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => watchDockCorners(dockRef.current, mainRef.current, twoDeck && !dockCollapsed), [twoDeck, dockCollapsed]);
  // The see-through shapes that are no mask layer of their own (the bars under the facts row, the Library's corners).
  useLayoutEffect(() => watchSeeThroughShapes(mainRef.current, dockRef.current), []);
  // A flip of «Decks στην κορυφή» moves the page, the dock and the mixer without resizing some of them: the see-through
  // watchers re-measure on this event (lib/seeThrough.ts, lib/seeThroughShapes.ts). Only on a change, never on mount.
  const placedTop = useRef(decksTop);
  useLayoutEffect(() => {
    if (placedTop.current === decksTop) return;
    placedTop.current = decksTop;
    window.dispatchEvent(new Event(LAYOUT_MOVED));
  }, [decksTop]);
  // A page's left panel standing in the left column (lib/pageRail.tsx). With two decks it runs beside the dock only while the
  // dock keeps its width (dockSides), as the right panel does.
  const [leftOccupied, setLeftOccupied] = useState(false);
  const sides = decksTop ? "none" : dockSides(widths.column, widths.left, widths.right, twoDeck, leftOccupied, tracksDock ? DOCK_DISPLAY_COLUMN_MIN_WIDTH : DOCK_COLUMN_MIN_WIDTH);
  // The right rail's content element, made once: a page portals its right panel into it from its first render (lib/pageRail.tsx).
  const [rail] = useState(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.className = "flex h-full min-h-0";
    return el;
  });
  const railHost = useCallback((host: HTMLDivElement | null) => {
    rightRef.current = host;
    if (host && rail && rail.parentElement !== host) host.appendChild(rail);
  }, [rail]);
  // The left column's element for a page's left panel, made once; a page moves its panel there only while the sidebar shows no
  // column of its own (the floating bar), which the sidebar reports.
  const [leftHost] = useState(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.className = "flex h-full min-h-0";
    return el;
  });
  const leftRailHost = useCallback((host: HTMLDivElement | null) => { if (host && leftHost && leftHost.parentElement !== host) host.appendChild(leftHost); }, [leftHost]);
  // Where the folded sidebar's bar stands (lib/navBar.ts): no column on the left, room at the right edge, room under a toast.
  const [nav, setNav] = useState<NavPlacement>(NAV_NONE);
  // The right column runs on beside the dock to the window's bottom (dockSides) and holds a panel.
  const rightDown = (sides === "both" || sides === "right") && widths.right > 0;
  // Toasts stand in the window's bottom right corner (the owner, 2026-12-04): 16 px over the dock where it reaches the
  // right edge (and clear of the nav bar while it is pinned at the bottom), else 16 px off the window's bottom, at the
  // foot of the right panel's column. A toast is as wide as its text there too (the owner, later that day: capped to
  // the column, the recording's toast broke into five lines), so a long one lies over deck B's outer end while it
  // shows. While any reported app window is open (lib/openWindows.ts: Settings, the command palette, the transition
  // editor, …) the dock is dimmed behind it, so toasts stand in the window's own corner.
  const windowOpen = useAnyWindowOpen();
  const toastBottom = rightDown || windowOpen ? 16 : totalHeight + 16 + nav.lift;
  const toastRight = windowOpen ? 16 : 16 + nav.right;
  // A page's left panel always stands in the left column (beside a nav strip pinned there), from under the top bar (the
  // owner, 2026-12-03); how far down it runs is the dock's call (dockSides). The column's host is `display: none` without
  // one: WebKit keeps the last panel's width on the empty host (lib/pageRail.tsx).
  const leftRail = useMemo(() => (leftHost ? { host: leftHost, shown: true, occupy: setLeftOccupied } : null), [leftHost]);
  // Both side columns run from under the top bar, beside the top deck panel and the page; each runs on to the window's bottom
  // when the dock leaves it room (dockSides), else it ends above the bottom panel, the mix strip and the dock.
  // With the decks on top both side columns stand beside the page only, under the decks.
  const leftRows = decksTop ? "[grid-row:4]" : (sides === "both" || sides === "left" ? "[grid-row:1/6]" : "[grid-row:1/3]");
  // A floating nav bar on a side centres in its side's real height (NavBar's ZONE_BOTTOM): down to the window's bottom
  // where a panel's column runs on beside the dock, else down to the dock.
  useEffect(() => {
    const root = document.documentElement.style;
    const end = (down: boolean) => (down ? "0px" : "var(--cm-player-height, 64px)");
    root.setProperty("--cm-nav-bottom-left", end((sides === "both" || sides === "left") && widths.left > 0));
    root.setProperty("--cm-nav-bottom-right", end(rightDown));
  }, [sides, widths.left, rightDown]);
  // The rail leaves the top row to the lanes when the page column is too narrow for the facts row (RAIL_TOP_MIN_COLUMN).
  const railTop = widths.column >= RAIL_TOP_MIN_COLUMN;
  const railDown = sides === "both" || sides === "right";
  const railRows = decksTop ? "[grid-row:4]" : (railTop ? (railDown ? "[grid-row:1/6]" : "[grid-row:1/3]") : (railDown ? "[grid-row:2/6]" : "[grid-row:2]"));
  const under = { both: "[grid-column:2]", left: "[grid-column:2/4]", right: "[grid-column:1/3]", none: "[grid-column:1/4]" }[sides];

  // In-app «Μειωμένη κίνηση» reaches CSS (data-reduce-motion on <html>; main.tsx sets it before first render)
  // and every Motion component (MotionConfig). Layout effect, so the first paint after a change already honours it.
  const [reduceMotion] = usePref("reduceMotion");
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute("data-reduce-motion", reduceMotion);
  }, [reduceMotion]);

  return (
    <MotionConfig reducedMotion={reduceMotion ? "always" : "user"}>
    <TooltipProvider delayDuration={300}>
      <meta name="cratemind-audio-worklet" content={peakLimiterWorkletUrl} />
      <div className="relative flex h-full flex-col overflow-clip">
        {!one && <SoftAuroraBackground />}
        <div data-native-titlebar-strip data-tauri-drag-region aria-hidden="true" />
        <WindowControls />
        {!one && <TopBar />}
        <PwaTitlebar />
        <CommandPalette key={profile} />
        <ShortcutsDialog />
        <AboutDialog />
        <FirstStepsDialog />
        <GlossaryDialog />
        <ReleaseHistoryDialog />
        <PrepDialog />
        <SetVideoDialog />
        <VisualsMode />
        <WhatsNewDialog />
        <AnalysisDialog />
        {!one && <TourCoach />}
        {/* Not keyed by profile: the profile switch lives inside it. */}
        <SettingsDialog />
        <InstallPrompt />
        {isDesktopRuntime() && isMacPlatform() && <NativeMenu />}

        {/* sidebar or a page's left panel | top deck panel over the page | right rail, over the bottom panel, the mix strip and the dock.
            Placement is CSS only: nothing remounts when the dock moves or the sidebar folds, unfolds or is resized.
            The nav bar pinned on the right stands in the padding at the grid's right edge (NavBar, a fixed strip).
            «Decks στην κορυφή»: the panel, the mix strip and the dock are rows 1 to 3 across the window, the side columns and
            the page row 4. */}
        <div className={decksTop ? "relative z-10 grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[auto_auto_auto_minmax(0,1fr)]" : "relative z-10 grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)_auto_auto_auto]"} hidden={one} style={nav.right ? { paddingRight: nav.right } : undefined}>
          {/* Above the panels beside it, so its resize handle stays whole next to the deck panel. */}
          <div ref={leftRef} className={cn("relative z-30 flex min-h-0 [grid-column:1]", leftRows)}>
            <Sidebar key={profile} onPlacement={setNav} />
            {/* On the page's ground (as under <main>), so a left panel looks as it did in the page. */}
            {/* Rounded at the top as the right rail is: the host paints the tint, and the panel inside (host > the box made once >
                the page's `contents` box > the panel) paints its own edge, so both take the radius. */}
            <div ref={leftRailHost} data-page-left-rail className={cn("min-h-0 rounded-t-2xl border border-b-0 border-cm-border-hi bg-cm-bg/30 light:bg-transparent [&>*>*>*]:rounded-t-2xl [&>*>*>*]:border-r-0!", leftOccupied ? "flex" : "hidden")} />
          </div>
          {/* Between the side columns (over the rail too in a narrow column): the lanes, and so the playhead, centre on the width left. */}
          {/* On top the panel stands above the dock (z-30), so its resize handle's lower half over the dock still takes the press. */}
          {twoDeck && (deckViewPosition === "top" || decksTop) && <div className={cn("min-w-0 [grid-row:1]", decksTop ? "relative z-40 [grid-column:1/4]" : railTop ? "[grid-column:2]" : "[grid-column:2/4]")}><DeckViewSlot dockHeight={stackHeight} onHeight={IGNORE_PANEL_HEIGHT} position="top" /></div>}
          {/* ground over the aurora so page text stays legible */}
          <PageMark decksTop={decksTop} />
          <main ref={mainRef} tabIndex={-1} className={decksTop ? "min-h-0 min-w-0 overflow-hidden bg-cm-bg/30 [grid-area:4/2] light:bg-transparent" : "min-h-0 min-w-0 overflow-hidden bg-cm-bg/30 [grid-area:2/2] light:bg-transparent"}>
            <PageRailContext.Provider value={rail}><PageLeftRailContext.Provider value={leftRail}>{children}</PageLeftRailContext.Provider></PageRailContext.Provider>
          </main>
          <div ref={railHost} data-page-rail className={cn("flex min-h-0 [grid-column:3] [&>*>*]:rounded-t-2xl", railRows)} />

          {twoDeck && deckViewPosition === "bottom" && !decksTop && <div className={cn("min-w-0 [grid-row:3]", under)}><DeckViewSlot dockHeight={stackHeight} onHeight={setPanelHeight} position="bottom" /></div>}

          {mixActive && <div className={cn(decksTop ? "min-w-0 [grid-row:2]" : "min-w-0 [grid-row:4]", under)}><MixStatusStrip /></div>}

          {/* the dock between the side columns, beside one of them, or under the whole window (dockSides) — a grid row, never overlays.
              On top: over the left column (after it in the document), so its bottom handle stays whole, with the top panel's
              soft shadow onto the page and a hairline at its lower edge. */}
          <div ref={dockRef} data-dock-sides={sides} className={cn(decksTop ? "relative z-30 min-w-0 [grid-row:3] shadow-[0_10px_24px_-12px_oklch(0_0_0/0.45)]" : "relative z-20 min-w-0 [grid-row:5]", under, dockCollapsed && "cm-dock-fill border-t border-cm-line/20 bg-cm-bg-2/35 backdrop-blur-xl dark:border-white/8 dark:bg-cm-bg-2/60")} style={{ height: `${dockHeight}px` }}>
            {/* The page's ground behind each rounded top corner (index.css `.cm-dock-wedge`; not shown outside the see-through). */}
            <span aria-hidden data-dock-wedge="left" className="cm-dock-wedge pointer-events-none absolute left-0 top-0 bg-cm-bg/30 light:bg-transparent" />
            <span aria-hidden data-dock-wedge="right" className="cm-dock-wedge pointer-events-none absolute right-0 top-0 bg-cm-bg/30 light:bg-transparent" />
            <DeckDock
              height={playerHeight}
              isDragging={isPlayerDragging}
              handleProps={playerHandleProps}
              collapsed={dockCollapsed}
              bare={one}
              top={decksTop}
            />
            <MixConductor />
            <button type="button" onClick={() => setDockCollapsed(!dockCollapsed)} aria-expanded={!dockCollapsed}
              aria-label={dockCollapsed ? "Εμφάνιση decks" : "Απόκρυψη decks"} title={dockCollapsed ? "Εμφάνιση decks" : "Απόκρυψη decks"}
              className="absolute right-2 top-0.5 z-50 flex size-5 items-center justify-center rounded text-cm-muted transition hover:bg-cm-cyan/10 hover:text-cm-cyan focus-visible:outline-2 focus-visible:outline-cm-cyan motion-safe:active:scale-95">
              {dockCollapsed !== decksTop ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            </button>
            {decksTop && <span aria-hidden data-dock-lower-edge className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-cm-border-hi" />}
          </div>
        </div>
        {one && <OneMount />}
        <MixAnnouncer />

        <Toaster
          theme={theme}
          // The bottom right corner (since 2026-12-03, the owner's choice): centred, a toast lay over the Settings
          // window and its buttons. Toasts time out; a task's outcome (TASK_RESULT_TOAST) stays until closed with the X.
          // Above the dock or at the foot of the right panel's column (`toastBottom` above), and above the nav bar while it
          // floats at the bottom (it stands 12 px over the dock and is about 46 px tall). On «Μία οθόνη» above the round mix button
          // at the foot of the set, or it could not be pressed while a toast shows.
          position="bottom-right"
          containerAriaLabel="Ειδοποιήσεις"
          // No key of the toasts' own: sonner's ⌥T unfolds the pile, takes the focus and stops the toasts' clocks, and on
          // «Μία οθόνη» ⌥T rates a track «δοκιμή» while a deck holds one. It also kept «altKey+T» in the region's name.
          hotkey={NO_TOAST_KEY}
          offset={one ? { bottom: 64, right: 16 } : { bottom: toastBottom, right: toastRight }}
          mobileOffset={one ? { bottom: 64, right: 16, left: 16 } : { bottom: toastBottom, right: toastRight, left: 16 }}
          // The widest a toast may get; each toast is as wide as its text needs (see `toast` below), against the
          // right edge of this (sonner sets `right: 0`; `ml-auto` does the same under 600 px, where it sets both sides).
          // pointer-events: a modal dialog (Settings) sets `none` on <body>, which toasts would inherit: their X and
          // actions stay clickable over it (SettingsDialog lets a click on a toast through without closing).
          style={{ "--width": "min(820px, calc(100vw - 2rem))", "--cm-toast-cap": "560px", pointerEvents: "auto" } as CSSProperties}
          // A loading toast turns the app's own ring (the owner, 2026-12-04: "nicer spinner"), not sonner's twelve bars.
          icons={{ loading: <StatusMark size={16} status="running" srText="" /> }}
          toastOptions={{
            unstyled: true,
            closeButtonAriaLabel: "Κλείσιμο",
            classNames: {
              // Frosted glass like the cards; toasts stacked behind the front one hide their content (no text bleed through the glass).
              toast:
                "cm-toast glass-strong backdrop-blur-[4px] ml-auto flex w-fit max-w-[min(var(--cm-toast-cap),100%)] min-w-[min(20rem,100%)] items-center gap-3 rounded-2xl border p-4 text-cm-text *:transition-opacity *:duration-200 data-[front=false]:data-[expanded=false]:*:opacity-0",
              content: "min-w-0 flex-1 space-y-1",
              title: "text-sm font-medium leading-relaxed",
              description: "text-xs leading-relaxed text-cm-muted",
              // A box of its own: sonner hangs its loader on the nearest positioned box, which without this is the toast
              // itself, so the spinner sat on the toast's top left corner (seen in the Mac app, 2026-12-04).
              icon: "relative flex size-5 shrink-0 items-center justify-center",
              success: "[&_[data-icon]]:text-cm-chartreuse",
              error: "border-cm-rose/35 [&_[data-icon]]:text-cm-rose",
              warning: "border-cm-amber/35 [&_[data-icon]]:text-cm-amber",
              info: "[&_[data-icon]]:text-cm-cyan",
              // Solar Void keeps ink text: cyan on cyan/12 is under AA at 12px there.
              actionButton: "rounded-md bg-cm-cyan/12 px-2.5 py-1 text-xs font-medium text-cm-text dark:text-cm-cyan ring-1 ring-inset ring-cm-cyan/30 transition-colors hover:bg-cm-cyan/20",
              cancelButton: "surface-field rounded-md border px-2 py-1 text-xs text-cm-muted",
              // `!`: sonner's dark-theme rule paints its own background and colour on the close button, even on unstyled toasts.
              closeButton: "order-last flex size-6 shrink-0 cursor-pointer items-center justify-center self-start rounded-md bg-transparent! text-cm-muted! transition-colors hover:bg-cm-cyan/10! hover:text-cm-text! focus-visible:outline-2 focus-visible:outline-cm-cyan",
            },
          }}
        />
      </div>
    </TooltipProvider>
    </MotionConfig>
  );
}
