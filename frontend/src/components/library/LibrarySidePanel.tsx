import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, type CSSProperties } from "react";
import { LEFT_PANEL_KEY } from "../../lib/pagePanels";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { FacetFilterPanel } from "../FacetFilterPanel";
import { ResizeHandle } from "../ui/ResizeHandle";
import { cn } from "../../lib/cn";
import { hasOpenSurface } from "../../lib/keyboardGuard";
import { getPref, isLibraryPanelTab, setPref, type LibraryPanelTab } from "../../lib/prefs";
import { useResizable } from "../../lib/useResizable";
import { Heart, HistoryIcon, UserRound, SlidersHorizontal } from "../../lib/icons";
import { LEFT_PANEL_WIDTH } from "../../lib/pageRail";
import type { MenuSource } from "../../lib/menus/entries";
import type { Track } from "../../lib/types";
import { PanelTabs } from "./PanelTabs";
import LibraryArtists from "./LibraryArtists";
import LibraryHistory from "./LibraryHistory";
import LibraryLists from "./LibraryLists";

export const LIBRARY_SIDE_PANEL_TITLE = "Φίλτρα, λίστες, καλλιτέχνες και ιστορικό";

/** The side panel's tabs, with the icons the toolbar's view toggle shows for them too, and the name its tooltip gives the
 *  panel while that tab is open («Απόκρυψη καλλιτεχνών»; the owner, 2026-12-10: it said «φίλτρων» on every tab). */
export const LIBRARY_PANEL_TAB_LABELS: { value: LibraryPanelTab; label: string; icon: typeof SlidersHorizontal; panelName: string }[] = [
  { value: "filters", label: "Φίλτρα", icon: SlidersHorizontal, panelName: "φίλτρων" },
  { value: "lists", label: "Λίστες", icon: Heart, panelName: "λιστών" },
  { value: "artists", label: "Καλλιτέχνες", icon: UserRound, panelName: "καλλιτεχνών" },
  { value: "history", label: "Ιστορικό", icon: HistoryIcon, panelName: "ιστορικού" },
];

/** Static beside the track list from `lg` (the handle shows); below it the panel overlays the list. */
export const LIBRARY_PANEL_STATIC_QUERY = "(min-width: 64rem)";
const STATIC_QUERY = LIBRARY_PANEL_STATIC_QUERY;

/**
 * The Library side panel between the main sidebar and the track list.
 * It owns the aside, its width and resize handle, and the tab row; each tab owns its header, padding and
 * scrolling list. Tabs stay mounted (closed too); a tab is `active` only while it shows.
 */
export function LibrarySidePanel({
  railed = false, open, onWidth, tab, draft, applied, onApply, onOpenArtist, onClearArtists, onOpenFullPage,
  selectedId, onSelect, onSetSaved, trackMenu, returnFocus, list, when, onList,
}: {
  /** In the shell's left column (no sidebar column shown): static at its own width, from under the top bar down. */
  railed?: boolean;
  open: boolean;
  onWidth(px: number): void;
  tab: LibraryPanelTab;
  draft: string;
  applied: string;
  onApply(next: string): void;
  onOpenArtist(name: string, add?: boolean): void;
  onClearArtists(): void;
  onOpenFullPage(kind: "artists" | "history"): void;
  selectedId?: number;
  onSelect(trackId: number): void;
  onSetSaved(): void;
  /** The track menu for the «Ιστορικό» plays. */
  trackMenu?: MenuSource<Track>;
  /** The toolbar button of the shown tab, focused when Escape closes the overlay. */
  returnFocus(): HTMLElement | null;
  /** «Λίστες»: the list its view shows (null: none, or another view), what its Likes are narrowed to, and a pick. */
  list: string | null;
  when: string | null;
  onList(id: string, when?: string | null): void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const openFullArtists = useCallback(() => onOpenFullPage("artists"), [onOpenFullPage]);
  const openFullHistory = useCallback(() => onOpenFullPage("history"), [onOpenFullPage]);
  const { size, isDragging, handleProps } = useResizable({
    direction: "horizontal",
    // The compact tabs show only the active caption. 270 px is the minimum and the default.
    initial: LEFT_PANEL_WIDTH,
    min: LEFT_PANEL_WIDTH,
    max: 440,
    storageKey: "cm:library-panel-width",
    // A click on the handle hides the panel; a drag resizes it.
    onClick: () => setPref("libraryFacetPanel", { ...getPref("libraryFacetPanel"), open: false }),
  });
  useLayoutEffect(() => onWidth(size), [onWidth, size]);

  // Overlay only: Escape closes the panel unless something else (a menu, a select, a dialog or drawer) owns it.
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || railed || window.matchMedia(STATIC_QUERY).matches) return;
    if (hasOpenSurface() || document.querySelector('[role="dialog"]:not([data-state="closed"])')) return;
    const active = document.activeElement;
    const hadFocus = active === null || active === document.body || (panelRef.current?.contains(active) ?? false);
    setPref("libraryFacetPanel", { ...getPref("libraryFacetPanel"), open: false });
    if (hadFocus) returnFocus()?.focus();
  });
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => onEscape(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <aside
      ref={panelRef}
      id="library-facet-panel"
      aria-label={LIBRARY_SIDE_PANEL_TITLE}
      style={{ "--library-panel-width": `${size}px` } as CSSProperties}
      className={cn(
        open ? "flex" : "hidden",
        "shrink-0 flex-col border-r border-cm-border",
        railed
          ? "relative w-[var(--library-panel-width)] bg-cm-bg-2/40"
          // The in-page overlay sits over the table's floating controls and under its drawers.
          : ["absolute inset-y-0 left-0 z-[35] w-[min(var(--library-panel-width),calc(100%-48px))] bg-cm-bg shadow-xl",
            "lg:relative lg:z-auto lg:w-[max(270px,min(var(--library-panel-width),calc(100%-16rem)))] lg:bg-cm-bg-2/40 lg:shadow-none"],
      )}
    >
      <Tabs
        value={tab}
        onValueChange={value => {
          if (isLibraryPanelTab(value)) setPref("libraryFacetPanel", { ...getPref("libraryFacetPanel"), tab: value });
        }}
        className="min-h-0 flex-1 gap-0"
      >
        <div className="shrink-0 border-b border-cm-border px-3 py-2.5">
          <PanelTabs compact tabs={LIBRARY_PANEL_TAB_LABELS} value={tab} ariaLabel="Καρτέλες πλαϊνής στήλης" />
        </div>
        {/* Each tab starts with a focusable control, so its tabpanel is not a (ringless) tab stop of its own. */}
        <TabsContent value="filters" forceMount tabIndex={-1} className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">
          <FacetFilterPanel active={open && tab === "filters"} draft={draft} applied={applied} onApply={onApply} />
        </TabsContent>
        <TabsContent value="lists" forceMount tabIndex={-1} className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">
          <LibraryLists active={open && tab === "lists"} current={list} when={when} onOpen={onList} />
        </TabsContent>
        <TabsContent value="artists" forceMount tabIndex={-1} className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">
          <LibraryArtists active={open && tab === "artists"} appliedQuery={applied} onOpenArtist={onOpenArtist}
            onClearArtists={onClearArtists} onOpenFullPage={openFullArtists} />
        </TabsContent>
        <TabsContent value="history" forceMount tabIndex={-1} className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">
          <LibraryHistory active={open && tab === "history"} selectedId={selectedId} onSelect={onSelect}
            onSetSaved={onSetSaved} onOpenFullPage={openFullHistory} trackMenu={trackMenu} />
        </TabsContent>
      </Tabs>
      <ResizeHandle
        orientation="vertical"
        isDragging={isDragging}
        ariaLabel="Αλλαγή πλάτους πλαϊνής στήλης"
        className={cn("absolute inset-y-0 -right-1.5 z-30", railed ? "flex" : "hidden lg:flex")}
        collapse={{ side: "right", shortcut: LEFT_PANEL_KEY }}
        {...handleProps}
      />
    </aside>
  );
}
