import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { defaultFilter } from "cmdk";
import { toast } from "sonner";
import { api } from "../lib/api";
import { deckIsPlaying, usePlayer, useTwoDeck, type DeckId } from "../lib/player";
import type { Track } from "../lib/types";
import { filterRoutes, useCapabilities } from "../lib/capabilities";
import { energyMapTitle } from "../lib/energyMapAxes";
import { getPref, usePref } from "../lib/prefs";
import { useDesignSwitch } from "../lib/design";
import { CHANGELOG_TITLE, openAbout, openReleaseHistory } from "../lib/appInfo";
import { openGlossary } from "../lib/glossary";
import { PREP_DEFAULT_QUERY, PREP_PATH } from "../lib/prepQueue";
import { openPrep } from "../lib/prepWindow";
import { openFirstSteps, openTransitionsGuide, TRANSITIONS_GUIDE_TITLE } from "../lib/firstSteps";
import { openShortcuts } from "../lib/shortcutsWindow";
import { openWhatsNew, TOUR_ID, WHATS_NEW_TITLE } from "../lib/tour";
import { quickPresets } from "../lib/profileCopy";
import { preferenceStorage } from "../lib/preferenceStorage";
import { TOP_BAR_HEIGHT } from "../lib/deckView";
import {
  PALETTE_HEIGHT_KEY,
  paletteDragHeight,
  paletteFrame,
  paletteHeight,
  paletteKeyHeight,
  parsePaletteHeight,
  type PaletteFrame,
} from "../lib/paletteHeight";
import { useTheme } from "../lib/theme";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "./ui/command";
import { Kbd, Keys } from "./ui/KeyboardHint";
import { isMacPlatform, openSettings, openSettingsHref } from "../lib/settingsWindow";
import { SETTINGS_SECTIONS } from "../lib/settingsSections";
import { blankList } from "../lib/libraryListCache";
import { writeRating } from "../lib/fastRating";
import { letterFromEvent } from "../lib/tagKeys";
import { readActiveSet, type ActiveSet } from "../lib/activeSet";
import { getOpenTrack } from "../lib/openTrack";
import { lastPlayingDeck } from "../lib/lastPlayingDeck";
import { deckTransportOf, transportOwnerOf } from "../lib/mix/deckTransport";
import { getMixSession, useMixStatus } from "../lib/mix/mixSession";
import { useSyncLock } from "../lib/mixer";
import type { DeckCommand } from "../lib/midi";
import { markRange } from "../lib/searchSuggest";
import { useArtistNames } from "../lib/useSearchSuggest";
import {
  ARTIST_VALUE_PREFIX, PALETTE_TRACKS, REASONS, RECENT_KEY, addSetReason, alreadyHolds, artistLibraryHref, changeText, commandAction,
  commandFromKey, commandKey, commandLabel, completeCommand, describeCommand, loadReason, matchArtists, matchTracks, namesAPage,
  needsServerSearch, paletteEntries, paletteResultOrder, parseCommands, parseRecent,
  pushRecent, rowsById, shownValues, trackLine,
  type PaletteCommand, type PaletteWorld,
} from "../lib/paletteCommands";
import { CommandRow } from "./PaletteRow";
import { runAddToSet, runCommand, runLoad, type PaletteIo } from "../lib/paletteRun";
import { viewFromLibraryHref } from "../lib/libraryViews";
import { noteWindowOpen } from "../lib/openWindows";
import { scanForNewMusic } from "../lib/jobRun";
import { openVisuals } from "../lib/visuals";
import { openVisualsWindowOrNotify } from "../lib/visualsWindow";
import {
  Archive,
  AppWindow,
  AudioWaveform,
  UserRound,
  BarChart3,
  ChartLine,
  BookOpen,
  Boxes,
  ChartGridDots,
  Clusters,
  CheckCircle2,
  Crosshair,
  Flame,
  GitBranch,
  Hash,
  HistoryIcon,
  ImageIcon,
  Spiral,
  Info,
  KeyRound,
  LayoutDashboard,
  FileAudio,
  Heart,
  ListMusic,
  Moon,
  Music4,
  Scan,
  SettingsIcon,
  Signpost,
  Lightbulb,
  Sun,
  ClipboardCheck,
  Pencil,
  Replace,
  ListCheck,
  ChevronLeft,
  CircleDot,
  Disc3,
  Eject,
  Gauge,
  Link2,
  ListPlus,
  Music2,
  Repeat,
  SkipForward,
  Waypoints, Keyboard, Movie
} from "../lib/icons";
import { openSetVideo } from "../lib/setVideo";

export const NAV = [
  { to: "/dashboard", label: "Πίνακας", icon: LayoutDashboard, keywords: ["dashboard", "αρχική"] },
  // The page's earlier name and its English one stay as search words.
  { to: "/library", label: "Αρχεία", icon: FileAudio, keywords: ["βιβλιοθήκη", "library", "κομμάτια", "tracks"] },
  { to: "/library?panel=artists", label: "Καλλιτέχνες", icon: UserRound },
  { to: "/library?tab=crates", label: "Crates", icon: Archive, keywords: ["memory crates", "αποθηκευμένες αναζητήσεις"] },
  { to: "/library?tab=sets", label: "Sets", icon: ListMusic, keywords: ["playlists", "λίστες"] },
  // Its nav bar caption and that caption's earlier English name stay as search words.
  { to: "/tag", label: "Χαρακτηρισμός tracks", icon: ClipboardCheck, keywords: ["αξιολόγηση", "tagging"] },
  { to: "/sets", label: "Χτίσιμο set", icon: ListMusic, keywords: ["set builder", "sets"] },
  // «Γρήγορη προετοιμασία» (pages/Prep.tsx): without a list it walks the tracks that need a downbeat.
  { to: PREP_PATH, label: "Γρήγορη προετοιμασία", icon: ListCheck, keywords: ["downbeat", "cues", "προετοιμασία", "gig", "prep"] },
  { to: "/library?panel=history", label: "Ιστορικό", icon: HistoryIcon },
  // Views of «Αρχεία» (lib/libraryViews.ts), reached by their old addresses, which redirect to the view, so the profile
  // filter below still works on them.
  { to: "/energy-maps", label: "Χάρτες ενέργειας", icon: BarChart3, keywords: ["energy maps", "energy", "ενέργεια", "χάρτης", "συναίσθημα"] },
  { to: "/key-harmony", label: "Αρμονία", icon: KeyRound, keywords: ["key & harmony", "key", "harmony", "camelot", "τονικότητα", "κλειδί"] },
  { to: "/collection-gaps", label: "Κενά συλλογής", icon: ChartGridDots, keywords: ["collection gaps", "κενά", "διαμάντια", "πολυπαιγμένα", "gems"] },
  { to: "/tag-cloud", label: "Ετικέτες", icon: Hash, keywords: ["tag cloud", "tags", "σύννεφο"] },
  { to: "/phrase-finder", label: "Δομή και φράσεις", icon: AudioWaveform, keywords: ["phrase finder", "phrase", "structure"] },
  { to: "/lists", label: "Λίστες και Likes", icon: Heart, keywords: ["soundcloud", "spotify", "youtube", "likes", "playlists", "λίστες"] },
  { to: "/sound-families", label: "Οικογένειες ήχου", icon: Clusters, keywords: ["sound families", "families", "οικογένειες", "ήχος", "clusters", "ομάδες"] },
  { to: "/dj-stats", label: "Στατιστικά DJ", icon: ChartLine, keywords: ["στατιστικά", "stats", "statistics", "ιστορικό", "ώρες", "sessions"] },
  { to: "/duplicates", label: "Διπλότυπα", icon: Boxes, keywords: ["duplicates", "ίδια", "μετακινημένα"] },
  { to: "/names", label: "Καθαρισμός ονομάτων", icon: Pencil, keywords: ["ονόματα", "names", "καθαρά ονόματα", "τίτλοι"] },
  { to: "/replace-list", label: "Λίστα αντικατάστασης", icon: Replace, keywords: ["ποιότητα", "transcode", "αντικατάσταση", "replace", "bandcamp", "beatport"] },
  { to: "/settings", label: "Ρυθμίσεις", icon: SettingsIcon },
];

const PRESET_ICONS: Record<string, typeof Crosshair> = {
  weapons: Crosshair,
  approved: CheckCircle2,
  untagged: Flame,
  "role:bridge": GitBranch,
};

function readFrame(): PaletteFrame {
  const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--cm-titlebar-height"));
  return paletteFrame(document.documentElement.clientHeight || window.innerHeight, Number.isFinite(bar) ? bar : TOP_BAR_HEIGHT);
}

function readStored(): number | null {
  try { return parsePaletteHeight(preferenceStorage.getItem(PALETTE_HEIGHT_KEY)); } catch { return null; }
}

function writeStored(height: number | null) {
  try {
    if (height === null) preferenceStorage.removeItem(PALETTE_HEIGHT_KEY);
    else preferenceStorage.setItem(PALETTE_HEIGHT_KEY, String(height));
  } catch { /* the height is a convenience */ }
}

/**
 * The palette's height while it is open: the stored choice (or about 70% of the window) clamped to this window, kept in
 * step with window resizes. Only the user's drag, keys or double-click write the preference; a clamp never does.
 */
function usePaletteHeight(open: boolean) {
  const [frame, setFrame] = useState<PaletteFrame | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const stored = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    stored.current = readStored();
    const sync = () => {
      const next = readFrame();
      setFrame(next);
      setHeight(paletteHeight(stored.current, next));
    };
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [open]);
  const choose = (next: number | null, persist: boolean) => {
    if (!frame) return;
    if (persist) { stored.current = next; writeStored(next); }
    setHeight(paletteHeight(next, frame));
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !frame || height === null) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const start = height;
    let latest = start;
    const move = (ev: PointerEvent) => { latest = paletteDragHeight(start, ev.clientY - startY, frame); setHeight(latest); };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      if (latest !== start) choose(latest, true);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // The handle sits inside cmdk's root, which would move the selection on arrows, Home / End and run it on Enter.
    // Escape still reaches the dialog, and Tab moves focus as usual.
    if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation();
    if (!frame || height === null) return;
    const next = paletteKeyHeight(e.key, height, frame);
    if (next === null) return;
    e.preventDefault();
    choose(next, true);
  };
  return { frame, height, onPointerDown, onKeyDown, reset: () => choose(null, true) };
}

/** What the palette's footer and keys act on: the highlighted track, or the track of an open action list. */
const TRACK_VALUE = /^track-(\d+)$/;

const COMMAND_ICON: Record<PaletteCommand["kind"], typeof Hash> = {
  rate: Gauge, status: CircleDot, role: Waypoints, sync: Link2, loop: Repeat, eject: Eject, next: SkipForward,
};
const commandIcon = (command: PaletteCommand) =>
  command.kind === "rate" ? (command.scale === "darkness" ? Moon : command.scale === "melody" ? Music2 : Gauge) : COMMAND_ICON[command.kind];

const CHANGELOG_KEYWORDS = ["changelog", "what's new", "whats new", "version", "release notes", "έκδοση", "εκδόσεις", "τι νέο"];

/** «Πακέτο για YouTube…»: the window on any recording of the export folder, also after its toast is gone. */
const SET_VIDEO_TITLE = "Πακέτο για YouTube…";
const SET_VIDEO_KEYWORDS = ["youtube", "βίντεο", "εγγραφή", "κεφάλαια", "λίστα με χρόνους", "εξώφυλλο"];

/** The names of the palette's rows that are pages but not in NAV (see `namesAPage`). */
const EXTRA_PAGE_NAMES = [
  ["Σχετικά με το CrateMind"],
  ["Πρώτα βήματα", "βοήθεια", "οδηγός"],
  [TRANSITIONS_GUIDE_TITLE, "automix", "μεταβάσεις"],
  ["Συντομεύσεις πληκτρολογίου", "πλήκτρα", "shortcuts"],
  [WHATS_NEW_TITLE, "νέα", "ξενάγηση"],
  [CHANGELOG_TITLE, ...CHANGELOG_KEYWORDS],
  ["Λεξικό όρων"],
  [SET_VIDEO_TITLE, ...SET_VIDEO_KEYWORDS],
  ["Σάρωση για νέα μουσική", "scan"],
  ["Επιλογή φόντου", "φόντο"],
  ["Οπτικά σε όλο το παράθυρο", "οπτικά", "visuals"],
  ["Οπτικά σε ξεχωριστό παράθυρο", "προβολέας", "projector"],
  ["Ρυθμίσεις", "settings"],
];

/** A command row's value in the list: `cmd:` and its key, so the palette's filter can tell it from a page row. */
const COMMAND_VALUE = "cmd:";

/**
 * The palette matches artists, tracks and commands itself. Give those rows the same score so cmdk keeps their order.
 */
function paletteFilter(value: string, search: string, keywords?: string[]): number {
  return TRACK_VALUE.test(value) || value.startsWith(ARTIST_VALUE_PREFIX) || value.startsWith(COMMAND_VALUE)
    ? 1 : defaultFilter(value, search, keywords);
}

const readRecent = (): string[] => { try { return parseRecent(preferenceStorage.getItem(RECENT_KEY)); } catch { return []; } };

/**
 * Global ⌘K / Ctrl+K command palette: jump to a screen, a view, a settings section or a crate; find a track by its
 * title or artist and open it, load it on a deck or add it to the set; and typed DJ commands («ενέργεια 4», «sync A»,
 * «επόμενο από το set»), each saying what it will do before Enter. Recent commands come first.
 */
export default function CommandPalette() {
  const [open, setOpen] = useState(false);
  useEffect(() => { noteWindowOpen("palette", open); return () => noteWindowOpen("palette", false); }, [open]);
  const navigate = useNavigate();
  const here = useLocation();
  const capabilities = useCapabilities();
  const [profile] = usePref("libraryProfile");
  const nav = filterRoutes(NAV, capabilities, profile)
    .map(item => item.to === "/energy-maps" ? { ...item, label: energyMapTitle(profile) } : item);
  const presets = quickPresets(profile).map(p => ({ ...p, icon: PRESET_ICONS[p.q] ?? Hash }));
  const { load, eject, slots } = usePlayer();
  const twoDeck = useTwoDeck();
  useMixStatus(); // the rows' guards follow a set mix starting or stopping
  const syncLock = useSyncLock(); // and «sync» says whether it turns the lock on or off
  const size = usePaletteHeight(open);
  const [theme, setTheme] = useTheme();
  const design = useDesignSwitch();
  const designLabel = design.design === "one" ? "Σχεδιασμός: Κλασικός" : "Σχεδιασμός: Μία οθόνη";
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<Track | null>(null);
  /** The text typed before Tab opened a track's actions, given back on the way back to the list. */
  const [before, setBefore] = useState("");
  /** The highlight was moved by the arrows or the pointer since the text last changed (see `onInputKey`'s Enter). */
  const moved = useRef(false);
  const [highlighted, setHighlighted] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const [found, setFound] = useState<{ text: string; tracks: Track[] }>({ text: "", tracks: [] });
  const searchText = search.trim();
  const { entries: artistNames, request: requestArtistNames } = useArtistNames();
  const artists = useMemo(() => open && !page ? matchArtists(searchText, artistNames) : [], [open, page, searchText, artistNames]);

  // Tracks come from the Library's list in memory (no request per keystroke, and the 3-4 s blank list is never fetched
  // for this). Without that list, or for the Library's search language (a field, a negation, quotes), the typed text is
  // sent once to the search after typing stops, as the palette always did.
  const rows = open ? blankList()?.rows ?? null : null;
  const entries = useMemo(() => paletteEntries(rows), [rows]);
  const local = entries !== null && !needsServerSearch(searchText);
  const matched: Track[] = !open || page || searchText.length < 2 || !local ? []
    : matchTracks(searchText, entries).map(entry => rowsById(rows!).get(entry.id)).filter((row): row is Track => !!row);
  // Nothing in the shown titles and artists: the search (album, file name, comment, a stored spelling) is asked once.
  const ask = !local || matched.length === 0;
  const tracks: Track[] = matched.length > 0 ? matched : found.text === searchText ? found.tracks : [];

  useEffect(() => {
    if (!open || page || !ask || searchText.length < 2) return;
    let current = true;
    const timer = window.setTimeout(() => {
      api.listTracks(searchText, PALETTE_TRACKS).then(rows => { if (current) setFound({ text: searchText, tracks: rows }); }).catch(() => {});
    }, 200);
    return () => { current = false; window.clearTimeout(timer); };
  }, [open, page, ask, searchText]);

  // The palette stays mounted, so every way of closing it starts the next ⌘K empty, on its first list.
  useEffect(() => {
    if (open) {
      setRecent(readRecent());
      requestArtistNames();
    } else { setSearch(""); setPage(null); setBefore(""); setHighlighted(""); }
  }, [open, requestArtistNames]);

  // The one active set, read fresh once per open (never per keystroke): until it lands the stored id stands in, so a
  // stored id whose set is gone is corrected to the newest set, or to none, as soon as the list is read.
  const [activeSet, setActive] = useState<ActiveSet | null | undefined>(undefined);
  useEffect(() => {
    if (!open) return;
    setActive(undefined);
    let alive = true;
    readActiveSet().then(set => { if (alive) setActive(set); }).catch(() => {});
    return () => { alive = false; };
  }, [open]);

  // A new text starts with cmdk's first row highlighted, not one the arrows chose for the earlier text.
  useEffect(() => { moved.current = false; }, [searchText, page]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && letterFromEvent(e) === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    }
    function onOpen() {
      setOpen(true);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("cm:palette", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("cm:palette", onOpen);
    };
  }, []);

  /** The decks and the app as they are now: read at each render for the rows, and again at the press. */
  const readWorld = (): PaletteWorld => {
    const deck = (d: DeckId) => {
      const transport = deckTransportOf(d);
      return { track: slots[d].track, playing: deckIsPlaying(d), owned: transportOwnerOf(d) !== null, onEngine: !!transport?.onEngine, ready: !!transport?.ready };
    };
    const mix = getMixSession();
    const stored = getPref("setsLastId");
    return {
      profile, twoDeck,
      mixRunning: mix.mode === "set" && mix.status !== "idle" && mix.status !== "stopping",
      decks: { A: deck("A"), B: deck("B") },
      lastPlaying: lastPlayingDeck(),
      syncLock,
      openTrack: getOpenTrack(),
      set: activeSet !== undefined ? activeSet : (stored !== null ? { id: stored, title: null } : null),
    };
  };
  const world = open ? readWorld() : null;

  const io: PaletteIo = {
    load: (deck, track) => load(deck, track, { play: false, ifIdle: true }),
    eject,
    deckCommand: (deck, cmd) => { window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail: { deck, cmd, value: 0 } })); },
    write: (action, track, values) => writeRating(action, track, values, profile),
    readSet: async id => {
      const { set, tracks } = await api.getSet(id);
      return { title: set.title, tracks: tracks.map(row => row.track) };
    },
    addSetTrack: (setId, trackId) => api.addSetTrack(setId, trackId),
    toast: { success: message => { toast.success(message); }, info: message => { toast.info(message); }, error: message => { toast.error(message); } },
  };

  function remember(key: string) {
    const next = pushRecent(readRecent(), key);
    try { preferenceStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* recent commands are a convenience */ }
  }

  function go(to: string) {
    setOpen(false);
    if (nav.some(n => n.to === to)) remember(`nav:${to}`); // the rows «Πρόσφατα» can show again
    // «Ρυθμίσεις» and «Επιλογή φόντου» open the Settings window over the page instead of leaving it.
    if (to === PREP_PATH) openPrep({ kind: "query", q: PREP_DEFAULT_QUERY });
    else if (!openSettingsHref(to)) navigate(viewFromLibraryHref(to, here.pathname, here.search));
  }

  function settings(id: string) {
    setOpen(false);
    remember(`settings:${id}`);
    openSettings(id);
  }

  function command(cmd: PaletteCommand) {
    setOpen(false);
    remember(`cmd:${commandKey(cmd)}`);
    void runCommand(cmd, readWorld(), io);
  }

  /** Enter on a track: the Library with the track open in its inspector (the Library's search stays when it is open). */
  function openInLibrary(track: Track) {
    setOpen(false);
    const params = new URLSearchParams(here.pathname === "/library" ? here.search : "");
    params.delete("view");
    params.set("track", String(track.id));
    navigate(`/library?${params.toString()}`);
  }

  function openArtist(query: string) {
    setOpen(false);
    navigate(artistLibraryHref(query, here.pathname, here.search));
  }

  function loadOn(deck: DeckId, track: Track) {
    if (!runLoad(deck, track, readWorld(), io)) return;
    setOpen(false);
  }

  function addToSet(track: Track) {
    setOpen(false);
    void runAddToSet(track, readWorld(), io);
  }

  function rateTrack(track: Track, cmd: PaletteCommand) {
    setOpen(false);
    const action = commandAction(cmd, profile);
    if (action && alreadyHolds(cmd, track, profile)) { toast.info(`Το «${track.title || track.file_name}» το έχει ήδη. Δεν γράφτηκε τίποτα.`); return; }
    if (action) void writeRating(action, { id: track.id, title: track.title || track.file_name }, shownValues(track, action), profile);
  }

  /** The track the keys act on: the open action list's, else the highlighted row's. */
  const keyTrack = (): Track | null => {
    if (page) return page;
    const id = TRACK_VALUE.exec(highlighted)?.[1];
    return id ? tracks.find(track => track.id === Number(id)) ?? null : null;
  };

  function back() {
    setPage(null);
    setSearch(before);
  }

  function onInputKey(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(e.key) || (e.ctrlKey && ["n", "j", "p", "k"].includes(e.key))) moved.current = true;
    // A command still missing its value (or deck letter) never runs on a plain Enter: the arrows or a click choose it.
    if (e.key === "Enter" && enterHeld) { e.preventDefault(); return; }
    if (page && e.key === "Backspace" && search === "") { e.preventDefault(); back(); return; }
    const track = keyTrack();
    if (!track) return;
    const plainAlt = e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey;
    // ⌥1 / ⌥2 / ⌥S by the physical key: on a Mac, Option + 1 types «¡».
    if (plainAlt && (e.code === "Digit1" || e.code === "Digit2")) { e.preventDefault(); loadOn(e.code === "Digit1" ? "A" : "B", track); return; }
    if (plainAlt && e.code === "KeyS") { e.preventDefault(); addToSet(track); return; }
    if (!page && e.key === "Tab" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); setBefore(search); setPage(track); setSearch(""); }
  }

  function onEscape(event: KeyboardEvent) {
    // In a track's action list, Escape with an empty field goes back to the list; with text it empties the field.
    if (page && search === "") { event.preventDefault(); back(); }
  }

  const commands = world && !page ? parseCommands(searchText, profile) : [];
  const complete = world && !page ? completeCommand(searchText, profile) !== null : false;
  const namesPage = namesAPage(searchText, [
    ...nav.map(n => [n.label, ...("keywords" in n && n.keywords ? n.keywords : [])]),
    ...EXTRA_PAGE_NAMES, ...SETTINGS_SECTIONS.map(section => [section.label]), ...presets.map(p => [p.label]),
  ]);
  const { pagesFirst, commandsFirst, firstArtist } = paletteResultOrder({
    hasTracks: tracks.length > 0, hasArtists: artists.length > 0, namesPage, complete,
  });
  // Artist names can arrive after cmdk has already selected a track or page for this text.
  useEffect(() => {
    if (firstArtist && !moved.current) setHighlighted(firstArtist);
  }, [artists, firstArtist]);
  const enterHeld = !complete && !moved.current && highlighted.startsWith(COMMAND_VALUE);
  const recentRows = world && !page && searchText === "" ? recent.map(key => recentRow(key)).filter(row => row !== null) : [];
  const alt = isMacPlatform() ? "⌥" : "Alt+";
  const footerTrack = open ? keyTrack() : null;

  function recentRow(key: string): ReactNode | null {
    if (key.startsWith("cmd:")) {
      const cmd = commandFromKey(key.slice(4), profile);
      return cmd && world ? <CommandRow key={key} value={`recent ${key}`} view={describeCommand(cmd, world)} icon={commandIcon(cmd)} onSelect={() => command(cmd)} /> : null;
    }
    if (key.startsWith("nav:")) {
      const item = nav.find(n => n.to === key.slice(4));
      return item ? (
        <CommandItem key={key} value={`recent ${key}`} onSelect={() => go(item.to)}>
          <item.icon className="h-4 w-4" />
          <span>{item.label}</span>
        </CommandItem>
      ) : null;
    }
    if (key.startsWith("settings:")) {
      const section = SETTINGS_SECTIONS.find(item => item.id === key.slice(9));
      return section ? (
        <CommandItem key={key} value={`recent ${key}`} onSelect={() => settings(section.id)}>
          <SettingsIcon className="h-4 w-4" />
          <span>Ρυθμίσεις · {section.label}</span>
        </CommandItem>
      ) : null;
    }
    return null;
  }

  const trackActions = (track: Track) => {
    if (!world) return null;
    const loads = (["A", "B"] as const).map(deck => {
      const reason = loadReason(world, deck, track);
      return (
        <CommandRow key={deck} value={`Φόρτωση στο Deck ${deck}`} icon={Disc3} onSelect={() => loadOn(deck, track)}
          view={{ label: `Φόρτωση στο Deck ${deck}`, detail: reason ?? `Cued, χωρίς αναπαραγωγή · ${alt}${deck === "A" ? 1 : 2}`, reason }} />
      );
    });
    const setReason = addSetReason(world);
    const ratings: PaletteCommand[] = profile === "dj"
      ? [...parseCommands("ενέργεια", profile), ...parseCommands("σκοτάδι", profile), ...parseCommands("μελωδία", profile), ...parseCommands("κατάσταση", profile), ...parseCommands("ρόλος", profile)]
      : parseCommands("κατάσταση", profile);
    return (
      <>
        <CommandGroup heading={trackLine(track)}>
          <CommandRow value="Άνοιγμα στα Αρχεία" icon={FileAudio} onSelect={() => openInLibrary(track)}
            view={{ label: "Άνοιγμα στα Αρχεία", detail: "Το track στη στήλη «Track» των Αρχείων", reason: null }} />
          {loads}
          <CommandRow value="Προσθήκη στο set" icon={ListPlus} onSelect={() => addToSet(track)}
            view={{ label: "Προσθήκη στο set", detail: setReason ?? (world.set!.title !== null ? `Στο τέλος του «${world.set!.title}» · ${alt}S` : `Στο τέλος του ενεργού set · ${alt}S`), reason: setReason }} />
        </CommandGroup>
        <CommandGroup heading="Βαθμολογία">
          {ratings.map(cmd => (
            <CommandRow key={commandKey(cmd)} value={commandLabel(cmd, profile)} icon={commandIcon(cmd)} onSelect={() => rateTrack(track, cmd)}
              view={{ label: commandLabel(cmd, profile), detail: changeText(cmd, track, profile), reason: null }} />
          ))}
        </CommandGroup>
      </>
    );
  };

  const commandGroup = commands.length > 0 && world && (
    <CommandGroup heading="Εντολές" forceMount>
      {commands.map(cmd => (
        // forceMount: parsed already (`paletteFilter` keeps their order).
        <CommandRow key={commandKey(cmd)} value={`${COMMAND_VALUE}${commandKey(cmd)}`} force
          view={describeCommand(cmd, world)} icon={commandIcon(cmd)} onSelect={() => command(cmd)} />
      ))}
    </CommandGroup>
  );

  const artistGroup = artists.length > 0 && (
    <CommandGroup heading="Καλλιτέχνες" forceMount>
      {artists.map(({ name, needle, count, query }, index) => {
        const value = `${ARTIST_VALUE_PREFIX}${index}`;
        const range = markRange(name, needle);
        return (
          <CommandItem key={value} value={value} forceMount onSelect={() => openArtist(query)}>
            <UserRound aria-hidden="true" className="h-4 w-4" />
            <span className="min-w-0 flex-1 truncate">
              {range ? (
                <>
                  {name.slice(0, range[0])}
                  <mark className="bg-transparent font-semibold text-cm-cyan">{name.slice(range[0], range[1])}</mark>
                  {name.slice(range[1])}
                </>
              ) : name}
            </span>
            <span className="shrink-0 font-mono text-2xs tabular-nums text-cm-faint">
              {count}<span className="sr-only">{count === 1 ? " κομμάτι" : " κομμάτια"}</span>
            </span>
          </CommandItem>
        );
      })}
    </CommandGroup>
  );

  const trackGroup = tracks.length > 0 && (
    <CommandGroup heading="Tracks" forceMount>
      {tracks.map(track => (
        // forceMount: the rows are matched already (matchTracks); cmdk's own filter would drop most of them.
        <CommandItem key={track.id} value={`track-${track.id}`} forceMount onSelect={() => openInLibrary(track)}>
          <Music4 className="h-4 w-4" />
          <span className="min-w-0 truncate">{track.title || track.file_name}{track.artist ? ` · ${track.artist}` : ""}</span>
          {track.missing && <span className="ml-auto shrink-0 text-2xs text-cm-amber">{REASONS.missing}</span>}
        </CommandItem>
      ))}
    </CommandGroup>
  );

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Εντολές"
      description="Πλοήγηση, καλλιτέχνες, tracks και εντολές για τα decks"
      // A fixed height (the user's, or about 70% of the window) with a fixed top: filtering never moves or resizes the box.
      // transition-none: the content's duration-240 would otherwise animate every height step of a drag.
      // 768 px (the owner, 2026-12-12): at the shared 576 px a track's key hints broke into two lines.
      className="cm-menu-panel flex flex-col transition-none sm:max-w-3xl"
      style={size.frame && size.height !== null ? { top: size.frame.top, height: size.height } : undefined}
      commandProps={{ value: highlighted, onValueChange: setHighlighted, filter: paletteFilter }}
      onEscapeKeyDown={onEscape}
    >
      {page && (
        <div className="flex items-center gap-2 border-b border-cm-border px-3 py-2 text-xs text-cm-muted">
          <button type="button" onClick={back} aria-label="Πίσω στη λίστα"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md hover:bg-cm-contrast/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <Music4 className="h-4 w-4 shrink-0" />
          <span className="min-w-0 truncate text-cm-text">{trackLine(page)}</span>
        </div>
      )}
      <CommandInput placeholder={page ? "Τι να γίνει με αυτό το track;" : "Σελίδα, καλλιτέχνης, track ή εντολή: «ενέργεια 4», «sync A», «επόμενο»…"}
        value={search} onValueChange={setSearch} onKeyDown={onInputKey} />
      <CommandList className="max-h-none min-h-0 flex-1" onPointerMove={() => { moved.current = true; }}>
        {page ? trackActions(page) : (
          <>
            {tracks.length === 0 && artists.length === 0 && commands.length === 0 && <CommandEmpty>Κανένα αποτέλεσμα.</CommandEmpty>}
            {recentRows.length > 0 && (
              <>
                <CommandGroup heading="Πρόσφατα">{recentRows}</CommandGroup>
                <CommandSeparator />
              </>
            )}
            {commandsFirst && commandGroup}
            {!pagesFirst && artistGroup}
            {!pagesFirst && trackGroup}
            <CommandGroup heading="Πλοήγηση">
              {nav.map((n) => (
                <CommandItem key={n.to} value={n.label} keywords={"keywords" in n ? n.keywords : undefined} onSelect={() => go(n.to)}>
                  <n.icon className="h-4 w-4" />
                  <span>{n.label}</span>
                </CommandItem>
              ))}
              <CommandItem value="Σχετικά με το CrateMind" keywords={["έκδοση", "άδεια", "συντελεστές"]} onSelect={() => { setOpen(false); openAbout(); }}>
                <Info className="h-4 w-4" />
                <span>Σχετικά με το CrateMind</span>
              </CommandItem>
              <CommandItem value="Συντομεύσεις πληκτρολογίου" keywords={["πλήκτρα", "shortcuts", "keyboard", "συντομεύσεις", "?"]} onSelect={() => { setOpen(false); openShortcuts(); }}>
                <Keyboard className="h-4 w-4" />
                <span>Συντομεύσεις πληκτρολογίου</span>
              </CommandItem>
              <CommandItem value="Πρώτα βήματα" keywords={["βοήθεια", "οδηγός", "ξεκίνημα", "πώς", "guide"]} onSelect={() => { setOpen(false); openFirstSteps(); }}>
                <Signpost className="h-4 w-4" />
                <span>Πρώτα βήματα</span>
              </CommandItem>
              <CommandItem value={TRANSITIONS_GUIDE_TITLE} keywords={["βοήθεια", "οδηγός", "αυτόματη μίξη", "μετάβαση", "τύποι", "bars", "transitions"]} onSelect={() => { setOpen(false); openTransitionsGuide(); }}>
                <Repeat className="h-4 w-4" />
                <span>{TRANSITIONS_GUIDE_TITLE}</span>
              </CommandItem>
              <CommandItem value={WHATS_NEW_TITLE} keywords={["νέα", "ενημέρωση", "ξενάγηση", "συμβουλές", "tour", "whats new"]} onSelect={() => { setOpen(false); openWhatsNew(TOUR_ID); }}>
                <Lightbulb className="h-4 w-4" />
                <span>{WHATS_NEW_TITLE}</span>
              </CommandItem>
              <CommandItem value={CHANGELOG_TITLE} keywords={CHANGELOG_KEYWORDS} onSelect={() => { setOpen(false); openReleaseHistory(); }}>
                <HistoryIcon className="h-4 w-4" />
                <span>{CHANGELOG_TITLE}</span>
              </CommandItem>
              <CommandItem value="Λεξικό όρων" keywords={["βοήθεια", "όροι", "εξηγήσεις", "LUFS", "limiter", "Sync", "Camelot"]} onSelect={() => { setOpen(false); openGlossary(); }}>
                <BookOpen className="h-4 w-4" />
                <span>Λεξικό όρων</span>
              </CommandItem>
              <CommandItem value={SET_VIDEO_TITLE} keywords={SET_VIDEO_KEYWORDS} onSelect={() => { setOpen(false); openSetVideo(); }}>
                <Movie className="h-4 w-4" />
                <span>{SET_VIDEO_TITLE}</span>
              </CommandItem>
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="Συλλογή">
              <CommandItem value="Σάρωση για νέα μουσική" keywords={["scan", "νέα", "μουσική", "φάκελος", "έλεγχος αλλαγών", "προσθήκη"]}
                onSelect={() => { setOpen(false); void scanForNewMusic(); }}>
                <Scan className="h-4 w-4" />
                <span>Σάρωση για νέα μουσική</span>
              </CommandItem>
            </CommandGroup>
            <CommandSeparator />
            {/* The top bar's two buttons drop out in a narrow window; these keep them in reach (Settings > «Εμφάνιση» too). */}
            <CommandGroup heading="Εμφάνιση">
              <CommandItem value={theme === "dark" ? "Εναλλαγή σε Ηλιακό Φως (Solar Void)" : "Εναλλαγή σε Νυχτερινό Κενό (Night Void)"}
                keywords={["θέμα", "φωτεινό", "σκοτεινό"]} onSelect={() => { setOpen(false); setTheme(theme === "dark" ? "light" : "dark"); }}>
                {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                <span>{theme === "dark" ? "Εναλλαγή σε Ηλιακό Φως (Solar Void)" : "Εναλλαγή σε Νυχτερινό Κενό (Night Void)"}</span>
              </CommandItem>
              {design.shown && (
                <CommandItem value={designLabel} keywords={["εμφάνιση", "κλασικός", "μία οθόνη", "design"]} onSelect={() => { setOpen(false); design.toggle(); }}>
                  <LayoutDashboard className="h-4 w-4" />
                  <span>{designLabel}</span>
                </CommandItem>
              )}
              <CommandItem value="Επιλογή φόντου" keywords={["φόντο", "background", "Balatro"]} onSelect={() => go("/settings?section=appearance")}>
                <ImageIcon className="h-4 w-4" />
                <span>Επιλογή φόντου</span>
              </CommandItem>
              <CommandItem value="Οπτικά σε όλο το παράθυρο" keywords={["οπτικά", "visuals", "VJ", "προβολέας", "projector", "stream", "πλήρης οθόνη", "Line Spiral"]}
                onSelect={() => { setOpen(false); openVisuals(); }}>
                <Spiral className="h-4 w-4" />
                <span>Οπτικά σε όλο το παράθυρο</span>
              </CommandItem>
              <CommandItem value="Οπτικά σε ξεχωριστό παράθυρο" keywords={["οπτικά", "visuals", "VJ", "προβολέας", "projector", "stream"]}
                onSelect={() => { setOpen(false); openVisualsWindowOrNotify(); }}>
                <AppWindow className="h-4 w-4" />
                <span>Οπτικά σε ξεχωριστό παράθυρο</span>
              </CommandItem>
            </CommandGroup>
            <CommandSeparator />
            {/* Each section of the Settings window by name; the name alone, so a setting's word does not list them all. */}
            <CommandGroup heading="Ρυθμίσεις">
              {SETTINGS_SECTIONS.map(section => (
                <CommandItem key={section.id} value={`Ρυθμίσεις · ${section.label}`} keywords={["ρυθμίσεις", "settings"]} onSelect={() => settings(section.id)}>
                  <SettingsIcon className="h-4 w-4" />
                  <span>Ρυθμίσεις · {section.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="Γρήγορα crates">
              {presets.map((p) => (
                <CommandItem
                  key={p.q}
                  value={`crate ${p.label}`}
                  onSelect={() => go(`/library?q=${encodeURIComponent(p.q)}`)}
                >
                  <p.icon className="h-4 w-4" />
                  <span>{p.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            {!commandsFirst && commandGroup}
            {pagesFirst && artistGroup}
            {pagesFirst && trackGroup}
          </>
        )}
      </CommandList>
      {/* Three zones (the owner, 2026-12-12: a track's hints read crowded): moving and opening on the left, the two decks
          as one hint in the middle, the action list and Esc on the right. ⌥S and ⌫ still work, unlisted. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-4 border-t border-cm-border px-4 py-2.5 text-2xs text-cm-faint" data-palette-keys>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1"><Kbd>↑↓</Kbd> επιλογή</span>
          {footerTrack ? (
            !page && <span className="inline-flex items-center gap-1"><Kbd>↵</Kbd> στα Αρχεία</span>
          ) : enterHeld ? (
            <span className="inline-flex items-center gap-1"><Kbd>↵</Kbd> γράψε την τιμή ή το deck, ή διάλεξε με <Kbd>↑↓</Kbd></span>
          ) : (
            <span className="inline-flex items-center gap-1"><Kbd>↵</Kbd> άνοιγμα</span>
          )}
        </div>
        <div data-palette-decks className="flex items-center justify-center">
          {footerTrack && (
            <span className="inline-flex items-center gap-1"><Keys combo={`${alt}1`} /><span aria-hidden="true">/</span><Kbd>2</Kbd> Deck A / B</span>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {footerTrack && !page && <span className="inline-flex items-center gap-1"><Kbd>Tab</Kbd> ενέργειες</span>}
          <span className="inline-flex items-center gap-1"><Kbd>Esc</Kbd> {page ? "πίσω" : "κλείσιμο"}</span>
        </div>
      </div>
      {size.frame && size.height !== null && (
        // The bottom edge: drag, arrows or Home / End change the height; a double-click returns to the default.
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label="Ύψος παλέτας"
          aria-valuenow={size.height}
          aria-valuemin={size.frame.min}
          aria-valuemax={size.frame.max}
          title="Σύρε για να αλλάξεις το ύψος · διπλό κλικ για το αρχικό"
          onPointerDown={size.onPointerDown}
          onKeyDown={size.onKeyDown}
          onDoubleClick={size.reset}
          className="group absolute inset-x-0 bottom-0 flex h-2.5 cursor-row-resize touch-none items-end justify-center outline-none"
        >
          <span aria-hidden className="mb-0.5 h-1 w-8 rounded-full bg-cm-contrast/15 transition-colors duration-150 group-hover:bg-cm-cyan/70 group-focus-visible:bg-cm-cyan group-focus-visible:shadow-[0_0_8px_var(--color-cm-cyan)]" />
        </div>
      )}
    </CommandDialog>
  );
}
