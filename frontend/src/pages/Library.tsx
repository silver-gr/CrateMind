import { preferenceStorage } from "../lib/preferenceStorage";
import { resolveActiveSet, type SetsState } from "../lib/activeSet";
import { setOpenTrack } from "../lib/openTrack";
import { memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useTransition, type CSSProperties } from "react";
import { createPortal, flushSync } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import TrackTable, { STALE_DIM, STALE_FADE, type TrackTableHandle } from "../components/TrackTable";
import ProfileEditor, { SUBSTYLES } from "../components/ProfileEditor";
import SoundCloudReviewDrawer from "../components/SoundCloudReviewDrawer";
import { BulkTagBar } from "../components/BulkTagBar";
import { SmartChip } from "../components/ui/SmartChip";
import { EmptyState } from "../components/ui/EmptyState";
import { ReadFailure } from "../components/ui/ReadFailure";
import { readWithTimeout } from "../lib/readWithTimeout";
import { GlassPanel } from "../components/ui/GlassPanel";
import { ResizeHandle } from "../components/ui/ResizeHandle";
import { Kbd } from "../components/ui/KeyboardHint";
import { NumberCount } from "../components/ui/NumberCount";
import { useResizable } from "../lib/useResizable";
import { useMediaQuery } from "../lib/useMediaQuery";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import ActiveSetPanel from "../components/library/ActiveSetPanel";
import LibraryCrates from "../components/library/LibraryCrates";
import { LibraryDrawer } from "../components/library/LibraryDrawer";
import { StatusPanel } from "../components/library/StatusPanel";
import { CONTINUE_DRAWER_WIDTH, ContinuePanel } from "../components/library/ContinuePanel";
import { LIBRARY_PANEL_STATIC_QUERY, LIBRARY_PANEL_TAB_LABELS, LIBRARY_SIDE_PANEL_TITLE, LibrarySidePanel } from "../components/library/LibrarySidePanel";
import { PanelTabs } from "../components/library/PanelTabs";
import { LibraryViewSwitch } from "../components/library/LibraryViewSwitch";
import { BarIcon, useIconPlay } from "../components/layout/BarIcons";
import { LibraryViewHost } from "../components/library/LibraryViewHost";
import { libraryView, libraryViews, type LibraryViewId } from "../lib/libraryViews";
import { LIBRARY_PARTS, isLibraryDrawerPart, libraryPartDrawerId, type LibraryDrawerPart, type LibraryPartToggle } from "../lib/libraryParts";
import { DeckMatchFabs } from "../components/library/DeckMatchFabs";
import { FAB, FAB_PLAIN, LibraryActionFab, SaveSearchFab, ScanMusicFab, SoundCloudReviewFab } from "../components/library/LibraryActionFabs";
import { TableSizeButton } from "../components/library/TableSizeButton";
import { NamesQuickFilters } from "../components/NamesQuickFilters";
import { PinnedCrateChips } from "../components/library/PinnedCrateChips";
import FlowFinderPanel from "../components/FlowFinderPanel";
import SimilarSoundPanel from "../components/SimilarSoundPanel";
import { SIMILAR_TITLE } from "../lib/similarSound";
import { familyToken } from "../lib/soundFamilies";
import { api } from "../lib/api";
import { useSetTrackAddition } from "../lib/useSetTrackAddition";
import { hasProviderWorkflows, useCapabilities } from "../lib/capabilities";
import { isTypingTarget } from "../lib/keyboardGuard";
import { BROWSE_FOCUS_CLASS, focusBrowseList, useBrowseList } from "../lib/browseTarget";
import { Archive, BarChart3, Calendar, ChevronsDown, ChevronsUp, CircleDot, Ear, Flame, Folder, Gauge, KeyRound, Layers, List, ListFilter, ListMusic, Loader2, Music2, Search, SplitView, Tags, Waypoints, Workflow, X } from "../lib/icons";
import { FADE_IN } from "../lib/fadeIn";
import { Tip } from "../components/ui/tooltip";
import { useActiveDeckKey } from "../lib/activeDeckKey";
import { usePlayer, type DeckId } from "../lib/player";
import { chipParts, parseQueryChips } from "../lib/queryChips";
import { notifyFacetsChanged, useFacets } from "../lib/facets";
import { libraryPlaceholder, libraryPresets } from "../lib/profileCopy";
import { getPref, isLibraryPanelTab, setPref, usePref } from "../lib/prefs";
import { toggleToolbarTab, type LibraryToolbarTab } from "../lib/libraryToolbar";
import { watchLibraryViewsShape } from "../lib/seeThrough";
import { facetTokenActive, setFieldValues } from "../lib/queryGrammar";
import { artistPickQuery } from "../lib/libraryArtists";
import { applyPick, librarySuggestions, trackEntries } from "../lib/searchSuggest";
import { askSuggestion } from "../lib/askLibrary";
import { useArtistNames, useSearchSuggest } from "../lib/useSearchSuggest";
import { SuggestionsAnchor } from "../components/SearchSuggestions";
import { mapMenu } from "../lib/menus/entries";
import { trackLine } from "../lib/menus/trackMenu";
import { handOffTracks, PREP_MAX } from "../lib/prepQueue";
import { openPrep } from "../lib/prepWindow";
import { useTrackMenu, type TrackMenuSubject } from "../lib/menus/useTrackMenu";
import { columnMenuEntries } from "../lib/menus/columnMenu";
import { tablePreferenceStore, useTablePreferences } from "../lib/useTablePreferences";
import { cn } from "../lib/cn";
import { ANALYSIS_FINISHED, BPM_UPDATED, applyBpmFields, queryFollowsUpdate, type BpmUpdatedDetail } from "../lib/bpmUpdates";
import { sortTracks, type SortKey } from "../lib/trackSort";
import { hasSortToken, librarySideBySide, totalDurationLabel } from "../lib/libraryExtras";
import { INSPECTOR_WIDTH, LEFT_PANEL_WIDTH, PageLeftRail, PageRail, PageRailContext, useLeftRailShown } from "../lib/pageRail";
import { RIGHT_PANEL_KEY, usePagePanel } from "../lib/pagePanels";
import SetSplitColumn from "../components/library/SetSplitColumn";
import { SplitMixControls } from "../components/library/SplitMixControls";
import LibrarySplitColumn from "../components/library/LibrarySplitColumn";
import SetPaneDrawer from "../components/library/SetPaneDrawer";
import TaggingQueuePage from "./TaggingQueue";
import { isPaneDrawerId, panelToFold, SPLIT_PARTS, splitRoom, type PaneDrawerId, type PaneDrawerSpec, type PaneLayout } from "../lib/librarySplit";
import { useSessionPlays } from "../lib/useSessionPlays";
import { useAuditionAt } from "../lib/auditionAt";
import { useSoundSort } from "../lib/useSoundSort";
import { sortBySound, soundOrderNote } from "../lib/soundSort";
import { beginBlankFetch, blankList, rememberBlankScroll, storeBlankList } from "../lib/libraryListCache";
import { METADATA_IMPORTED } from "../lib/metadataImport";
import { countLabel, cutNotice, isCut, loadCapped } from "../lib/libraryLimit";
import { TRACKS_REMOVED, type TracksRemovedDetail } from "../lib/libraryRemoval";
import { useLibraryRemoval } from "../lib/useLibraryRemoval";
import { PROFILE_UPDATED, patchTrackProfile, type ProfileUpdatedDetail } from "../lib/fastRating";
import { TRACK_TAGS_CHANGED, type TrackTagsChangedDetail } from "../lib/profileUpdates";
import { GROUP_KEYS, flattenGroups, foldedOf, groupTracks, initialFolding, stepVisible, toggleFolding, type GroupFolding, type GroupKey } from "../lib/libraryGrouping";
import { axisLabel } from "../lib/labels";
import { announceProfile } from "../lib/profileUpdates";
import { queueRowFields } from "../lib/queuePaging";
import { stillShown } from "../lib/selection";
import { djBulkFields } from "../lib/bulkFields";
import { applyBulkProfile } from "../lib/bulkUndo";
import { LIBRARY_COLUMNS, columnLabel, type LibraryColumnId } from "../lib/tablePreferences";
import type { DJSet, SearchMembership, SoundCloudSummary, SoundCloudTrackDetail, Track } from "../lib/types";

type SidebarTab = "track" | "sets";
type PageDrawerId = "flow" | "sound" | LibraryDrawerPart;
type SearchMode = "closed" | "open" | "filters-dismissed";

export function libraryPresetsOpen(toolbarTab: LibraryToolbarTab | null, searchMode: SearchMode): boolean {
  return toolbarTab === "presets" || searchMode === "open";
}

const SIDEBAR_TABS: { value: SidebarTab; label: string; icon: typeof Search }[] = [
  { value: "track", label: "Track", icon: Music2 },
  { value: "sets", label: "Set", icon: ListMusic },
];

const NO_COLLAPSED: ReadonlySet<string> = new Set();
/** How long «Εμφάνιση στη συλλογή» keeps its row lit (the owner: about a second); `.cm-row-flash` in index.css fades over it. */
const ROW_FLASH_MS = 1200;
/** The «Προτάσεις» drawer: wide enough for three suggestion cards in a row (its panel's third column starts at 54rem). */
const FLOW_DRAWER_WIDTH = 950;
const DJ_ONLY_GROUPS: ReadonlySet<GroupKey> = new Set(["role", "substyle"]);

/** Scroll-edge markers for the aside's `scroll-fade-y` mask. */
function markScrollEdges(el: HTMLElement) {
  const topVal = el.scrollTop <= 2 ? "true" : "false";
  const btmVal = el.scrollTop + el.clientHeight >= el.scrollHeight - 2 ? "true" : "false";
  if (el.dataset.atTop !== topVal) el.dataset.atTop = topVal;
  if (el.dataset.atBottom !== btmVal) el.dataset.atBottom = btmVal;
}

/** How many columns of the «Έτοιμα φίλτρα» grid a chip takes, from its name's length (about 6.6 px a letter at 12 px). */
export function presetSpan(label: string, icon = false): 1 | 2 | 3 {
  return Math.min(3, Math.max(1, Math.ceil((label.length * 6.6 + (icon ? 50 : 34)) / 94))) as 1 | 2 | 3;
}
// Important, so they win over the grid's own default (two columns) for the chips of other components.
const PRESET_SPAN = { 1: "col-span-1!", 2: "col-span-2!", 3: "col-span-3!" } as const;

/** «Ομαδοποίηση»'s choices each carry the glyph the app uses for that field elsewhere (the track menu's «Κατάσταση» and
 *  «BPM», the nav bar's «Energy» and «Key», the crate card's box); only in the list, the field keeps its own. */
const GROUP_ICON: Record<GroupKey, typeof List> = {
  none: List, status: CircleDot, energy: BarChart3, role: Waypoints, substyle: Tags, bpm: Gauge, key: KeyRound,
  genre: Music2, year: Calendar, folder: Folder, crates: Archive,
};

// The «Αξιολόγηση» part takes only `embedded` and `shown`, so a Library render (a view switch, a keystroke) skips it.
// Unmemoised it rendered again inside every view switch's transition and made the switch lag beside it (2026-12-14).
const TaggingQueue = memo(TaggingQueuePage);

export default function Library() {
  const { addToSet, addManyToSet, duplicateDialog } = useSetTrackAddition();
  const capabilities = useCapabilities();
  const providerWorkflows = hasProviderWorkflows(capabilities);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const appliedQuery = params.get("q") ?? "";
  const [facetPanel] = usePref("libraryFacetPanel");
  // The toolbar's open section, kept across visits like the side panel and the grouping.
  const [toolbarTab, setToolbarTab] = usePref("libraryToolbarTab");
  const [profile] = usePref("libraryProfile");
  const isDj = profile === "dj";
  // The view drawn in the table's place (`?view=`); the table for none, an unknown id, or one this profile hides.
  const libView = libraryView(params.get("view"), profile);
  const inView = libView !== "table";
  // Energy, Key, Tags and Phrases read the Library's search, so its controls stay with them; the others ignore it.
  const viewUsesQuery = !inView || libraryViews(profile).some(item => item.id === libView && item.usesQuery);
  const [tab, setTab] = useState<SidebarTab>(() => {
    const initial = params.get("tab");
    return initial === "sets" ? "sets" : "track";
  });
  const [drawer, setDrawer] = useState<PageDrawerId | null>(null);
  const [paneDrawer, setPaneDrawer] = useState<PaneDrawerId | null>(null);
  const [paneLayout, setPaneLayout] = useState<PaneLayout>({ mode: null, covered: false });
  const [drawerHost, setDrawerHost] = useState<HTMLDivElement | null>(null);
  const [cratesMounted, setCratesMounted] = useState(false);
  const paneDrawerRef = useRef(paneDrawer);
  paneDrawerRef.current = paneDrawer;
  const [crateRevision, setCrateRevision] = useState(0);
  const [pinRevision, setPinRevision] = useState(0);
  // «Ομαδοποίηση»: the persisted choice; a failed first crate fetch falls back to «Καμία» here only.
  const [storedGroupBy, setStoredGroupBy] = usePref("libraryGroupBy");
  const [keyFormat] = usePref("keyFormat");
  const [crateFallback, setCrateFallback] = useState(false);
  const groupBy: GroupKey = !GROUP_KEYS.includes(storedGroupBy) || (!isDj && DJ_ONLY_GROUPS.has(storedGroupBy))
    || (storedGroupBy === "crates" && crateFallback) ? "none" : storedGroupBy;
  const [collapsedGroups, setCollapsedGroups] = useState<GroupFolding>(() => initialFolding("none"));
  const [membership, setMembership] = useState<SearchMembership[] | null>(null);
  // Bumped by track and crate mutations; membership covers the whole library, so a query change does not refetch.
  const [membershipRevision, setMembershipRevision] = useState(0);
  const bumpMembership = useCallback(() => setMembershipRevision(r => r + 1), []);
  const hasMembership = useRef(false);
  const flowButtonRef = useRef<HTMLButtonElement>(null);
  const soundButtonRef = useRef<HTMLButtonElement>(null);
  const { facets } = useFacets();
  // A return to the blank list shows the cached rows at once; the mount effect refreshes them in the background.
  const [tracks, setTracks] = useState<Track[]>(() => blankList(appliedQuery)?.rows ?? []);
  // How many tracks match in all; more than the rows when the list stopped at its cap (null: cut, count unknown).
  const [total, setTotal] = useState<number | null>(() => {
    const cached = blankList(appliedQuery);
    return cached?.total === undefined ? cached?.rows.length ?? 0 : cached.total;
  });
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [selected, setSelected] = useState<SoundCloudTrackDetail | null>(null);
  const selectedIdRef = useRef<number | null>(null);
  selectedIdRef.current = selected?.track.id ?? null;
  const [selectionLoading, setSelectionLoading] = useState(false);
  const [profileFooter, setProfileFooter] = useState<HTMLDivElement | null>(null);
  const selectionRequest = useRef(0);
  const [loading, setLoading] = useState(() => blankList(appliedQuery) === null);
  const [queryPending, startQuery] = useTransition();
  const [listFailed, setListFailed] = useState(false);
  const [verifiedQuery, setVerifiedQuery] = useState<string | null>(() => blankList(appliedQuery) ? appliedQuery : null);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" } | null>(() => {
    try {
      const stored = preferenceStorage.getItem("cratemind:library-sort");
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  const [sets, setSets] = useState<DJSet[]>([]);
  // Until the list is read `sets` is empty, which must not read as «no sets»; a failed refresh of a shown list keeps it.
  const [setsState, setSetsState] = useState<SetsState>("loading");
  // The one active set: the set open last in «Χτίσιμο set» (`Prefs.setsLastId`), else the newest; picking one here
  // writes the same preference, so Set Builder opens it next.
  const [lastSetId] = usePref("setsLastId");
  const activeSet = resolveActiveSet(sets, lastSetId);
  const activeSetId = activeSet?.id ?? null;
  const activeSetTitle = activeSet?.title ?? null;
  const chooseActiveSet = useCallback((id: number) => setPref("setsLastId", id), []);
  const [nameDialog, setNameDialog] = useState<{ kind: "set" } | { kind: "crate"; query: string } | null>(null);
  const [nameInput, setNameInput] = useState("");
  const nameInputId = useId();
  const [savingName, setSavingName] = useState(false);
  const [soundCloudSummary, setSoundCloudSummary] = useState<SoundCloudSummary | null>(null);
  const [soundCloudReviewOpen, setSoundCloudReviewOpen] = useState(false);
  const { play, load: loadDeck } = usePlayer();
  const { key: deckKey } = useActiveDeckKey();
  const auditionAt = useAuditionAt();
  const sessionPlays = useSessionPlays();
  const tableRef = useRef<TrackTableHandle>(null);
  const [revealing, setRevealing] = useState<{ id: number; stale: Track[] | null } | null>(null);
  const [flash, setFlash] = useState<{ id: number } | null>(null);
  const tableBox = useRef<HTMLDivElement>(null);
  const viewsBar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => watchLibraryViewsShape(viewsBar.current), []);
  // The floating search is a round button until it has the focus (a click, or anything that focuses its field).
  const [searchMode, setSearchMode] = useState<SearchMode>("closed");
  const searchOpen = searchMode !== "closed";
  const searchGlyph = useIconPlay();
  const presetsGlyph = useIconPlay();
  // A view that ignores the search hides its controls: the search folds with them.
  useEffect(() => {
    if (viewUsesQuery) return;
    setSearchMode("closed");
  }, [viewUsesQuery]);
  // The floating layer's own height, for the room the table leaves after its last row.
  const floatBox = useRef<HTMLDivElement>(null);
  const [floatHeight, setFloatHeight] = useState(0);
  useLayoutEffect(() => {
    const box = floatBox.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const note = () => setFloatHeight(box.offsetHeight);
    note();
    const observer = new ResizeObserver(note);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const inspectorRef = useRef<HTMLElement>(null);

  const {
    size: rightPanelWidth,
    isDragging: isRightDragging,
    handleProps: rightHandleProps,
  } = useResizable({
    direction: "horizontal",
    initial: INSPECTOR_WIDTH,
    min: 280,
    max: 500,
    storageKey: "cm:library-sidebar-width",
    reverse: true,
    onClick: () => setPref("libraryInspectorHidden", true),
  });
  // The top bar's buttons show and hide the two panels; the inspector's state is a preference like the side panel's.
  const [inspectorHidden, setInspectorHidden] = usePref("libraryInspectorHidden");
  const [splitPref] = usePref("librarySplit");
  const [splitPart] = usePref("librarySplitPart");
  const splitLabels = SPLIT_PARTS[splitPart];
  const [keep, setKeep] = useState<"left" | "right" | null>(null);
  const toggleSplit = useCallback(() => {
    const opening = !getPref("librarySplit");
    if (opening) setKeep(null);
    setPref("librarySplit", opening);
  }, []);
  usePagePanel("split", splitLabels.title, splitLabels.name, splitPref, toggleSplit, SplitView);

  // Wide enough, the inspector sits beside the table in the shell's right rail (so beside a dock in the page column it runs to
  // the window's bottom, as in Set Builder); narrower, it stacks under the table in the page. The page's own width leaves out a
  // railed inspector, so the switch point stays where it was while the inspector lived in the page. The same holds for the left
  // panel, which takes the shell's left column while no sidebar column is shown and the page is wide.
  const rightRail = useContext(PageRailContext);
  const leftRailShown = useLeftRailShown();
  // Under `lg` the panel overlays the table rather than taking width from it, so it stays in the page there.
  const panelStatic = useMediaQuery(LIBRARY_PANEL_STATIC_QUERY);
  const pageRef = useRef<HTMLDivElement>(null);
  const closePane = useCallback(() => {
    const focusedDrawer = document.activeElement?.closest<HTMLElement>("[data-set-pane-drawer]");
    if (focusedDrawer && pageRef.current?.contains(focusedDrawer)) {
      const toggle = pageRef.current.querySelector<HTMLButtonElement>(`button[aria-controls="${focusedDrawer.id}"]`);
      toggle?.focus({ preventScroll: true });
      if (document.activeElement !== toggle) {
        viewsBar.current?.querySelector<HTMLButtonElement>('[data-library-part-toggle="set"]')?.focus({ preventScroll: true });
      }
    }
    setPaneDrawer(null);
  }, []);
  const openPane = useCallback((id: PaneDrawerId, keep: "left" | "right" | null = null) => {
    setKeep(keep);
    if (getPref("librarySplitPart") !== "set") setPref("librarySplitPart", "set");
    if (!getPref("librarySplit")) setPref("librarySplit", true);
    setDrawer(null);
    if (id === "crates") setCratesMounted(true);
    setPaneDrawer(id);
  }, []);
  const togglePane = useCallback((id: PaneDrawerId) => {
    if (paneDrawerRef.current === id) closePane();
    else openPane(id);
  }, [closePane, openPane]);
  const openPageDrawer = useCallback((id: PageDrawerId) => {
    closePane();
    setDrawer(id);
  }, [closePane]);
  useEffect(() => {
    if (!splitPref || splitPart !== "set") {
      setPaneDrawer(null);
      setCratesMounted(false);
    }
  }, [splitPref, splitPart]);
  const [wide, setWide] = useState(true);
  // The width available to the page and its rails while the split is on (0 = off or not measured yet).
  const [available, setAvailable] = useState(0);
  const [leftWidth, setLeftWidth] = useState(LEFT_PANEL_WIDTH);
  const [leftRailBorder, setLeftRailBorder] = useState(0);
  const leftRailed = leftRailShown && wide && panelStatic;
  useLayoutEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    const leftRail = document.getElementById("library-facet-panel")?.closest<HTMLElement>("[data-page-left-rail]");
    // Measure the page and the space the rails occupy together. A fold transfers width from the rail to the page.
    const update = () => {
      const leftOut = leftRail?.getBoundingClientRect().width ?? 0;
      const track = rightRail?.querySelector("[data-library-track-column]");
      const rightOut = track?.getBoundingClientRect().width ?? 0;
      const pageAndLeft = el.getBoundingClientRect().width + leftOut;
      setWide(librarySideBySide(pageAndLeft, rightOut, Boolean(track)));
      setAvailable(splitPref ? Math.round(pageAndLeft + rightOut) : 0);
      // The left rail's border takes space with the panel, including when a stored width is about to be restored.
      const border = splitPref && leftRail ? getComputedStyle(leftRail) : null;
      setLeftRailBorder(border ? parseFloat(border.borderLeftWidth) + parseFloat(border.borderRightWidth) : 0);
    };
    update(); // before the first paint, so the inspector never starts in the wrong place
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    if (leftRail) observer.observe(leftRail);
    if (rightRail) observer.observe(rightRail);
    return () => observer.disconnect();
  }, [leftRailed, rightRail, splitPref]);
  const prefLeft = facetPanel.open && leftRailed ? leftWidth + leftRailBorder : null;
  const prefRight = !inspectorHidden && wide ? rightPanelWidth : null;
  const folded = splitPref && available > 0 ? panelToFold({ available, left: prefLeft, right: prefRight, keep }) : null;
  const leftFolded = folded === "left" || folded === "both";
  const trackFolded = folded === "right" || folded === "both";
  const leftShown = facetPanel.open && !leftFolded;
  const trackShown = !inspectorHidden && !trackFolded;
  const pageWidth = available - (leftShown ? prefLeft ?? 0 : 0) - (trackShown ? prefRight ?? 0 : 0);
  const room = splitRoom(pageWidth);
  const splitShown = splitPref && wide && room !== null;
  const tagShown = splitShown && splitPart === "tag";

  // The left button wears its open tab's glyph and name. Both buttons explain a temporary fold.
  const openTab = LIBRARY_PANEL_TAB_LABELS.find(item => item.value === facetPanel.tab);
  const leftName = openTab?.panelName ?? "φίλτρων";
  const trackName = "στοιχείων track";
  const foldedName = (name: string) => `${name} · κρύφτηκε για να χωρέσει η στήλη ${splitLabels.name}`;
  usePagePanel("left", LIBRARY_SIDE_PANEL_TITLE, leftFolded ? foldedName(leftName) : leftName, leftShown, () => {
    if (leftFolded) { setKeep("left"); return; }
    const now = getPref("libraryFacetPanel");
    if (!now.open) setKeep("left");
    setPref("libraryFacetPanel", { ...now, open: !now.open });
  }, openTab?.icon);
  usePagePanel("right", "Track και Set", trackFolded ? foldedName(trackName) : trackName, trackShown, () => {
    if (trackFolded) { setKeep("right"); return; }
    if (inspectorHidden) setKeep("right");
    setInspectorHidden(!inspectorHidden);
  });

  const listRequest = useRef<AbortController | null>(null);
  const listMounted = useRef(false);
  const appliedRef = useRef(appliedQuery);
  appliedRef.current = appliedQuery;
  useEffect(() => {
    listMounted.current = true;
    return () => {
      listMounted.current = false;
      listRequest.current?.abort();
    };
  }, []);
  const load = useCallback(async (q: string, background = false) => {
    if (!listMounted.current || q !== appliedRef.current) return;
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    if (!background) setLoading(true);
    setListFailed(false);
    try {
      const ticket = q === "" ? beginBlankFetch() : 0;
      // At most LIBRARY_LIST_CAP rows; a bigger library is counted, so the page can say how many it is not showing.
      const fetched = await loadCapped(q,
        (query, limit) => readWithTimeout(signal => api.listTracks(query, limit, 0, undefined, signal), request.signal),
        query => readWithTimeout(signal => api.trackCount(query, undefined, signal), request.signal),
      );
      if (request.signal.aborted || q !== appliedRef.current) return;
      const rows = q === "" ? storeBlankList(fetched.rows, ticket, fetched.total) : fetched.rows;
      setTracks(rows);
      setTotal(fetched.total);
      setVerifiedQuery(q);
      return rows;
    } catch {
      if (!request.signal.aborted && q === appliedRef.current) setListFailed(true);
    } finally {
      if (!request.signal.aborted && q === appliedRef.current) setLoading(false);
    }
  }, []);

  // Honor ?q= from deep links (re-runs when the query changes, not on other params).
  useEffect(() => {
    setQuery(appliedQuery);
    setSelectedIds(new Set());
    const cached = blankList(appliedQuery);
    // The cached blank list is a large render: in the same transition, so the old rows stay dimmed until it is drawn.
    if (cached) startQuery(() => {
      setTracks(cached.rows);
      setTotal(cached.total === undefined ? cached.rows.length : cached.total);
      setVerifiedQuery(appliedQuery);
      setLoading(false);
    });
    load(appliedQuery, cached !== null);
  }, [appliedQuery, load]);

  // The blank list's scroll offset comes back once on a return, and is kept when the page leaves it.
  useLayoutEffect(() => {
    // Not with a grouping: groups open again on a return, so the same offset would point at other tracks.
    const top = groupBy === "none" ? blankList(appliedQuery)?.scrollTop : undefined;
    if (top) tableRef.current?.restoreScroll(top);
    // Mount only: a query change starts the table at the top, as before.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => () => {
    const top = tableRef.current?.scrollTop();
    if (appliedRef.current === "" && top !== undefined) rememberBlankScroll(top);
  }, []);

  // The one place a stored id whose set is gone is healed: only with a list that was read.
  const applySets = useCallback((rows: DJSet[]) => {
    setSets(rows);
    setSetsState("ready");
    const next = resolveActiveSet(rows, getPref("setsLastId"))?.id ?? null;
    if (next !== getPref("setsLastId")) setPref("setsLastId", next);
  }, []);
  // Each list read takes a number and only the newest one's answer is applied, so a read issued before «Νέο set» never
  // overwrites the new set or the active set (a create takes a number too).
  const setsRead = useRef(0);
  const readSets = useCallback(async (): Promise<DJSet[] | null> => {
    const n = ++setsRead.current;
    const rows = await api.listSets();
    return n === setsRead.current ? rows : null;
  }, []);
  const refreshSets = useCallback(() => {
    const request = readSets();
    const revision = setsRead.current;
    request.then(rows => {
      if (rows && revision === setsRead.current) applySets(rows);
    }).catch(() => {
      if (revision !== setsRead.current) return;
      setSetsState(state => (state === "ready" ? state : "failed"));
      toast.error("Αποτυχία φόρτωσης sets");
    });
  }, [applySets, readSets]);
  const upsertSet = useCallback((set: DJSet) => {
    setsRead.current += 1;
    setSets(current => current.some(row => row.id === set.id)
      ? current.map(row => row.id === set.id ? set : row)
      : [set, ...current]);
    refreshSets();
  }, [refreshSets]);
  // Deleted sets leave the list at once (no preference is written for them), then the list is read again.
  const onSetsChanged = useCallback((deleted?: number[]) => {
    if (deleted?.length) setSets(current => current.filter(set => !deleted.includes(set.id)));
    refreshSets();
  }, [refreshSets]);
  useEffect(() => {
    if (tab === "sets") refreshSets();
  }, [tab, refreshSets]);
  useEffect(() => {
    refreshSets();
  }, [refreshSets]);

  // A tab switch starts the aside at the top, with fresh fade markers for the new content.
  useLayoutEffect(() => {
    const el = inspectorRef.current;
    if (!el) return;
    el.scrollTop = 0;
    markScrollEdges(el);
  }, [tab]);

  // A manual «×½ / ×2» patches the row and the side card; a `bpm:` filter reloads quietly so the track can leave it.
  useEffect(() => {
    function onBpmUpdated(e: Event) {
      const detail = (e as CustomEvent<BpmUpdatedDetail>).detail;
      if (!detail) return;
      const { trackId, fields } = detail;
      setTracks(rows => rows.map(row => (row.id === trackId ? applyBpmFields(row, fields) : row)));
      setSelected(current => (current?.track.id === trackId ? { ...current, track: applyBpmFields(current.track, fields) } : current));
      bumpMembership();
      const q = params.get("q") ?? "";
      if (queryFollowsUpdate(q, fields)) void load(q, true);
    }
    window.addEventListener(BPM_UPDATED, onBpmUpdated);
    return () => window.removeEventListener(BPM_UPDATED, onBpmUpdated);
  }, [params, load, bumpMembership]);

  // A profile write anywhere (a deck's rating, /tag, a bulk edit, the track menu) patches the row and the side card.
  useEffect(() => {
    function onProfileUpdated(e: Event) {
      const detail = (e as CustomEvent<ProfileUpdatedDetail>).detail;
      if (!detail?.patch) return;
      const { trackId, patch } = detail;
      setTracks(rows => {
        const i = rows.findIndex(row => row.id === trackId);
        if (i < 0) return rows;
        const next = rows.slice();
        next[i] = patchTrackProfile(rows[i], patch);
        return next;
      });
      setSelected(current => (current?.track.id === trackId
        ? { ...current, track: patchTrackProfile(current.track, patch), profile: { ...(current.profile ?? { track_id: trackId }), ...patch } }
        : current));
    }
    window.addEventListener(PROFILE_UPDATED, onProfileUpdated);
    return () => window.removeEventListener(PROFILE_UPDATED, onProfileUpdated);
  }, []);

  // Vocabulary values written from Settings (a conversion from old fields, or its undo): the side card's tags follow.
  useEffect(() => {
    function onTrackTags(e: Event) {
      const ids = (e as CustomEvent<TrackTagsChangedDetail>).detail?.trackIds;
      const id = selectedIdRef.current;
      if (id === null || !ids?.includes(id)) return;
      void api.getTrack(id).then(
        detail => setSelected(current => (current?.track.id === id ? { ...current, tags: detail.tags } : current)),
        () => {},
      );
    }
    window.addEventListener(TRACK_TAGS_CHANGED, onTrackTags);
    return () => window.removeEventListener(TRACK_TAGS_CHANGED, onTrackTags);
  }, []);

  // A finished analysis (also one started from Crates, or before this page mounted) reloads the current query quietly.
  useEffect(() => {
    const onAnalysisFinished = () => {
      bumpMembership();
      void load(params.get("q") ?? "", true);
    };
    window.addEventListener(ANALYSIS_FINISHED, onAnalysisFinished);
    return () => window.removeEventListener(ANALYSIS_FINISHED, onAnalysisFinished);
  }, [params, load, bumpMembership]);

  // Tracks removed from the library (this page's menu, Settings, Duplicates): their rows, checks and side card go at
  // once, then the current query, the crate bins and the sets are read again.
  useEffect(() => {
    function onTracksRemoved(e: Event) {
      const detail = (e as CustomEvent<TracksRemovedDetail>).detail;
      if (!detail) return;
      const gone = new Set(detail.trackIds);
      setTracks(rows => rows.filter(row => !gone.has(row.id)));
      setSelectedIds(current => new Set([...current].filter(id => !gone.has(id))));
      if (selectedIdRef.current !== null && gone.has(selectedIdRef.current)) {
        selectionRequest.current += 1; // a detail still on its way belongs to a track that is gone
        setSelected(null);
        setSelectionLoading(false);
      }
      bumpMembership();
      refreshSets();
      void load(params.get("q") ?? "", true);
    }
    window.addEventListener(TRACKS_REMOVED, onTracksRemoved);
    return () => window.removeEventListener(TRACKS_REMOVED, onTracksRemoved);
  }, [params, load, bumpMembership, refreshSets]);

  // «Crates» grouping: fetched when chosen and on every membership revision. Until the first answer the list
  // stays ungrouped; a refetch keeps the previous membership on screen, and a stale answer never wins.
  const wantsMembership = groupBy === "crates";
  useEffect(() => {
    if (!wantsMembership) return;
    let current = true;
    api.searchMembership().then(rows => {
      if (!current) return;
      hasMembership.current = true;
      setMembership(rows);
    }).catch(() => {
      if (!current || hasMembership.current) return;
      toast.error("Δεν ήταν δυνατή η φόρτωση των crates για την ομαδοποίηση");
      setCrateFallback(true);
    });
    return () => { current = false; };
  }, [wantsMembership, membershipRevision]);

  const loadSoundCloudSummary = useCallback(async () => {
    if (!providerWorkflows) return;
    try {
      setSoundCloudSummary(await api.soundCloudSummary());
    } catch {
      setSoundCloudSummary(null);
    }
  }, [providerWorkflows]);

  useEffect(() => {
    void loadSoundCloudSummary();
  }, [loadSoundCloudSummary]);

  /* A search writes `q` and keeps every param it does not own (`view`, a view's own `section`). A view that reads the
     search stays; from one that ignores it (names, duplicates) a new search returns to the table, where it shows. */
  const searchParams = useCallback((q: string, keepView: boolean) => (current: URLSearchParams) => {
    const next = new URLSearchParams(current);
    if (q) next.set("q", q); else next.delete("q");
    // Back to the table: the names view's own `section` goes with the view.
    if (!keepView) { next.delete("view"); next.delete("section"); }
    return next;
  }, []);
  /* A new search renders the whole page again (and the table's rows, from the cached blank list at once): in a
     transition, so the old rows stay on screen dimmed and the search shows its spinner from the click on (the owner,
     2026-12-12: clearing the search or picking a preset "seems stuck" without them). `loading` then covers the fetch. */
  const runQuery = useCallback((q: string) => startQuery(() => setParams(searchParams(q, viewUsesQuery))),
    [setParams, searchParams, viewUsesQuery]);
  // A view's own link into the list: the search runs and the table comes back.
  const queryFromView = useCallback((q: string) => setParams(searchParams(q, false)), [setParams, searchParams]);
  // The switcher: only `view` changes (and the names view's `section` goes when it is left), so the search stays.
  // A press on the option already shown adds no history entry.
  const showView = useCallback((id: LibraryViewId | "table") => {
    if (id === libView) return;
    setParams(current => {
      const next = new URLSearchParams(current);
      if (id === "table") next.delete("view"); else next.set("view", id);
      if (id !== "names") next.delete("section");
      return next;
    });
  }, [setParams, libView]);
  // An artist row swaps the positive `artist:` token of the applied query; the current artist removes it.
  // Stable per applied query, so the memoized tab does not redraw on every keystroke.
  // The «Καλλιτέχνες» tab: a click shows one artist's tracks, Cmd-click several artists' together (`add`), and the bar
  // under the list clears them. The new list starts at its top (the owner, 2026-12-14: the table kept its old place).
  const openArtist = useCallback(
    (name: string, add = false) => {
      tableRef.current?.restoreScroll(0);
      setParams(searchParams(artistPickQuery(appliedQuery, name, add), viewUsesQuery));
    },
    [appliedQuery, setParams, searchParams, viewUsesQuery],
  );
  const clearArtists = useCallback(() => {
    tableRef.current?.restoreScroll(0);
    setParams(searchParams(setFieldValues(appliedQuery, "artist", []), viewUsesQuery));
  }, [appliedQuery, setParams, searchParams, viewUsesQuery]);

  const select = useCallback(async (id: number) => {
    const request = ++selectionRequest.current;
    // Hide the previous editor while switching so edits cannot target the old track.
    setSelected((current) => current?.track.id === id ? current : null);
    setSelectionLoading(true);
    try {
      const detail = await api.getTrack(id);
      if (request === selectionRequest.current) setSelected(detail);
    } catch {
      if (request === selectionRequest.current) toast.error("Δεν ήταν δυνατή η φόρτωση του κομματιού.");
    } finally {
      if (request === selectionRequest.current) setSelectionLoading(false);
    }
  }, []);

  // Settings stays over the mounted page. Import can change both search membership and the open track's metadata.
  useEffect(() => {
    const onMetadataImported = () => {
      bumpMembership();
      void load(appliedQuery, true);
      const id = selectedIdRef.current;
      if (id !== null) void select(id);
    };
    window.addEventListener(METADATA_IMPORTED, onMetadataImported);
    return () => window.removeEventListener(METADATA_IMPORTED, onMetadataImported);
  }, [appliedQuery, bumpMembership, load, select]);

  // User picks (table click, J/K, controller cursor) bring the «Κομμάτι» tab forward; select() alone does not.
  const selectFromUser = useCallback((id: number) => {
    setTab("track");
    void select(id);
  }, [select]);

  // Consume the one-time links together, keeping the query and view. A link to an inspector tab or track shows the
  // inspector, and a track takes precedence over a tab when both are given.
  const tabParam = params.get("tab");
  const panelParam = params.get("panel");
  const trackParam = params.get("track");
  const drawerParam = params.get("drawer");
  const paneParam = params.get("pane");
  const showParam = params.get("show");
  useEffect(() => {
    if (tabParam === null && panelParam === null && trackParam === null && drawerParam === null && paneParam === null && showParam === null) return;
    if (tabParam === "sets") { setKeep("right"); setTab("sets"); setPref("libraryInspectorHidden", false); }
    const panelTab = isLibraryPanelTab(panelParam) ? panelParam : tabParam === "crates" ? "crates" : null;
    if (panelTab) {
      setKeep("left");
      setPref("libraryFacetPanel", { ...getPref("libraryFacetPanel"), open: true, tab: panelTab });
    }
    const id = Number(trackParam);
    const linkedTrack = Number.isInteger(id) && id > 0;
    if (linkedTrack) { setKeep("right"); setPref("libraryInspectorHidden", false); selectFromUser(id); }
    if (isPaneDrawerId(paneParam) && (paneParam === "crates" || paneParam === "analysis")) {
      const keep = linkedTrack || (!panelTab && tabParam === "sets") ? "right" : panelTab ? "left" : null;
      openPane(paneParam, keep);
    }
    if (isLibraryDrawerPart(drawerParam)) openPageDrawer(drawerParam);
    // «Εμφάνιση στη συλλογή» (`&show=1`): the table comes back in place of a view, and `revealing` waits for the row.
    const reveal = showParam !== null && linkedTrack;
    if (reveal) setRevealing({ id, stale: null });
    setParams(current => {
      const next = new URLSearchParams(current);
      next.delete("tab");
      next.delete("panel");
      next.delete("track");
      next.delete("drawer");
      next.delete("pane");
      next.delete("show");
      if (reveal) { next.delete("view"); next.delete("section"); }
      return next;
    }, { replace: true });
  }, [tabParam, panelParam, trackParam, drawerParam, paneParam, showParam, setParams, selectFromUser, openPane, openPageDrawer]);

  // The open track, with its profile, for the command palette's «ενέργεια 4» when no deck plays (lib/openTrack.ts).
  useEffect(() => {
    if (!selected) { setOpenTrack(null); return; }
    const { track, profile: p } = selected;
    setOpenTrack({
      ...track,
      personal_status: p?.personal_status ?? track.personal_status ?? null,
      energy: p?.energy ?? null, darkness: p?.darkness ?? null, melody: p?.melody ?? null, set_role: p?.set_role ?? null,
    });
  }, [selected]);
  useEffect(() => () => setOpenTrack(null), []);

  // Suggestions under the search: artists (one light read of names on the field's first focus) and tracks (the blank list
  // already in memory, indexed once per rows array). They never fetch the blank list, and a keystroke only scans what is here.
  const artistNames = useArtistNames();
  // «Ρώτα τη συλλογή» (DJ profile): a phrase of plain words, or anything after «?», is also offered read into the
  // search language as the list's first row («Κατάλαβα: …»); only a pick runs it.
  const suggest = useSearchSuggest({
    compute: (value, caret) => {
      const listed = librarySuggestions(value, caret, artistNames.entries, trackEntries(blankList()?.rows ?? null));
      const ask = isDj ? askSuggestion(value, artistNames.entries) : null;
      return ask ? [ask, ...listed] : listed;
    },
    onFocus: () => { artistNames.request(); trackEntries(blankList()?.rows ?? null); },
    onPick: pick => {
      const next = applyPick(query, pick);
      setQuery(next.query);
      runQuery(next.query);
      if (pick.kind === "track") selectFromUser(pick.id);
      return next.caret;
    },
  });

  const refreshSuggestions = suggest.refresh;
  useEffect(() => refreshSuggestions(), [artistNames.entries, refreshSuggestions]);

  const playFromTable = (track: Track) => {
    void select(track.id);
    play(track);
  };

  // Sorted (and, when grouped, flattened visible) view feeds BOTH the table and J/K math, so scrollToIndex stays aligned.
  // A `sort:` token orders the rows on the server; the column headers then step aside.
  // «Ταξινόμηση κατά ήχο» outranks a `sort:` token and a column sort; the stored column sort is kept for «Κανονική σειρά».
  const soundSort = useSoundSort();
  const soundOrder = soundSort.order;
  const serverSorted = hasSortToken(appliedQuery);
  const sorted = useMemo(() => (soundOrder ? sortBySound(tracks, soundOrder.seedId, soundOrder.ids) : serverSorted ? tracks : sortTracks(tracks, sort)), [tracks, sort, serverSorted, soundOrder]);
  // The rows stop at the list cap while the library (or the search) holds more: the count line and a note say so.
  const cut = tracks.length > 0 && isCut(tracks.length, total);
  const totalSeconds = useMemo(() => tracks.reduce((sum, t) => sum + (t.duration ?? 0), 0), [tracks]);
  const groups = useMemo(() => {
    if (groupBy === "none" || (groupBy === "crates" && membership === null)) return null;
    return groupTracks(sorted, groupBy, { profile, keyFormat, crates: membership ?? [], appliedQuery });
  }, [sorted, groupBy, profile, keyFormat, membership, appliedQuery]);
  // Sub-genre groups start folded whenever that grouping is chosen, a stored choice at the page's start included.
  const folding = collapsedGroups.key === groupBy ? collapsedGroups : initialFolding(groupBy);
  const collapsed = useMemo(() => foldedOf(groups, folding), [groups, folding]);
  const grouped = useMemo(() => (groups ? flattenGroups(groups, collapsed) : null), [groups, collapsed]);
  const view = grouped ? grouped.view : sorted;

  // A history play selects its track and, when the track is in the current list, scrolls the table to it.
  const selectFromHistory = useCallback((id: number) => {
    selectFromUser(id);
    const index = view.findIndex(t => t.id === id);
    if (index >= 0) tableRef.current?.scrollToIndex(index);
  }, [selectFromUser, view]);

  // «Εμφάνιση στη συλλογή»: once the list holds the track, the table scrolls to its row and lights it for about a
  // second. A row inside a folded group unfolds the groups; a search that leaves the track out is cleared, once.
  useEffect(() => {
    // After the search was cleared for it, wait for the cleared list's rows (a new array) before looking again.
    if (!revealing || loading || inView || revealing.stale === tracks) return;
    const index = view.findIndex(t => t.id === revealing.id);
    if (index >= 0) {
      tableRef.current?.scrollToIndex(index);
      setFlash({ id: revealing.id });
      setRevealing(null);
      return;
    }
    if (sorted.some(t => t.id === revealing.id)) { setCollapsedGroups({ key: groupBy, ids: NO_COLLAPSED, open: false }); return; }
    if (revealing.stale === null && appliedQuery.trim() !== "") { setRevealing({ id: revealing.id, stale: tracks }); runQuery(""); return; }
    setRevealing(null);
    toast.info("Το κομμάτι δεν είναι στη λίστα των Αρχείων.");
    // `runQuery` is the page's plain function; the effect follows what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealing, loading, inView, view, sorted, tracks, groupBy, appliedQuery]);
  // A list that never arrives (a failed read) must not leave a reveal waiting for some later search.
  useEffect(() => {
    if (!revealing) return;
    const timer = window.setTimeout(() => setRevealing(null), 8000);
    return () => window.clearTimeout(timer);
  }, [revealing]);
  useEffect(() => {
    if (flash === null) return;
    const timer = window.setTimeout(() => setFlash(null), ROW_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const toggleGroup = useCallback((groupId: string) => {
    setCollapsedGroups(current => toggleFolding(current.key === groupBy ? current : initialFolding(groupBy), groupId));
  }, [groupBy]);

  // «Ανάπτυξη όλων» / «Σύμπτυξη όλων» beside the grouping's choice: every group of the list on show, open or folded.
  const foldedCount = groups ? groups.reduce((n, group) => n + (collapsed.has(group.id) ? 1 : 0), 0) : 0;
  const expandAllGroups = () => setCollapsedGroups({ key: groupBy, ids: NO_COLLAPSED, open: false });
  const collapseAllGroups = () => setCollapsedGroups({ key: groupBy, ids: NO_COLLAPSED, open: true });

  function changeGroupBy(value: string) {
    const next = GROUP_KEYS.find(key => key === value);
    if (!next) return;
    setCrateFallback(false);
    setCollapsedGroups(initialFolding(next));
    setStoredGroupBy(next);
  }

  // The table's own labels («Κατάσταση», the profile's axis name); columnLabel reads the profile pref.
  const groupOptions = useMemo(() => {
    const column = (id: LibraryColumnId) => {
      const meta = LIBRARY_COLUMNS.find(c => c.id === id);
      return meta ? columnLabel(meta, profile) : id;
    };
    const options: { value: GroupKey; label: string }[] = [
      { value: "none", label: "Καμία" },
      { value: "status", label: column("status") },
      { value: "energy", label: axisLabel("energy", profile) },
      { value: "role", label: column("role") },
      { value: "substyle", label: column("substyle") },
      { value: "bpm", label: column("bpm") },
      { value: "key", label: column("key") },
      { value: "genre", label: column("genre") },
      { value: "year", label: "Χρονιά" },
      { value: "folder", label: "Φάκελος" },
      { value: "crates", label: "Crates" },
    ];
    return profile === "dj" ? options : options.filter(option => !DJ_ONLY_GROUPS.has(option.value));
  }, [profile]);

  // Header click: asc → desc → cleared (back to server order). From a sound sort a header click always gives ascending.
  function toggleSort(key: SortKey) {
    const fromSound = soundOrder !== null;
    soundSort.clear();
    applySort(fromSound || !sort || sort.key !== key
      ? { key, dir: "asc" }
      : sort.dir === "asc" ? { key, dir: "desc" } : null);
  }
  function applySort(next: { key: SortKey; dir: "asc" | "desc" } | null) {
    setSort(next);
    if (next) preferenceStorage.setItem("cratemind:library-sort", JSON.stringify(next));
    else preferenceStorage.removeItem("cratemind:library-sort");
  }

  function loadOnDeck(deck: DeckId, track: Track) {
    if (!loadDeck(deck, track, { play: false, ifIdle: true })) toast.info(`Το Deck ${deck} παίζει — δεν φορτώθηκε`);
  }

  async function addToActiveSet(trackId: number) {
    if (activeSetId === null) return;
    if (!await addToSet(activeSetId, trackId)) return;
    const t = tracks.find((x) => x.id === trackId);
    toast.success(`Προστέθηκε «${t?.title || t?.file_name}» στο set`);
  }

  // The track menu's «Προσθήκη στο «…»» for a checked selection: one question for the repeats.
  async function addTracksToActiveSet(list: Track[]) {
    if (activeSetId === null) return;
    if (list.length === 1) return addToActiveSet(list[0].id);
    const added = await addManyToSet(activeSetId, list.map(t => t.id));
    const title = sets.find(set => set.id === activeSetId)?.title ?? "set";
    if (added) toast.success(`Προστέθηκαν ${added} στο «${title}»`, { action: { label: "Άνοιγμα", onClick: () => navigate(`/sets?id=${activeSetId}`) } });
    else if (added === 0) toast.info(`Όλα υπάρχουν ήδη στο «${title}»`);
  }

  // Stable, as every prop the set column takes (it is memo'd; the page renders on every keystroke in the search).
  const newSetForCrate = useCallback(() => {
    setNameInput("");
    setNameDialog({ kind: "set" });
  }, []);
  const addToSetRef = useRef(addToSet);
  addToSetRef.current = addToSet;
  const stableAddToSet = useCallback((setId: number, trackId: number) => addToSetRef.current(setId, trackId), []);
  // A track dropped on the set column is appended to the active set, with the same question for a repeat as «+».
  const dropOnSet = useCallback(async (track: Track) => {
    if (activeSetId === null) {
      toast.info(setsState === "ready" ? "Δεν υπάρχει set. Φτιάξε ένα με «Νέο set»." : "Τα sets δεν έχουν φορτωθεί ακόμη.");
      return;
    }
    if (await stableAddToSet(activeSetId, track.id)) toast.success(`Προστέθηκε «${track.title || track.file_name}» στο set`);
  }, [activeSetId, setsState, stableAddToSet]);

  const saveCrate = useCallback(() => {
    setNameInput(query.slice(0, 40));
    setNameDialog({ kind: "crate", query });
  }, [query]);

  async function saveNamedAction(event: React.FormEvent) {
    event.preventDefault();
    const name = nameInput.trim();
    if (!nameDialog || !name || savingName) return;
    setSavingName(true);
    try {
      if (nameDialog.kind === "set") {
        const created = await api.createSet(name);
        setsRead.current += 1; // a list read already under way predates the new set: its answer is dropped
        setSets(current => [created, ...current]);
        setPref("setsLastId", created.id);
        // Creation already succeeded; a failed refresh must not offer a duplicate retry.
        const refreshed = await readSets().catch(() => null);
        if (refreshed) applySets(refreshed);
      } else {
        await api.createSearch(name, nameDialog.query);
        setCrateRevision(r => r + 1);
        bumpMembership();
        setKeep("left");
        setPref("libraryFacetPanel", { ...getPref("libraryFacetPanel"), open: true, tab: "crates" });
        toast.success(`Δημιουργήθηκε το crate "${name}"`);
      }
      setNameDialog(null);
    } catch {
      toast.error(nameDialog.kind === "set"
        ? "Δεν ήταν δυνατή η δημιουργία του set"
        : "Δεν ήταν δυνατή η αποθήκευση του crate");
    } finally {
      setSavingName(false);
    }
  }

  // J/K navigation
  useLayoutEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isTypingTarget(e.target)) return;
      if (e.key !== "j" && e.key !== "k") return;
      if (inView || tagShown) return;
      const selectedId = selected?.track.id;
      const idx = view.findIndex((t) => t.id === selectedId);
      // The selected track sits in a collapsed group: step to the next/previous visible one.
      if (idx < 0 && selectedId !== undefined && grouped?.order.some(t => t.id === selectedId)) {
        const visible = new Set(view.map(t => t.id));
        const target = stepVisible(grouped.order, visible, selectedId, e.key === "j" ? 1 : -1);
        if (target) {
          setTab("track");
          select(target.id);
          tableRef.current?.scrollToIndex(view.indexOf(target));
        }
        return;
      }
      const next = e.key === "j" ? idx + 1 : idx - 1;
      if (next >= 0 && next < view.length) {
        setTab("track");
        select(view[next].id);
        tableRef.current?.scrollToIndex(next);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, grouped, selected, select, inView, tagShown]);

  // Controller browse (lib/browseTarget.ts): the cursor selects + scrolls; Load hold adds to the active set.
  // In a view the table is hidden, so the list offers no rows: the knob and a Load hold do nothing there.
  const browse = useBrowseList("library", {
    rows: () => (inView ? [] : view),
    stepFromMissing: (trackId, delta) =>
      grouped ? stepVisible(grouped.order, new Set(view.map(t => t.id)), trackId, delta) : null,
    onCursor: (track, index) => { selectFromUser(track.id); tableRef.current?.scrollToIndex(index); },
    addToSet: track => {
      if (activeSetId === null) toast.info(setsState === "ready" ? "Δεν υπάρχει set. Φτιάξε ένα με «Νέο set»." : "Τα sets δεν έχουν φορτωθεί ακόμη.");
      else void addToActiveSet(track.id);
    },
  }, selected?.track.id);
  // The split: the controller's knob takes the set's list while a view hides the table, and the table's otherwise
  // (also when the set column is hidden for want of room). With the split off nothing changes.
  useEffect(() => {
    if (splitPref && !tagShown) focusBrowseList(splitShown && inView && !paneLayout.covered ? "library-set" : "library");
  }, [splitPref, splitShown, inView, tagShown, paneLayout.covered]);
  useEffect(() => { if (splitShown && splitPart === "set") refreshSets(); }, [splitShown, splitPart, refreshSets]);
  // The Library part's place on screen while split: the bulk bar centres on it.
  const partRef = useRef<HTMLDivElement>(null);
  const [partBox, setPartBox] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const part = partRef.current, page = pageRef.current;
    if (!splitShown || !part || !page) { setPartBox(null); return; }
    const note = () => {
      const box = part.getBoundingClientRect();
      const left = Math.round(box.left), width = Math.round(box.width);
      setPartBox(now => (now && now.left === left && now.width === width ? now : { left, width }));
    };
    note();
    window.addEventListener("resize", note);
    // The page too: a left panel or the nav bar shown or hidden moves the part without resizing it.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(note);
    observer?.observe(part);
    observer?.observe(pageRef.current!);
    return () => { window.removeEventListener("resize", note); observer?.disconnect(); };
  }, [splitShown]);

  // Where a drawer comes out: the views bar's right edge, in px from the page's left. Measured while a drawer is open
  // (a left panel shown inline, or the nav bar, moves the bar).
  const [drawerLeft, setDrawerLeft] = useState(0);
  const drawerOpen = drawer !== null;
  useLayoutEffect(() => {
    const bar = viewsBar.current, page = pageRef.current;
    if (!drawerOpen || !bar || !page) return;
    const note = () => setDrawerLeft(Math.max(0, Math.round(bar.getBoundingClientRect().right - page.getBoundingClientRect().left)));
    note();
    window.addEventListener("resize", note);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(note);
    observer?.observe(bar);
    observer?.observe(page);
    return () => { window.removeEventListener("resize", note); observer?.disconnect(); };
  }, [drawerOpen]);

  const [bulkRequest, setBulkRequest] = useState(0);
  // The bulk bar shows while rows are selected; a new selection always starts on «Επιλεγμένα», never on «Όλα».
  // Never in a view: the selection is kept for the return to the table, its bar is not shown over another screen.
  const bulkShown = selectedIds.size > 0 && !inView;
  useEffect(() => { if (bulkShown) setBulkRequest(n => n + 1); }, [bulkShown]);
  // Keep the bulk editor centred. When its width meets the FABs, raise the FABs enough to clear it.
  const bulkBox = useRef<HTMLElement>(null);
  const actionBox = useRef<HTMLDivElement>(null);
  const [bulkHeight, setBulkHeight] = useState(0);
  const [liftFabs, setLiftFabs] = useState(false);
  useLayoutEffect(() => {
    const bar = bulkBox.current, actions = actionBox.current, table = tableBox.current, zone = bar?.parentElement;
    if (!bulkShown || !bar || !actions || !table || !zone) return;
    const note = () => {
      const bulk = bar.getBoundingClientRect(), fabs = actions.getBoundingClientRect();
      setBulkHeight(bar.offsetHeight);
      setLiftFabs(bulk.right + 8 > fabs.left && bulk.left - 8 < fabs.right);
    };
    note();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(note);
    for (const box of [bar, actions, table, zone]) observer.observe(box);
    return () => observer.disconnect();
  }, [bulkShown]);
  // The DJ profile's bulk fields: the selection menu's «Μαζική επεξεργασία» submenu and the bulk bar's «Τιμή» menu.
  const bulkFields = useMemo(() => (isDj ? djBulkFields(SUBSTYLES) : undefined), [isDj]);
  /* After a value set from the selection menu, and after its «Αναίρεση»: the list again, the same rows still selected
     (unlike the bar's edit, which clears the selection), so another field can be set at once. Read through a ref, so an
     «Αναίρεση» pressed seconds later reloads with the page as it is then. */
  const reloadKeeping = useRef<(ids: readonly number[]) => Promise<void>>(async () => {});
  reloadKeeping.current = async ids => {
    bumpMembership();
    const rows = await load(params.get("q") ?? "", true);
    if (rows) setSelectedIds(stillShown(ids, rows));
    if (selected) await select(selected.track.id);
  };
  // «Αφαίρεση από τη συλλογή…» for the menu's track or the checked selection; the page follows TRACKS_REMOVED.
  const removal = useLibraryRemoval();
  const { menu: trackMenu, dialogs: trackMenuDialogs } = useTrackMenu({
    ownTable: true,
    play: playFromTable,
    ownSet: { id: activeSetId, title: activeSetTitle, add: list => void addTracksToActiveSet(list) },
    sets,
    onSetCreated: refreshSets,
    edit: track => selectFromUser(track.id),
    flowFinder: isDj ? track => { selectFromUser(track.id); openPageDrawer("flow"); } : undefined,
    openArtist,
    artistFiltered: artist => facetTokenActive(appliedQuery, "artist", artist),
    editingTrackId: selected?.track.id,
    onChanged: () => {
      bumpMembership();
      // The blank list follows the menu's writes through their events (status, BPM, the analysis's end); a query may drop the track.
      if (appliedQuery !== "") void load(appliedQuery, true);
    },
    bulkEdit: () => {
      // The menu named the selected tracks, whose bar is already showing: it must not stay on «Όλα».
      setBulkRequest(n => n + 1);
    },
    bulkFields,
    bulkSet: isDj ? (list, patch, what) => {
      const ids = list.map(track => track.id);
      void applyBulkProfile(ids, patch, what, () => reloadKeeping.current(ids));
    } : undefined,
    clearSelection: () => setSelectedIds(new Set()),
    prep: isDj ? list => {
      handOffTracks(list);
      const ids = list.slice(0, PREP_MAX).map(track => track.id);
      openPrep({ kind: "tracks", ids, cut: list.length > PREP_MAX ? true : undefined },
        tableBox.current?.querySelector<HTMLButtonElement>("[data-track-index][data-menu-target] [data-playback-toggle]"));
    } : undefined,
    remove: list => void removal.request({
      scope: "tracks", track_ids: list.map(track => track.id), name: list.length === 1 ? trackLine(list[0]) : undefined,
    }),
  });
  // A checked row while two or more are checked acts on the whole selection, in table order; any other row on itself.
  const tableOrder = grouped ? grouped.order : sorted;
  // A column header: its sort (unless a `sort:` token rules), the «Στήλες» choices and the width resets.
  const columnSet = splitShown ? "split" : "main";
  const tablePreferences = useTablePreferences(columnSet);
  const [hasSoundCloud] = usePref("hasSoundCloud");
  const headerMenu = {
    entries: (id: LibraryColumnId) => columnMenuEntries(id, {
      sort: soundOrder ? null : sort,
      setSort: serverSorted ? undefined : next => { soundSort.clear(); applySort(next); },
      visibility: tablePreferences.visibility,
      hasSoundCloud,
      setVisible: (column, visible) => tablePreferenceStore.setVisible(column, visible, columnSet),
      resetWidth: column => tablePreferenceStore.resetWidths(column),
      resetWidths: () => tablePreferenceStore.resetWidths(),
      sound: {
        playing: (() => {
          const checked = soundSort.seed?.kind === "playing";
          const { deck, track } = soundSort.playing;
          return {
            checked,
            disabled: !checked && !track,
            reason: !deck ? "κανένα deck δεν έχει παίξει ακόμη" : !track ? `το Deck ${deck} είναι άδειο` : undefined,
            onSelect: checked ? soundSort.clear : () => soundSort.sortBy({ kind: "playing" }),
          };
        })(),
        selected: (() => {
          const sel = selected?.track;
          const checked = soundSort.seed?.kind === "track" && soundSort.seed.id === sel?.id;
          return {
            checked,
            disabled: !checked && !sel,
            reason: !sel ? "διάλεξε πρώτα ένα track" : undefined,
            onSelect: checked || !sel ? soundSort.clear : () => soundSort.sortBy({ kind: "track", id: sel.id, label: sel.title || sel.file_name }),
          };
        })(),
        clear: soundSort.seed ? soundSort.clear : undefined,
      },
    }),
  };
  const rowMenu = useMemo(() => mapMenu(trackMenu, (track: Track): TrackMenuSubject =>
    selectedIds.size >= 2 && selectedIds.has(track.id)
      ? { kind: "selection", tracks: tableOrder.filter(t => selectedIds.has(t.id)) }
      : { kind: "track", track }), [trackMenu, selectedIds, tableOrder]);
  // A play carries the plain track, without its profile's status: the menu loads the track by id.
  const historyMenu = useMemo(() => mapMenu(trackMenu, (track: Track): TrackMenuSubject => ({ kind: "ref", id: track.id })), [trackMenu]);

  const chips = query.trim() ? parseQueryChips(query, facets) : [];
  function toggleDrawer(next: PageDrawerId) {
    if (drawer === next) setDrawer(null);
    else openPageDrawer(next);
  }
  function togglePart(part: LibraryPartToggle) {
    if (part === "status" || part === "continue") toggleDrawer(part);
    else if (getPref("librarySplit") && part === getPref("librarySplitPart")) toggleSplit();
    else {
      if (part !== getPref("librarySplitPart")) setPref("librarySplitPart", part);
      if (!getPref("librarySplit")) toggleSplit();
    }
  }
  const partButton = (part: LibraryDrawerPart) =>
    pageRef.current?.querySelector<HTMLButtonElement>(`[data-library-part-toggle="${part}"]`) ?? null;
  function closeStatusForTable() {
    setDrawer(null);
    partButton("status")?.focus({ preventScroll: true });
  }

  /* «Ομαδοποίηση» stands in the table's header row, beside the column controls and apart from them (the owner,
     2026-12-04; in the toolbar's second row before): shown with them while the header row is hovered, and always, in
     cyan with its choice named, while a grouping is on. */
  const groupValue = crateFallback && storedGroupBy === "crates" ? "crates" : groupBy;
  const groupingTool = (
    <>
    <TableSizeButton />
    <Select value={groupValue} onValueChange={changeGroupBy}>
      <Tip text="Ομαδοποίηση" side="bottom">
        <SelectTrigger data-head-tool data-grouping={groupValue === "none" ? undefined : ""} aria-label="Ομαδοποίηση"
          className="h-6 w-auto min-w-0 cursor-pointer gap-1 rounded-md border-0 bg-cm-bg-2/80 px-1.5 py-0 text-xs text-cm-muted opacity-0 shadow-none backdrop-blur-sm transition-opacity hover:text-cm-text hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 data-[grouping]:text-cm-cyan data-[grouping]:opacity-100 data-[size=default]:h-6">
          <Layers aria-hidden="true" className="size-3.5" />
          <span className={groupValue === "none" ? "sr-only" : "whitespace-nowrap"}><SelectValue /></span>
        </SelectTrigger>
      </Tip>
      <SelectContent align="end">
        {groupOptions.map(option => {
          const Icon = GROUP_ICON[option.value];
          return (
            <SelectItem key={option.value} value={option.value} leading={<Icon aria-hidden="true" className="size-3.5 text-cm-muted" />}>
              {option.label}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
    {/* While a grouping is on and the list has groups: open or fold them all at once (the owner, 2026-12-11), against the
        table's edge. Always shown, as the grouping's own choice is; a button with nothing to do is dimmed. */}
    {groups && groups.length > 0 && (
      <div data-group-fold className="flex items-center gap-0.5 rounded-md bg-cm-bg-2/80 backdrop-blur-sm">
        {([["expand", "Ανάπτυξη όλων των ομάδων", ChevronsDown, expandAllGroups, foldedCount === 0],
          ["collapse", "Σύμπτυξη όλων των ομάδων", ChevronsUp, collapseAllGroups, foldedCount === groups.length]] as const).map(([id, label, Icon, act, idle]) => (
          <Tip key={id} side="bottom" text={label} off={idle}>
            <button type="button" data-group-fold-action={id} aria-label={label} disabled={idle} onClick={act}
              className="flex size-6 cursor-pointer items-center justify-center rounded-md text-cm-muted transition hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-cm-muted">
              <Icon aria-hidden="true" className="size-4" />
            </button>
          </Tip>
        ))}
      </div>
    )}
    </>
  );


  /* The bulk editor is a floating bar that shows by itself while rows are selected and goes when the selection does
     (the owner, 2026-12-04; a folding section under a «Μαζική επεξεργασία» heading before). It stands where the nav
     bar stands at the bottom: 5 px over the dock, centred on the mixer (`--cm-mixer-left` / `-w`, which the mixer
     writes; without a mixer, on the page column), above a nav bar that floats there. In the page's root, so no
     ancestor's transform or blur can take its fixed place; centred by a flex zone twice as wide as the centre's x,
     never by a transform, which would put an odd-width bar on half pixels. It stays mounted while hidden, so its draft
     and pending confirmation survive a lost selection. */
  /* Over a nav bar pinned at the bottom, the floating row and the bulk bar stand as far over the bar's top (55 px over
     the dock) as they otherwise stand over the dock: 12 and 5 px (the owner, 2026-12-05: at the lists' full clearance,
     72 px, the row hung 29 px over the bar). */
  const NAV_RISE = "max(0px, calc(var(--cm-dock-clearance, 0px) - 17px))";
  const MIXER_ZONE = { width: "calc((var(--cm-mixer-left, var(--cm-solid-left, 0px)) + var(--cm-mixer-w, var(--cm-solid-width, 100vw)) / 2) * 2)", bottom: `calc(var(--cm-player-height, 64px) + 5px + ${NAV_RISE})` };
  // While split the bar centres on the Library part and stays inside it (`--cm-bulk-max`), clear of the set.
  const bulkZone: CSSProperties = splitShown && partBox
    ? { width: `${(partBox.left + partBox.width / 2) * 2}px`, bottom: MIXER_ZONE.bottom, "--cm-bulk-max": `${partBox.width - 24}px` } as CSSProperties
    : MIXER_ZONE;
  const bulkBar = typeof document === "undefined" ? null : createPortal(
    <div data-bulk-zone className="pointer-events-none fixed left-0 z-40 flex justify-center"
      style={bulkZone}>
      <section ref={bulkBox} id="library-bulk-bar" aria-label="Μαζική επεξεργασία" hidden={!bulkShown || drawerOpen} data-bulk-bar
        className={cn("cm-nav-panel pointer-events-auto flex w-max max-w-[min(calc(100vw-2rem),var(--cm-bulk-max,64rem))] items-center gap-2 rounded-2xl border border-cm-contrast/10 bg-cm-bg-2/90 py-2 pr-2 pl-3 shadow-cm-3 backdrop-blur-xl [&>*:first-child]:min-w-0 [&>*:first-child]:flex-1", FADE_IN)}>
        <BulkTagBar
                canAnalyze={capabilities.analysis}
                scopeSelectedRequest={bulkRequest}
                fields={bulkFields}
                selectedIds={selectedIds}
                query={appliedQuery}
                onApplied={async reselect => {
                  setSelectedIds(new Set());
                  bumpMembership();
                  const rows = await load(params.get("q") ?? "", true);
                  if (reselect?.length && rows) setSelectedIds(stillShown(reselect, rows));
                  if (selected) await select(selected.track.id);
                }}
              />
        <Tip side="top" text="Ακύρωση επιλογής">
          <button type="button" aria-label="Ακύρωση επιλογής" onClick={() => setSelectedIds(new Set())}
            className="flex size-7 shrink-0 cursor-pointer items-center justify-center self-start rounded-md text-cm-muted transition-colors hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan">
            <X aria-hidden="true" className="size-4" />
          </button>
        </Tip>
      </section>
    </div>,
    document.body,
  );

  /* The Library's floating controls sit at the table's bottom right. The search shows the current query's chips and
     opens on focus. Filters open above the row. While the bulk editor shows, the search sits above the other buttons. */
  const presetsOpen = libraryPresetsOpen(toolbarTab, searchMode);
  const busy = loading || queryPending;
  const togglePresets = () => {
    presetsGlyph.play();
    // A manual dismissal lasts through this focus session; only a manual change updates the saved choice.
    if (searchOpen) setSearchMode("filters-dismissed");
    const next = toggleToolbarTab(presetsOpen ? "presets" : null, "presets");
    if (next !== toolbarTab) setToolbarTab(next);
  };
  // The bulk editor sits 7 px below the FABs' usual bottom edge. Leave an 8 px gap when the two would collide.
  const fabLift = bulkShown && liftFabs ? bulkHeight + 1 : 0;
  const searchLift = Math.max(8, bulkHeight - 39 - fabLift);
  const floatLayer = (
    <div ref={floatBox} data-library-float className="pointer-events-none absolute inset-x-3 z-30 flex flex-col items-end gap-2"
      style={{ bottom: `calc(${12 + fabLift}px + ${NAV_RISE})` }}>
      {/* «Έτοιμα φίλτρα» rest on the search row beside the deck matches and the scan (the owner, 2026-12-12: they stood high
          above the buttons). */}
      <div data-library-float-upper className="flex w-full items-end justify-end gap-2" style={{ marginBottom: bulkShown ? searchLift + 40 : 0 }}>
      {presetsOpen && viewUsesQuery && (
        <section id="library-presets-bar" aria-label="Έτοιμα φίλτρα" data-presets-bar
          onMouseDown={searchOpen ? event => event.preventDefault() : undefined}
          className={cn("cm-nav-panel pointer-events-auto grid max-h-[min(45vh,26rem)] min-w-0 flex-1 grid-flow-row-dense overflow-y-auto grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-1.5 rounded-2xl border border-cm-contrast/10 bg-cm-bg-2/90 p-2.5 shadow-cm-3 backdrop-blur-xl [&>*]:col-span-2 [&>*]:w-full [&>*]:justify-center", FADE_IN)}>
          {/* A brick grid (the owner, 2026-12-12: "a masonry grid thingie"): each chip spans one, two or three columns by
              the length of its name and fills them, rows close up densely, and the bar's edges are even on both sides. */}
          {libraryPresets().map((preset) => (
                  <SmartChip
                    key={preset.label}
                    tone={preset.flagship ? "chartreuse" : "muted"}
                    icon={preset.flagship ? Flame : undefined}
                    active={query.trim() === preset.q.trim()}
                    onClick={() => runQuery(preset.q)}
                    className={PRESET_SPAN[presetSpan(preset.label, preset.flagship)]}
                  >
                    {preset.label}
                  </SmartChip>
                ))}
                <NamesQuickFilters query={query} onApply={runQuery} />
                <PinnedCrateChips query={query} onApply={runQuery} revision={pinRevision} />
        </section>
      )}
      {/* The deck matches and the scan stand each on a line of their own above the row (the owner, 2026-12-12). */}
      <div data-library-fab-lines className="flex shrink-0 flex-col items-end gap-2">
        {viewUsesQuery && <DeckMatchFabs query={appliedQuery} onApply={runQuery} />}
        <ScanMusicFab />
      </div>
      </div>
      <div data-library-fabs className="relative flex w-full flex-wrap items-center justify-end gap-2">
            {/* Search controls stay over the table and over views that read the search. */}
            {viewUsesQuery && <form
              data-library-search={searchOpen ? "open" : "closed"}
              onSubmit={(e) => {
                e.preventDefault();
                runQuery(query);
              }}
              onFocus={() => setSearchMode(mode => mode === "closed" ? "open" : mode)}
              onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchMode("closed"); }}
              // The size container only while open: a container cannot take its width from its content, as the button must.
              // While the bulk bar shows, lift the search above the actions.
              className={cn("pointer-events-auto min-w-0", searchOpen ? "@container/search flex-1 basis-40" : "max-w-[60%] flex-none",
                bulkShown && "absolute right-0 bottom-full", bulkShown && searchOpen && "left-0")}
              style={bulkShown ? { marginBottom: searchLift } : undefined}
            >
              <SuggestionsAnchor suggest={suggest} label="Προτάσεις αναζήτησης" grouped above={tableBox.current?.getBoundingClientRect().top ?? 0}>
              <div {...searchGlyph.hover}
                onClick={() => { searchGlyph.play(); suggest.inputRef.current?.focus(); }}
                className={cn("surface-menu flex h-10 items-center rounded-full border border-cm-border-hi px-3 shadow-lg transition-[border-color,box-shadow,background-color] duration-150 focus-within:border-cm-cyan/50 focus-within:ring-[3px] focus-within:ring-cm-cyan/15",
                  searchOpen ? "gap-2" : "cursor-pointer hover:border-cm-cyan/40 hover:bg-cm-cyan/12")}>
                {/* While a search runs (over 200 ms), a spinner stands in the magnifier's place. */}
                <span data-search-busy={busy || undefined} className="relative grid size-4 shrink-0 place-items-center">
                  <BarIcon ref={searchGlyph.icon} icon={Search} className={cn("size-4 transition-opacity duration-150", query.trim() ? "text-cm-cyan" : "text-cm-muted", busy && "opacity-0 delay-200")} />
                  <Loader2 aria-hidden="true" className={cn("absolute size-4 animate-spin text-cm-cyan opacity-0 transition-opacity duration-150", busy && "opacity-100 delay-200")} />
                </span>
                <Input
                  ref={suggest.inputRef}
                  {...suggest.inputProps}
                  aria-label="Αναζήτηση στη συλλογή"
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); suggest.onInput(e); }}
                  // Escape closes the suggestions first (the field's own rule); with none open it leaves the field, which
                  // folds the search back into its button.
                  onKeyDown={event => { const listed = suggest.open; suggest.onKeyDown(event); if (event.key === "Escape" && !listed) event.currentTarget.blur(); }}
                  onClear={() => runQuery("")}
                  // Closed, the field has no width but stays in the page, so a focus from anywhere opens the search.
                  wrapperClassName={searchOpen ? "min-w-0 flex-1" : "w-0 flex-none overflow-hidden opacity-0"}
                  title={"Ημερομηνίες: added:30, created:60, added:30-60 ή added:2026-09-01..2026-09-30 (UTC).\n"
                    + "OR ανάμεσα σε δύο όρους: ταιριάζει ο ένας ή ο άλλος (π.χ. energy:9-10 OR role:opener). key:8A,9A: οποιοδήποτε από αυτά τα κλειδιά. "
                    + "plays:0 / plays:5+: πόσες φορές παίχτηκε. sort:bpm ταξινομεί, sort:-bpm ανάποδα· limit:20 κρατά τα πρώτα 20."}
                  placeholder={libraryPlaceholder()}
                  className="min-w-0 flex-1 border-none bg-transparent p-0 text-sm text-ellipsis text-cm-text shadow-none ring-0 placeholder:text-cm-faint focus-visible:ring-0"
                />
                {/* What the query filters by, always shown: beside the field while it is open and wide, and on the button itself while closed. */}
                {chips.length > 0 && (
                  <div data-search-chips className={cn("shrink items-center gap-1.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none]",
                    searchOpen ? "hidden max-w-[45%] @min-[28rem]/search:flex" : "ml-2 flex min-w-0")}>
                    {chips.map((chip, i) => {
                      // The value stands out from its caption (the owner, 2026-12-04): bold, in the brightest ink
                      // beside a caption or on a muted chip; a coloured chip that is all value keeps its colour.
                      const [before, value, after] = chipParts(chip);
                      return (
                        <SmartChip key={`${chip.label}-${i}`} tone={chip.tone} className="shrink-0">
                          <span>{before}{value && <strong data-chip-value className={cn("font-bold", (before || after || chip.tone === "muted") && "text-cm-text")}>{value}</strong>}{after}</span>
                        </SmartChip>
                      );
                    })}
                  </div>
                )}
                {/* Closed with a value: an X clears the search where it stands, without opening the field (the owner,
                    2026-12-11). It never takes the focus (a focus inside the form opens the search); open, the field has
                    its own X. */}
                {!searchOpen && query.trim() !== "" && (
                  <button type="button" tabIndex={-1} data-search-clear aria-label="Καθαρισμός αναζήτησης"
                    onMouseDown={event => event.preventDefault()}
                    onClick={event => { event.stopPropagation(); runQuery(""); }}
                    className="-mr-1.5 ml-1.5 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-cm-faint transition-colors hover:bg-cm-contrast/10 hover:text-cm-text">
                    <X aria-hidden="true" className="size-3.5" />
                  </button>
                )}
              </div>
              </SuggestionsAnchor>
            </form>}
        <div ref={actionBox} className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2">
          {viewUsesQuery && <Tip side="top" text="Έτοιμα φίλτρα">
            <button type="button" aria-label="Έτοιμα φίλτρα" aria-expanded={presetsOpen} aria-controls={presetsOpen ? "library-presets-bar" : undefined}
              {...presetsGlyph.hover} onMouseDown={searchOpen ? event => event.preventDefault() : undefined} onClick={togglePresets}
              className={cn(FAB, FAB_PLAIN, "w-10")}>
              <BarIcon ref={presetsGlyph.icon} icon={ListFilter} className="size-4" />
            </button>
          </Tip>}
          <SoundCloudReviewFab pending={soundCloudSummary?.pending_candidates ?? 0}
            onReview={providerWorkflows ? () => setSoundCloudReviewOpen(true) : undefined} />
          {!wide && <LibraryActionFab label="Μετάβαση στο κομμάτι" tip="Μετάβαση στο κομμάτι κάτω από τη λίστα"
            icon={Music2} tone="violet" controls="library-inspector"
            onClick={() => {
              if (inspectorHidden) flushSync(() => setInspectorHidden(false));
              inspectorRef.current?.scrollIntoView({ block: "start" });
              inspectorRef.current?.focus({ preventScroll: true });
            }} />}
          {viewUsesQuery && <SaveSearchFab canSave={Boolean(query.trim())} onSave={saveCrate} />}
        </div>
      </div>
    </div>
  );

  /* The count of the tracks on show stands in the table's first column head (the owner, 2026-12-04; on the toolbar's
     row before). While a search runs the last count stays (dimmed like the rows it counts); «Φόρτωση…» only on a cold load. */
  const countNote = (
    <span data-track-count className="ml-2 flex min-w-0 items-center gap-1.5 font-normal">
      <span role="status" aria-label="Σύνολο κομματιών" aria-busy={loading}
        className={cn("truncate whitespace-nowrap text-2xs text-cm-muted", STALE_FADE, loading && STALE_DIM)}>
        {tracks.length === 0 && (verifiedQuery !== appliedQuery || listFailed)
          ? (loading || !listFailed ? "Φόρτωση…" : "άγνωστο") : <>{cut
          ? <span className="tabular-nums text-cm-amber">{countLabel(tracks.length, total)}</span>
          : <><NumberCount value={tracks.length} /> κομμάτια · {totalDurationLabel(totalSeconds)}</>}</>}
      </span>
      {soundOrder ? (
        <span data-sound-sort className="flex min-w-0 items-center gap-1 text-2xs text-cm-muted">
          <span className="truncate" title={soundOrderNote(soundOrder)}>· {soundOrderNote(soundOrder)}</span>
          <Tip text="Κανονική σειρά">
            <button type="button" aria-label="Κανονική σειρά" onClick={soundSort.clear}
              className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded hover:bg-cm-contrast/10 hover:text-cm-text">
              <X className="size-3" />
            </button>
          </Tip>
        </span>
      ) : serverSorted && <span className="shrink-0 whitespace-nowrap text-2xs text-cm-muted" title="Η σειρά ορίζεται από το sort: στην αναζήτηση">· σειρά από sort:</span>}
    </span>
  );

  // Every drawer comes out of the views bar's right edge (`drawerLeft`) and may lie over the table and the pane beside
  // it, which the drawer's scrim dims and blurs (the owner, 2026-12-14); `drawerWidth` leaves `room` px of the page clear.
  const drawerWidth = (px: number, room = 48) => `min(${px}px, calc(100% - ${room}px))`;

  const crateProps = useMemo(() => ({
    revision: crateRevision,
    onOpen: runQuery,
    canSave: Boolean(query.trim()),
    onSave: saveCrate,
    onChanged: () => { bumpMembership(); setPinRevision(r => r + 1); },
    onImportedSet: (id: number) => { chooseActiveSet(id); refreshSets(); },
  }), [crateRevision, runQuery, query, saveCrate, bumpMembership, chooseActiveSet, refreshSets]);
  const selectFromSetPanel = useCallback((id: number) => {
    void select(id);
    const i = view.findIndex(t => t.id === id);
    if (i >= 0 && !inView) tableRef.current?.scrollToIndex(i);
  }, [select, view, inView]);
  const selectedTrack = selected?.track ?? null;
  const paneDrawers = useMemo<PaneDrawerSpec[]>(() => [
    { id: "crates", keepMounted: true, body: <LibraryCrates bare active={paneDrawer === "crates"} {...crateProps} /> },
    { id: "analysis", body: (
      <div className="scroll-fade-y cm-no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        <ActiveSetPanel shown sets={sets} setsState={setsState} onRetrySets={refreshSets} activeSetId={activeSetId}
          onCreateSet={newSetForCrate} selectedTrack={selectedTrack} onOpenTrack={selectFromSetPanel} />
      </div>
    ) },
  ], [paneDrawer, crateProps, sets, setsState, refreshSets, activeSetId, newSetForCrate, selectedTrack, selectFromSetPanel]);

  return (
    <>
      {/* Keep the open drawer through the hide commit so the host can move its focus back before it goes away. */}
      {drawerHost && (splitShown || paneLayout.mode !== null) && createPortal(paneDrawers.map(({ id, keepMounted, body }) => {
        const open = paneDrawer === id && paneLayout.mode !== null;
        if (!open && !(keepMounted && cratesMounted)) return null;
        return <SetPaneDrawer key={id} id={id} open={open} mode={paneLayout.mode ?? "overlay"} onClose={closePane}>{body}</SetPaneDrawer>;
      }), drawerHost)}
      {duplicateDialog}
      {trackMenuDialogs}
      {removal.dialog}
      <div ref={pageRef} className="@container relative h-full min-w-0 overflow-hidden">
      <div className={cn("flex h-full", wide ? "flex-row overflow-hidden" : "flex-col overflow-y-auto")}>
      <div ref={partRef} data-library-part className={cn("flex min-w-0 shrink-0 flex-col", wide && "min-h-0 flex-1", splitShown && "@container/library")}>
        {/* Search, filters, actions and bulk edit float over the list. The count and «Ομαδοποίηση» are in its head. */}
        <div data-library-notices className="bg-cm-bg-2/40 px-3 py-2 empty:hidden [&>*:first-child]:mt-0">
          {!inView && listFailed && <ReadFailure message="Η συλλογή δεν φορτώθηκε." stale={tracks.length > 0}
            onRetry={() => void load(appliedQuery)} />}
          {!inView && !listFailed && total === null && !loading && <ReadFailure message="Το σύνολο των κομματιών είναι άγνωστο."
            onRetry={() => void load(appliedQuery)} />}
          {!inView && cut && !listFailed && <p role="note" data-list-cut className="mt-2 text-xs leading-5 text-cm-muted">{cutNotice(tracks.length, total, appliedQuery)}</p>}
          {splitPref && !splitShown && available > 0 && <p role="note" data-split-no-room className="mt-2 text-xs leading-5 text-cm-muted">{splitLabels.noRoom}</p>}
        </div>
        {/* The stacked table leaves room for the four fixed parts and one full view button. */}
        <div className={cn("relative flex", wide ? "min-h-0 flex-1" : "h-[min(55dvh,28rem)] min-h-56")}>
        {/* Without a sidebar column and side by side: in the shell's left column, from under the top bar down. */}
        <PageLeftRail inline={!leftRailed} empty={!leftShown}>
        <LibrarySidePanel
          railed={leftRailed}
          open={leftShown}
          onWidth={setLeftWidth}
          tab={facetPanel.tab}
          draft={query}
          applied={appliedQuery}
          onApply={runQuery}
          onOpenArtist={openArtist} onClearArtists={clearArtists}
          selectedId={selected?.track.id}
          onSelect={selectFromHistory}
          onSetSaved={refreshSets}
          trackMenu={historyMenu}
          returnFocus={() => suggest.inputRef.current}
          cratesSets={{
            crates: crateProps,
            activeSetId,
            onSelectSet: chooseActiveSet,
            onCreateSet: newSetForCrate,
            onSetsChanged,
          }}
        />
        </PageLeftRail>
        {/* The view bar takes its own space beside the table or the view. Floating table controls sit inside tableBox. */}
        <div data-library-column className="flex min-h-0 min-w-0 flex-1">
        <div ref={viewsBar} data-library-views className="flex min-h-0 w-11 shrink-0 justify-center pb-1">
          <LibraryViewSwitch value={libView} profile={profile} onChange={showView}
            drawer={isLibraryDrawerPart(drawer) ? drawer : null} split={splitPref ? splitPart : null} onPartToggle={togglePart} />
        </div>
        <div ref={tableBox} className="relative flex min-h-0 min-w-0 flex-1">
        {/* While a view shows, the table stays mounted (its scroll place and selection survive) but is out of sight,
            out of reach and out of the flow; the view is drawn in its place. */}
        <div className={cn("min-h-0 min-w-0 flex-1", inView && "invisible absolute inset-0", splitShown && !inView && BROWSE_FOCUS_CLASS)} inert={inView} aria-hidden={inView || undefined} data-library-table {...browse.bind}>
          <TrackTable
            ref={tableRef}
            matchKey={deckKey}
            tracks={view}
            loading={loading || queryPending}
            showEmpty={!listFailed && verifiedQuery === appliedQuery}
            onClearSearch={appliedQuery.trim() ? () => runQuery("") : undefined}
            selectedId={selected?.track.id}
            onSelect={selectFromUser}
            onPlay={playFromTable}
            onPlayAt={(track, seconds) => { void select(track.id); auditionAt(track, seconds); }}
            sortKey={serverSorted || soundOrder ? undefined : sort?.key}
            sortDir={serverSorted || soundOrder ? undefined : sort?.dir}
            onSort={serverSorted ? undefined : toggleSort}
            playedIds={sessionPlays}
            selectedIds={selectedIds}
            onSelectionChange={setSelectedIds}
            rows={grouped?.rows}
            onToggleGroup={toggleGroup}
            rowMenu={rowMenu}
            headerMenu={headerMenu}
            headTools={groupingTool}
            flashId={flash?.id ?? null}
            trackHeadNote={countNote}
            columnSet={columnSet}
            // Room for everything that floats over the table's bottom: the layer, 12 px each side, and the search a row
            // higher while the bulk bar shows.
            endRoom={24 + Math.max(40, floatHeight) + fabLift + (bulkShown ? 40 + searchLift : 0)}
          />
        </div>
        {/* Each view that was shown stays mounted out of sight, so a return shows it at once (LibraryViewHost). */}
        <LibraryViewHost view={libView === "table" ? null : libView} query={appliedQuery} rows={sorted} rowsLoading={loading} onQuery={queryFromView} onOpenTrack={selectFromUser} />
        {/* The list's keys, at the table's top right under its head row (the owner, 2026-12-04; on the toolbar before). */}
        {!inView && !tagShown && <span aria-hidden data-list-keys className="pointer-events-none absolute top-11 right-5 z-20 hidden items-center gap-1 whitespace-nowrap rounded-md bg-cm-bg-2/70 px-1.5 py-1 text-2xs text-cm-muted backdrop-blur-sm @min-[48rem]:inline-flex">
          <Kbd>J ↓</Kbd><Kbd>K ↑</Kbd> πλοήγηση
        </span>}
        {floatLayer}
        {/* The running mix's bar moves here when the split is hidden or its list is covered. */}
        <SplitMixControls shown={!splitShown || paneLayout.covered} layout="row"
          style={{ bottom: `calc(${12 + (bulkShown ? bulkHeight + 8 : 0)}px + ${NAV_RISE})` }} />
        {bulkBar}
        </div>
        </div>
        </div>

      </div>

      {splitPref && <LibrarySplitColumn room={splitShown ? room : null} part={splitPart}>
        {splitPart === "tag" ? <>
          <TaggingQueue embedded shown={tagShown} />
          {/* The running mix's bar takes the split's right side whatever part it shows (the owner, 2026-12-12). */}
          <SplitMixControls shown={tagShown} />
        </> : (
          <SetSplitColumn room={splitShown ? room : null} sets={sets} setsState={setsState} activeSetId={activeSetId}
            onActiveSetChange={chooseActiveSet} onSetUpsert={upsertSet} onRetrySets={refreshSets} onSetsChanged={onSetsChanged}
            trackMenu={trackMenu} selectedTrackId={selected?.track.id} onOpenTrack={selectFromUser}
            addToSet={stableAddToSet} onDropTrack={dropOnSet} paneDrawer={paneDrawer} onPaneDrawer={togglePane}
            drawerHost={setDrawerHost} onPaneLayout={setPaneLayout} />
        )}
      </LibrarySplitColumn>}

      {/* side by side: in the shell's right rail, so beside a dock in the page column it runs to the window's bottom */}
      <PageRail inline={!wide}>
      <Tabs
        data-library-track-column
        value={tab}
        onValueChange={value => setTab(value as SidebarTab)}
        style={{ "--library-sidebar-width": `${rightPanelWidth}px` } as CSSProperties}
        // Side by side the cards are the panel (the owner, 2026-12-02): no frame, fill or padding around them; the
        // tabs are a card of their own that stays put above the scrolling ones.
        className={cn("relative min-w-0 shrink-0 border-cm-border", wide
          ? "h-full w-[var(--library-sidebar-width)] gap-3"
          : "gap-0 border-t", !trackShown && "hidden")}
      >
        <ResizeHandle
          orientation="vertical"
          isDragging={isRightDragging}
          ariaLabel="Αλλαγή πλάτους δεξιού panel"
          className={cn("absolute inset-y-0 -left-1.5 z-30", wide ? "flex" : "hidden")}
          collapse={{ side: "left", shortcut: RIGHT_PANEL_KEY }}
          {...rightHandleProps}
        />
        {/* Above the aside, not inside it: the aside's scroll-fade-y mask would fade a sticky list. */}
        <div data-rail-head className={cn("shrink-0 px-4 py-2.5", wide ? "glass-strong rounded-2xl" : "panel-head-edge")}>
          <PanelTabs compact tabs={SIDEBAR_TABS} value={tab} ariaLabel="Καρτέλες εργαλείων" />
        </div>
        <aside
          ref={inspectorRef}
          id="library-inspector"
          aria-label="Εργαλεία και στοιχεία συλλογής"
          tabIndex={-1}
          data-at-top="true"
          onScroll={(e) => markScrollEdges(e.currentTarget)}
          className={cn("scroll-fade-y min-w-0", wide ? "min-h-0 flex-1 overflow-y-auto" : "p-4")}
        >
          {/* forceMount: the editor's unsaved draft survives a tab switch. */}
          <TabsContent value="track" forceMount className="data-[state=inactive]:hidden">
            <div aria-busy={selectionLoading}>
              {selected ? (
                <ProfileEditor
                  key={selected.track.id}
                  detail={selected}
                  footerTarget={isDj ? null : profileFooter}
                  onSaved={async () => {
                    const id = selected.track.id;
                    notifyFacetsChanged(); // the facet counts follow a profile edit, as the rows do
                    bumpMembership();
                    await Promise.all([
                      load(params.get("q") ?? "", true),
                      api.getTrack(id).then(detail => {
                        announceProfile(id, queueRowFields(detail.profile)); // the editor writes its whole draft: decks, Set Builder, /tag follow
                        setSelected(current => current?.track.id === id ? detail : current);
                      }),
                    ]);
                  }}
                  onLoadDeck={(deck) => loadOnDeck(deck, selected.track)}
                  onReviewSoundCloud={providerWorkflows ? () => setSoundCloudReviewOpen(true) : undefined}
                  flowFinder={isDj ? { open: drawer === "flow", controls: "library-flow-drawer", onToggle: () => toggleDrawer("flow"), buttonRef: flowButtonRef } : undefined}
                  similarSound={{ open: drawer === "sound", controls: "library-sound-drawer", onToggle: () => toggleDrawer("sound"), buttonRef: soundButtonRef }}
                  onSoundFamily={family => queryFromView(familyToken(family))}
                />
              ) : selectionLoading ? (
                <GlassPanel className="p-4"><p role="status" className="py-6 text-center text-sm text-cm-muted">Φόρτωση track…</p></GlassPanel>
              ) : (
                <GlassPanel className="p-4">
                  <EmptyState icon={Search} title="Δεν έχει επιλεγεί κομμάτι">
                    Διάλεξε κομμάτι για να επεξεργαστείς το DJ προφίλ του.
                  </EmptyState>
                </GlassPanel>
              )}
            </div>
          </TabsContent>
          <TabsContent value="sets" forceMount className="data-[state=inactive]:hidden">
            {/* The active set's panel is its own cards, as Set Builder's right panel. */}
            <ActiveSetPanel
              shown={tab === "sets" && trackShown}
              sets={sets}
              setsState={setsState}
              onRetrySets={refreshSets}
              activeSetId={activeSetId}
              onCreateSet={newSetForCrate}
              selectedTrack={selectedTrack}
              onOpenTrack={selectFromSetPanel}
            />
          </TabsContent>
        </aside>
        {/* Outside the scroll mask: reserves space instead of covering editor fields. */}
        <div ref={setProfileFooter} hidden={!selected || tab !== "track" || isDj} role="group" aria-label="Αποθήκευση προφίλ"
          className={cn("shrink-0 px-4 py-3", wide ? "glass-strong rounded-2xl" : "border-t border-cm-border bg-cm-bg-2/40 backdrop-blur-xl")} />
      </Tabs>
      </PageRail>
      </div>
      {isDj && (
        <>
          <LibraryDrawer
            open={drawer === "flow"}
            id="library-flow-drawer"
            title="Προτάσεις"
            icon={Workflow}
            left={drawerLeft}
            // Three suggestion cards per row (the owner's measure, 2026-12-12).
            width={drawerWidth(FLOW_DRAWER_WIDTH)}
            onClose={() => setDrawer(null)}
            returnFocus={() => flowButtonRef.current}
            fallbackFocus={() => inspectorRef.current}
          >
            <FlowFinderPanel seed={selected?.track ?? null} />
          </LibraryDrawer>
        </>
      )}
      <LibraryDrawer
        open={drawer === "sound"}
        id="library-sound-drawer"
        title={SIMILAR_TITLE}
        icon={Ear}
        left={drawerLeft}
        width={drawerWidth(rightPanelWidth)}
        onClose={() => setDrawer(null)}
        returnFocus={() => soundButtonRef.current}
        fallbackFocus={() => inspectorRef.current}
      >
        <SimilarSoundPanel seed={selected?.track ?? null} onOpen={selectFromUser}
          sortedBy={soundSort.seed?.kind === "track" ? soundSort.seed.id : null}
          onSortList={track => soundSort.seed?.kind === "track" && soundSort.seed.id === track.id ? soundSort.clear() : soundSort.sortBy({ kind: "track", id: track.id, label: track.title || track.file_name })}
          onDeck={(deck, id) => { api.getTrack(id).then(d => loadOnDeck(deck, d.track)).catch(() => toast.error("Το κομμάτι δεν φορτώθηκε")); }}
          onPlay={id => { api.getTrack(id).then(d => play(d.track)).catch(() => toast.error("Αδυναμία αναπαραγωγής")); }} />
      </LibraryDrawer>
      {LIBRARY_PARTS.filter(part => part.kind === "drawer").map(({ id, word, icon }) => (
        <LibraryDrawer
          key={id}
          open={drawer === id}
          id={libraryPartDrawerId(id)}
          title={word}
          icon={icon}
          left={drawerLeft}
          // «Συνέχεια» holds its two lists side by side, each wide enough for a row's «πριν …» to stand whole.
          width={drawerWidth(id === "continue" ? CONTINUE_DRAWER_WIDTH : 420, 24)}
          onClose={() => setDrawer(null)}
          returnFocus={() => partButton(id)}
          fallbackFocus={() => inspectorRef.current}
        >
          {drawer === id && (id === "status" ? (
            <StatusPanel
              onQuery={q => { queryFromView(q); closeStatusForTable(); }}
              onDuplicates={() => { showView("duplicates"); closeStatusForTable(); }}
            />
          ) : <ContinuePanel />)}
        </LibraryDrawer>
      ))}
      </div>
      <Dialog open={nameDialog !== null} onOpenChange={open => { if (!open && !savingName) setNameDialog(null); }}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>{nameDialog?.kind === "crate" ? "Αποθήκευση ως crate" : "Νέο set"}</DialogTitle></DialogHeader>
          <form onSubmit={saveNamedAction} className="space-y-4">
            <div className="block space-y-2">
              <label htmlFor={nameInputId}>{nameDialog?.kind === "crate" ? "Όνομα crate" : "Τίτλος set"}</label>
              <Input id={nameInputId} required value={nameInput} disabled={savingName} onChange={event => setNameInput(event.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={savingName} onClick={() => setNameDialog(null)}>Ακύρωση</Button>
              <Button type="submit" disabled={savingName || !nameInput.trim()}>{savingName ? "Αποθήκευση…" : "Αποθήκευση"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {providerWorkflows && <SoundCloudReviewDrawer
        open={soundCloudReviewOpen}
        onOpenChange={setSoundCloudReviewOpen}
        onReviewChange={() => {
          void loadSoundCloudSummary();
          if (selected) void select(selected.track.id);
        }}
      />}
    </>
  );
}
