import { effectiveBpm } from "../lib/tempo";
import { bpmColor } from "../lib/bpmColor";
import { SUBSTYLES, SUBSTYLE_INFO, ProfileSelect } from "../components/ProfileEditor";
import { FacetEditor } from "../components/FacetEditor";
import { OldProfileFields } from "../components/OldProfileFields";
import { FloorRiskSwitch, VoiceChips } from "../components/TasteOptional";
import { oldProfileFields } from "../lib/oldProfileFields";
import { numFields } from "../lib/profileFields";
import { apiMessage, notifyFacetsChanged, tagDisplayName, useFacets } from "../lib/facets";
import { toast } from "sonner";
import { Input } from "../components/ui/input";
import type { ComponentType, ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { formatKey, keyColor, type KeyFormat, shownKey } from "../lib/camelot";
import { getPref, setPref, usePref } from "../lib/prefs";
import { isTypingTarget } from "../lib/keyboardGuard";
import { axisLabel, editorStatus, errorStatus, fieldLabel, statusLabel, statusValues, valueLabel, writesOnlyShownStatus } from "../lib/labels";
import { hasPlaybackKeyOwner, usePlayer, useTwoDeck, type DeckId } from "../lib/player";
import { holdBrowseFocus, useBrowseList } from "../lib/browseTarget";
import { setTaggingShown, taggingShown } from "../lib/taggingMode";
import { isTaggingScreen } from "../lib/playHistory";
import { bandAction, digitFromEvent, isCueJumpKey, letterFromEvent, optionDigitAction, roleAction, tagKeyAction } from "../lib/tagKeys";
import { GROUP_LABEL, OLD_ROLE_MEANING, ROLE_LABEL, ROLE_MEANING, oldRoleText, roleParts, type BandScale, type RoleValue } from "../lib/tasteProfile";
import type { ChipTone } from "../lib/queryChips";
import { STATUS_LOOK } from "../lib/roleLook";
import type { Facet, FacetValue, FolderCount, Profile, Track, Tag } from "../lib/types";
import { BPM_UPDATED, type BpmUpdatedDetail } from "../lib/bpmUpdates";
import { announceProfile, statusAction, type ProfileUpdatedDetail } from "../lib/fastRating";
import { ActionContextMenu } from "../components/ui/context-menu";
import { useTrackMenu, type TrackMenuSubject } from "../lib/menus/useTrackMenu";
import { QUEUE_PAGE, appendPage, hasMorePages, patchQueueRow, progressLine, queueCounts, queueRowFields, queueFilters, queueQuery, queryableFolder, rememberedQueue, shouldFetchNextPage } from "../lib/queuePaging";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select";
import { Artwork } from "../components/ui/Artwork";
import { EmptyState } from "../components/ui/EmptyState";
import { EmptyLibraryGate } from "../components/EmptyLibrary";
import { GlassPanel } from "../components/ui/GlassPanel";
import { IntelRow } from "../components/ui/IntelRow";
import { KeyLabel, KeyPill } from "../components/ui/KeyBadge";
import { Kbd, TipWithKey } from "../components/ui/KeyboardHint";
import { openShortcuts } from "../lib/shortcutsWindow";
import { BandMeter, meterCaption } from "../components/ui/BandMeter";
import { useRatingHints } from "../lib/ratingHints";
import { Segmented } from "../components/ui/Segmented";
import { Tip } from "../components/ui/tooltip";
import { measuredRailRows } from "../lib/measuredFacts";
import { useMeasuredFacts } from "../lib/useMeasuredFacts";
import { SmartChip } from "../components/ui/SmartChip";
import { TrackWaveform } from "../components/ui/TrackWaveform";
import { TrackExcerpts } from "../components/TrackExcerpts";
import { Button } from "../components/ui/button";
import { PageHeader } from "../components/ui/PageHeader";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { Textarea } from "../components/ui/textarea";
import { useResizable } from "../lib/useResizable";
import { PageRail, SIDE_PANEL_WIDTH } from "../lib/pageRail";
import { RIGHT_PANEL_KEY, usePagePanel } from "../lib/pagePanels";
import { ResizeHandle } from "../components/ui/ResizeHandle";
import {
  Activity,
  AudioWaveform,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Eye,
  GitBranch,
  Gauge,
  Headphones,
  Layers,
  LogIn,
  LogOut,
  Moon,
  Music2,
  Play,
  ShieldCheck,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Spline,
  SUBSTYLE_ICON,
  Sun,
  ClipboardCheck,
  Tags,
  Zap,
  Keyboard,
} from "../lib/icons";
import SpecularButton from "../components/ui/SpecularButton";

const RATING_ICONS: Partial<Record<keyof Profile, ComponentType<{ className?: string }>>> = {
  intensity: Gauge,
  melody: Music2,
  weirdness: Spline,
  chaos_level: Shuffle,
  mixability: SlidersHorizontal,
};

/** Icons for the queue filters (lib/queuePaging.ts builds the filters); vocabulary queues use Tags. */
const FILTER_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  "": Layers,
  untagged: Tags,
  "added:7d": Calendar,
  testing: Headphones,
  "status:unknown": Eye,
  "role:bridge": GitBranch,
  needs_downbeat: AudioWaveform,
};

/** «Χαρακτηρισμένα x / y» is shown for queues that shrink as tracks get their values. */
const PROGRESS_QUEUE = /^(untagged|-[a-z][a-z0-9_]*:\*)$/;
const ALL_FOLDERS = "__all__";
// One formatter for every folder count: `toLocaleString("el-GR")` builds a new one per call.
const FOLDER_COUNT = new Intl.NumberFormat("el-GR");

/** Fisher–Yates on a copy — display order only, the loaded tracks are never mutated. */
function shuffled<T>(xs: T[]): T[] {
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

type Action = {
  label: string;
  tone: ChipTone;
  icon: ComponentType<{ className?: string }>;
  patch: Partial<Profile>;
  flash: string;
  hint?: string;
  /** What the tooltip says under the name (a role's meaning). */
  meaning?: string;
  /** Lit, when the patch alone cannot say (a lit status or role's press takes it away). */
  on?: boolean;
};

/**
 * On-screen status buttons. «Δοκιμή» has no key, so it shows no key badge. A lit card clears the status;
 * the A / W / X keys and controller pads keep writing their status.
 */
const STATUS_ACTIONS: Action[] = [
  { label: "Δοκιμή", ...STATUS_LOOK.testing, patch: { personal_status: "testing" }, flash: "δοκιμή" },
  { label: "Εγκεκριμένο", ...STATUS_LOOK.approved, patch: { personal_status: "approved" }, flash: "εγκεκριμένο", hint: "A" },
  { label: "Banger", ...STATUS_LOOK.weapon, patch: { personal_status: "weapon" }, flash: "BANGER", hint: "W" },
  { label: "Απόφυγε", ...STATUS_LOOK.avoid, patch: { personal_status: "avoid" }, flash: "απόφυγε", hint: "X" },
];

/** The four roles the DJ profile offers (lib/tasteProfile.ts). A press on a lit role takes it away. */
const ROLE_ACTIONS: { code: RoleValue; tone: ChipTone; icon: ComponentType<{ className?: string }>; hint?: string }[] = [
  { code: "opener", tone: "cyan", icon: LogIn, hint: "O" },
  { code: "bridge", tone: "blue", icon: GitBranch, hint: "B" },
  { code: "reset", tone: "muted", icon: CircleDot, hint: "R" },
  { code: "closer", tone: "amber", icon: LogOut, hint: "L" },
];

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The role buttons for a stored `set_role`: a lit one's press writes no role, any other replaces the whole value. */
function roleActions(stored: string | null | undefined): Action[] {
  const parts = roleParts(stored);
  return ROLE_ACTIONS.map(({ code, ...rest }) => {
    const on = parts.includes(code);
    const action = roleAction(on ? null : code);
    return { ...rest, label: capital(ROLE_LABEL[code]), meaning: ROLE_MEANING[code], patch: action.patch, flash: action.label, on };
  });
}

/** Therapy keeps only its offered status actions; a lit card clears the displayed status. */
function profileActions(therapy: boolean, stored: string | null | undefined): Action[] {
  const libraryProfile = therapy ? "therapy" : "dj";
  const offered = statusValues(libraryProfile);
  const actions = STATUS_ACTIONS.filter(a => offered.some(status => status === a.patch.personal_status))
    .map(a => therapy ? { ...a, label: statusLabel(a.patch.personal_status, libraryProfile), flash: statusLabel(a.patch.personal_status, libraryProfile) } : a);
  const selected = editorStatus(stored, libraryProfile);
  const cleared = statusAction("unknown", libraryProfile);
  return actions.map(a => {
    const on = selected === a.patch.personal_status;
    return { ...a, on, patch: on ? cleared.patch : a.patch, flash: on ? cleared.label : a.flash };
  });
}

const ACTION_TONE: Record<ChipTone, string> = {
  cyan: "border-cm-cyan/25 text-cm-cyan hover:border-cm-cyan/50 hover:bg-cm-cyan/10",
  blue: "border-cm-blue/25 text-cm-blue hover:border-cm-blue/50 hover:bg-cm-blue/10",
  violet: "border-cm-violet/25 text-cm-violet hover:border-cm-violet/50 hover:bg-cm-violet/10",
  chartreuse: "border-cm-chartreuse/25 text-cm-chartreuse hover:border-cm-chartreuse/50 hover:bg-cm-chartreuse/10",
  magenta: "border-cm-magenta/25 text-cm-magenta hover:border-cm-magenta/50 hover:bg-cm-magenta/10",
  amber: "border-cm-amber/25 text-cm-amber hover:border-cm-amber/50 hover:bg-cm-amber/10",
  rose: "border-cm-rose/25 text-cm-rose hover:border-cm-rose/50 hover:bg-cm-rose/10",
  muted: "border-cm-contrast/10 text-cm-muted hover:border-cm-contrast/20 hover:bg-cm-contrast/5",
};

function fmtDur(s?: number | null): string {
  if (s == null) return "—";
  return `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, "0")}`;
}

function fmtDate(s?: string | null): string {
  if (!s) return "—";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString();
}

/** Real, non-fabricated facts about the current track (Track + fetched Profile). */
type FactRow = { key?: string; label: string; value: string; tone: ChipTone; color?: string; hint?: string; busy?: boolean };
function trackFacts(t: Track, p: Profile | null, keyFormat: KeyFormat, therapy = false, extra: FactRow[] = []): FactRow[] {
  const rows: FactRow[] = [];
  const bpm = effectiveBpm(t);
  if (bpm != null) rows.push({ label: "BPM", value: bpm.toFixed(0), tone: "blue", color: bpmColor(bpm) });
  if (shownKey(t)) rows.push({ label: "Key", value: formatKey(shownKey(t), null, keyFormat), tone: "violet", color: keyColor(shownKey(t)) });
  rows.push(...extra);   // the measured facts, right after the measured tempo and key
  if (t.genre) rows.push({ label: "Είδος", value: t.genre, tone: "cyan" });
  if (t.duration != null) rows.push({ label: "Διάρκεια", value: fmtDur(t.duration), tone: "cyan" });
  if (t.year != null) rows.push({ label: "Έτος", value: String(t.year), tone: "muted" });
  if (t.label) rows.push({ label: "Δισκογραφική", value: t.label, tone: "muted" });
  rows.push({ label: "Μορφή", value: t.extension.replace(/^\./, "").toUpperCase(), tone: "muted" });
  if (t.bitrate != null) rows.push({ label: "Bitrate", value: `${Math.round(t.bitrate / 1000)} kbps`, tone: "muted" });
  rows.push({ label: "Παίχτηκε", value: `${t.play_count}×`, tone: t.play_count > 0 ? "amber" : "muted" });
  if (t.last_played_at) rows.push({ label: "Τελευταίο play", value: fmtDate(t.last_played_at), tone: "amber" });
  const st = p?.personal_status ?? t.personal_status;
  if (st) rows.push({ label: "Κατάσταση", value: statusLabel(st), tone: "chartreuse" });
  const role = p?.set_role ?? t.set_role;
  if (role && !therapy) rows.push({ label: "Ρόλος", value: roleParts(role).map(valueLabel).join(", "), tone: "blue" });
  return rows;
}

type TaggingQueueProps = { embedded?: false; shown?: never } | { embedded: true; shown: boolean };

export default function TaggingQueue({ embedded = false, shown: splitVisible }: TaggingQueueProps = {}) {
  const [keyFormat] = usePref("keyFormat");
  const [excerptsOpen, setExcerptsOpen] = useState(false);
  // The queue the page opens on is Settings › «Προεπιλεγμένη ουρά» («Χωρίς χαρακτηρισμό» unless changed).
  // The page opens as it was left (the owner, 2026-12-05): the queue, the folder and the order are a preference, kept
  // per profile. Before any choice, the queue is the Settings default.
  const [remembered] = useState(() => rememberedQueue(getPref("tagQueue"), getPref("libraryProfile")));
  const [queue, setQueue] = useState<string>(() => remembered?.queue ?? getPref("defaultQueue"));
  const [folder, setFolder] = useState(remembered?.folder ?? "");
  const [folders, setFolders] = useState<FolderCount[]>([]);
  const [shuffle, setShuffle] = useState(remembered?.shuffle ?? false);
  // Written on a change only: a visit that changes nothing saves nothing.
  const choicesMounted = useRef(false);
  useEffect(() => {
    if (!choicesMounted.current) { choicesMounted.current = true; return; }
    setPref("tagQueue", { profile: getPref("libraryProfile"), queue, folder, shuffle });
  }, [queue, folder, shuffle]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [hasMore, setHasMore] = useState(false);
  // The queue size at load (the loaded rows are only the pages fetched so far).
  const [queueTotal, setQueueTotal] = useState<number | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [loadingPreset, setLoadingPreset] = useState(false);
  // One page request at a time; a new load bumps the generation so late pages are dropped.
  const pageInFlight = useRef(false);
  const loadGeneration = useRef(0);
  const [idx, setIdx] = useState(0);
  const [flash, setFlash] = useState<string>("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [notes, setNotes] = useState("");
  const [trackTags, setTrackTags] = useState<Tag[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [qmOpen, setQmOpen] = useState(false);
  useEffect(() => {
    if (embedded && !splitVisible) setQmOpen(false);
  }, [embedded, splitVisible]);
  const [facetBusy, setFacetBusy] = useState(false);
  const { facets, loaded: facetsLoaded } = useFacets();
  const filters = queueFilters(facets);
  const query = queueQuery(queue, folder);
  const facetKeys = new Set(facets.map(f => f.key));
  // The page remounts on a profile switch, so reading the pref here is enough.
  const therapy = getPref("libraryProfile") === "therapy";
  const { play, load: loadDeck } = usePlayer();
  const twoDeck = useTwoDeck();

  // Pages of QUEUE_PAGE by keyset (after = last loaded id), so tagging that shrinks
  // the queue never skips a track. Shuffle loads every page first, then shuffles once.
  const load = useCallback(async (q: string, random: boolean) => {
    const generation = ++loadGeneration.current;
    pageInFlight.current = true;
    setQueueTotal(null);
    api.trackCount(q)
      .then(({ count }) => { if (generation === loadGeneration.current) setQueueTotal(count); })
      .catch(() => { /* the header falls back to the loaded pages */ });
    try {
      let rows: Track[] = [];
      let page: Track[];
      do {
        page = await api.listTracks(q, QUEUE_PAGE, 0, rows.length ? rows[rows.length - 1].id : undefined);
        if (generation !== loadGeneration.current) return;
        rows = appendPage(rows, page);
      } while (random && hasMorePages(page));
      setTracks(random ? shuffled(rows) : rows);
      setHasMore(!random && hasMorePages(page));
      setIdx(0);
    } catch (e) {
      if (generation === loadGeneration.current) toast.error(apiMessage(e));
    } finally {
      if (generation === loadGeneration.current) pageInFlight.current = false;
    }
  }, []);

  useEffect(() => {
    load(query, shuffle);
  }, [query, shuffle, load]);

  // Near the end of the loaded rows, fetch the next page (never while one is in flight).
  useEffect(() => {
    if (!shouldFetchNextPage({ idx, loaded: tracks.length, hasMore, inFlight: pageInFlight.current, shuffle })) return;
    const generation = loadGeneration.current;
    pageInFlight.current = true;
    api.listTracks(query, QUEUE_PAGE, 0, tracks[tracks.length - 1].id)
      .then(page => {
        if (generation !== loadGeneration.current) return;
        setTracks(loaded => appendPage(loaded, page));
        setHasMore(hasMorePages(page));
      })
      .catch(e => {
        if (generation !== loadGeneration.current) return;
        const cursorGone = errorStatus(e) === 404;
        if (cursorGone) {
          toast.info(apiMessage(e));
          void load(query, false);
        } else {
          toast.error(apiMessage(e));
        }
      })
      .finally(() => {
        if (generation === loadGeneration.current) pageInFlight.current = false;
      });
  }, [idx, tracks, hasMore, shuffle, query, load]);

  useEffect(() => {
    api.listFolders().then(list => {
      const usable = list.filter(f => queryableFolder(f.path));
      setFolders(usable);
      // A remembered folder that is gone would leave an empty queue under a blank picker.
      setFolder(current => (current && !usable.some(f => f.path === current) ? "" : current));
    }).catch(() => {});
  }, []);
  // Built once per folder list, never per render: with a few thousand folders the list cost every render of the page
  // tens of milliseconds, and beside «Αρχεία» every Library render (a view switch) paid it (2026-12-14).
  const folderItems = useMemo(() => folders.map(f => (
    <SelectItem key={f.path} value={f.path}>{f.path} ({FOLDER_COUNT.format(f.count)})</SelectItem>
  )), [folders]);

  const current = tracks[idx];
  const currentBpm = effectiveBpm(current);
  // The measured facts («Mix», «Μεγαλύτερο break») of the track on screen; therapy's page is unchanged.
  const measuredFacts = useMeasuredFacts(therapy ? null : current ?? null);
  const measuredRows = therapy ? [] : measuredRailRows(measuredFacts.readiness, measuredFacts.longest);
  const currentId = current?.id;
  const [hintsOn] = usePref("ratingHints");
  const hints = useRatingHints(currentId, hintsOn && !therapy)?.hints;
  const currentIdRef = useRef(currentId);
  currentIdRef.current = currentId;
  // Controller browse: the cursor is the queue position (move = previous / next).
  const browse = useBrowseList("tagging-queue", {
    rows: () => !embedded || splitVisible ? tracks : [],
    onCursor: (_track, index) => setIdx(index),
  }, currentId, !embedded || splitVisible);
  useLayoutEffect(() => {
    if (!splitVisible) return;
    setTaggingShown(true);
    const releaseFocus = holdBrowseFocus("tagging-queue");
    return () => {
      setTaggingShown(false);
      releaseFocus();
    };
  }, [splitVisible]);
  // Read at dispatch time so a key or a portalled control cannot rate during a hide or close.
  const canRate = useCallback(() => !embedded || taggingShown(), [embedded]);
  const listen = (deck: DeckId) => {
    if (current && !loadDeck(deck, current, { play: true, ifIdle: true })) toast.info(`Το Deck ${deck} παίζει — δεν φορτώθηκε`);
  };

  // A profile write elsewhere (a pad bank, a deck's fast rating, this page's own keys): patch its queue row (the status
  // guard falls back to it) and, for the current track, the meters (notes in progress stay untouched). An event without
  // the written fields is read back from the API.
  useEffect(() => {
    function onProfileUpdated(e: Event) {
      const detail = (e as CustomEvent<Partial<ProfileUpdatedDetail>>).detail;
      const trackId = detail?.trackId;
      if (trackId == null) return;
      const patch = detail?.patch;
      if (patch) {
        setTracks(rows => patchQueueRow(rows, trackId, patch));
        if (currentIdRef.current === trackId) setProfile(p => (p?.track_id === trackId ? { ...p, ...patch } : p));
        return;
      }
      api.getTrack(trackId).then(d => {
        setTracks(rows => patchQueueRow(rows, trackId, queueRowFields(d.profile)));
        if (currentIdRef.current === trackId) setProfile(d.profile);
      }).catch(() => {});
    }
    window.addEventListener("cratemind:profile-updated", onProfileUpdated);
    return () => window.removeEventListener("cratemind:profile-updated", onProfileUpdated);
  }, []);

  // A manual «×½ / ×2» (here, on a deck or in the Library) patches the queue row's BPM.
  useEffect(() => {
    function onBpmUpdated(e: Event) {
      const detail = (e as CustomEvent<BpmUpdatedDetail>).detail;
      if (detail) setTracks(rows => patchQueueRow(rows, detail.trackId, detail.fields));
    }
    window.addEventListener(BPM_UPDATED, onBpmUpdated);
    return () => window.removeEventListener(BPM_UPDATED, onBpmUpdated);
  }, []);

  // Fetch the full profile for the current track so the meters reflect canonical
  // energy/darkness/confidence and the notes field reflects saved notes.
  useEffect(() => {
    if (currentId == null) {
      setProfile(null);
      setNotes("");
      return;
    }
    let alive = true;
    setTrackTags([]);
    setTagInput("");
    api
      .getTrack(currentId)
      .then((d) => {
        if (alive) {
          setProfile(d.profile);
          setTrackTags(d.tags);
          setNotes(d.profile?.notes ?? "");
        }
      })
      .catch(() => {
        if (alive) {
          setProfile(null);
          setNotes("");
        }
      });
    return () => {
      alive = false;
    };
  }, [currentId]);

  const apply = useCallback(
    async (patch: Partial<Profile>, label: string) => {
      if (!current || !canRate()) return;
      await api.updateProfile(current.id, patch);
      setTracks(rows => patchQueueRow(rows, current.id, patch));
      setFlash(`${current.title || current.file_name}: ${label}`);
      // A deck holding this track (its fast rating, the single deck's badge) shows the write too.
      announceProfile(current.id, patch);
    },
    [current, canRate],
  );

  // Same write as the keyboard (apply → api.updateProfile + flash), plus an
  // optimistic local-profile merge so the on-screen meters/insight update live.
  const rate = useCallback(
    (patch: Partial<Profile>, label: string) => {
      if (!canRate()) return;
      void apply(patch, label).catch(e => toast.error((e as Error).message));
      setProfile((p) => ({ ...(p ?? { track_id: currentId ?? 0 }), ...patch }) as Profile);
    },
    [apply, currentId, canRate],
  );

  const saveNotes = useCallback(() => {
    if (!current || !canRate()) return;
    if ((profile?.notes ?? "") === notes) return;
    api.updateProfile(current.id, { notes });
    setProfile((p) => (p ? { ...p, notes } : p));
    setFlash(`${current.title || current.file_name}: σημειώσεις`);
  }, [current, profile, notes, canRate]);

  async function toggleFacet(_facet: Facet, value: FacetValue, next: boolean) {
    if (!current || !canRate()) return;
    const trackId = current.id;
    setFacetBusy(true);
    try {
      await api.batchEdit({ track_ids: [trackId], ...(next ? { add_tag_ids: [value.id] } : { remove_tag_ids: [value.id] }) });
      notifyFacetsChanged();
      const d = await api.getTrack(trackId);
      if (currentIdRef.current !== trackId) return;
      setTrackTags(d.tags);
      setProfile(d.profile);
      setFlash(`${current.title || current.file_name}: ${value.value}`);
    } catch (error) {
      toast.error(apiMessage(error));
    } finally {
      setFacetBusy(false);
    }
  }

  const move = useCallback(
    (delta: number) => {
      setIdx((i) => Math.min(Math.max(i + delta, 0), Math.max(tracks.length - 1, 0)));
    },
    [tracks.length],
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!isTaggingScreen(window.location.pathname) || e.defaultPrevented || e.isComposing || isTypingTarget(e.target)) return;
      // Option + digit (Alt on Windows) writes energy (the band 1–5; a DJ's 6–8 the melody band; therapy 1–10) even while the plain digits jump to a loaded deck's cues.
      if (e.altKey) {
        const energy = optionDigitAction(e);
        if (energy && current) { apply(energy.patch, energy.label); e.preventDefault(); }
        return;
      }
      if (e.ctrlKey || e.metaKey) return;
      // The physical digit: with Shift held, e.key is "#" but e.code is still "Digit3". A Greek layout types «κ» on the K key.
      const k = digitFromEvent(e) ?? letterFromEvent(e) ?? e.key;
      // An active deck reserves 1–8 for cue jumps (DJ profile), including currently empty pads.
      if (isCueJumpKey(k, e.shiftKey, hasPlaybackKeyOwner())) return;
      if (!current) return;

      // The key table is shared with the controller's pad banks (lib/tagKeys.ts).
      const tag = tagKeyAction(k, e.shiftKey);
      if (tag) {
        // Therapy shows a DJ weapon as approved; «A» on it must not silently overwrite the weapon.
        // Until this track's profile loads, the queue row holds its stored status.
        const shownStatus = profile?.track_id === current.id ? profile.personal_status : current.personal_status;
        const shownOnly = writesOnlyShownStatus(shownStatus, tag.patch.personal_status);
        if (shownOnly) { e.preventDefault(); return; }
        if (tag.optimistic) rate(tag.patch, tag.label);
        else apply(tag.patch, tag.label);
        e.preventDefault();
        return;
      }
      switch (k.toLowerCase()) {
        case "j": move(1); break;
        case "k": move(-1); break;
        default: return;
      }
      e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, profile, apply, rate, move]);

  // The hero's menu: the queue is the editor, so status goes through `rate` (with its keys) and there is no «Επεξεργασία».
  const { menu: trackMenu, dialogs: trackMenuDialogs } = useTrackMenu({
    setStatus: (_track, status) => rate({ personal_status: status }, statusLabel(status)),
    statusKeys: { weapon: "W", approved: "A", avoid: "X" },
  });
  const heroSubject = (): TrackMenuSubject | null => current ? {
    kind: "track",
    // Until this track's profile loads, the queue row holds its stored status.
    track: { ...current, personal_status: profile?.track_id === current.id ? profile.personal_status : current.personal_status },
  } : null;

  const counts = queueCounts({ idx, loaded: current ? tracks.length : 0, total: queueTotal, hasMore });
  const showProgress = PROGRESS_QUEUE.test(queue);

  // Progress against the folder-scoped library; refreshed after each write (flash) and on queue change.
  useEffect(() => {
    if (!showProgress) { setProgress(null); return; }
    let alive = true;
    Promise.all([api.trackCount(queueQuery("", folder)), api.trackCount(queueQuery(queue, folder))])
      .then(([all, left]) => { if (alive) setProgress({ done: Math.max(all.count - left.count, 0), total: all.count }); })
      .catch(() => {});
    return () => { alive = false; };
  }, [showProgress, queue, folder, flash]);

  async function loadPreset() {
    setLoadingPreset(true);
    try {
      await api.loadFacetPreset("therapy");
      notifyFacetsChanged();
    } catch (error) {
      toast.error(apiMessage(error));
    } finally {
      setLoadingPreset(false);
    }
  }

  /** A field of the current track as shown: its loaded profile, and the queue row until that is in. */
  const shown = <K extends "energy" | "darkness" | "melody" | "set_role">(key: K): Profile[K] | Track[K] | undefined =>
    current && profile?.track_id === current.id && profile[key] !== undefined ? profile[key] : current?.[key];
  const shownStatus = current && profile?.track_id === current.id ? profile.personal_status : current?.personal_status;
  const therapyStatuses = statusValues("therapy");
  const therapyStatus = editorStatus(shownStatus, "therapy");

  const actionButton = (a: Action) => {
    if (!current) return null;
    const Icon = a.icon;
    const selected = a.on === true && (a.patch.personal_status !== undefined || profile?.track_id === current.id);
    // The deck's capture-phase O takes precedence over the opener role while it owns playback keys.
    const keyHint = a.hint === "O" && hasPlaybackKeyOwner() ? undefined : a.hint;
    const tip = a.hint ? <TipWithKey shortcut={keyHint}>{a.meaning ?? a.label}</TipWithKey> : a.meaning;
    return (
      <Tip key={a.label} text={tip}>
      <button
        type="button"
        onClick={() => rate(a.patch, a.flash)}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") e.stopPropagation();
        }}
        aria-pressed={selected}
        title={tip ? undefined : a.label}
        className={cn(
          "relative flex cursor-pointer flex-col items-start gap-2 rounded-xl border bg-cm-panel-2/40 p-3 text-left transition-[background-color,border-color,box-shadow,scale] duration-150 ease-out motion-reduce:transition-none motion-safe:active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/70",
          ACTION_TONE[a.tone],
          selected && "border-current bg-current/15 ring-1 ring-current/40 hover:border-current hover:bg-current/20",
        )}
      >
        <Icon aria-hidden="true" className="h-4 w-4" />
        <span className="flex w-full min-w-0 items-center gap-2 text-ui font-semibold leading-tight text-cm-text">
          {a.label}
          {selected && <CheckCircle2 aria-hidden="true" className="ml-auto h-3.5 w-3.5 shrink-0" />}
        </span>
        {keyHint && <Kbd className="absolute right-2 top-2">{keyHint}</Kbd>}
      </button>
      </Tip>
    );
  };

  /** A DJ rating in bands (lib/tasteProfile.ts): a press stores the band's value, a press on the lit band clears. */
  const bandPanel = (scale: BandScale, Icon: ComponentType<{ className?: string }>, iconClass: string) => {
    const value = shown(scale);
    const label = scale === "energy" ? "Ενέργεια" : scale === "darkness" ? "Σκοτεινότητα" : "Μελωδία";
    return (
      <GlassPanel key={scale} className="p-4">
        <div className="mb-2 flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 micro-label text-cm-faint">
            <Icon className={cn("h-3 w-3", iconClass)} />
            {label}
          </span>
          <span className={cn("min-w-0 text-right text-xs", value == null && hints?.[scale] ? "text-cm-faint" : "text-cm-text")}>
            {meterCaption(scale, value, hints?.[scale])}
          </span>
        </div>
        <BandMeter scale={scale} layout="labelled" label={label} value={value} hint={hints?.[scale]} className="w-full"
          onChange={(band) => { const action = bandAction(scale, band, "dj"); rate(action.patch, action.label); }} />
      </GlassPanel>
    );
  };

  // Celebrate only a queue confirmed empty after a write on this page (flash), never a cold load or a load in flight.
  const emptyQueue = (
    <EmptyState icon={CheckCircle2} title="Άδεια ουρά" celebrate={flash !== "" && (queueTotal === 0 || (tracks.length > 0 && !current))} className="w-full">
      Δεν μένει κομμάτι για χαρακτηρισμό εδώ.
    </EmptyState>
  );

  const queuePosition = (
    <div className="min-w-36">
      <div className="flex items-baseline justify-end gap-2">
        <span className="micro-label text-cm-faint">Απομένουν</span>
        <span className="font-mono text-xl font-semibold tabular-nums text-cm-cyan [text-shadow:0_0_14px_oklch(from_var(--cm-cyan)_l_c_h/0.45)]">{counts.remaining}</span>
      </div>
      {progress && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-cm-track" aria-hidden="true">
          <div
            className="h-full origin-left rounded-full bg-cm-cyan transition-transform duration-300 ease-out motion-reduce:transition-none"
            style={{ transform: `scaleX(${progress.done / Math.max(1, progress.total)})` }}
          />
        </div>
      )}
      <div className="mt-1 text-right font-mono text-2xs tabular-nums text-cm-faint">
        {current ? `Track ${counts.position}` : "—"}
        {progress ? ` · ${progressLine(progress.done, progress.total)}` : ""}
      </div>
    </div>
  );
  const folderSelect = (
    <Select value={folder || ALL_FOLDERS} onValueChange={v => setFolder(v === ALL_FOLDERS ? "" : v)}>
      <SelectTrigger size="sm" className={cn("h-7 max-w-[320px] text-xs", embedded && "min-w-0 max-w-full")} aria-label="Από φάκελο">
        <SelectValue placeholder="Από φάκελο…" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_FOLDERS}>Όλοι οι φάκελοι</SelectItem>
        {folderItems}
      </SelectContent>
    </Select>
  );
  const queueControls = (
    <div className="flex flex-wrap items-center gap-2">
      {filters.map((f) => (
        <SmartChip
          key={f.q}
          tone="muted"
          icon={FILTER_ICONS[f.q] ?? Tags}
          active={queue === f.q}
          onClick={() => setQueue(f.q)}
        >
          {f.label}
        </SmartChip>
      ))}
      <span className="mx-1 h-4 w-px bg-cm-contrast/10" />
      <SmartChip
        tone="muted"
        icon={Shuffle}
        active={shuffle}
        onClick={() => setShuffle((s) => !s)}
      >
        Τυχαία σειρά
      </SmartChip>
      {folderSelect}
    </div>
  );
  const queueNavigation = (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="sm" onClick={() => move(-1)} disabled={!current || idx === 0}>
        <ChevronLeft className="h-4 w-4" />
        Προηγούμενο
      </Button>
      <Button variant="outline" size="sm" onClick={() => move(1)} disabled={!current || idx >= tracks.length - 1}>
        Επόμενο
        <ChevronRight className="h-4 w-4" />
      </Button>
    </div>
  );
  const queueManagement = (
    <Popover open={qmOpen} onOpenChange={setQmOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          <SlidersHorizontal />
          Διαχείριση ουράς
          <ChevronDown className="size-3 text-cm-faint" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className={cn("w-72 p-2", embedded && "max-h-(--radix-popover-content-available-height) overflow-y-auto")}>
        <div className="px-2 pb-1.5 micro-label text-cm-faint">Ουρές</div>
        <div className="flex flex-col gap-0.5">
          {filters.map((f) => {
            const Icon = FILTER_ICONS[f.q] ?? Tags;
            const active = queue === f.q;
            return (
              <button
                key={f.q}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setQueue(f.q);
                  setQmOpen(false);
                }}
                className="menu-item flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm text-cm-muted transition"
              >
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  {f.label}
                </span>
                {active && <CheckCircle2 className="h-3.5 w-3.5" />}
              </button>
            );
          })}
        </div>
        <div className="mt-2 border-t border-cm-contrast/10 pt-2">
          <div className="px-2 pb-1.5 micro-label text-cm-faint">Σειρά</div>
          <button
            type="button"
            onClick={() => setShuffle((s) => !s)}
            aria-pressed={shuffle}
            className="menu-item flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm text-cm-muted transition"
          >
            <span className="flex items-center gap-2">
              <Shuffle className="h-3.5 w-3.5" />
              Τυχαία σειρά
            </span>
            {shuffle && <CheckCircle2 className="h-3.5 w-3.5" />}
          </button>
        </div>
        {embedded && <div className="mt-2 border-t border-cm-contrast/10 px-2 pt-2">
          <div className="pb-1.5 micro-label text-cm-faint">Από φάκελο</div>
          {folderSelect}
        </div>}
      </PopoverContent>
    </Popover>
  );
  const railCards = (
    <div className="flex shrink-0 flex-col gap-3">
    {/* The keys live in the shortcuts window, which follows where you are (the owner, 2026-12-12). */}
    <GlassPanel className="p-4">
      <div className="mb-2 micro-label text-cm-faint">Πληκτρολόγιο</div>
      <button type="button" data-tag-shortcuts onClick={() => openShortcuts()}
        className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border border-cm-border px-3 py-2 text-left text-sm text-cm-text transition-colors hover:bg-cm-contrast/5 focus-visible:outline-2 focus-visible:outline-cm-cyan">
        <span className="flex items-center gap-2"><Keyboard aria-hidden="true" className="size-4 text-cm-muted" />Συντομεύσεις πληκτρολογίου</span>
        <Kbd>?</Kbd>
      </button>
    </GlassPanel>

    {current && (
      <GlassPanel className="p-4">
        <div className="mb-2 flex items-center gap-2 micro-label text-cm-faint">
          <Activity className="h-3.5 w-3.5" />
          Στοιχεία track
        </div>
        <div className="divide-y divide-cm-contrast/6">
          {trackFacts(current, profile, keyFormat, therapy, measuredRows).map((f) => (
            <Tip key={f.key ?? f.label} text={f.hint} side="left">
              <div aria-busy={f.busy || undefined}><IntelRow label={f.label} value={f.value} tone={f.tone} valueColor={f.color} /></div>
            </Tip>
          ))}
        </div>
      </GlassPanel>
    )}


    </div>
  );

  return (
    <div data-tagging-embedded={embedded || undefined}
      inert={embedded && !splitVisible}
      className={embedded ? "@container/tagging flex h-full min-h-0 min-w-0 flex-col" : "flex h-full flex-col"} {...browse.bind}>
      {(!embedded || splitVisible) && trackMenuDialogs}
      {!embedded && <PageHeader
        icon={ClipboardCheck}
        title="Χαρακτηρισμός tracks"
        subtitle="Δώσε σε κάθε κομμάτι τις τιμές του, γρήγορα και με το πληκτρολόγιο."
        actions={
        <div className="flex flex-wrap items-center gap-4">
          {queuePosition}

          {queueNavigation}
          {queueManagement}
        </div>
        }
      />}

      {embedded && splitVisible && (
        <header data-tagging-split-head
          className="cm-page-header panel-head-edge flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-t-2xl bg-cm-bg px-4 pt-3.5 pb-4">
          <div className="flex min-w-0 flex-1 basis-52 items-center gap-3">
            <div aria-hidden className="grid size-8 shrink-0 place-items-center rounded-md bg-cm-contrast/6 text-cm-muted ring-1 ring-cm-contrast/10 ring-inset">
              <ClipboardCheck className="size-4" />
            </div>
            <div className="min-w-0">
              <h2 className="title-display text-xl leading-7 text-cm-text">Αξιολόγηση</h2>
              <p className="text-xs leading-5 text-pretty text-cm-muted">
                Όσο είναι ανοιχτή η Αξιολόγηση, τα plays δεν καταγράφονται στο «Ιστορικό».
              </p>
            </div>
          </div>
          {queuePosition}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {queueNavigation}
            {queueManagement}
          </div>
        </header>
      )}

      <div className="flex min-h-0 flex-1">
        <section data-tagging-scroll={embedded || undefined} aria-label={embedded ? "Αξιολόγηση" : "Χαρακτηρισμός κομματιών"}
          className={cn("scroll-fade-y min-w-0 flex-1 overflow-y-auto", embedded ? "p-4 wrap-anywhere" : "p-6")}>
          {/* At most 1,200 px wide and centred: on a wide screen the card and the grids stretched too far. */}
          <div className="mx-auto flex min-h-full w-full max-w-[1200px] flex-col gap-5">
          {!embedded && queueControls}

          {therapy && facetsLoaded && facets.length === 0 && (
            <EmptyState icon={Tags} title="Δεν υπάρχει λεξιλόγιο ακόμη" className="w-full">
              <p>Δεν υπάρχει λεξιλόγιο ακόμη. Φόρτωσε το προτεινόμενο λεξιλόγιο μουσικοθεραπείας για να ξεκινήσεις.</p>
              <Button className="mt-3" size="sm" disabled={loadingPreset} onClick={() => void loadPreset()}>
                Φόρτωση προτεινόμενου λεξιλογίου
              </Button>
            </EmptyState>
          )}

          {current ? (
            <>
              <ActionContextMenu menu={trackMenu} pick={heroSubject}>
              <div>
              <GlassPanel strong className="glow-violet p-6">
                <div className="flex flex-wrap items-center gap-6">
                  <div className="relative shrink-0">
                    <Artwork seed={current.id} revision={current.modified_time} size={150} circle className="glow-cyan h-[150px] w-[150px] ring-2 ring-cm-cyan/40" />
                  </div>

                  <div className="min-w-0 flex-1 basis-48">
                    <div className="truncate text-2xl font-semibold tracking-tight text-cm-text">
                      {current.title || current.file_name}
                    </div>
                    <div className="mt-0.5 text-base text-cm-magenta">{current.artist || "Άγνωστος καλλιτέχνης"}</div>
                    {current.album && <div className="mt-0.5 truncate text-sm text-cm-faint">{current.album}</div>}

                    <div className="mt-3 flex flex-wrap items-center gap-2 font-mono">
                      {/* BPM and key as pills filled with their own colour (the Library table's key look); ×½ / ×2 and the file
                          format are not shown here (the deck menu's «BPM» and the Library inspector keep ×½ / ×2). */}
                      {currentBpm != null && bpmColor(currentBpm)
                        ? <span data-bpm-pill style={{ backgroundColor: bpmColor(currentBpm) }} className="rounded-md px-2 text-ui font-bold leading-6 tabular-nums text-black/85 light:text-white">{currentBpm.toFixed(0)} BPM</span>
                        : <SmartChip tone="muted">χωρίς BPM</SmartChip>}
                      {keyColor(shownKey(current))
                        ? <KeyPill track={current} format={keyFormat} className="rounded-md px-2 text-ui leading-6" />
                        : <SmartChip tone="muted">{shownKey(current) ? <KeyLabel track={current} format={keyFormat} /> : "χωρίς key"}</SmartChip>}
                    </div>
                  </div>

                  <div className={cn("ml-auto flex items-center gap-2", embedded ? "min-w-0 flex-wrap" : "shrink-0")}>
                    <Tip text={<TipWithKey shortcut="K">Προηγούμενο κομμάτι</TipWithKey>}>
                    <button
                      onClick={() => move(-1)}
                      aria-label="Προηγούμενο track (K)"
                      className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border surface-field text-cm-muted transition-[border-color,color,scale] duration-150 ease-out hover:border-cm-contrast/20 hover:text-cm-text motion-safe:active:scale-[0.94] motion-reduce:transition-none"
                    >
                      <SkipBack className="h-4 w-4" />
                    </button>
                    </Tip>
                    {twoDeck ? (["A", "B"] as const).map(deck => (
                      <SpecularButton
                        key={deck}
                        size="lg"
                        onClick={() => listen(deck)}
                        title={`Ακρόαση στο Deck ${deck}`}
                        aria-label={`Ακρόαση στο Deck ${deck}`}
                      >
                        <Play className="h-4 w-4" />
                        Ακρόαση {deck}
                      </SpecularButton>
                    )) : (
                      <SpecularButton
                        size="lg"
                        onClick={() => play(current)}
                        title="Ακρόαση (μετά Space για play/pause)"
                      >
                        <Play className="h-4 w-4" />
                        Ακρόαση
                      </SpecularButton>
                    )}
                    <Tip text={<TipWithKey shortcut="J">Επόμενο κομμάτι</TipWithKey>}>
                      <button
                        onClick={() => move(1)}
                        aria-label="Επόμενο track (J)"
                        className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border surface-field text-cm-muted transition-[border-color,color,scale] duration-150 ease-out hover:border-cm-contrast/20 hover:text-cm-text motion-safe:active:scale-[0.94] motion-reduce:transition-none"
                      >
                        <SkipForward className="h-4 w-4" />
                      </button>
                    </Tip>
                  </div>
                </div>

                <div data-tagging-waveform className="mx-auto mt-5 h-12 w-full max-w-[800px]">
                  <TrackWaveform trackId={current.id} sourceRevision={current.modified_time} className="h-full" />
                </div>
                {!therapy && (!embedded || splitVisible) && (
                  <TrackExcerpts track={current} open={excerptsOpen} onOpenChange={setExcerptsOpen} />
                )}
              </GlassPanel>
              </div>
              </ActionContextMenu>

              {flash && (
                <div className="-mt-1 flex justify-center">
                  <span
                    key={flash}
                    className="cm-flash glow-cyan inline-flex items-center gap-1.5 rounded-full border border-cm-cyan/30 bg-cm-cyan/12 px-3 py-1 font-mono text-xs text-cm-cyan"
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    {flash}
                  </span>
                </div>
              )}

              <div className={cn("grid grid-cols-1 items-start gap-4",
                embedded ? "@min-[60rem]/tagging:grid-cols-2" : "xl:grid-cols-2")}>
                <div className="@container min-w-0 space-y-4">
              {therapy ? <>
              <div className="grid grid-cols-2 gap-2.5 @[22rem]:grid-cols-3">
                {profileActions(true, shownStatus).map(actionButton)}
              </div>

              <div className="grid grid-cols-1 gap-4">
                <GlassPanel className="p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 micro-label text-cm-faint">
                      <Zap className="h-3 w-3 text-cm-chartreuse" />
                      {axisLabel("energy")}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-cm-text">{profile?.energy ?? current.energy ?? "—"}</span>
                  </div>
                  <Segmented
                    value={profile?.energy ?? current.energy}
                    ramp="energy"
                    ariaLabel={fieldLabel("energy")}
                    onChange={(v) => rate({ energy: v }, `${fieldLabel("energy")} ${v}`)}
                  />
                </GlassPanel>

                <GlassPanel className="p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 micro-label text-cm-faint">
                      <Sun className="h-3 w-3 text-cm-cyan" />
                      {axisLabel("valence")}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-cm-text">{profile?.valence ?? current.valence ?? "—"}</span>
                  </div>
                  <Segmented
                    value={profile?.valence ?? current.valence}
                    tone="cyan"
                    ariaLabel={fieldLabel("valence")}
                    onChange={(v) => rate({ valence: v }, `${fieldLabel("valence")} ${v}`)}
                  />
                </GlassPanel>
                <GlassPanel className="p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 micro-label text-cm-faint">
                      <ShieldCheck className="h-3 w-3 text-cm-amber" />
                      Σιγουριά
                    </span>
                    <span className="font-mono text-xs tabular-nums text-cm-text">{profile?.confidence ?? "—"}</span>
                  </div>
                  <Segmented
                    value={profile?.confidence}
                    max={5}
                    tone="amber"
                    ariaLabel="σιγουριά"
                    onChange={(v) => rate({ confidence: v }, `σιγουριά ${v}`)}
                  />
                </GlassPanel>
                {numFields().filter(f=>!['energy','darkness','valence','confidence'].includes(f.key)).map(f=>{
                  const Icon = RATING_ICONS[f.key] ?? Activity;
                  return (
                  <GlassPanel key={f.key} className="p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 micro-label text-cm-faint"><Icon className="h-3 w-3 text-cm-cyan"/>{f.label}</span>
                      <span className="font-mono text-xs tabular-nums text-cm-text">{(profile?.[f.key] as number | undefined) ?? '—'}</span>
                    </div>
                    <Segmented value={profile?.[f.key] as number | undefined} max={f.max} tone="cyan" ariaLabel={f.label} onChange={v=>rate({[f.key]:v},`${f.label} ${v}`)}/>
                  </GlassPanel>
                  );
                })}
              </div>
              </> : <>
              {/* The DJ profile's fast path: status, then energy, darkness and melody in bands; then the role and the sub-genre. */}
              <h2 className="micro-label text-cm-faint">{GROUP_LABEL.fast}</h2>
              <div>
                <div className="mb-1.5 micro-caption text-cm-faint">Κατάσταση</div>
                <div className="grid grid-cols-2 gap-2.5 @[22rem]:grid-cols-4">
                  {profileActions(false, shownStatus).map(actionButton)}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4">
                {bandPanel("energy", Zap, "text-cm-chartreuse")}
                {bandPanel("darkness", Moon, "text-cm-violet")}
                {bandPanel("melody", Music2, "text-cm-cyan")}
              </div>
              <h2 className="micro-label text-cm-faint">{GROUP_LABEL.role}</h2>
              <div>
                <div className="mb-1.5 micro-caption text-cm-faint">Ρόλος στο set</div>
                <div className="grid grid-cols-2 gap-2.5 @[22rem]:grid-cols-4">
                  {roleActions(shown("set_role") as string | null | undefined).map(actionButton)}
                </div>
                {oldRoleText(shown("set_role") as string | null | undefined) && (
                  <Tip text={OLD_ROLE_MEANING}>
                    <p className="mt-2 text-2xs text-cm-faint">Παλιός ρόλος: {oldRoleText(shown("set_role") as string | null | undefined)}</p>
                  </Tip>
                )}
              </div>
              <GlassPanel className="p-4">
                <ProfileSelect label="Υποείδος" value={profile?.psy_substyle??''} placeholder={current?.artist_substyle ? `${valueLabel(current.artist_substyle)} · από καλλιτέχνη` : undefined} options={profile?.psy_substyle&&!SUBSTYLES.includes(profile.psy_substyle)?[profile.psy_substyle,...SUBSTYLES]:SUBSTYLES} info={SUBSTYLE_INFO} icons={SUBSTYLE_ICON} onChange={v=>rate({psy_substyle:v},valueLabel(v))}/>
              </GlassPanel>
              </>}
                </div>

                <div className="min-w-0 space-y-4">
                  {/* Therapy keeps its status panel; a DJ's status and sub-genre sit in their groups on the left, and this column is «Προαιρετικά». */}
                  {therapy ? <GlassPanel className="space-y-4 p-4">
                    <h2 className="micro-label text-cm-faint">Κατάσταση</h2>
                    <div className="grid grid-cols-2 gap-3">
                      <ProfileSelect label="Κατάσταση" value={therapyStatuses.some(status => status === therapyStatus) ? therapyStatus : ""} options={therapyStatuses} placeholder="—" format={v=>statusLabel(v)} onChange={v=>rate({personal_status:v},statusLabel(v))}/>
                    </div>
                  </GlassPanel> : <h2 className="micro-label text-cm-faint">{GROUP_LABEL.optional}</h2>}
                  {!therapy && <GlassPanel className="space-y-3 p-4">
                    <h2 className="micro-label text-cm-faint">Φωνή και ρίσκο</h2>
                    <VoiceChips value={profile?.track_id === current.id ? profile.vocal_density : null} onWrite={action => rate(action.patch, action.label)} />
                    <FloorRiskSwitch profile={profile?.track_id === current.id ? profile : null} onWrite={action => rate(action.patch, action.label)} />
                  </GlassPanel>}
                  {facets.length > 0 && <GlassPanel className="space-y-3 p-4">
                    <h2 className="micro-label text-cm-faint">Λεξιλόγια</h2>
                    <FacetEditor facets={facets} selected={new Set(trackTags.map(t => t.id))} onToggle={(facet, value, next) => void toggleFacet(facet, value, next)} disabled={facetBusy} />
                  </GlassPanel>}
                  <GlassPanel className="space-y-3 p-4">
                    <h2 className="micro-label text-cm-faint">Tags</h2>
                    <div className="flex flex-wrap gap-2">{trackTags.filter(tag=>!tag.category||!facetKeys.has(tag.category)).map(tag=><Button key={tag.id} variant="outline" size="sm" className="cursor-pointer" aria-label={`Αφαίρεση tag ${tagDisplayName(tag)}`} onClick={async()=>{try{await api.removeTag(current.id,tag.id);if(currentIdRef.current!==current.id)return;setTrackTags(tags=>tags.filter(t=>t.id!==tag.id));}catch(e){toast.error(apiMessage(e))}}}>{tagDisplayName(tag)} ×</Button>)}</div>
                    <form className="flex gap-2" onSubmit={async e=>{e.preventDefault();if(!tagInput.trim())return;try{await api.assignTag(current.id,tagInput.trim());const d=await api.getTrack(current.id);if(currentIdRef.current!==current.id)return;setTrackTags(d.tags);setTagInput('');}catch(error){toast.error(apiMessage(error))}}}>
                      <Input aria-label="Νέο tag" placeholder="Νέο tag…" value={tagInput} onChange={e=>setTagInput(e.target.value)}/><Button type="submit" variant="outline" className="cursor-pointer" disabled={!tagInput.trim()}>Προσθήκη</Button>
                    </form>
                  </GlassPanel>
            {current && (
              <GlassPanel className="p-4">
                <label htmlFor="tagging-notes" className="mb-2 block micro-label text-cm-faint">Σημειώσεις</label>
                <Textarea
                  id="tagging-notes"
                  aria-describedby="tagging-notes-help"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  onBlur={saveNotes}
                  placeholder="Ιδέες για μεταβάσεις, διάθεση, πού ταιριάζει στο set…"
                  className="min-h-24 resize-none text-cm-text placeholder:text-cm-faint"
                />
                <p id="tagging-notes-help" className="mt-2 text-2xs leading-relaxed text-cm-faint">
                  Οι σημειώσεις αποθηκεύονται όταν βγεις από το πεδίο. Τα πλήκτρα βαθμολογίας δεν ενεργοποιούνται όσο γράφεις.
                </p>
              </GlassPanel>
            )}
                  {!therapy && oldProfileFields(profile?.track_id === current.id ? profile : null).length > 0 && (
                    <GlassPanel className="p-4">
                      <OldProfileFields profile={profile} onWrite={action => rate(action.patch, action.label)} />
                    </GlassPanel>
                  )}
                </div>
              </div>
            </>
          ) : queueTotal === 0 ? (
            // A queue confirmed empty: in an empty library it says how to add music, never «all done».
            <EmptyLibraryGate className="w-full">{emptyQueue}</EmptyLibraryGate>
          ) : emptyQueue}
          {embedded && <aside data-tagging-inline-cards>{railCards}</aside>}
          </div>
        </section>

        {!embedded && <TaggingQueueRail>{railCards}</TaggingQueueRail>}
      </div>
    </div>
  );
}

/** Only the standalone page claims the shell's right panel. */
function TaggingQueueRail({ children }: { children: ReactNode }) {
  const {
    size: rightPanelWidth,
    isDragging: isRightDragging,
    handleProps: rightHandleProps,
  } = useResizable({
    direction: "horizontal",
    initial: SIDE_PANEL_WIDTH,
    min: 260,
    max: 560,
    storageKey: "cm:tagging-sidebar-width",
    reverse: true,
    onClick: () => setPref("tagPanelHidden", true),
  });
  // The right panel hides from its own button and its handle, and shows again from the top bar.
  const [panelHidden, setPanelHidden] = usePref("tagPanelHidden");
  usePagePanel("right", "Πληκτρολόγιο και στοιχεία track", "πλαϊνού panel", !panelHidden, () => setPanelHidden(!panelHidden));
  return (
    <PageRail>
      <div
        style={{ width: `${rightPanelWidth}px` }}
        className={`relative shrink-0 flex-col min-h-0 ${panelHidden ? "hidden" : "flex"}`}
      >
        <ResizeHandle
          orientation="vertical"
          isDragging={isRightDragging}
          ariaLabel="Αλλαγή πλάτους δεξιού panel"
          className="absolute -left-1.5 inset-y-0 z-30"
          collapse={{ side: "left", shortcut: RIGHT_PANEL_KEY }}
          {...rightHandleProps}
        />
        {/* The cards span the rail from the top, with the app background under the last one. */}
        <aside data-rail-cards className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {children}
        </aside>
      </div>
    </PageRail>
  );
}
