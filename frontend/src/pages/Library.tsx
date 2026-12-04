import { preferenceStorage } from "../lib/preferenceStorage";
import { setActiveSet } from "../lib/activeSet";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import TrackTable, { STALE_DIM, STALE_FADE, type TrackTableHandle } from "../components/TrackTable";
import ProfileEditor from "../components/ProfileEditor";
import SoundCloudReviewDrawer from "../components/SoundCloudReviewDrawer";
import { LibraryTools } from "../components/LibraryTools";
import { BulkTagBar } from "../components/BulkTagBar";
import { SmartChip } from "../components/ui/SmartChip";
import { EmptyState } from "../components/ui/EmptyState";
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
import LibraryCrates from "../components/library/LibraryCrates";
import LibrarySets from "../components/library/LibrarySets";
import { LibraryDrawer } from "../components/library/LibraryDrawer";
import { LIBRARY_PANEL_STATIC_QUERY, LIBRARY_PANEL_TAB_LABELS, LibrarySidePanel } from "../components/library/LibrarySidePanel";
import { PanelTabs } from "../components/library/PanelTabs";
import { DeckMatchChips } from "../components/library/DeckMatchChips";
import { LibraryToolbarTabHeadings, LibraryToolbarTabPanels } from "../components/library/LibraryToolbarTabs";
import { NamesQuickFilters } from "../components/NamesQuickFilters";
import { TagCloudBody, useTagList } from "../components/TagCloudBody";
import FlowFinderPanel from "../components/FlowFinderPanel";
import { api } from "../lib/api";
import { useSetTrackAddition } from "../lib/useSetTrackAddition";
import { hasProviderWorkflows, useCapabilities } from "../lib/capabilities";
import { isTypingTarget } from "../lib/keyboardGuard";
import { useBrowseList } from "../lib/browseTarget";
import { Archive, BarChart3, Calendar, ChevronUp, CircleDot, Flame, Folder, Gauge, Hash, KeyRound, Layers, List, ListMusic, Music2, Search, Tags, Waypoints, Workflow } from "../lib/icons";
import { usePlayer, type DeckId } from "../lib/player";
import { parseQueryChips } from "../lib/queryChips";
import { notifyFacetsChanged, useFacets } from "../lib/facets";
import { libraryPlaceholder, libraryPresets } from "../lib/profileCopy";
import { getPref, isLibraryPanelTab, setPref, usePref, type LibraryPanelTab } from "../lib/prefs";
import { toggleToolbarTab } from "../lib/libraryToolbar";
import { facetTokenActive, toggleFieldValue } from "../lib/queryGrammar";
import { applyPick, librarySuggestions, trackEntries } from "../lib/searchSuggest";
import { useArtistNames, useSearchSuggest } from "../lib/useSearchSuggest";
import { SuggestionsAnchor } from "../components/SearchSuggestions";
import { mapMenu } from "../lib/menus/entries";
import { trackLine } from "../lib/menus/trackMenu";
import { useTrackMenu, type TrackMenuSubject } from "../lib/menus/useTrackMenu";
import { columnMenuEntries } from "../lib/menus/columnMenu";
import { tablePreferenceStore, useTablePreferences } from "../lib/useTablePreferences";
import { cn } from "../lib/cn";
import { AnalysisWaitingLine } from "../components/library/AnalysisWaitingLine";
import { ANALYSIS_FINISHED, BPM_UPDATED, applyBpmFields, queryHasBpmFilter, type BpmUpdatedDetail } from "../lib/bpmUpdates";
import { sortTracks, type SortKey } from "../lib/trackSort";
import { hasSortToken, librarySideBySide, totalDurationLabel } from "../lib/libraryExtras";
import { INSPECTOR_WIDTH, PageLeftRail, PageRail, PageRailContext, useLeftRailShown } from "../lib/pageRail";
import { RIGHT_PANEL_KEY, usePagePanel } from "../lib/pagePanels";
import { useSessionPlays } from "../lib/useSessionPlays";
import { beginBlankFetch, blankList, rememberBlankScroll, storeBlankList } from "../lib/libraryListCache";
import { countLabel, cutNotice, isCut, loadCapped } from "../lib/libraryLimit";
import { TRACKS_REMOVED, type TracksRemovedDetail } from "../lib/libraryRemoval";
import { useLibraryRemoval } from "../lib/useLibraryRemoval";
import { PROFILE_UPDATED, patchTrackProfile, type ProfileUpdatedDetail } from "../lib/fastRating";
import { TRACK_TAGS_CHANGED, type TrackTagsChangedDetail } from "../lib/profileUpdates";
import { GROUP_KEYS, flattenGroups, groupTracks, stepVisible, type GroupKey } from "../lib/libraryGrouping";
import { axisLabel } from "../lib/labels";
import { announceProfile } from "../lib/profileUpdates";
import { queueRowFields } from "../lib/queuePaging";
import { LIBRARY_COLUMNS, columnLabel, type LibraryColumnId } from "../lib/tablePreferences";
import type { DJSet, SearchMembership, SoundCloudSummary, SoundCloudTrackDetail, Track } from "../lib/types";

type SidebarTab = "track" | "crates" | "sets";
const SIDEBAR_TABS: { value: SidebarTab; label: string; icon: typeof Search }[] = [
  { value: "track", label: "Κομμάτι", icon: Music2 },
  { value: "crates", label: "Crates", icon: Archive },
  { value: "sets", label: "Sets", icon: ListMusic },
];

const NO_COLLAPSED: ReadonlySet<string> = new Set();
const DJ_ONLY_GROUPS: ReadonlySet<GroupKey> = new Set(["role", "substyle"]);

/** Scroll-edge markers for the aside's `scroll-fade-y` mask. */
function markScrollEdges(el: HTMLElement) {
  const topVal = el.scrollTop <= 2 ? "true" : "false";
  const btmVal = el.scrollTop + el.clientHeight >= el.scrollHeight - 2 ? "true" : "false";
  if (el.dataset.atTop !== topVal) el.dataset.atTop = topVal;
  if (el.dataset.atBottom !== btmVal) el.dataset.atBottom = btmVal;
}

/** The «Ετικέτες» drawer body: tags load each time the drawer opens. */
function TagsDrawerBody({ appliedQuery, onPick }: { appliedQuery: string; onPick: (q: string) => void }) {
  const { tags, loading } = useTagList();
  return (
    <div className="p-4">
      <TagCloudBody bare tags={tags} loading={loading} activeQuery={appliedQuery} onPick={onPick} />
    </div>
  );
}

/** «Ομαδοποίηση»'s choices each carry the glyph the app uses for that field elsewhere (the track menu's «Κατάσταση» and
 *  «BPM», the nav bar's «Energy» and «Key», the crate card's box); only in the list, the field keeps its own. */
const GROUP_ICON: Record<GroupKey, typeof List> = {
  none: List, status: CircleDot, energy: BarChart3, role: Waypoints, substyle: Tags, bpm: Gauge, key: KeyRound,
  genre: Music2, year: Calendar, folder: Folder, crates: Archive,
};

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
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [profile] = usePref("libraryProfile");
  const isDj = profile === "dj";
  const [tab, setTab] = useState<SidebarTab>(() => {
    const initial = params.get("tab");
    return initial === "crates" || initial === "sets" ? initial : "track";
  });
  const [drawer, setDrawer] = useState<"tags" | "flow" | null>(null);
  const [crateRevision, setCrateRevision] = useState(0);
  // «Ομαδοποίηση»: the persisted choice; a failed first crate fetch falls back to «Καμία» here only.
  const [storedGroupBy, setStoredGroupBy] = usePref("libraryGroupBy");
  const [keyFormat] = usePref("keyFormat");
  const [crateFallback, setCrateFallback] = useState(false);
  const groupBy: GroupKey = !GROUP_KEYS.includes(storedGroupBy) || (!isDj && DJ_ONLY_GROUPS.has(storedGroupBy))
    || (storedGroupBy === "crates" && crateFallback) ? "none" : storedGroupBy;
  const [collapsedGroups, setCollapsedGroups] = useState<{ key: GroupKey; ids: ReadonlySet<string> }>({ key: "none", ids: NO_COLLAPSED });
  const [membership, setMembership] = useState<SearchMembership[] | null>(null);
  // Bumped by track and crate mutations; membership covers the whole library, so a query change does not refetch.
  const [membershipRevision, setMembershipRevision] = useState(0);
  const bumpMembership = useCallback(() => setMembershipRevision(r => r + 1), []);
  const hasMembership = useRef(false);
  const tagsButtonRef = useRef<HTMLButtonElement>(null);
  const flowButtonRef = useRef<HTMLButtonElement>(null);
  const panelButtons = useRef<Partial<Record<LibraryPanelTab, HTMLButtonElement | null>>>({});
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
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" } | null>(() => {
    try {
      const stored = preferenceStorage.getItem("cratemind:library-sort");
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  const [sets, setSets] = useState<DJSet[]>([]);
  const [activeSetId, setActiveSetId] = useState<number | null>(null);
  const [nameDialog, setNameDialog] = useState<{ kind: "set" } | { kind: "crate"; query: string } | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [soundCloudSummary, setSoundCloudSummary] = useState<SoundCloudSummary | null>(null);
  const [soundCloudReviewOpen, setSoundCloudReviewOpen] = useState(false);
  const { play, load: loadDeck } = usePlayer();
  const sessionPlays = useSessionPlays();
  const tableRef = useRef<TrackTableHandle>(null);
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
  // The left panel's top-bar button wears the open tab's glyph (filters, artists or history), so it follows the tab.
  usePagePanel("left", "Φίλτρα, καλλιτέχνες και ιστορικό", "φίλτρων", facetPanel.open,
    () => { const now = getPref("libraryFacetPanel"); setPref("libraryFacetPanel", { ...now, open: !now.open }); },
    LIBRARY_PANEL_TAB_LABELS.find(item => item.value === facetPanel.tab)?.icon);
  usePagePanel("right", "Κομμάτι, crates και sets", "στοιχείων κομματιού", !inspectorHidden, () => setInspectorHidden(!inspectorHidden));

  // Wide enough, the inspector sits beside the table in the shell's right rail (so beside a dock in the page column it runs to
  // the window's bottom, as in Set Builder); narrower, it stacks under the table in the page. The page's own width leaves out a
  // railed inspector, so the switch point stays where it was while the inspector lived in the page. The same holds for the left
  // panel, which takes the shell's left column while no sidebar column is shown and the page is wide.
  const railAvailable = useContext(PageRailContext) !== null;
  const leftRailShown = useLeftRailShown();
  // Under `lg` the panel overlays the table rather than taking width from it, so it stays in the page there.
  const panelStatic = useMediaQuery(LIBRARY_PANEL_STATIC_QUERY);
  const pageRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  const leftRailed = leftRailShown && wide && panelStatic;
  useLayoutEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    // Read from the layout, never a stored width: during an inspector drag a stored one is a frame behind the new width.
    const update = () => {
      const left = document.getElementById("library-facet-panel");
      const leftOut = left?.closest("[data-page-left-rail]") ? left.getBoundingClientRect().width : 0;
      const width = el.getBoundingClientRect().width + leftOut;
      setWide(railed => librarySideBySide(width, rightPanelWidth, railAvailable && railed));
    };
    update(); // before the first paint, so the inspector never starts in the wrong place
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [rightPanelWidth, railAvailable, leftRailShown]);

  const listRequest = useRef(0);
  const load = useCallback(async (q: string, background = false) => {
    const request = ++listRequest.current;
    if (!background) setLoading(true);
    setError(null);
    try {
      const ticket = q === "" ? beginBlankFetch() : 0;
      // At most LIBRARY_LIST_CAP rows; a bigger library is counted, so the page can say how many it is not showing.
      const fetched = await loadCapped(q, api.listTracks, api.trackCount);
      // The blank list is cached even when this page has left; a failed refresh keeps the rows and shows the error line.
      const rows = q === "" ? storeBlankList(fetched.rows, ticket, fetched.total) : fetched.rows;
      if (request === listRequest.current) { setTracks(rows); setTotal(fetched.total); }
    } catch (e) {
      if (request === listRequest.current) setError((e as Error).message);
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  }, []);

  // honor ?q= from the dashboard / deep links (re-runs when the query changes, not on other params)
  useEffect(() => {
    setQuery(appliedQuery);
    setSelectedIds(new Set());
    const cached = blankList(appliedQuery);
    if (cached) { setTracks(cached.rows); setTotal(cached.total === undefined ? cached.rows.length : cached.total); setLoading(false); }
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
  const appliedRef = useRef(appliedQuery);
  appliedRef.current = appliedQuery;
  useLayoutEffect(() => () => {
    const top = tableRef.current?.scrollTop();
    if (appliedRef.current === "" && top !== undefined) rememberBlankScroll(top);
  }, []);

  // ?tab=crates|sets (palette, dashboard, old /crates and /playlists links) opens that tab, then leaves the URL;
  // `q` stays, so stripping never refetches. Works again while already on /library. A hidden inspector is shown, or the link
  // would land on nothing.
  const tabParam = params.get("tab");
  useEffect(() => {
    if (tabParam === null) return;
    if (tabParam === "crates" || tabParam === "sets") { setTab(tabParam); setPref("libraryInspectorHidden", false); }
    setParams(current => {
      const next = new URLSearchParams(current);
      next.delete("tab");
      return next;
    }, { replace: true });
  }, [tabParam, setParams]);

  // ?panel=filters|artists|history (palette, old /artists and /history entries) opens the side panel on that tab,
  // then leaves the URL; an unknown value is ignored.
  const panelParam = params.get("panel");
  useEffect(() => {
    if (panelParam === null) return;
    if (isLibraryPanelTab(panelParam)) setPref("libraryFacetPanel", { ...getPref("libraryFacetPanel"), open: true, tab: panelParam });
    setParams(current => {
      const next = new URLSearchParams(current);
      next.delete("panel");
      return next;
    }, { replace: true });
  }, [panelParam, setParams]);

  const refreshSets = useCallback(() => {
    api.listSets().then(rows => setSets(rows)).catch(() => toast.error("Αποτυχία φόρτωσης sets"));
  }, []);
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
      if (queryHasBpmFilter(q)) void load(q, true);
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

  const runQuery = (q: string) => setParams(q ? { q } : {});
  // An artist row swaps the positive `artist:` token of the applied query; the current artist removes it.
  // Stable per applied query, so the memoized tab does not redraw on every keystroke.
  const openArtist = useCallback(
    (name: string) => {
      const next = toggleFieldValue(appliedQuery, "artist", name);
      setParams(next ? { q: next } : {});
    },
    [appliedQuery, setParams],
  );

  // A toolbar button opens the side panel on its tab; the open tab's button closes it.
  function togglePanel(next: LibraryPanelTab) {
    const current = getPref("libraryFacetPanel");
    setPref("libraryFacetPanel", current.open && current.tab === next
      ? { ...current, open: false }
      : { ...current, open: true, tab: next });
  }

  const select = useCallback(async (id: number) => {
    const request = ++selectionRequest.current;
    // Hide the previous editor while switching so edits cannot target the old track.
    setSelected((current) => current?.track.id === id ? current : null);
    setSelectionLoading(true);
    try {
      const detail = await api.getTrack(id);
      if (request === selectionRequest.current) setSelected(detail);
    } catch {
      if (request === selectionRequest.current) toast.error("Δεν ήταν δυνατή η φόρτωση του track.");
    } finally {
      if (request === selectionRequest.current) setSelectionLoading(false);
    }
  }, []);

  // User picks (table click, J/K, controller cursor) bring the «Κομμάτι» tab forward; select() alone does not.
  const selectFromUser = useCallback((id: number) => {
    setTab("track");
    void select(id);
  }, [select]);

  // Suggestions under the search: artists (one light read of names on the field's first focus) and tracks (the blank list
  // already in memory, indexed once per rows array). They never fetch the blank list, and a keystroke only scans what is here.
  const artistNames = useArtistNames();
  const suggest = useSearchSuggest({
    compute: (value, caret) => librarySuggestions(value, caret, artistNames.entries, trackEntries(blankList()?.rows ?? null)),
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
  const serverSorted = hasSortToken(appliedQuery);
  const sorted = useMemo(() => (serverSorted ? tracks : sortTracks(tracks, sort)), [tracks, sort, serverSorted]);
  // The rows stop at the list cap while the library (or the search) holds more: the count line and a note say so.
  const cut = tracks.length > 0 && isCut(tracks.length, total);
  const totalSeconds = useMemo(() => tracks.reduce((sum, t) => sum + (t.duration ?? 0), 0), [tracks]);
  const groups = useMemo(() => {
    if (groupBy === "none" || (groupBy === "crates" && membership === null)) return null;
    return groupTracks(sorted, groupBy, { profile, keyFormat, crates: membership ?? [], appliedQuery });
  }, [sorted, groupBy, profile, keyFormat, membership, appliedQuery]);
  const collapsed = collapsedGroups.key === groupBy ? collapsedGroups.ids : NO_COLLAPSED;
  const grouped = useMemo(() => (groups ? flattenGroups(groups, collapsed) : null), [groups, collapsed]);
  const view = grouped ? grouped.view : sorted;

  // A history play selects its track and, when the track is in the current list, scrolls the table to it.
  const selectFromHistory = useCallback((id: number) => {
    selectFromUser(id);
    const index = view.findIndex(t => t.id === id);
    if (index >= 0) tableRef.current?.scrollToIndex(index);
  }, [selectFromUser, view]);

  const toggleGroup = useCallback((groupId: string) => {
    setCollapsedGroups(current => {
      const ids = new Set(current.key === groupBy ? current.ids : []);
      if (!ids.delete(groupId)) ids.add(groupId);
      return { key: groupBy, ids };
    });
  }, [groupBy]);

  function changeGroupBy(value: string) {
    const next = GROUP_KEYS.find(key => key === value);
    if (!next) return;
    setCrateFallback(false);
    setCollapsedGroups({ key: next, ids: NO_COLLAPSED });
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

  // Header click: asc → desc → cleared (back to server order).
  function toggleSort(key: SortKey) {
    applySort(!sort || sort.key !== key
      ? { key, dir: "asc" }
      : sort.dir === "asc" ? { key, dir: "desc" } : null);
  }
  function applySort(next: { key: SortKey; dir: "asc" | "desc" } | null) {
    setSort(next);
    if (next) preferenceStorage.setItem("cratemind:library-sort", JSON.stringify(next));
    else preferenceStorage.removeItem("cratemind:library-sort");
  }

  function loadOnDeck(deck: DeckId, track: Track) {
    if (!loadDeck(deck, track, { play: false, ifIdle: true })) toast(`Το Deck ${deck} παίζει — δεν φορτώθηκε`);
  }

  async function addToActiveSet(trackId: number) {
    if (activeSetId === null) return;
    if (!await addToSet(activeSetId, trackId)) return;
    const t = tracks.find((x) => x.id === trackId);
    toast.success(`Προστέθηκε "${t?.title || t?.file_name}" στο set`);
  }

  // The track menu's «Προσθήκη στο «…»» for a checked selection: one question for the repeats.
  async function addTracksToActiveSet(list: Track[]) {
    if (activeSetId === null) return;
    if (list.length === 1) return addToActiveSet(list[0].id);
    const added = await addManyToSet(activeSetId, list.map(t => t.id));
    const title = sets.find(set => set.id === activeSetId)?.title ?? "set";
    if (added) toast.success(`Προστέθηκαν ${added} στο «${title}»`, { action: { label: "Άνοιγμα", onClick: () => navigate(`/sets?id=${activeSetId}`) } });
    else if (added === 0) toast(`Όλα υπάρχουν ήδη στο «${title}»`);
  }

  function newSetForCrate() {
    setNameInput("");
    setNameDialog({ kind: "set" });
  }

  function saveCrate() {
    setNameInput(query.slice(0, 40));
    setNameDialog({ kind: "crate", query });
  }

  async function saveNamedAction(event: React.FormEvent) {
    event.preventDefault();
    const name = nameInput.trim();
    if (!nameDialog || !name || savingName) return;
    setSavingName(true);
    try {
      if (nameDialog.kind === "set") {
        const created = await api.createSet(name);
        setSets(current => [created, ...current]);
        setActiveSetId(created.id);
        // Creation already succeeded; a failed refresh must not offer a duplicate retry.
        const refreshed = await api.listSets().catch(() => null);
        if (refreshed) setSets(refreshed);
      } else {
        await api.createSearch(name, nameDialog.query);
        setCrateRevision(r => r + 1);
        bumpMembership();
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
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (isTypingTarget(e.target)) return;
      if (e.key !== "j" && e.key !== "k") return;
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
  }, [view, grouped, selected, select]);

  // Controller browse (lib/browseTarget.ts): the cursor selects + scrolls; Load hold adds to the active set.
  const browse = useBrowseList("library", {
    rows: () => view,
    stepFromMissing: (trackId, delta) =>
      grouped ? stepVisible(grouped.order, new Set(view.map(t => t.id)), trackId, delta) : null,
    onCursor: (track, index) => { selectFromUser(track.id); tableRef.current?.scrollToIndex(index); },
    addToSet: track => {
      if (activeSetId === null) toast("Διάλεξε πρώτα ενεργό set");
      else void addToActiveSet(track.id);
    },
  }, selected?.track.id);

  const activeSetTitle = sets.find(set => set.id === activeSetId)?.title ?? null;
  // The controller's set pad (Shift + SAMPLE pad 6) adds to this set from any page.
  useEffect(() => { setActiveSet(activeSetId !== null && activeSetTitle !== null ? { id: activeSetId, title: activeSetTitle } : null); }, [activeSetId, activeSetTitle]);
  const [bulkRequest, setBulkRequest] = useState(0);
  // «Αφαίρεση από τη συλλογή…» for the menu's track or the checked selection; the page follows TRACKS_REMOVED.
  const removal = useLibraryRemoval();
  const { menu: trackMenu, dialogs: trackMenuDialogs } = useTrackMenu({
    play: playFromTable,
    ownSet: { id: activeSetId, title: activeSetTitle, add: list => void addTracksToActiveSet(list) },
    sets,
    onSetCreated: refreshSets,
    edit: track => selectFromUser(track.id),
    flowFinder: isDj ? track => { selectFromUser(track.id); setDrawer("flow"); } : undefined,
    openArtist,
    artistFiltered: artist => facetTokenActive(appliedQuery, "artist", artist),
    editingTrackId: selected?.track.id,
    onChanged: () => {
      bumpMembership();
      // The blank list follows the menu's writes through their events (status, BPM, the analysis's end); a query may drop the track.
      if (appliedQuery !== "") void load(appliedQuery, true);
    },
    bulkEdit: () => {
      // The menu named the checked tracks: the bar must not stay on «Όλα».
      setBulkRequest(n => n + 1);
      setPref("libraryToolbarTab", "bulk");
      toolbarRef.current?.scrollIntoView({ block: "nearest" });
    },
    clearSelection: () => setSelectedIds(new Set()),
    remove: list => void removal.request({
      scope: "tracks", track_ids: list.map(track => track.id), name: list.length === 1 ? trackLine(list[0]) : undefined,
    }),
  });
  // A checked row while two or more are checked acts on the whole selection, in table order; any other row on itself.
  const tableOrder = grouped ? grouped.order : sorted;
  // A column header: its sort (unless a `sort:` token rules), the «Στήλες» choices and the width resets.
  const tablePreferences = useTablePreferences();
  const headerMenu = {
    entries: (id: LibraryColumnId) => columnMenuEntries(id, {
      sort,
      setSort: serverSorted ? undefined : applySort,
      visibility: tablePreferences.visibility,
      setVisible: (column, visible) => tablePreferenceStore.setVisible(column, visible),
      resetWidth: column => tablePreferenceStore.resetWidths(column),
      resetWidths: () => tablePreferenceStore.resetWidths(),
    }),
  };
  const rowMenu = useMemo(() => mapMenu(trackMenu, (track: Track): TrackMenuSubject =>
    selectedIds.size >= 2 && selectedIds.has(track.id)
      ? { kind: "selection", tracks: tableOrder.filter(t => selectedIds.has(t.id)) }
      : { kind: "track", track }), [trackMenu, selectedIds, tableOrder]);
  // A play carries the plain track, without its profile's status: the menu loads the track by id.
  const historyMenu = useMemo(() => mapMenu(trackMenu, (track: Track): TrackMenuSubject => ({ kind: "ref", id: track.id })), [trackMenu]);

  const chips = query.trim() ? parseQueryChips(query, facets) : [];
  const toggleDrawer = (next: "tags" | "flow") => setDrawer(current => (current === next ? null : next));

  return (
    <>
      {duplicateDialog}
      {trackMenuDialogs}
      {removal.dialog}
      <div ref={pageRef} className="@container relative h-full min-w-0 overflow-hidden">
      <div className={cn("flex h-full", wide ? "flex-row overflow-hidden" : "flex-col overflow-y-auto")}>
      <div className={cn("flex min-w-0 shrink-0 flex-col", wide && "min-h-0 flex-1")}>
        {/* Two rows: the search, the deck-match chips and the side panel's view toggle; then the section headings, with the count,
            «Ομαδοποίηση», «Ετικέτες» and the J/K hint on the right. The open section's body sits under them. As the page column
            narrows, labels give way first, so the search keeps at least 220 px and a row's height never depends on the selection.
            Measured on the toolbar's content width: under 64rem the J/K hint goes, under 57rem the word «Ομαδοποίηση:», under 55rem
            the view toggle's words, under 51rem the section names shorten, under 42rem the chips read «Deck A», under 39rem (45rem
            with the stacked layout's «Κομμάτι» button) the right-hand group takes a line of its own; only under about 30rem does the
            first row wrap. */}
        <div ref={toolbarRef} className="@container/toolbar bg-cm-bg-2/40 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runQuery(query);
              }}
              className="@container/search min-w-[min(100%,13.75rem)] flex-[1_1_13.75rem]"
            >
              <SuggestionsAnchor suggest={suggest} label="Προτάσεις αναζήτησης" grouped>
              <div className="glass flex h-9 items-center gap-2 rounded-xl px-3 transition-[border-color,box-shadow] duration-150 focus-within:border-cm-cyan/50 focus-within:ring-[3px] focus-within:ring-cm-cyan/15">
                <Search className="h-4 w-4 shrink-0 text-cm-faint" />
                <Input
                  ref={suggest.inputRef}
                  {...suggest.inputProps}
                  aria-label="Αναζήτηση στη συλλογή"
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); suggest.onInput(e); }}
                  onKeyDown={suggest.onKeyDown}
                  onClear={() => runQuery("")}
                  wrapperClassName="min-w-0 flex-1"
                  title={"Ημερομηνίες: added:30, created:60, added:30-60 ή added:2026-09-01..2026-09-30 (UTC).\n"
                    + "OR ανάμεσα σε δύο όρους: ταιριάζει ο ένας ή ο άλλος (π.χ. energy:9-10 OR role:opener). key:8A,9A: οποιοδήποτε από αυτά τα κλειδιά. "
                    + "plays:0 / plays:5+: πόσες φορές παίχτηκε. sort:bpm ταξινομεί, sort:-bpm ανάποδα· limit:20 κρατά τα πρώτα 20."}
                  placeholder={libraryPlaceholder()}
                  className="min-w-0 flex-1 border-none bg-transparent p-0 text-sm text-ellipsis text-cm-text shadow-none ring-0 placeholder:text-cm-faint focus-visible:ring-0"
                />
                {/* One line inside the field, only while it is wide: applying a query (an artist row, a facet) never changes the row's height. */}
                {chips.length > 0 && (
                  <div className="hidden max-w-[45%] shrink items-center gap-1.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none] @min-[28rem]/search:flex">
                    {chips.map((chip, i) => (
                      <SmartChip key={`${chip.label}-${i}`} tone={chip.tone} className="shrink-0">
                        {chip.label}
                      </SmartChip>
                    ))}
                  </div>
                )}
              </div>
              </SuggestionsAnchor>
            </form>
            <DeckMatchChips query={appliedQuery} onApply={runQuery} />
            <div role="group" aria-label="Πλαϊνή στήλη" className="inline-flex shrink-0">
              {LIBRARY_PANEL_TAB_LABELS.map(({ value, label, icon: Icon }, i) => (
                <Button key={value} ref={el => { panelButtons.current[value] = el; }} type="button" variant="outline" size="sm"
                  aria-pressed={facetPanel.open && facetPanel.tab === value} aria-controls="library-facet-panel" title={label}
                  className={cn(
                    "relative h-7 gap-1.5 px-2 text-xs focus-visible:z-10 aria-pressed:bg-cm-cyan/14 aria-pressed:text-cm-cyan @max-[55rem]/toolbar:w-7 @max-[55rem]/toolbar:px-0!",
                    i === 0 ? "rounded-r-none" : i === LIBRARY_PANEL_TAB_LABELS.length - 1 ? "-ml-px rounded-l-none" : "-ml-px rounded-none",
                  )}
                  onClick={() => togglePanel(value)}>
                  <Icon aria-hidden="true" className="h-3 w-3" /><span className="sr-only @min-[55rem]/toolbar:not-sr-only @min-[55rem]/toolbar:whitespace-nowrap">{label}</span>
                </Button>
              ))}
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
            <LibraryToolbarTabHeadings open={toolbarTab} selectedCount={selectedIds.size}
              onToggle={next => setToolbarTab(toggleToolbarTab(toolbarTab, next))} />
            {/* The library tools: always shown beside the headings (their own section until 2026-12-01). */}
            <LibraryTools
              sets={sets}
              activeSetId={activeSetId}
              onActiveSetChange={setActiveSetId}
              onCreateSet={newSetForCrate}
              canSaveCrate={Boolean(query.trim())}
              onSaveCrate={saveCrate}
              pendingSoundCloud={soundCloudSummary?.pending_candidates ?? 0}
              onReviewSoundCloud={providerWorkflows ? () => setSoundCloudReviewOpen(true) : undefined}
            />
            <div className={cn("ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1.5",
              wide ? "@max-[39rem]/toolbar:basis-full" : "@max-[45rem]/toolbar:basis-full")}>
              {/* While a search runs the last count stays (dimmed like the rows it counts); «Φόρτωση…» only on a cold load. */}
              <span role="status" aria-label="Σύνολο κομματιών" aria-busy={loading}
                className={cn("whitespace-nowrap text-2xs text-cm-muted", STALE_FADE, loading && STALE_DIM)}>
                {loading && tracks.length === 0 ? "Φόρτωση…" : <>{cut
                  ? <span className="tabular-nums text-cm-amber">{countLabel(tracks.length, total)}</span>
                  : <><NumberCount value={tracks.length} /> κομμάτια · {totalDurationLabel(totalSeconds)}</>}</>}
              </span>
              {serverSorted && (
                <span className="whitespace-nowrap text-2xs text-cm-muted" title="Η σειρά ορίζεται από το sort: στην αναζήτηση">
                  {/* The whole sentence only from 80rem: beside the J/K hint and the full headings it needs about 78rem on one line. */}
                  <span className="hidden @min-[80rem]/toolbar:inline">Η σειρά ορίζεται από το sort: στην αναζήτηση</span>
                  <span className="@min-[80rem]/toolbar:hidden">σειρά από sort:</span>
                </span>
              )}
              <Select value={crateFallback && storedGroupBy === "crates" ? "crates" : groupBy} onValueChange={changeGroupBy}>
                <SelectTrigger title="Ομαδοποίηση" className="h-7 min-w-0 max-w-full cursor-pointer gap-1.5 rounded-lg px-2 py-1 text-xs text-cm-text data-[size=default]:h-7">
                  <Layers aria-hidden="true" className="size-3 text-cm-muted" />
                  <span className="sr-only text-cm-muted @min-[57rem]/toolbar:not-sr-only @min-[57rem]/toolbar:whitespace-nowrap">Ομαδοποίηση:</span>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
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
              {isDj && (
                <Button ref={tagsButtonRef} type="button" variant="outline" size="sm" className="h-7 gap-1.5 px-2 text-xs"
                  aria-expanded={drawer === "tags"} aria-controls="library-tags-drawer"
                  onClick={() => toggleDrawer("tags")}>
                  <Hash aria-hidden="true" className="h-3 w-3" /> Ετικέτες
                  <ChevronUp aria-hidden="true"
                    className={`h-3 w-3 motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-[var(--ease-out)] ${drawer === "tags" ? "rotate-180" : ""}`} />
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" className={cn("h-7 px-2 text-xs", wide && "hidden")}
                aria-controls="library-inspector" title="Μετάβαση στο κομμάτι κάτω από τη λίστα"
                onClick={() => {
                  // Shown first, so there is something to scroll to.
                  if (inspectorHidden) flushSync(() => setInspectorHidden(false));
                  inspectorRef.current?.scrollIntoView({ block: "start" });
                  inspectorRef.current?.focus({ preventScroll: true });
                }}>
                Κομμάτι
              </Button>
              <span className="hidden items-center gap-1 whitespace-nowrap text-2xs text-cm-muted @min-[64rem]/toolbar:inline-flex">
                <Kbd>J ↓</Kbd><Kbd>K ↑</Kbd> πλοήγηση
              </span>
            </div>
          </div>

          <LibraryToolbarTabPanels open={toolbarTab} keepMounted={["bulk"]} panels={{
            presets: (
              <div className="flex flex-wrap items-center gap-1.5">
                {libraryPresets().map((preset) => (
                  <SmartChip
                    key={preset.label}
                    tone={preset.flagship ? "chartreuse" : "muted"}
                    icon={preset.flagship ? Flame : undefined}
                    active={query.trim() === preset.q.trim()}
                    onClick={() => runQuery(preset.q)}
                  >
                    {preset.label}
                  </SmartChip>
                ))}
                <NamesQuickFilters query={query} onApply={runQuery} />
              </div>
            ),
            // Mounted while closed: the bulk draft and its pending confirmation survive a section switch.
            bulk: (
              <BulkTagBar
                canAnalyze={capabilities.analysis}
                scopeSelectedRequest={bulkRequest}
                selectedIds={selectedIds}
                query={appliedQuery}
                onApplied={async () => {
                  setSelectedIds(new Set());
                  bumpMembership();
                  await load(params.get("q") ?? "", true);
                  if (selected) await select(selected.track.id);
                }}
              />
            ),
          }} />

          {error && <div className="mt-2 text-xs text-cm-rose">{error}</div>}
          {cut && <p role="note" data-list-cut className="mt-2 text-xs leading-5 text-cm-muted">{cutNotice(tracks.length, total, appliedQuery)}</p>}
          {capabilities.analysis && <AnalysisWaitingLine />}
        </div>
        <div className={cn("relative flex", wide ? "min-h-0 flex-1" : "h-[min(55dvh,28rem)] min-h-48")}>
        {/* Without a sidebar column and side by side: in the shell's left column, from under the top bar down. */}
        <PageLeftRail inline={!leftRailed} empty={!facetPanel.open}>
        <LibrarySidePanel
          railed={leftRailed}
          open={facetPanel.open}
          tab={facetPanel.tab}
          draft={query}
          applied={appliedQuery}
          onApply={runQuery}
          onOpenArtist={openArtist}
          selectedId={selected?.track.id}
          onSelect={selectFromHistory}
          onSetSaved={refreshSets}
          trackMenu={historyMenu}
          returnFocus={() => panelButtons.current[getPref("libraryFacetPanel").tab] ?? null}
        />
        </PageLeftRail>
        <div className="min-h-0 min-w-0 flex-1" {...browse.bind}>
          <TrackTable
            ref={tableRef}
            tracks={view}
            loading={loading}
            selectedId={selected?.track.id}
            onSelect={selectFromUser}
            onPlay={playFromTable}
            onAdd={activeSetId !== null ? addToActiveSet : undefined}
            sortKey={serverSorted ? undefined : sort?.key}
            sortDir={serverSorted ? undefined : sort?.dir}
            onSort={serverSorted ? undefined : toggleSort}
            playedIds={sessionPlays}
            selectedIds={selectedIds}
            onSelectionChange={setSelectedIds}
            rows={grouped?.rows}
            onToggleGroup={toggleGroup}
            rowMenu={rowMenu}
            headerMenu={headerMenu}
          />
        </div>
        </div>

      </div>

      {/* side by side: in the shell's right rail, so beside a dock in the page column it runs to the window's bottom */}
      <PageRail inline={!wide}>
      <Tabs
        value={tab}
        onValueChange={value => setTab(value as SidebarTab)}
        style={{ "--library-sidebar-width": `${rightPanelWidth}px` } as CSSProperties}
        // Side by side the cards are the panel (the owner, 2026-12-02): no frame, fill or padding around them; the
        // tabs are a card of their own that stays put above the scrolling ones.
        className={cn("relative min-w-0 shrink-0 border-cm-border", wide
          ? "h-full w-[var(--library-sidebar-width)] gap-3"
          : "gap-0 border-t", inspectorHidden && "hidden")}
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
          {/* forceMount: the editor's unsaved draft and a crate's running analysis dialog survive a tab switch. */}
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
                  onAddToSet={
                    activeSetId !== null ? () => addToActiveSet(selected.track.id) : undefined
                  }
                  onLoadDeck={(deck) => loadOnDeck(deck, selected.track)}
                  onReviewSoundCloud={providerWorkflows ? () => setSoundCloudReviewOpen(true) : undefined}
                  flowFinder={isDj ? { open: drawer === "flow", controls: "library-flow-drawer", onToggle: () => toggleDrawer("flow"), buttonRef: flowButtonRef } : undefined}
                />
              ) : selectionLoading ? (
                <GlassPanel className="p-4"><p role="status" className="py-6 text-center text-sm text-cm-muted">Φόρτωση track…</p></GlassPanel>
              ) : (
                <GlassPanel className="p-4">
                  <EmptyState icon={Search} title="Δεν έχει επιλεγεί track">
                    Διάλεξε track για να επεξεργαστείς το DJ προφίλ του.
                  </EmptyState>
                </GlassPanel>
              )}
            </div>
          </TabsContent>
          <TabsContent value="crates" forceMount className="data-[state=inactive]:hidden">
            <GlassPanel className="p-3">
            <LibraryCrates
              active={tab === "crates"}
              revision={crateRevision}
              onOpen={runQuery}
              canSave={Boolean(query.trim())}
              onSave={saveCrate}
              onChanged={bumpMembership}
            />
            </GlassPanel>
          </TabsContent>
          <TabsContent value="sets" forceMount className="data-[state=inactive]:hidden">
            <GlassPanel className="p-3">
            <LibrarySets
              sets={sets}
              activeSetId={activeSetId}
              onActiveSetChange={setActiveSetId}
              onCreateSet={newSetForCrate}
              onSetsChanged={refreshSets}
            />
            </GlassPanel>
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
            open={drawer === "tags"}
            id="library-tags-drawer"
            title="Ετικέτες"
            icon={Hash}
            width={`min(${rightPanelWidth}px, calc(100% - 48px))`}
            onClose={() => setDrawer(null)}
            returnFocus={() => tagsButtonRef.current}
            fallbackFocus={() => inspectorRef.current}
          >
            <TagsDrawerBody appliedQuery={appliedQuery} onPick={runQuery} />
          </LibraryDrawer>
          <LibraryDrawer
            open={drawer === "flow"}
            id="library-flow-drawer"
            title="Flow Finder"
            icon={Workflow}
            width={`min(${rightPanelWidth * 2}px, calc(100% - 48px))`}
            onClose={() => setDrawer(null)}
            returnFocus={() => flowButtonRef.current}
            fallbackFocus={() => inspectorRef.current}
          >
            <FlowFinderPanel seed={selected?.track ?? null} />
          </LibraryDrawer>
        </>
      )}
      </div>
      <Dialog open={nameDialog !== null} onOpenChange={open => { if (!open && !savingName) setNameDialog(null); }}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>{nameDialog?.kind === "crate" ? "Αποθήκευση ως crate" : "Νέο set"}</DialogTitle></DialogHeader>
          <form onSubmit={saveNamedAction} className="space-y-4">
            <label className="block space-y-2">
              {nameDialog?.kind === "crate" ? "Όνομα crate" : "Τίτλος set"}
              <Input autoFocus required value={nameInput} disabled={savingName} onChange={event => setNameInput(event.target.value)} />
            </label>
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
