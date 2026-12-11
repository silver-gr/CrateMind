import { RECENT_LIST_CAP } from "../lib/libraryLimit";
import TrackTable from "../components/TrackTable";
import { useTrackMenu } from "../lib/menus/useTrackMenu";
import { crateDeleteLabel, crateMenuEntries, focusCrateDelete } from "../lib/menus/crateMenu";
import { openAutomix } from "../lib/automix";
import { ActionContextMenu } from "../components/ui/context-menu";
import { sortTracks, type SortState } from "../lib/trackSort";
import CompletenessSummary, { useCompletenessMetrics } from '../components/CompletenessSummary';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import { viewHref } from "../lib/libraryViews";
import { toast } from "sonner";
import { announceExport } from "../lib/exportDone";
import { exportForRekordbox } from "../lib/rekordboxExport";
import { useReveal } from "../lib/useReveal";
import { useListMotion } from "../lib/useListMotion";
import { useCapabilities } from "../lib/capabilities";
import { api } from "../lib/api";
import { apiMessage, notifyFacetsChanged, useFacets } from "../lib/facets";
import type { ArtistStats, DJSet, SavedSearch, Track } from "../lib/types";
import { parseQueryChips, type ChipTone } from "../lib/queryChips";
import { cn } from "../lib/cn";
import { ALL_CAMELOT, formatKey, keyColor, type KeyFormat, shownKey } from "../lib/camelot";
import { effectiveBpm } from "../lib/tempo";
import { bpmColor } from "../lib/bpmColor";
import { collectDeckTracks, relativeTime } from "../lib/deckHistory";
import { dealColumns } from "../lib/masonry";
import { ANALYSIS_FINISHED, BPM_UPDATED, applyBpmFields, type BpmUpdatedDetail } from "../lib/bpmUpdates";
import { TRACKS_REMOVED } from "../lib/libraryRemoval";
import { libraryPlaceholder } from "../lib/profileCopy";
import {
  ATTENTION_QUERIES,
  RECENT_PLAYS_QUERY,
  continueColumnCount,
  latestSet,
  libraryHref,
  recentPlays,
  resolveMainCrate,
  toggleMainCrate,
} from "../lib/dashboardStart";
import { GlassPanel } from "../components/ui/GlassPanel";
import { GlassCard } from "../components/ui/GlassCard";
import { MetricCard } from "../components/ui/MetricCard";
import { AnimatedNumber } from "../components/ui/AnimatedNumber";
import { BentoSpotlight } from "../components/ui/BentoSpotlight";
import { Shiny } from "../components/ui/Shiny";
import { ElectricFrame } from "../components/ui/ElectricFrame";
import { SmartChip } from "../components/ui/SmartChip";
import { SectionHeader } from "../components/ui/SectionHeader";
import { EmptyState } from "../components/ui/EmptyState";
import { EmptyLibraryGate } from "../components/EmptyLibrary";
import { HoldButton } from "../components/ui/HoldButton";
import { CRATE_DELETE_HINT } from "../components/library/LibraryCrates";
import { Separator } from "../components/ui/separator";
import { IntelRow } from "../components/ui/IntelRow";
import { Artwork } from "../components/ui/Artwork";
import { KeyLabel } from "../components/ui/KeyBadge";
import { Gauge, Bars } from "../components/ui/Gauge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "../components/ui/PageHeader";
import { usePlayer, type DeckId } from "../lib/player";
import { usePref } from "../lib/prefs";
import { quickLists, therapyStats } from "../lib/dashboardTherapy";
import { progressLine } from "../lib/queuePaging";
import { TASK_RESULT_TOAST } from "../lib/labels";
import { BANDS, bandBarQuery, bandBars, bandQuery } from "../lib/tasteProfile";
import {
  Flame,
  Music2,
  CheckCircle2,
  Trophy,
  Clock,
  Tags,
  Radio,
  Archive,
  Disc3,
  UserRound,
  Boxes,
  Pin,
  Trash2,
  Plus,
  Download,
  Play,
  HardDrive,
  Activity,
  Search,
  Star,
  TriangleAlert,
  LayoutDashboard,
} from "../lib/icons";


type IconType = ComponentType<{ className?: string }>;

interface Queue {
  label: string;
  query: string;
  to: string;
  hint: string;
  icon: IconType;
  tone: ChipTone;
}

interface ArtistCard {
  key: Exclude<keyof ArtistStats, "research_model">;
  label: string;
  to: string;
  hint: string;
  icon: IconType;
  tone: ChipTone;
}

// Top-of-page vital signs — DJ brain at glance.
const STATS: { key: string; label: string; query: string; hint: string; icon: IconType; tone: ChipTone }[] = [
  { key: "tracks",   label: "Tracks",        query: "",                              hint: "στη συλλογή",        icon: Music2,       tone: "cyan"       },
  { key: "approved", label: "Εγκεκριμένα",   query: "status:approved",               hint: "έτοιμα για set",        icon: CheckCircle2, tone: "chartreuse" },
  { key: "weapons",  label: "Bangers",           query: "weapons",                       hint: "δοκιμασμένα",           icon: Trophy,       tone: "amber"      },
  { key: "forgotten",label: "Ξεχασμένα",      query: "status:approved not_recent:90", hint: "90η χωρίς play",        icon: Clock,        tone: "violet"     },
  { key: "untagged", label: "Χωρίς χαρακτηρισμό", query: "untagged",                  hint: "θέλουν χαρακτηρισμό",    icon: Tags,         tone: "blue"       },
  { key: "recent",   label: "Πρόσφατα",       query: "added:30",                      hint: "προστέθηκαν σε 30η",      icon: Radio,        tone: "magenta"    },
];

// Built-in review queues (the dashboard cards from v1.1 spec). Flagship renders first.
const QUEUES: Queue[] = [
  {
    label: "Bangers",
    query: "weapons",
    to: "/library?q=weapons",
    hint: "δοκιμασμένα",
    icon: Trophy,
    tone: "chartreuse",
  },
  {
    label: "Ξεχασμένα εγκεκριμένα",
    query: "status:approved not_recent:90",
    to: "/library?q=" + encodeURIComponent("status:approved not_recent:90"),
    hint: "εγκεκριμένα, 90 ημέρες χωρίς play",
    icon: Archive,
    tone: "violet",
  },
  {
    label: "Εγκεκριμένα που δεν παίχτηκαν",
    query: "status:approved never_played",
    to: "/library?q=" + encodeURIComponent("status:approved never_played"),
    hint: "εγκεκριμένα αλλά ποτέ live",
    icon: Disc3,
    tone: "magenta",
  },
  {
    label: "Νέα χωρίς χαρακτηρισμό",
    query: "untagged",
    to: "/tag",
    hint: "θέλουν χαρακτηρισμό",
    icon: Tags,
    tone: "cyan",
  },
];

const ARTIST_CARDS: ArtistCard[] = [
  {
    key: "unenriched_artists",
    label: "Χωρίς έρευνα είδους",
    to: "/artists?view=unenriched",
    hint: "καλλιτέχνες χωρίς προφίλ",
    icon: UserRound,
    tone: "violet",
  },
  {
    key: "needs_review_artists",
    label: "Θέλουν έλεγχο",
    to: "/artists?view=needs_review",
    hint: "προφίλ χαμηλής βεβαιότητας",
    icon: Tags,
    tone: "amber",
  },
];

// Energy level colours — low (1) → warm (10).
const ENERGY_TONES: ChipTone[] = [
  "blue", "blue", "cyan", "cyan", "chartreuse",
  "chartreuse", "amber", "amber", "magenta", "rose",
];
/** The DJ profile's five energy bands, «ηρεμία» → «αιχμή». */
const ENERGY_BAND_TONES: ChipTone[] = ["blue", "cyan", "chartreuse", "amber", "rose"];

/** A crate card's icon button: the Library crate cards' recipe (32 px, soft fill on hover, cyan focus ring). */
const CRATE_BUTTON = "grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg transition-[background-color,color,opacity,scale] duration-150 motion-safe:active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60";
const CRATE_BUTTON_IDLE = "text-cm-faint hover:bg-cm-contrast/8 hover:text-cm-text";
/** Pinned, or the main crate: the amber tint. */
const CRATE_BUTTON_ON = "bg-cm-amber/12 text-cm-amber hover:bg-cm-amber/20 hover:text-cm-amber";

/**
 * The hero's electric frame: drawn only while the pointer or the keyboard focus is on the card, at the decks' 30
 * frames a second. At rest it is faded out and its loop is stopped. The state lives here, so a hover never renders
 * the page again.
 */
function HeroFrame({ children }: { children: ReactNode }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <div
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      // Keyboard focus only: a button clicked with the mouse must not keep the frame on after the pointer leaves.
      onFocus={(e) => setFocused(e.target.matches(":focus-visible"))}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}
    >
      <ElectricFrame maxFps={30} active={hovered || focused}>{children}</ElectricFrame>
    </div>
  );
}

// The newest first and at most RECENT_LIST_CAP: a library scanned this month would otherwise send every track it holds.
const RECENT_QUERY = "added:30 sort:-added";

export default function Dashboard() {
  const capabilities = useCapabilities();
  const completeness = useCompletenessMetrics(capabilities.identity);
  const nav = useNavigate();
  const { play, load: loadDeck } = usePlayer();
  const [profile] = usePref("libraryProfile");
  const therapy = profile === "therapy";
  const [mainCrateId, setMainCrateId] = usePref("mainCrateId");
  const [keyFormat] = usePref("keyFormat");
  const { facets } = useFacets();
  const [searchText, setSearchText] = useState("");

  const [stats,        setStats]        = useState<Record<string, number>>({});
  const [counts,       setCounts]       = useState<Record<string, number>>({});
  const [dupes,        setDupes]        = useState<number | null>(null);
  const [attention,    setAttention]    = useState<Record<string, number | null>>({});
  const [missingCount, setMissingCount] = useState<number | null>(null);
  const [missingError, setMissingError] = useState(false);
  useEffect(() => {
    let active = true;
    api.trackCount("missing")
      .then(({ count }) => { if (active) setMissingCount(count); })
      .catch(() => { if (active) setMissingError(true); });
    return () => { active = false; };
  }, []);
  const [crates,       setCrates]       = useState<SavedSearch[]>([]);
  const [cratesLoaded, setCratesLoaded] = useState(false);
  const [energyCounts, setEnergyCounts] = useState<number[]>([]);
  const [recentTracks, setRecentTracks] = useState<Track[]>([]);
  const [recentLoading, setRecentLoading] = useState(true);
  const [recentError, setRecentError] = useState("");
  const [recentSort, setRecentSort] = useState<SortState>({key: "added", dir: "desc"});
  useEffect(() => {
    let active = true;
    api.listTracks(RECENT_QUERY, RECENT_LIST_CAP).then(rows => { if (active) setRecentTracks(rows); })
      .catch(() => { if (active) setRecentError("Δεν ήταν δυνατή η φόρτωση των πρόσφατων κομματιών."); })
      .finally(() => { if (active) setRecentLoading(false); });
    return () => { active = false; };
  }, []);
  const { trackRows: recentMenu, dialogs: trackMenuDialogs } = useTrackMenu({
    play,
    onChanged: () => { api.listTracks(RECENT_QUERY, RECENT_LIST_CAP).then(setRecentTracks).catch(() => {}); },
  });
  // «Συνέχεια»: the last played tracks and the newest set (undefined while loading).
  const [plays, setPlays] = useState<Track[] | null>(null);
  const [playsError, setPlaysError] = useState(false);
  // A finished analysis refetches both «Συνέχεια» track lists quietly.
  const [analysisTick, setAnalysisTick] = useState(0);
  useEffect(() => {
    let active = true;
    api.listTracks(RECENT_PLAYS_QUERY, 0).then(rows => { if (active) { setPlays(recentPlays(rows)); setPlaysError(false); } })
      .catch(() => { if (active) setPlaysError(true); });
    return () => { active = false; };
  }, [analysisTick]);
  // The tracks last loaded into a deck on this device, fetched fresh; deleted (404) ones are skipped.
  const [deckLoads] = usePref("recentDeckLoads");
  const deckLoadIds = deckLoads.slice(0, 8).map((e) => e.id).join(",");
  const [deckTracks, setDeckTracks] = useState<Map<number, Track> | null>(null);
  const [deckTracksError, setDeckTracksError] = useState(false);
  useEffect(() => {
    let active = true;
    const ids = deckLoadIds ? deckLoadIds.split(",").map(Number) : [];
    void Promise.allSettled(ids.map((id) => api.getTrack(id))).then((results) => {
      if (!active) return;
      const { found, failed } = collectDeckTracks(results);
      setDeckTracks(found);
      setDeckTracksError(failed);
    });
    return () => { active = false; };
  }, [deckLoadIds, analysisTick]);
  // A deck «×½ / ×2» patches the shown rows, so «→ Deck» loads the fixed BPM.
  useEffect(() => {
    function onBpmUpdated(e: Event) {
      const detail = (e as CustomEvent<BpmUpdatedDetail>).detail;
      if (!detail) return;
      const patch = (t: Track) => (t.id === detail.trackId ? applyBpmFields(t, detail.fields) : t);
      setDeckTracks((m) => m && new Map([...m].map(([id, t]) => [id, patch(t)])));
      setPlays((rows) => rows && rows.map(patch));
    }
    const onAnalysisFinished = () => setAnalysisTick((n) => n + 1);
    window.addEventListener(BPM_UPDATED, onBpmUpdated);
    window.addEventListener(ANALYSIS_FINISHED, onAnalysisFinished);
    return () => {
      window.removeEventListener(BPM_UPDATED, onBpmUpdated);
      window.removeEventListener(ANALYSIS_FINISHED, onAnalysisFinished);
    };
  }, []);
  const recentLoads = deckTracks === null ? null : deckLoads.slice(0, 8).flatMap((e) => {
    const track = deckTracks.get(e.id);
    return track ? [{ ...e, track }] : [];
  });
  // «Συνέχεια» masonry: two columns only when the section itself is wide enough for readable titles.
  const [continueWidth, setContinueWidth] = useState(0);
  const continueRef = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setContinueWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const continueColumns = continueColumnCount(continueWidth);
  const [lastSet, setLastSet] = useState<DJSet | null | undefined>(undefined);
  const [setsError, setSetsError] = useState(false);
  useEffect(() => {
    let active = true;
    api.listSets().then(rows => { if (active) setLastSet(latestSet(rows)); })
      .catch(() => { if (active) setSetsError(true); });
    return () => { active = false; };
  }, []);
  const [keyed,        setKeyed]        = useState(0);
  const [artistStats,  setArtistStats]  = useState<ArtistStats | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const crateGrid = useListMotion<HTMLDivElement>();

  // The hero's crates load on their own, so it never waits on (or dies with) the count fan-out.
  const [cratesError, setCratesError] = useState(false);
  const loadCrates = useCallback(async () => {
    try {
      setCrates(await api.listSearches());
      setCratesLoaded(true);
      setCratesError(false);
    } catch {
      setCratesError(true);
    }
  }, []);

  const load = useCallback(async () => {
    void loadCrates();
    void Promise.all(
      ATTENTION_QUERIES.map(async (q) => [q.key, await api.trackCount(q.query).then((r) => r.count).catch(() => null)] as const),
    ).then((entries) => setAttention(Object.fromEntries(entries)));

    // Existing fan-outs. Therapy drops the weapons count and the review queues.
    const statDefs = therapy ? therapyStats(STATS) : STATS;
    const statEntries = await Promise.all(
      statDefs.map(async (s) => [s.key, (await api.trackCount(s.query)).count] as const),
    );
    setStats(Object.fromEntries(statEntries));

    const entries = await Promise.all(
      (therapy ? [] : QUEUES).map(async (q) => [q.label, (await api.trackCount(q.query)).count] as const),
    );
    setCounts(Object.fromEntries(entries));

    setDupes((await api.listDuplicates()).length);
    setArtistStats(await api.artistStats().catch(() => null));

    // Intelligence panel — energy histogram, key coverage. The DJ profile counts its five bands (the first from 0, so a
    // stored 0 is counted); therapy counts energy:1..10.
    const energyQueries = therapy
      ? Array.from({ length: 10 }, (_, i) => `energy:${i + 1}`)
      : BANDS.energy.map((_, i) => bandQuery("energy", i + 1));
    const energyData = await Promise.all(
      energyQueries.map((q) => api.trackCount(q).then((r) => r.count).catch(() => 0)),
    );
    setEnergyCounts(energyData);

    const keyCounts = await Promise.all(
        ALL_CAMELOT.map((code) => api.trackCount(`key:${code}`).then((r) => r.count).catch(() => 0)),
      );
    setKeyed(keyCounts.reduce((a, b) => a + b, 0));
  }, [therapy, loadCrates]);

  useEffect(() => {
    load();
  }, [load]);
  // Again when a scan or an analysis ends, but only while the library read empty: the counts of a first scan arrive
  // without leaving the page, and a library with tracks never pays the whole fan-out for it.
  const readEmpty = useRef(false);
  readEmpty.current = stats["tracks"] === 0;
  useEffect(() => {
    if (analysisTick > 0 && readEmpty.current) load();
  }, [analysisTick, load]);
  // Tracks removed from the library while this page is open (Settings is a window over it): every count is read again.
  useEffect(() => {
    const reload = () => { void load(); };
    window.addEventListener(TRACKS_REMOVED, reload);
    return () => window.removeEventListener(TRACKS_REMOVED, reload);
  }, [load]);

  useReveal(containerRef);

  // Derived ratios for Intelligence panel.
  const total        = stats["tracks"]   ?? 0;
  const untaggedCt   = stats["untagged"] ?? 0;
  const tagCoverage  = total > 0 ? (total - untaggedCt) / total                : 0;
  const keyCoverage  = total > 0 ? keyed / total                               : 0;
  const approvedRatio = total > 0 ? (stats["approved"] ?? 0) / total           : 0;
  const weaponsRatio  = total > 0 ? (stats["weapons"]  ?? 0) / total           : 0;

  // 6-tile stat strip: Tracks / characterised / not characterised / Weapons / Approved / Crates. «…» only while a
  // count is still loading: an empty library reads 0, never a tile that looks as if it never finished.
  const TILES: { key: string; label: string; value: number | string; tone: ChipTone; icon: IconType }[] = [
    { key: "tracks",   label: "Tracks",    value: stats["tracks"]  ?? "…",                     tone: "cyan",        icon: Music2       },
    { key: "tagged",   label: "Χαρακτηρισμένα", value: stats["tracks"] !== undefined ? total - untaggedCt : "…", tone: "chartreuse",  icon: CheckCircle2 },
    { key: "untagged", label: "Χωρίς χαρακτηρισμό", value: stats["untagged"] ?? "…",                    tone: "blue",        icon: Tags         },
    { key: "weapons",  label: "Bangers",      value: stats["weapons"]  ?? "…",                    tone: "amber",       icon: Trophy       },
    { key: "approved", label: "Εγκεκριμένα",value: stats["approved"] ?? "…",                   tone: "chartreuse",  icon: CheckCircle2 },
    { key: "crates",   label: "Crates",    value: cratesLoaded ? crates.length : "…",           tone: "violet",      icon: Boxes        },
  ];
  const tiles = therapy ? therapyStats(TILES) : TILES;

  // Hero: the main crate, or «Bangers» when none is set (or it was deleted).
  const hero = resolveMainCrate(crates, mainCrateId, counts["Bangers"] ?? stats["weapons"] ?? null);
  const heroChips = parseQueryChips(hero.query, facets);

  // Handlers.
  const importInputRef = useRef<HTMLInputElement>(null);
  const handleImportClick = () => { if (capabilities.backup_import) importInputRef.current?.click(); };
  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !capabilities.backup_import) return;
    try {
      const payload = JSON.parse(await file.text());
      const res = await api.importBackup(payload);
      notifyFacetsChanged(); // the backup restores vocabularies
      toast.success(
        `Τα metadata εισήχθησαν — BPM/key σε ${res.analysis_tracks ?? 0} κομμάτια, ` +
          `${res.matched_tracks ?? 0} αντιστοιχίστηκαν, ${res.profiles ?? 0} profiles`,
        TASK_RESULT_TOAST,
      );
      load();
    } catch {
      toast.error("Σφάλμα import backup", TASK_RESULT_TOAST);
    }
  };
  const handleExport  = () =>
    api.exportArtifact("csv", { all_tracks: true, overwrite: true }).then((r) => announceExport(r.path))
      .catch((e) => toast.error("Αποτυχία εξαγωγής CSV", { description: apiMessage(e) }));
  const handleNewCrate = () => {
    const d = new Date().toLocaleDateString("el-GR");
    api.createSearch(`Νέο Crate ${d}`, "").then(load).catch(() => toast.error("Σφάλμα δημιουργίας"));
  };
  const handlePlayHero = async () => {
    try {
      const tracks = await api.listTracks(hero.query, 1);
      if (tracks[0]) play(tracks[0]);
      else toast.error("Δεν βρέθηκαν κομμάτια");
    } catch {
      toast.error("Σφάλμα αναπαραγωγής");
    }
  };
  const handleDeleteCrate = (id: number) => {
    api.deleteSearch(id).then(() => {
      if (mainCrateId === id) setMainCrateId(null);
      return load();
    }).catch(() => toast.error("Σφάλμα διαγραφής"));
  };
  const handleMainCrate = (c: SavedSearch, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setMainCrateId(toggleMainCrate(mainCrateId, c.id));
  };
  function loadOnDeck(deck: DeckId, track: Track) {
    if (!loadDeck(deck, track, { play: false, ifIdle: true })) toast(`Το Deck ${deck} παίζει — δεν φορτώθηκε`);
  }
  const handlePinCrate = (c: SavedSearch, e?: React.MouseEvent) => {
    e?.stopPropagation();
    api.updateSearch(c.id, { pinned: !c.pinned }).then(load).catch(() => toast.error("Σφάλμα"));
  };
  // A right-click on a crate card or a pinned chip: the cards' own buttons, as a list.
  const crateMenu = {
    entries: (c: SavedSearch) => crateMenuEntries(c, {
      mainCrateId,
      open: crate => nav(libraryHref(crate.query)),
      automix: crate => openAutomix({ kind: "crate", crate }),
      pin: crate => handlePinCrate(crate),
      toggleMain: crate => handleMainCrate(crate),
      exportRekordbox: crate => void exportForRekordbox({ crate_ids: [crate.id] }),
      remove: focusCrateDelete,
    }),
  };
  const pickCrate = (row: HTMLElement) => crates.find(c => c.id === Number(row.dataset.crateId));

  const pinnedCrates = quickLists(crates);

  return (
    <div className="flex h-full flex-col">
      {trackMenuDialogs}

      <PageHeader
        icon={LayoutDashboard}
        title="Πίνακας"
        actions={
          <>
            {!therapy && (
              <Button
                variant="soft"
                size="sm"
                onClick={() => nav(libraryHref(hero.query))}
                disabled={!cratesLoaded}
                className="hidden border-cm-chartreuse/30 bg-cm-chartreuse/10 text-cm-chartreuse hover:border-cm-chartreuse/45 hover:bg-cm-chartreuse/18 sm:inline-flex"
              >
                <Flame />
                Κύριο Crate
              </Button>
            )}
            {capabilities.backup_import && <>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={handleImportFile}
              />
              <Button variant="outline" size="sm" onClick={handleImportClick} title="Εισαγωγή metadata από JSON">
                <HardDrive />
                <span className="hidden sm:inline">Εισαγωγή metadata</span>
              </Button>
            </>}
            <Button variant="outline" size="sm" onClick={handleExport}>
              <Download />
              <span className="hidden sm:inline">Export</span>
            </Button>
            <Button variant="outline" size="icon-sm" onClick={handleNewCrate} title="Νέο Crate" aria-label="Νέο Crate">
              <Plus />
            </Button>
          </>
        }
      />

      {/* The body scrolls under the header's edge, never behind it: the header is see-through in the Mac app (the owner, 2026-12-04). */}
      <div ref={containerRef} className="scroll-fade-y min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
      <div className="space-y-6 px-6 pt-5 pb-10">

        {/* An empty library: how to add music, before a page of zeros (nothing for a library with tracks). */}
        {stats["tracks"] === 0 && <EmptyLibraryGate>{null}</EmptyLibraryGate>}

        {/* ── Quick search + pinned crates ─────────────────────────────────── */}
        <section data-reveal className="space-y-2.5">
          <form
            role="search"
            onSubmit={(e) => { e.preventDefault(); nav(libraryHref(searchText.trim())); }}
            className="flex h-10 items-center gap-2 rounded-xl border surface-field px-3 transition-[border-color,box-shadow] duration-150 ease-out focus-within:border-cm-cyan/50 focus-within:ring-[3px] focus-within:ring-cm-cyan/15"
          >
            <Search aria-hidden className="h-4 w-4 shrink-0 text-cm-faint" />
            <input
              type="search"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={libraryPlaceholder(profile)}
              aria-label="Αναζήτηση στη συλλογή"
              className="min-w-0 flex-1 bg-transparent text-sm text-cm-text outline-none placeholder:text-cm-faint"
            />
          </form>
          {pinnedCrates.length > 0 && (
            <ActionContextMenu menu={crateMenu} rowSelector="[data-crate-id]" pick={pickCrate}>
            <div className="flex flex-wrap gap-1.5">
              {pinnedCrates.map((c) => (
                <span key={c.id} data-crate-id={c.id} className="inline-flex rounded-full">
                <SmartChip
                  tone={mainCrateId === c.id ? "amber" : "muted"}
                  title={mainCrateId === c.id ? "Κύριο crate" : undefined}
                  onClick={() => nav(libraryHref(c.query))}
                  className="text-2xs"
                >
                  {mainCrateId === c.id && <><span aria-hidden>★ </span><span className="sr-only">Κύριο crate: </span></>}
                  {c.name}
                  <span className="ml-1.5 tabular-nums opacity-70">{c.count.toLocaleString("el-GR")}</span>
                </SmartChip>
                </span>
              ))}
            </div>
            </ActionContextMenu>
          )}
        </section>

        {/* ── Stat strip (6 tiles) ────────────────────────────────────────── */}
        <BentoSpotlight className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3", therapy ? "lg:grid-cols-5" : "lg:grid-cols-6")}>
          {tiles.map((t) => (
            <div key={t.key} data-reveal className="bento-card rounded-2xl">
              <MetricCard
                value={t.value}
                countId={`dashboard:tile:${t.key}`}
                label={t.label}
                icon={t.icon}
                tone={t.tone}
              />
            </div>
          ))}
        </BentoSpotlight>
        {capabilities.identity && <CompletenessSummary metrics={completeness} />}

        {/* ── Main grid: content left + intel right ───────────────────────── */}
        <div className="grid gap-6 lg:grid-cols-[1fr_288px]">

          {/* LEFT ─ Hero · Συνέχεια · Memory Crates · Recent Activity */}
          <div className="min-w-0 space-y-6">

            {/* Therapy: the sorting progress, from the stats already loaded ─── */}
            {therapy && total > 0 && (
              <GlassCard
                role="link"
                tabIndex={0}
                onClick={() => nav("/tag")}
                onKeyDown={(e) => { if (e.key === "Enter") nav("/tag"); }}
                className="flex cursor-pointer items-center justify-between gap-3 p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-contrast/20"
              >
                <span className="text-sm font-semibold tabular-nums text-cm-text">
                  {progressLine(total - untaggedCt, total)}
                </span>
                <span className="text-xs text-cm-cyan">Χαρακτηρισμός tracks →</span>
              </GlassCard>
            )}

            {/* Hero — the main crate ─────────────────────────────────────── */}
            {!therapy && (
            <HeroFrame>
            <GlassPanel strong className="relative overflow-hidden p-0">
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 bg-gradient-to-br from-cm-chartreuse/[0.07] via-transparent to-cm-violet/[0.08]"
              />
              <div className="relative flex gap-4 p-5 sm:p-6">
                <Artwork seed={hero.query || hero.name} className="h-20 w-20 shrink-0 sm:h-24 sm:w-24" />
                <div className="flex min-w-0 flex-1 flex-col justify-between">
                  <div>
                    <Shiny
                      once
                      text="Κύριο crate"
                      className="micro-label"
                      color="var(--color-cm-chartreuse)"
                      shineColor="var(--color-cm-text)"
                    />
                    <h2 className="mt-1 truncate text-xl font-bold leading-tight">
                      {cratesLoaded ? <Shiny once text={hero.name} shineColor="var(--color-cm-cyan)" /> : "…"}
                    </h2>
                    {cratesLoaded && heroChips.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {heroChips.slice(0, 5).map((c, i) => (
                          <SmartChip key={i} tone={c.tone} className="text-2xs">{c.label}</SmartChip>
                        ))}
                        {heroChips.length > 5 && (
                          <SmartChip tone="muted" className="text-2xs">+{heroChips.length - 5}</SmartChip>
                        )}
                      </div>
                    )}
                    {cratesLoaded && hero.fallback && (
                      <p className="mt-1.5 text-2xs text-cm-faint">Όρισε ένα crate ως κύριο με το ☆ που εμφανίζεται όταν περνάς πάνω από ένα crate</p>
                    )}
                    {!cratesLoaded && cratesError && (
                      <p role="alert" className="mt-1.5 text-2xs text-cm-rose">Δεν ήταν δυνατή η φόρτωση των crates.</p>
                    )}
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <span className="text-3xl font-bold leading-none tabular-nums text-cm-chartreuse">
                      {cratesLoaded && hero.count !== null ? <AnimatedNumber value={hero.count} id={`dashboard:crate:${hero.id ?? "hero"}`} /> : "…"}
                    </span>
                    <span className="text-xs text-cm-muted">tracks</span>
                    <div className="ml-auto flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="soft"
                        onClick={handlePlayHero}
                        disabled={!cratesLoaded}
                        className="border-cm-chartreuse/35 bg-cm-chartreuse/12 text-cm-chartreuse hover:border-cm-chartreuse/55 hover:bg-cm-chartreuse/20"
                      >
                        <Play className="fill-current" />
                        Ακρόαση
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => nav(libraryHref(hero.query))}
                        disabled={!cratesLoaded}
                        className="text-cm-muted"
                      >
                        Αρχεία →
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </GlassPanel>
            </HeroFrame>
            )}

            {/* Συνέχεια — deck loads, logged plays and the newest set, as a masonry ── */}
            <section data-reveal ref={continueRef}>
              <SectionHeader>Συνέχεια</SectionHeader>
              <div className="grid items-start gap-3" style={{ gridTemplateColumns: `repeat(${continueColumns}, minmax(0, 1fr))` }}>
                {dealColumns([
                  <GlassCard key="loads" className="min-w-0 py-3">
                    <h3 className="mb-1 px-4 text-ui font-semibold text-cm-text">Φορτώθηκαν πρόσφατα</h3>
                    {deckTracksError ? (
                      <p role="alert" className="px-4 py-2 text-sm text-cm-rose">Δεν ήταν δυνατή η φόρτωση των πρόσφατων φορτώσεων.</p>
                    ) : recentLoads === null ? (
                      <p className="px-4 py-2 text-sm text-cm-faint">…</p>
                    ) : recentLoads.length === 0 ? (
                      <p className="px-4 py-2 text-sm text-cm-muted">Δεν έχει φορτωθεί ακόμη κάποιο κομμάτι σε deck.</p>
                    ) : (
                      <ul className="divide-y divide-cm-contrast/6">
                        {recentLoads.map((e) => (
                          <ContinueRow
                            key={e.id}
                            track={e.track}
                            keyFormat={keyFormat}
                            meta={`Deck ${e.deck} · ${relativeTime(e.at, Date.now())}`}
                            onDeck={loadOnDeck}
                          />
                        ))}
                      </ul>
                    )}
                  </GlassCard>,
                  <GlassCard key="plays" className="min-w-0 py-3">
                    <h3 className="mb-1 px-4 text-ui font-semibold text-cm-text">Σημειωμένα ως παιγμένα · 30 ημέρες</h3>
                    {playsError ? (
                      <p role="alert" className="px-4 py-2 text-sm text-cm-rose">Δεν ήταν δυνατή η φόρτωση των πρόσφατων αναπαραγωγών.</p>
                    ) : plays === null ? (
                      <p className="px-4 py-2 text-sm text-cm-faint">…</p>
                    ) : plays.length === 0 ? (
                      <p className="px-4 py-2 text-sm text-cm-muted">Κανένα καταγεγραμμένο play τις τελευταίες 30 ημέρες.</p>
                    ) : (
                      <ul className="divide-y divide-cm-contrast/6">
                        {plays.map((t) => (
                          <ContinueRow key={t.id} track={t} keyFormat={keyFormat} onDeck={loadOnDeck} />
                        ))}
                      </ul>
                    )}
                  </GlassCard>,
                  <GlassCard key="set" className="min-w-0 py-3">
                    <h3 className="mb-1 px-4 text-ui font-semibold text-cm-text">Τελευταίο set</h3>
                    <div className="flex flex-col gap-2 px-4 py-2">
                    {setsError ? (
                      <p role="alert" className="text-sm text-cm-rose">Δεν ήταν δυνατή η φόρτωση των sets.</p>
                    ) : lastSet === undefined ? (
                      <p className="text-sm text-cm-faint">…</p>
                    ) : lastSet === null ? (
                      <p className="text-sm text-cm-muted">Δεν υπάρχει set ακόμη.</p>
                    ) : (
                      <>
                        <div className="line-clamp-2 text-sm font-semibold text-cm-text">{lastSet.title}</div>
                        {lastSet.date && <div className="text-xs text-cm-muted">{lastSet.date}</div>}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => nav(`/sets?id=${lastSet.id}`)}
                          className="mt-1 self-start"
                        >
                          Άνοιγμα στο Χτίσιμο set
                        </Button>
                      </>
                    )}
                    </div>
                  </GlassCard>,
                ], continueColumns).map((column, index) => (
                  <div key={index} className="flex min-w-0 flex-col gap-3">{column}</div>
                ))}
              </div>
            </section>

            {therapy ? (
            <section className="@container">
              <SectionHeader
                right={
                  <span className="tabular-nums text-xs text-cm-faint">
                    {quickLists(crates).length === 1 ? "1 λίστα" : `${quickLists(crates).length} λίστες`}
                  </span>
                }
              >
                Γρήγορες λίστες
              </SectionHeader>
              {quickLists(crates).length === 0 ? (
                <EmptyState
                  title="Καρφίτσωσε ένα crate για να εμφανιστεί εδώ."
                  action={
                    <Button size="sm" variant="outline" onClick={() => nav("/library?tab=crates")}>
                      Στα crates →
                    </Button>
                  }
                />
              ) : (
                <ActionContextMenu menu={crateMenu} rowSelector="[data-crate-id]" pick={pickCrate}>
                <div
                  ref={crateGrid}
                  className="grid grid-cols-1 gap-3 @[30rem]:grid-cols-2 @[48rem]:grid-cols-3"
                >
                  {quickLists(crates).map((c) => (
                    <GlassCard
                      key={c.id}
                      data-crate-id={c.id}
                      interactive
                      spotlight
                      role="link"
                      tabIndex={0}
                      aria-label={`${c.name} — ${c.count.toLocaleString("el-GR")} κομμάτια`}
                      onClick={() => nav("/library?q=" + encodeURIComponent(c.query))}
                      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) nav("/library?q=" + encodeURIComponent(c.query)); }}
                      className="group flex cursor-pointer flex-col gap-2 p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-contrast/20"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="line-clamp-2 flex-1 text-sm font-semibold leading-snug text-cm-text">
                          {c.name}
                        </span>
                        <button
                          onClick={(e) => handlePinCrate(c, e)}
                          title="Ξεκαρφίτσωσε"
                          aria-label={`Ξεκαρφίτσωσε: ${c.name}`}
                          className={cn(CRATE_BUTTON, CRATE_BUTTON_ON)}
                        >
                          <Pin className="size-4" />
                        </button>
                      </div>
                      <div className="text-2xl font-bold tabular-nums text-cm-text">
                        <AnimatedNumber value={c.count} id={`dashboard:crate:${c.id}`} />
                      </div>
                    </GlassCard>
                  ))}
                </div>
                </ActionContextMenu>
              )}
            </section>
            ) : (
            /* Memory Crates ──────────────────────────────────────────────── */
            <section className="@container">
              <SectionHeader
                right={
                  <span className="tabular-nums text-xs text-cm-faint">
                    {crates.length} crates
                  </span>
                }
              >
                Crates
              </SectionHeader>
              {crates.length === 0 ? (
                <EmptyState title="Δεν υπάρχουν αποθηκευμένα crates" />
              ) : (
                <ActionContextMenu menu={crateMenu} rowSelector="[data-crate-id]" pick={pickCrate}>
                <div
                  ref={crateGrid}
                  className="grid grid-cols-1 gap-3 @[30rem]:grid-cols-2 @[48rem]:grid-cols-3"
                >
                  {crates.map((c) => (
                    <GlassCard
                      key={c.id}
                      data-crate-id={c.id}
                      interactive
                      spotlight
                      role="link"
                      tabIndex={0}
                      aria-label={`${c.name} — ${c.count.toLocaleString("el-GR")} κομμάτια`}
                      onClick={() => nav("/library?q=" + encodeURIComponent(c.query))}
                      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) nav("/library?q=" + encodeURIComponent(c.query)); }}
                      className="group flex cursor-pointer flex-col gap-2 p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-contrast/20"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="line-clamp-2 flex-1 text-sm font-semibold leading-snug text-cm-text">
                          {c.name}
                        </span>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            onClick={(e) => handleMainCrate(c, e)}
                            title={mainCrateId === c.id ? "Κύριο crate — πάτα για αφαίρεση" : "Ορισμός ως κύριο crate"}
                            aria-label={mainCrateId === c.id ? "Κύριο crate" : "Ορισμός ως κύριο crate"}
                            aria-pressed={mainCrateId === c.id}
                            className={cn(
                              CRATE_BUTTON,
                              mainCrateId === c.id
                                ? CRATE_BUTTON_ON
                                : cn(CRATE_BUTTON_IDLE, "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"),
                            )}
                          >
                            <Star className={cn("size-4", mainCrateId === c.id && "fill-current")} />
                          </button>
                        <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                          <button
                            onClick={(e) => handlePinCrate(c, e)}
                            title={c.pinned ? "Ξεκαρφίτσωσε" : "Καρφίτσωσε"}
                            aria-label={`${c.pinned ? "Ξεκαρφίτσωσε" : "Καρφίτσωσε"}: ${c.name}`}
                            aria-pressed={c.pinned}
                            className={cn(CRATE_BUTTON, c.pinned ? CRATE_BUTTON_ON : CRATE_BUTTON_IDLE)}
                          >
                            <Pin className="size-4" />
                          </button>
                          {/* Held for a second, as on the Library's crate cards: a crate's delete has no undo. Its click
                              must not reach the card, which opens the crate. */}
                          <span className="contents" onClick={(e) => e.stopPropagation()}>
                            <HoldButton
                              size="icon-sm"
                              onConfirm={() => handleDeleteCrate(c.id)}
                              hint={CRATE_DELETE_HINT}
                              armedText="Πάτησε ξανά για διαγραφή του crate"
                              aria-label={crateDeleteLabel(c.name)}
                              className="rounded-lg text-cm-faint hover:bg-cm-rose/12 hover:text-cm-rose focus-visible:ring-2 focus-visible:ring-cm-rose/60"
                            >
                              <Trash2 className="size-4" />
                            </HoldButton>
                          </span>
                        </div>
                        </div>
                      </div>
                      <div className="text-2xl font-bold tabular-nums text-cm-text">
                        <AnimatedNumber value={c.count} id={`dashboard:crate:${c.id}`} />
                      </div>
                      {c.query && (
                        <div className="flex min-w-0 flex-wrap gap-1">
                          {parseQueryChips(c.query, facets).slice(0, 3).map((chip, i) => (
                            <SmartChip key={i} tone={chip.tone} className="max-w-full text-2xs">
                              <span className="truncate">{chip.label}</span>
                            </SmartChip>
                          ))}
                        </div>
                      )}
                    </GlassCard>
                  ))}
                </div>
                </ActionContextMenu>
              )}
            </section>
            )}

            <section data-reveal>
              <SectionHeader>Καλλιτέχνες</SectionHeader>
              <div className="grid gap-3 sm:grid-cols-2">
                {ARTIST_CARDS.map((card) => (
                  <GlassCard
                    key={card.key}
                    interactive
                    role="link"
                    tabIndex={0}
                    onClick={() => nav(card.to)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); nav(card.to); } }}
                    className="p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-contrast/20"
                  >
                    <div className="flex items-center gap-2">
                      <card.icon className="h-4 w-4 text-cm-cyan" />
                      <div className="text-sm font-medium text-cm-text">{card.label}</div>
                    </div>
                    <div className="mt-2 text-2xl font-bold tabular-nums text-cm-text">
                      {artistStats ? <AnimatedNumber value={artistStats[card.key] ?? 0} id={`dashboard:artists:${card.key}`} /> : "…"}
                    </div>
                    <div className="mt-1 text-xs text-cm-faint">{card.hint}</div>
                  </GlassCard>
                ))}
              </div>
            </section>

            {/* Recent Activity ────────────────────────────────────────────── */}
            <section>
              <SectionHeader
                right={<button type="button" onClick={() => nav("/library?q=added%3A30")} className="cursor-pointer text-xs text-cm-cyan hover:underline focus-visible:underline focus-visible:outline-none">30 ημέρες · Άνοιγμα στη συλλογή →</button>}
              >
                Πρόσφατα
              </SectionHeader>
              <p className="mb-3 text-xs text-cm-muted">{recentTracks.length >= RECENT_LIST_CAP
                ? `Τα ${RECENT_LIST_CAP} πιο πρόσφατα από όσα προστέθηκαν στη συλλογή τις τελευταίες 30 ημέρες.`
                : "Προστέθηκαν στη συλλογή τις τελευταίες 30 ημέρες."}</p>
              {recentError ? <p role="alert" className="text-sm text-cm-rose">{recentError}</p> : !recentLoading && recentTracks.length === 0 ? (
                <EmptyState title="Δεν προστέθηκαν κομμάτια τις τελευταίες 30 ημέρες" />
              ) : (
                <div style={{height: recentLoading ? 420 : Math.min(1200, 40 + recentTracks.length * 46), maxHeight: 1200}} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-cm-border">
                  <TrackTable tracks={sortTracks(recentTracks, recentSort)} loading={recentLoading}
                    onSelect={() => nav("/library?q=added%3A30")} onPlay={play} rowMenu={recentMenu}
                    sortKey={recentSort.key} sortDir={recentSort.dir}
                    onSort={key => setRecentSort(current => ({key, dir: current.key === key && current.dir === "asc" ? "desc" : "asc"}))} />
                </div>
              )}
            </section>
          </div>

          {/* RIGHT ─ Intelligence Status · Θέλουν προσοχή ─────────────────── */}
          <div className="space-y-4">

            {/* Intelligence Status panel */}
            <GlassPanel className="p-4">
              <SectionHeader
                right={<Activity className="h-3.5 w-3.5 text-cm-faint" />}
              >
                Κατάσταση Νοημοσύνης
              </SectionHeader>

              {/* Coverage gauges (circular) */}
              <div className="mt-3 flex justify-around">
                <Gauge
                  value={tagCoverage}
                  size={80}
                  tone="chartreuse"
                  sub="Χαρακτ."
                />
                <Gauge
                  value={keyCoverage}
                  size={80}
                  tone="cyan"
                  sub="Key"
                />
                <Gauge
                  value={approvedRatio}
                  size={80}
                  tone="violet"
                  sub="Εγκεκρ."
                />
              </div>

              {/* Bangers share: the one ratio the gauges above do not already show */}
              {!therapy && (
                <IntelRow
                  label="Bangers / σύνολο"
                  value={total > 0 ? `${Math.round(weaponsRatio  * 100)}%` : "–"}
                  tone="amber"
                  pct={weaponsRatio}
                  className="mt-2"
                />
              )}

              {/* Energy Balance histogram */}
              {energyCounts.length > 0 && (
                <>
                  <Separator className="my-3 opacity-[0.08]" />
                  <p className="mb-2 micro-label text-cm-faint">
                    {therapy ? "Διέγερση" : "Ισορροπία ενέργειας"}
                  </p>
                  {therapy ? (
                    <Bars
                      data={energyCounts.map((c, i) => ({
                        label: String(i + 1),
                        value: c,
                        tone: ENERGY_TONES[i],
                      }))}
                      height={68}
                      onSelect={(lbl) => nav(`/library?q=energy:${lbl}`)}
                      className="w-full"
                    />
                  ) : (
                    <Bars
                      data={bandBars("energy", energyCounts).map((bar, i) => ({ label: bar.label, value: bar.value, tone: ENERGY_BAND_TONES[i] }))}
                      height={68}
                      onSelect={(lbl) => {
                        const q = bandBarQuery("energy", lbl);
                        if (q) nav(`/library?q=${encodeURIComponent(q)}`);
                      }}
                      className="w-full"
                    />
                  )}
                </>
              )}
            </GlassPanel>

            {/* Θέλουν προσοχή — one-click counts that open the Library ─────── */}
            <GlassPanel className="p-4">
              <SectionHeader right={<TriangleAlert className="h-3.5 w-3.5 text-cm-faint" />}>
                Θέλουν προσοχή
              </SectionHeader>
              <div className="mt-1 divide-y divide-cm-contrast/6">
                {ATTENTION_QUERIES.map((q) => (
                  <AttentionRow
                    key={q.key}
                    label={q.label}
                    count={attention[q.key] === null ? "—" : attention[q.key]}
                    title={attention[q.key] === null ? "Δεν ήταν δυνατή η φόρτωση του αριθμού" : undefined}
                    onClick={() => nav(libraryHref(q.query))}
                  />
                ))}
                <AttentionRow
                  label="Tracks με αρχείο που λείπει"
                  count={missingError ? "—" : missingCount}
                  title={missingError ? "Δεν ήταν δυνατή η φόρτωση του αριθμού" : "Σύμφωνα με τον τελευταίο έλεγχο αρχείων"}
                  tone="text-cm-rose"
                  onClick={() => nav("/library?q=missing")}
                />
                <AttentionRow label="Ύποπτα διπλότυπα" count={dupes} onClick={() => nav(viewHref("duplicates"))} />
              </div>
            </GlassPanel>

            {capabilities.identity && <>
            <GlassCard interactive spotlight>
            <MetricCard
              loading={completeness === null}
              value={completeness?.active_collections ?? "…"}
              className="w-full !border-0 !bg-transparent !bg-none !shadow-none !backdrop-filter-none hover:!translate-y-0"
              label={<span className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"><span>Καθημερινές λίστες</span><span aria-hidden="true">→</span></span>}
              tone="cyan"
              onClick={() => nav("/collections")}
            />
            </GlassCard>
            <GlassCard interactive spotlight>
            <MetricCard
              loading={completeness === null}
              value={completeness?.source_observations ?? "…"}
              className="w-full !border-0 !bg-transparent !bg-none !shadow-none !backdrop-filter-none hover:!translate-y-0"
              label={<span className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"><span>Αρχικές παρατηρήσεις στο ιστορικό</span><span aria-hidden="true">→</span></span>}
              tone="violet"
              onClick={() => nav("/collections?all_sources=true")}
            />
            </GlassCard>
            </>}

          </div>
        </div>
      </div>
      </div>
    </div>
  );
}

/** One «Συνέχεια» row: title, artist (and deck/time), coloured tempo and key, and the deck buttons. */
function ContinueRow({ track: t, keyFormat, meta, onDeck }: {
  track: Track;
  keyFormat: KeyFormat;
  meta?: string;
  onDeck: (deck: DeckId, track: Track) => void;
}) {
  const bpm = effectiveBpm(t);
  return (
    <li className="flex items-center gap-3 px-4 py-2">
      <div className="min-w-0 flex-1 overflow-hidden">
        <div className="truncate text-sm text-cm-text">{t.title || t.file_name}</div>
        <div className="flex min-w-0 gap-1 text-xs text-cm-muted">
          <span className="min-w-0 truncate">{t.artist || "—"}</span>
          {meta && <span className="max-w-[60%] shrink-0 truncate text-cm-faint">· {meta}</span>}
        </div>
      </div>
      <span className="w-14 shrink-0 text-right font-mono text-xs tabular-nums text-cm-muted" style={{ color: bpmColor(bpm) }}>
        {bpm != null ? `${bpm.toFixed(0)} BPM` : "—"}
      </span>
      <span className="w-10 shrink-0 font-mono text-xs text-cm-muted" style={{ color: keyColor(shownKey(t)) }}>
        <KeyLabel track={t} format={keyFormat} />
      </span>
      <div className="flex shrink-0 gap-1">
        <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs motion-safe:active:scale-[0.98] transition-transform duration-100 ease-out" onClick={() => onDeck("A", t)}>→ Deck A</Button>
        <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs motion-safe:active:scale-[0.98] transition-transform duration-100 ease-out" onClick={() => onDeck("B", t)}>→ Deck B</Button>
      </div>
    </li>
  );
}

/** One «Θέλουν προσοχή» row: a label and its count, opening where the count came from. */
function AttentionRow({ label, count, title, tone = "text-cm-amber", onClick }: {
  label: string;
  count: number | string | null | undefined;
  title?: string;
  tone?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="flex w-full cursor-pointer items-center justify-between gap-3 py-2 text-left text-xs text-cm-muted transition hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60"
    >
      <span className="min-w-0">{label}</span>
      <span className={cn("shrink-0 font-semibold tabular-nums", typeof count === "number" && count > 0 ? tone : "text-cm-faint")}>
        {typeof count === "number" ? count.toLocaleString("el-GR") : count ?? "…"}
      </span>
    </button>
  );
}
