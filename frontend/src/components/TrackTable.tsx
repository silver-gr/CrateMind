import { effectiveBpm, bpmDescription } from "../lib/tempo";
import { splitRemix } from "../lib/remixTitle";
import { bpmColor } from "../lib/bpmColor";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { OverlayScrollbar } from "./ui/OverlayScrollbar";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { WaveStripCell } from "./WaveStripCell";
import { MissingMark } from "./MissingMark";
import { useColorPalette } from "../lib/colorPalette";
import { wavePaletteId } from "../lib/wavePalette";
import { useTheme } from "../lib/theme";
import { cn } from "../lib/cn";
import { AudioWaveform, ChevronDown, ChevronRight, ChevronUp, ListFilter, Play, ThumbsUp, Clock, Moon, Music2, Zap } from "../lib/icons";
import type { SoundCloudListTrack, Track } from "../lib/types";
import { playedDay, playedWhen } from "../lib/libraryExtras";
import { isBpmGroupEnd, isKeyGroupEnd, type SortKey } from "../lib/trackSort";
import type { GroupRow } from "../lib/libraryGrouping";
import { Artwork } from "./ui/Artwork";
import { CatalogLoading } from "./ui/CatalogLoading";
import { EmptyLibraryGate } from "./EmptyLibrary";
import { EmptyState } from "./ui/EmptyState";
import { StatusBadge, capFirst } from "./ui/StatusBadge";
import { SmartChip } from "./ui/SmartChip";
import { ROLE_LOOK } from "../lib/roleLook";
import { ROLE_LABEL, ROLE_MEANING, ROLE_VALUES, roleParts, type RoleValue } from "../lib/tasteProfile";
import { KeyLabel, KeyPill } from "./ui/KeyBadge";
import { SubstylePill } from "./ui/SubstylePill";
import { ColumnsButton } from "./library/ColumnsButton";
import { usePref } from "../lib/prefs";
import { fontSizeOf, rowSizeOf, tableCoverPx, tableRowHeight, tableTextVars } from "../lib/tableLook";
import { columnOffered, noteSoundCloud } from "../lib/soundcloudSeen";
import { keyColor, formatKey, shownKey, isCompatible, toCamelot } from "../lib/camelot";
import { axisLabel, valueLabel } from "../lib/labels";
import { BandMeter } from "./ui/BandMeter";
import { LIBRARY_COLUMNS, MAX_COLUMN_WIDTH, clampColumnWidth, columnLabel, columnMinWidth, type ColumnSet, type LibraryColumnId } from "../lib/tablePreferences";
import { tablePreferenceStore, useTablePreferences } from "../lib/useTablePreferences";
import { clickSelect } from "../lib/selection";
import { isMacPlatform } from "../lib/settingsWindow";
import { endTrackDrag, startTrackDrag } from "../lib/trackDrag";
import { ActionContextMenu } from "./ui/context-menu";
import { eitherMenu, type MenuSource } from "../lib/menus/entries";
import { LoadingLine } from "./ui/LoadingLine";
import { QUALITY_LABEL, QUALITY_TONE, qualityTitle, qualityVerdict } from "../lib/fileQuality";

/**
 * Shared by Library `variant="full"` and SetBuilder `variant="compact"`.
 * Keep column descriptors, headers, and row cells in lockstep: tsc cannot
 * detect a grid column-count mismatch. Compact columns fit their panel;
 * the full Library variant retains user-resizable columns.
 */
export interface TrackTableHandle {
  scrollToIndex: (index: number) => void;
  /** The list's scroll offset, for the Library to restore on a return. */
  scrollTop: () => number | undefined;
  restoreScroll: (top: number) => void;
}

interface Props {
  tracks: Track[];
  loading?: boolean;
  showEmpty?: boolean;
  /** The empty result's «Καθαρισμός φίλτρων»: empties the search (the Library's own table only). */
  onClearSearch?: () => void;
  selectedId?: number;
  onSelect: (id: number) => void;
  onPlay?: (track: Track) => void;
  /** A plain click on a row's «Κυματομορφή» strip: audition from that time. */
  onPlayAt?: (track: Track, seconds: number) => void;
  /** The active deck's key (lib/activeDeckKey.ts): a row whose key mixes with it gets the dashed line round its key pill. */
  matchKey?: string | null;
  /** A row to light for a moment («Εμφάνιση στη συλλογή»): the page sets it and clears it about a second later. */
  flashId?: number | null;
  /** "full" = Library (configurable metadata and musical metrics). "compact" = narrow candidate panels. */
  variant?: "full" | "compact";
  /** Active sort column + direction, controlled by the consuming page. */
  sortKey?: SortKey;
  sortDir?: "asc" | "desc";
  /** Called when a sortable header is clicked. Absent ⇒ static headers. */
  onSort?: (key: SortKey) => void;
  /** Bulk selection (full variant): with `onSelectionChange` a leading checkbox column appears. */
  selectedIds?: ReadonlySet<number>;
  onSelectionChange?: (ids: Set<number>) => void;
  /** Grouped mode (Library «Ομαδοποίηση»): header and track rows; a track row's `index` points into `tracks`. */
  rows?: readonly GroupRow[];
  onToggleGroup?: (groupId: string) => void;
  /** Tracks played since the app started (full variant): a quiet dot after the title. */
  playedIds?: ReadonlySet<number>;
  /** Right-click menu for a track row; the page decides what it acts on (a checked selection, the row). */
  rowMenu?: MenuSource<Track>;
  /** Right-click menu for a Library column header (full variant). */
  headerMenu?: MenuSource<LibraryColumnId>;
  /** Controls for the end of the full table's header row, before the column controls (the Library's «Ομαδοποίηση»);
   *  one that carries `data-head-tool` shows with them while the header row is hovered. They stand after the column controls. */
  headTools?: ReactNode;
  /** Empty room after the last row, in px, so it can scroll clear of what floats over the table's bottom (the Library's
   *  floating row and bulk bar). */
  endRoom?: number;
  /** Shown in the track column's head after its name (the Library's count of the tracks on show). */
  trackHeadNote?: ReactNode;
  /** Which columns show: the full table's set, or the one it keeps while the active set stands beside it. */
  columnSet?: ColumnSet;
}

/** Unix-seconds epoch → YYYY-MM-DD (local). Used for filesystem created/modified. */
function fmtEpoch(s?: number | null) {
  if (!s) return "—";
  const d = new Date(s * 1000);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("sv-SE");
}

function fmtCount(value?: number | null) {
  if (value == null) return "—";
  if (value < 1000) return String(value);
  if (value < 1_000_000) {
    const v = +(value / 1000).toFixed(1);
    return `${v}k`;
  }
  const v = +(value / 1_000_000).toFixed(1);
  return `${v}m`;
}

/** Format seconds as M:SS or H:MM:SS; missing or non-positive durations return "—". */
export function fmtDuration(seconds?: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return "—";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

/** Signed decibels with a real minus sign: −7.4, +1.5. */
function fmtDb(value: number, plus = false) {
  const text = Math.abs(value).toFixed(1);
  return value < 0 && text !== "0.0" ? `−${text}` : plus && text !== "0.0" ? `+${text}` : text;
}

function loudnessTitle(t: Track) {
  if (t.loudness_lufs == null) return "Δεν έχει μετρηθεί ακόμη";
  return `${fmtDb(t.loudness_lufs)} LUFS${t.loudness_peak_db != null ? ` · κορυφή ${fmtDb(t.loudness_peak_db, true)} dB` : ""}`;
}

const HEAD_CLASS = "px-3 micro-caption text-cm-faint";
/** Compact headers: "SC" plus an icon; the full label stays in the title and aria-label. */
const HEAD_ICON: Record<string, typeof Play> = { "soundcloud-plays": Play, "soundcloud-likes": ThumbsUp };
/*
 * Column heads (the owner, 2026-12-04, his third word on it): an icon before the name for the ratings and the waveform,
 * the icon alone for the two narrow columns it says by itself (the clock for the duration, the play mark for the play
 * count: "only exceptions"), and the name alone elsewhere (the key, the dates, LUFS, BPM, the role, the status). An
 * icon-only head keeps its name as its title and for screen readers.
 */
export const HEAD_ICON_ALONE: Record<string, typeof Play> = { duration: Clock, plays: Play };
export const HEAD_ICON_NAMED: Record<string, typeof Play> = { energy: Zap, darkness: Moon, melody: Music2, wave: AudioWaveform };
/** 50 px columns (the owner's, 2026-12-10): their heads and cells take 4 px sides, so a head fits with its sort arrow. */
const NARROW_COLUMNS: ReadonlySet<string> = new Set(["duration", "loudness", "soundcloud-plays", "soundcloud-likes"]);
function headLabel(id: string, label: string) {
  const Icon = HEAD_ICON[id];
  if (Icon) return <span className="inline-flex items-center gap-0.5">SC<Icon aria-hidden="true" className="h-3 w-3 shrink-0" /></span>;
  const Alone = HEAD_ICON_ALONE[id];
  if (Alone) return <span data-head-icon="alone" title={label} className="inline-flex items-center"><Alone aria-hidden="true" className="size-3.5 shrink-0" /><span className="sr-only">{label}</span></span>;
  const Named = HEAD_ICON_NAMED[id];
  if (Named) return <span data-head-icon="named" className="inline-flex min-w-0 items-center gap-1"><Named aria-hidden="true" className="size-3 shrink-0" /><span className="truncate">{label}</span></span>;
  return <span className="truncate">{label}</span>;
}
const CELL_CLASS = "min-w-0 truncate px-3 text-center";
const COMPACT_HEAD_CLASS = "px-1 micro-caption text-cm-faint";
const COMPACT_CELL_CLASS = "min-w-0 truncate px-1";
const HEADER_HEIGHT = 36;
/** A delayed fade signals that a search is replacing the displayed result. Keep the small row text readable. */
export const STALE_FADE = "transition-opacity duration-(--cm-dur-fast) ease-out";
export const STALE_DIM = "opacity-95 delay-200";
const ROW_FOCUS = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cm-cyan";
const GRID_BORDER_L = "border-l border-cm-contrast/8";
/** The hairline after «Track» (the full table only): it parts the track from its values whatever columns are shown. */
const GRID_BORDER_R = "border-r border-cm-contrast/8";
/** The DJ ratings the table can draw as their bands (`Prefs.tableRatings`). */
const RATING_LABEL = { energy: axisLabel("energy", "dj"), darkness: axisLabel("darkness", "dj"), melody: "Μελωδία" } as const;

/** Full-variant column descriptor — drives the grid template + header row in lockstep. */
interface ColMeta {
  id: LibraryColumnId;
  label: string;
  size: number;
  sortKey?: SortKey;
  resizable?: boolean;
}

function MetricValue({ value, metric }: { value?: number | null; metric: "energy" | "darkness" | "valence" | "melody" | "weirdness" }) {
  if (value == null) return <span className="text-xs text-cm-faint">—</span>;
  const color = { energy: "linear-gradient(90deg, var(--color-cm-cyan), var(--color-cm-chartreuse))", darkness: "linear-gradient(90deg, var(--color-cm-blue), var(--color-cm-violet))", valence: "linear-gradient(90deg, var(--color-cm-blue), var(--color-cm-chartreuse))", melody: "var(--color-cm-chartreuse)", weirdness: "var(--color-cm-amber)" }[metric];
  return (
    <div className="flex min-w-0 items-center gap-1" title={`${value}/10`}>
      <div aria-hidden="true" className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-cm-track">
        <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(10, value)) * 10}%`, background: color }} />
      </div>
      <span className="shrink-0 font-mono text-2xs tabular-nums text-cm-muted">{value}</span>
    </div>
  );
}

const TrackTable = forwardRef<TrackTableHandle, Props>(function TrackTable(
  { tracks, loading = false, showEmpty = true, onClearSearch, selectedId, onSelect, onPlay, onPlayAt, matchKey, flashId, variant = "full", sortKey, sortDir, onSort, selectedIds, onSelectionChange, rows, onToggleGroup, playedIds, rowMenu, headerMenu, headTools, endRoom = 0, trackHeadNote, columnSet = "main" },
  ref,
) {
  const selectionAnchor = useRef<number | null>(null);
  const [keyFormat] = usePref("keyFormat");
  const [libraryProfile] = usePref("libraryProfile");
  const [tableRatings] = usePref("tableRatings");
  // Energy, darkness and melody as their bands, as the rating controls show them; the 1-10 bar in therapy or by choice.
  const ratingBands = libraryProfile !== "therapy" && tableRatings !== "bar";
  const deckCamelot = useMemo(() => toCamelot(matchKey), [matchKey]);
  const parentRef = useRef<HTMLDivElement>(null);
  const compact = variant === "compact";
  const [fontPref] = usePref("libraryFontSize");
  const [rowPref] = usePref("libraryRowSize");
  const fontSize = fontSizeOf(fontPref);
  // The full table's rows have air round the 32 px cover (52 px since 2026-12-04, the owner's: 46 read packed); since
  // 2026-12-10 its text size and row height are his choice (lib/tableLook.ts), and "normal" for both is that 52 px.
  const rowHeight = compact ? 40 : tableRowHeight(rowSizeOf(rowPref), fontSize);
  const coverPx = tableCoverPx(rowHeight);
  // Every text utility inside reads the scaled sizes from the scroller, header included.
  const textVars = compact ? undefined : tableTextVars(fontSize);
  // Rows start under the header only where it scrolls with them (the full table); the compact header sits above the scroller.
  const headerOffset = compact ? 0 : HEADER_HEIGHT;
  const preferences = useTablePreferences(columnSet);
  const [resizePreview, setResizePreview] = useState<{ id: LibraryColumnId; width: number } | null>(null);
  const resizeCleanup = useRef<((unmount?: boolean) => void) | null>(null);
  useEffect(() => () => { resizeCleanup.current?.(true); }, []);
  const [hasSoundCloud] = usePref("hasSoundCloud");
  useEffect(() => { noteSoundCloud(tracks); }, [tracks]);

  const rowCount = rows ? rows.length : tracks.length;
  // Grouped: the row that shows each `tracks` index, for scrollToIndex.
  const rowOfTrack = useMemo(() => {
    if (!rows) return null;
    const at: number[] = [];
    rows.forEach((row, i) => { if (row.kind === "track") at[row.index] = i; });
    return at;
  }, [rows]);

  // Keep the tab stop on the same row through sorting, folding and virtualization.
  const [focusedKey, setFocusedKey] = useState<number | string | null>(null);
  const pendingFocus = useRef<number | null>(null);
  const keyboardRow = useMemo(() => {
    if (typeof focusedKey === "string") {
      const index = rows?.findIndex(row => row.kind === "header" && row.groupId === focusedKey);
      if (index != null && index >= 0) return index;
    } else {
      const index = tracks.findIndex(track => track.id === (focusedKey ?? selectedId));
      if (index >= 0) return rowOfTrack?.[index] ?? index;
    }
    return 0;
  }, [focusedKey, rows, rowOfTrack, selectedId, tracks]);
  const rangeExtractor = useCallback((range: Range) => {
    const indices = defaultRangeExtractor(range);
    if (keyboardRow >= range.count || indices.includes(keyboardRow)) return indices;
    if (keyboardRow < indices[0]) return [keyboardRow, ...indices];
    return [...indices, keyboardRow];
  }, [keyboardRow]);

  const virtualizer = useVirtualizer({
    paddingEnd: endRoom,
    // J / K keep the row they move to above that room too.
    scrollPaddingEnd: endRoom,
    count: rowCount,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeight,
    overscan: 6,
    scrollPaddingStart: headerOffset,
    scrollMargin: headerOffset,
    rangeExtractor,
  });
  const virtualRows = virtualizer.getVirtualItems();
  useLayoutEffect(() => {
    if (pendingFocus.current == null) return;
    const target = parentRef.current?.querySelector<HTMLElement>(
      `[data-track-key-row][aria-rowindex="${pendingFocus.current + 2}"]`,
    );
    if (!target) return;
    pendingFocus.current = null;
    target.focus({ preventScroll: true });
  }, [keyboardRow, virtualRows]);

  function navigateRow(event: ReactKeyboardEvent<HTMLDivElement>, from: number) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const index = event.key === "ArrowDown" ? Math.min(from + 1, rowCount - 1)
      : event.key === "ArrowUp" ? Math.max(0, from - 1)
        : event.key === "Home" ? 0
          : event.key === "End" ? rowCount - 1 : null;
    if (index == null) return;
    event.preventDefault();
    if (index === from) return;
    const row = rows?.[index];
    pendingFocus.current = index;
    setFocusedKey(row?.kind === "header" ? row.groupId : tracks[row?.index ?? index].id);
    virtualizer.scrollToIndex(index, { align: "auto" });
  }
  // A new row height reaches the rows already measured.
  useEffect(() => { virtualizer.measure(); }, [rowHeight, virtualizer]);
  // «Κυματομορφή»: each cell asks for its own track's strip and structure (lib/waveStripStore.ts, lib/trackStructureStore.ts);
  // the cells exist only while shown, and the table itself subscribes to neither.
  const [palettePref] = usePref("waveformPalette");
  const [theme] = useTheme();
  const accent = useColorPalette();
  const wavePalette = wavePaletteId(palettePref, theme, accent);

  useImperativeHandle(
    ref,
    () => ({
      scrollToIndex: (i: number) => {
        const row = rowOfTrack ? rowOfTrack[i] : i;
        if (row !== undefined) virtualizer.scrollToIndex(row, { align: "auto" });
      },
      scrollTop: () => parentRef.current?.scrollTop,
      restoreScroll: (top: number) => { if (parentRef.current) parentRef.current.scrollTop = top; },
    }),
    [virtualizer, rowOfTrack],
  );

  // Commit once on completion; the ref also finishes a drag during unmount/cancel.
  function startResize(e: ReactPointerEvent, id: LibraryColumnId) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    resizeCleanup.current?.();
    const startW = tablePreferenceStore.getSnapshot().widths[id];
    const startX = e.clientX;
    const pointerId = e.pointerId;
    let width = startW;
    function move(ev: globalThis.PointerEvent) {
      if (ev.pointerId !== pointerId) return;
      width = clampColumnWidth(id, startW + ev.clientX - startX);
      setResizePreview({ id, width });
    }
    function finish(unmount = false) {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      resizeCleanup.current = null;
      tablePreferenceStore.setWidth(id, width);
      if (!unmount) setResizePreview(null);
    }
    function up(ev: globalThis.PointerEvent) {
      if (ev.pointerId !== pointerId) return;
      width = clampColumnWidth(id, startW + ev.clientX - startX);
      finish();
    }
    function cancel(ev: Event) {
      if ("pointerId" in ev && ev.pointerId !== pointerId) return;
      finish();
    }
    resizeCleanup.current = finish;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
  }

  const FULL_COLS: ColMeta[] = [
    ...LIBRARY_COLUMNS.filter(column => preferences.visibility[column.id] && columnOffered(column.id, hasSoundCloud)).map(column => ({
      ...column,
      label: columnLabel(column),
      size: resizePreview?.id === column.id ? resizePreview.width : preferences.widths[column.id],
      resizable: true,
    })),
  ];
  const fullWidth = FULL_COLS.reduce((total, column) => total + column.size, 0);
  // The strip fills its cell less the cell's 12 px sides.
  const waveWidth = Math.max(1, (FULL_COLS.find(column => column.id === "wave")?.size ?? 0) - 24);
  // Header and rows share one scroll viewport, so their grid width and scrollbar gutter are identical.
  // Old compact resize preferences must never force candidate panels wider.
  // Compact rows give their whole width to the track: play has no column. It lies over the BPM and Key cells of the row
  // that is hovered, selected or holds keyboard focus (`compactActions` below). (The rows' «Προσθήκη στο set» button is gone
  // since 2026-12-10, the owner's: the row menu and a drag add to the set.)
  const compactCols = ["minmax(0,1fr)", "48px", "52px"];
  const compactActions = compact && onPlay != null;
  const gridTemplateColumns = compact
    ? compactCols.join(" ")
    : FULL_COLS.map((c) => `${c.size}px`).join(" ");

  const compactHeaders = ["Track", "BPM", "Key"]
    .filter((header) => header !== null);

  // The column header: sticky inside the full table's scroller, whose glass blurs the rows passing under it (so that scroller has
  // no fade mask); above the compact table's scroller, which then carries the scroll fade (no horizontal scroll to follow there).
  const header = (
    <div role="rowgroup" data-table-head style={{ minWidth: compact ? undefined : fullWidth }} className={cn("group/head h-9 min-w-0", compact ? "" : "sticky top-0 z-20 border-b border-cm-contrast/10 bg-cm-glass-strong backdrop-blur-xl")}>
      <div role="row" aria-rowindex={1} className={cn("grid h-full items-center", compact && "pl-2")} style={{ gridTemplateColumns }}>
        {compact
          ? compactHeaders.map((h, i) => {
              const isDivider = h === "BPM" || h === "Key";
              return (
                <div
                  key={i}
                  role="columnheader"
                  className={cn(
                    COMPACT_HEAD_CLASS,
                    "relative h-full min-w-0 flex items-center",
                    h === "BPM" || h === "Key" ? "justify-center text-center" : "text-left",
                    isDivider && GRID_BORDER_L,
                  )}
                >
                  {h && <button type="button" className="min-w-0 cursor-pointer truncate" onClick={() => onSort?.(h === "Track" ? "title" : h.toLowerCase() as SortKey)}>{h}{sortKey === (h === "Track" ? "title" : h.toLowerCase()) ? (sortDir === "asc" ? " ↑" : " ↓") : ""}</button>}
                </div>
              );
            })
          : FULL_COLS.map((c) => {
              const active = sortKey === c.sortKey;
              const isDivider = c.id === "bpm" || c.id === "last";
              return (
                <div
                  key={c.id}
                  role="columnheader"
                  data-column-id={c.resizable ? c.id : undefined}
                  aria-sort={
                    onSort && c.sortKey
                      ? active
                        ? sortDir === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                      : undefined
                  }
                  className={cn(
                    HEAD_CLASS,
                    "relative h-full min-w-0 flex items-center",
                    // A centred head needs no more than 6 px a side: its icon, name and sort arrow must fit a 64 px column.
                    c.id === "track" ? cn("justify-start text-left", GRID_BORDER_R) : "justify-center px-1.5 text-center",
                    NARROW_COLUMNS.has(c.id) && "px-1",
                    isDivider && GRID_BORDER_L,
                  )}
                >
                  {c.sortKey && onSort ? (
                    <button
                      type="button"
                      onClick={() => onSort(c.sortKey!)}
                      title={c.label}
                      aria-label={c.label}
                      className={cn("flex min-w-0 cursor-pointer items-center gap-1 truncate transition-colors hover:text-cm-text", NARROW_COLUMNS.has(c.id) && "gap-0.5", c.id === "track" && "shrink-0")}
                    >
                      {headLabel(c.id, c.label)}
                      {active &&
                        (sortDir === "asc" ? (
                          <ChevronUp className="h-3 w-3 shrink-0 text-cm-cyan" />
                        ) : (
                          <ChevronDown className="h-3 w-3 shrink-0 text-cm-cyan" />
                        ))}
                    </button>
                  ) : (
                    headLabel(c.id, c.label)
                  )}
                  {c.id === "track" && trackHeadNote}
                  {c.resizable && (
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Αλλαγή πλάτους στήλης ${c.label}`}
                      aria-valuemin={columnMinWidth(c.id as LibraryColumnId)}
                      aria-valuemax={MAX_COLUMN_WIDTH}
                      aria-valuenow={c.size}
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === "Home") {
                          event.preventDefault();
                          tablePreferenceStore.resetWidths(c.id as LibraryColumnId);
                        } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                          event.preventDefault();
                          tablePreferenceStore.setWidth(c.id as LibraryColumnId, c.size + (event.key === "ArrowLeft" ? -8 : 8));
                        }
                      }}
                      onPointerDown={(e) => startResize(e, c.id as LibraryColumnId)}
                      onDoubleClick={() => tablePreferenceStore.resetWidths(c.id as LibraryColumnId)}
                      title="Σύρε για αλλαγή πλάτους · διπλό κλικ για επαναφορά"
                      className="group absolute right-0 top-0 z-10 flex h-full w-3 translate-x-1/2 cursor-col-resize touch-none select-none items-center justify-center"
                    >
                      <span className="h-4 w-px bg-cm-contrast/20 opacity-0 transition-[opacity,background-color] group-hover/head:opacity-100 group-focus-visible:opacity-100 group-hover:h-full group-hover:w-0.5 group-hover:bg-cm-cyan" />
                    </div>
                  )}
                </div>
              );
            })}
      </div>
    </div>
  );

  return (
    <div role="table" aria-rowcount={rowCount + 1} className={cn("relative flex h-full min-w-0 flex-col overflow-hidden", compact ? "w-full max-w-full" : "rounded-t-2xl [&:has([data-table-head]:hover)_[data-head-tool]]:opacity-100")}>
      {!compact && (
        <div data-head-tools className="absolute right-3.5 top-1.5 z-30 flex items-center gap-2">
          {/* The column controls first, the page's tools at the row's end (since 2026-12-11): the grouping's «all open / all
              folded» buttons stand against the table's edge, in the room the hidden column controls left empty at rest. */}
          <ColumnsButton set={columnSet} className="bg-cm-bg-2/80 opacity-0 backdrop-blur-sm transition-opacity hover:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100" />
          {headTools}
        </div>
      )}
      {!compact && <span aria-hidden data-table-frame className="pointer-events-none absolute inset-0 z-30 rounded-t-2xl border border-b-0 border-cm-border" />}
      {/* The rows' vertical scrollbar takes no width since 2026-12-12 (an overlay, OverlayScrollbar), so the header needs no
          gutter of its own. */}
      {/* The wrapper paints the caption row's glass, edge and shadow over the panel's full width and is round at the top,
          with a hairline cap that follows the corners. */}
      {compact && (
        <div data-compact-head className="panel-head-edge shrink-0 rounded-t-2xl bg-cm-glass-strong">
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-4 rounded-t-2xl border-x border-t border-cm-border" />
          {header}
        </div>
      )}
      {/* scroll viewport; one menu for all rows (found by data-track-index) and column headers (data-column-id) */}
      <ActionContextMenu menu={eitherMenu(rowMenu, headerMenu)} rowSelector="[data-track-index],[data-column-id]"
        pick={row => {
          const column = row.dataset.columnId as LibraryColumnId | undefined;
          if (column) return headerMenu && { second: column };
          const track = tracks[Number(row.dataset.trackIndex)];
          return rowMenu && track && { first: track };
        }}>
      <div
        ref={parentRef}
        // The Mac see-through fades the full table's last rows above the dock (index.css `[data-table-fade]`).
        data-table-fade={compact ? undefined : ""}
        className={cn(
          // Full: no scroll-fade mask, as a masked ancestor stops the sticky header's backdrop blur (rows would show through its glass).
          // The vertical bar is the overlay below (the horizontal one stays): no width taken, shown while in use.
          "cm-overlay-scroller min-h-0 min-w-0 flex-1 overflow-y-auto",
          compact ? "scroll-fade-y overflow-x-hidden" : "overflow-x-auto",
          // An empty result stands in the middle of the table's height.
          !loading && rowCount === 0 && "flex flex-col",
        )}
        aria-busy={loading}
        style={textVars}
      >
        {!compact && header}

        {/* The turntable only on a cold load: while a search runs, the rows it will replace stay on screen. */}
        {loading && rowCount === 0 ? (
          // A side column gets the one calm line; only the Library's own cold load keeps the turntable.
          compact ? <LoadingLine label="Φόρτωση tracks…" /> : <CatalogLoading title="Φόρτωση συλλογής…" />
        ) : rowCount === 0 && showEmpty ? (
          // An empty library says how to add music; with tracks in the library, no row means the filter matched nothing.
          <div data-empty-result className="flex flex-1 items-center justify-center p-4">
            <EmptyLibraryGate className="w-full max-w-[500px]">
              <EmptyState icon={ListFilter} title="Δεν βρέθηκαν κομμάτια" titleClassName="text-sm" className="w-full max-w-[500px] py-8">
                Κανένα κομμάτι δεν ταιριάζει εδώ. Χαλάρωσε το φίλτρο ή άλλαξε την αναζήτηση.
                {onClearSearch && <>{" "}<button type="button" onClick={onClearSearch}
                  className="cursor-pointer rounded-sm font-medium text-cm-cyan underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-cm-cyan">Καθαρισμός φίλτρων</button></>}
              </EmptyState>
            </EmptyLibraryGate>
          </div>
        ) : (
          <div role="rowgroup" className={cn(STALE_FADE, loading && STALE_DIM)} style={{ height: virtualizer.getTotalSize(), width: "100%", minWidth: compact ? undefined : fullWidth, position: "relative" }}>
            {virtualRows.map((vi) => {
              const row = rows?.[vi.index];
              const isTabRow = vi.index === keyboardRow;
              if (row?.kind === "header") {
                return (
                  <div
                    role="row"
                    aria-rowindex={vi.index + 2}
                    data-track-key-row
                    tabIndex={isTabRow ? 0 : -1}
                    key={`group:${row.groupId}`}
                    aria-description="Βέλη πάνω και κάτω για πλοήγηση. Enter για άνοιγμα ή σύμπτυξη της ομάδας."
                    onFocus={() => setFocusedKey(row.groupId)}
                    onKeyDown={event => {
                      if (event.target !== event.currentTarget || event.defaultPrevented || event.nativeEvent.isComposing) return;
                      navigateRow(event, vi.index);
                      if (event.key === "Enter" && !event.repeat && !event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
                        event.preventDefault();
                        onToggleGroup?.(row.groupId);
                      }
                    }}
                    style={{ position: "absolute", top: 0, left: 0, width: "100%", height: vi.size, transform: `translateY(${vi.start - headerOffset}px)` }}
                    className={cn("flex items-center border-b border-cm-contrast/10 bg-cm-contrast/[0.04]", ROW_FOCUS)}
                  >
                    <div role="cell" aria-colspan={compact ? compactCols.length : FULL_COLS.length} className="sticky left-0 flex h-full min-w-0 items-center px-2">
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-expanded={!row.collapsed}
                        aria-label={`${row.label}, ${row.count} κομμάτια`}
                        onClick={(event) => {
                          // A mouse click must not leave focus here: Space stays the transport toggle.
                          if (event.detail > 0) event.currentTarget.blur();
                          onToggleGroup?.(row.groupId);
                        }}
                        // A native button clicks on Space keyup; keep Space for the global transport toggle.
                        onKeyUp={(event) => { if (event.key === " ") event.preventDefault(); }}
                        className="flex h-8 min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 text-xs font-semibold text-cm-text transition-colors duration-150 hover:bg-cm-contrast/6 focus-visible:outline-2 focus-visible:outline-cm-cyan"
                      >
                        <ChevronRight aria-hidden="true" className={cn("h-3.5 w-3.5 shrink-0 text-cm-faint motion-safe:transition-transform motion-safe:duration-150", !row.collapsed && "rotate-90")} />
                        <span className="truncate">{row.label}</span>
                        <span className="shrink-0 font-mono text-2xs font-normal tabular-nums text-cm-faint">{row.count}</span>
                      </button>
                    </div>
                  </div>
                );
              }
              const index = row ? row.index : vi.index;
              const t = tracks[index];
              const soundCloudTrack = t as SoundCloudListTrack;
              const selected = t.id === selectedId;
              const checked = selectedIds?.has(t.id) ?? false;
              const missing = t.missing && <MissingMark />;
              const canSelectRange = Boolean(onSelectionChange && !compact);
              function selectRow(event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
                const mac = isMacPlatform();
                if (!onSelectionChange || compact) { onSelect(t.id); return; }
                if (mac && event.ctrlKey) return;
                const next = clickSelect(tracks.map(track => track.id), selectedIds ?? new Set(), selectionAnchor.current, index,
                  { shift: event.shiftKey, toggle: mac ? event.metaKey : event.ctrlKey }, selectedId ?? null);
                selectionAnchor.current = next.anchor;
                if (next.selected.size > 0 || (selectedIds?.size ?? 0) > 0) onSelectionChange(next.selected);
                if (next.open) onSelect(t.id);
              }
              // A compact row's BPM and Key make way for its play and add buttons while it is hovered or selected.
              const underActions = selected ? "opacity-0" : "transition-opacity duration-150 group-hover/row:opacity-0";
              const keyGroupEnd = !rows && isKeyGroupEnd(t, tracks[index + 1], sortKey);
              // Sorted by BPM, the same line closes each 5 BPM band (the bands of «Ομαδοποίηση: BPM»).
              const bpmGroupEnd = !rows && isBpmGroupEnd(t, tracks[index + 1], sortKey);
              const harmonicColor = keyColor(formatKey(shownKey(t)));
              return (
                <div
                  role="row"
                  aria-rowindex={vi.index + 2}
                  data-track-key-row
                  tabIndex={isTabRow ? 0 : -1}
                  key={t.id}
                  data-track-index={index}
                  data-key-group-end={keyGroupEnd || undefined}
                  data-bpm-group-end={bpmGroupEnd || undefined}
                  aria-description={canSelectRange
                    ? `Βέλη πάνω και κάτω για πλοήγηση. Enter για άνοιγμα, Shift+Enter για εύρος, ${isMacPlatform() ? "Cmd" : "Ctrl"}+Enter για προσθήκη ή αφαίρεση από την επιλογή.`
                    : "Βέλη πάνω και κάτω για πλοήγηση. Enter για άνοιγμα."}
                  onFocus={() => setFocusedKey(t.id)}
                  onClick={selectRow}
                  onKeyDown={event => {
                    if (event.target !== event.currentTarget || event.defaultPrevented || event.nativeEvent.isComposing) return;
                    navigateRow(event, vi.index);
                    if (event.key === "Enter" && !event.repeat && !event.altKey) {
                      event.preventDefault();
                      selectRow(event);
                    }
                  }}
                  // A Shift + click would also select the page's text from the last click to this one.
                  onMouseDown={event => { if (event.shiftKey && onSelectionChange) event.preventDefault(); }}
                  aria-selected={onSelectionChange ? (checked || (selected && (selectedIds?.size ?? 0) === 0)) : undefined}
                  // Drag onto Deck A/B to load it.
                  draggable={!t.missing}
                  onDragStart={(e) => startTrackDrag(e, t)}
                  onDragEnd={endTrackDrag}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: vi.size,
                    transform: `translateY(${vi.start - headerOffset}px)`,
                    gridTemplateColumns,
                  }}
                  className={cn(
                    "group/row grid cursor-pointer items-center border-b text-sm transition-colors duration-150", ROW_FOCUS,
                    compact && "pl-2", // the candidates panel's text lines up with its search field
                    keyGroupEnd || bpmGroupEnd
                      ? "border-cm-cyan/30 dark:border-cm-cyan/35"
                      // Checked rows share a tinted divider, so a run of them reads as one block.
                      : checked ? "border-cm-cyan/10" : "border-cm-contrast/6",
                    // The open track keeps its left bar; a row of the selection is a flat cyan tint; both stack.
                    selected && checked
                      ? "bg-cm-cyan/[0.2] dark:bg-cm-cyan/[0.18] text-cm-text shadow-[inset_2px_0_0_var(--color-cm-cyan),inset_28px_0_28px_-28px_oklch(from_var(--cm-cyan)_l_c_h/0.35)]"
                      : selected
                        ? "bg-cm-cyan/12 text-cm-text shadow-[inset_2px_0_0_var(--color-cm-cyan),inset_28px_0_28px_-28px_oklch(from_var(--cm-cyan)_l_c_h/0.35)]"
                        : checked
                          ? "bg-cm-cyan/[0.14] text-cm-text hover:bg-cm-cyan/[0.18] dark:bg-cm-cyan/[0.12] dark:hover:bg-cm-cyan/[0.15]"
                          : index % 2
                            ? "bg-cm-contrast/[0.025] hover:bg-cm-contrast/5"
                            : "hover:bg-cm-contrast/5",
                    flashId === t.id && "cm-row-flash",
                  )}
                >
                  {(compact
                    ? ["track", "bpm", "key", compactActions ? "actions" : null].filter((id): id is string => id !== null)
                    : FULL_COLS.map(column => column.id as string)
                  ).map(id => {
                    switch (id) {
                      case "track": return compact ? (
                        <div key={id} role="cell" className={cn(COMPACT_CELL_CLASS, "min-w-0 pb-px")}>
                          <div className="flex items-baseline gap-2 text-cm-text"><span className="truncate">{t.title || t.file_name}</span>{missing}</div>
                          <div className="truncate text-2xs text-cm-muted">{t.artist || "—"}</div>
                        </div>
                      ) : (
                        // The 1 px below: 36 px of text and cover centred in a row's 51 stood on half a pixel, soft at 1x.
                        <div key={id} role="cell" className={cn("flex min-w-0 items-center gap-2.5 px-3 pb-px", GRID_BORDER_R)}>
                          {/* The play button lies over the cover of the row under the pointer, as in a music app's list
                              (the owner, 2026-12-04; it stood over the status column, beside a tick box). Always shown
                              where nothing can hover. */}
                          <div data-row-cover className="relative size-8 shrink-0" style={coverPx === 32 ? undefined : { width: coverPx, height: coverPx }}>
                            <Artwork seed={t.id} trackId={t.id} revision={t.modified_time} delayMs={150} className="h-full w-full" glyph={false} />
                            {onPlay && (
                              <button tabIndex={isTabRow ? 0 : -1} onClick={event => { event.stopPropagation(); onPlay(t); }} aria-label="Ακρόαση track" data-playback-toggle
                                className="absolute inset-0 flex cursor-pointer items-center justify-center rounded-lg bg-black/55 text-white opacity-0 outline-none transition-opacity duration-150 group-hover/row:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-cm-cyan [@media(hover:none)]:opacity-100">
                                <Play className="ml-0.5 size-3.5 fill-current" />
                              </button>
                            )}
                          </div>
                          {(() => {
                            // A trailing «(… Remix)» moves after the artist (the owner, 2026-12-12); the full
                            // title stays in the cell's native title.
                            const remix = t.title ? splitRemix(t.title, t.artist) : null;
                            return (
                              <div className="min-w-0 flex-1" title={remix ? `${t.title}${t.artist ? ` · ${t.artist}` : ""}` : undefined}>
                                <div className="flex items-baseline gap-2 text-cm-text">
                                  <span className="truncate">
                                    {playedIds?.has(t.id) && (
                                      <span role="img" title="Παίχτηκε σε αυτή τη συνεδρία" aria-label="Παίχτηκε σε αυτή τη συνεδρία"
                                        className="mr-1.5 inline-block size-1.5 rounded-full bg-cm-amber/70 align-middle" />
                                    )}
                                    {remix?.title ?? (t.title || t.file_name)}
                                  </span>
                                  {missing}
                                </div>
                                <div className="truncate text-2xs text-cm-muted">
                                  {t.artist || "—"}{remix && <span data-remix-tag> {remix.tag}</span>}
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      );
                      case "status": return <div key={id} role="cell" className="flex h-full min-w-0 items-center justify-center px-1.5"><StatusBadge status={t.personal_status} profile={libraryProfile} solid /></div>;
                      case "energy": case "darkness": case "valence": case "melody": case "weirdness": return (
                        <div key={id} role="cell" className="min-w-0 px-3 text-center">
                          {ratingBands && id !== "valence" && id !== "weirdness" && t[id] != null
                            ? <BandMeter scale={id} value={t[id]} label={RATING_LABEL[id]} nativeTitle className="w-full" pillClassName="h-1.5" />
                            : <MetricValue value={t[id]} metric={id} />}
                        </div>
                      );
                      case "actions": return (
                        // Over the BPM and Key cells (100 px), which fade out under it; out of the pointer's way until it shows.
                        <div key={id} role="cell" data-row-actions className={cn("absolute inset-y-0 right-0 flex w-[100px] items-center justify-center gap-3 transition-opacity duration-150 focus-within:pointer-events-auto focus-within:opacity-100",
                          selected ? "opacity-100" : "pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100")}>
                          {onPlay && (
                            <button tabIndex={isTabRow ? 0 : -1} onClick={event => { event.stopPropagation(); onPlay(t); }} aria-label="Ακρόαση track" data-playback-toggle
                              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-cm-contrast/8 text-cm-cyan transition-[background-color,scale] duration-150 hover:bg-cm-cyan/20 motion-safe:active:scale-[0.95]">
                              <Play className="ml-0.5 h-3 w-3" />
                            </button>
                          )}
                        </div>
                      );
                      case "bpm": return (
                        <div key={id} role="cell" style={{ color: bpmColor(effectiveBpm(t)) }} title={bpmDescription(t)}
                          className={cn(compact ? COMPACT_CELL_CLASS : CELL_CLASS, "flex h-full items-center justify-center text-center font-mono tabular-nums text-cm-muted", !compact && "text-ui", GRID_BORDER_L, compactActions && underActions)}>
                          {effectiveBpm(t)?.toFixed(0) ?? "—"}
                        </div>
                      );
                      case "key": return (
                        <div key={id} role="cell" className={cn(compact ? COMPACT_CELL_CLASS : CELL_CLASS, "flex h-full items-center justify-center text-center", compact && GRID_BORDER_L,
                          // The match line stands 3.5 px out of the pill; a wide pill (10A with its uncertain mark) fills the
                          // 52 px column, so the cell's clip would cut the line's sides (seen in Chromium, 2026-12-10).
                          "has-[[data-key-match]]:overflow-visible", !harmonicColor && "font-mono text-cm-muted", compactActions && underActions)}>
                          {harmonicColor ? <KeyPill track={t} format={keyFormat} match={deckCamelot !== null && isCompatible(toCamelot(shownKey(t)), deckCamelot)} className={compact ? "px-1" : undefined} /> : <KeyLabel track={t} format={keyFormat} />}
                        </div>
                      );
                      case "loudness": return (
                        <div key={id} role="cell" title={loudnessTitle(t)} className={cn(CELL_CLASS, "px-1.5 font-mono text-2xs tabular-nums text-cm-muted")}>
                          {t.loudness_lufs != null ? fmtDb(t.loudness_lufs) : "—"}
                        </div>
                      );
                      case "quality": {
                        // The file-quality verdict as a pill, its numbers in the tooltip; «—» until measured.
                        const verdict = qualityVerdict(t);
                        return (
                          <div key={id} role="cell" data-quality={verdict ?? undefined} className="flex h-full min-w-0 items-center justify-center px-1.5 text-2xs text-cm-muted">
                            {verdict ? <SmartChip tone={QUALITY_TONE[verdict]} title={qualityTitle(t)} className="max-w-full px-1.5 py-0.5 text-xs">{QUALITY_LABEL[verdict]}</SmartChip>
                              : <span title={qualityTitle(t)}>—</span>}
                          </div>
                        );
                      }
                      case "duration": return (
                        <div key={id} role="cell" title={fmtDuration(t.duration)} className={cn(CELL_CLASS, "px-1.5 font-mono text-2xs tabular-nums text-cm-muted")}>
                          {fmtDuration(t.duration)}
                        </div>
                      );
                      case "wave": return (
                        <div key={id} role="cell" data-wave-cell className="flex h-full min-w-0 items-center px-3">
                          <WaveStripCell trackId={t.id} width={waveWidth} palette={wavePalette} theme={theme} accent={accent} duration={t.duration}
                            tabIndex={isTabRow ? 0 : -1} onPick={onPlayAt && !t.missing ? seconds => onPlayAt(t, seconds) : undefined} />
                        </div>
                      );
                      case "role": {
                        // The role as Set Builder's outlined chip with its icon (the owner, 2026-12-04: beside the
                        // filled status, "two different pill styles for variety"). An older role stays plain words.
                        const role = roleParts(t.set_role).find((code): code is RoleValue => (ROLE_VALUES as readonly string[]).includes(code));
                        return (
                          <div key={id} role="cell" data-role={role} className="flex h-full min-w-0 items-center justify-center px-1.5 text-2xs text-cm-muted">
                            {role ? <SmartChip tone={ROLE_LOOK[role].tone} icon={ROLE_LOOK[role].icon} title={ROLE_MEANING[role]} className="max-w-full px-1.5 py-0.5 text-xs">{capFirst(ROLE_LABEL[role])}</SmartChip>
                              : <span className="truncate">{valueLabel(t.set_role) || "—"}</span>}
                          </div>
                        );
                      }
                      case "substyle": {
                        // The sub-genre's glyph before its name, both in its colour, in an outline pill (the owner,
                        // 2026-12-04: bare, it read faintly on vivid backgrounds). One shown from the artist's
                        // confirmed genre has a dashed outline; the track's own a solid one.
                        const key = t.psy_substyle || t.artist_substyle || "";
                        const fromArtist = !t.psy_substyle && !!t.artist_substyle;
                        return (
                          <div key={id} role="cell" className="flex h-full min-w-0 items-center justify-center px-1.5 text-2xs text-cm-muted">
                            {key ? <SubstylePill value={key} dashed={fromArtist}
                              title={fromArtist ? `${valueLabel(key)} · από το επιβεβαιωμένο είδος του καλλιτέχνη` : undefined} /> : "—"}
                          </div>
                        );
                      }
                      default: {
                        const value = id === "genre" ? t.genre || "—"
                          : id === "soundcloud-plays" ? fmtCount(soundCloudTrack.soundcloud_playback_count)
                          : id === "soundcloud-likes" ? fmtCount(soundCloudTrack.soundcloud_likes_count)
                          : id === "last" ? playedDay(t.last_played_at) ?? "ποτέ"
                          : id === "plays" ? (t.play_count ? String(t.play_count) : "—")
                          : id === "added" ? playedDay(t.imported_at) ?? "—"
                          : fmtEpoch(t.created_time);
                        return (
                          <div key={id} role="cell" title={id === "last" ? playedWhen(t.last_played_at) : undefined} className={cn(
                            CELL_CLASS, "text-2xs tabular-nums",
                            id === "last" || id === "added" || id === "created" ? "text-cm-faint" : "text-cm-muted",
                            (id.startsWith("soundcloud-") || id === "plays") && "font-mono",
                            id.startsWith("soundcloud-") && "px-1",
                            id === "last" && "flex h-full items-center justify-center",
                            id === "last" && GRID_BORDER_L,
                          )}>{value}</div>
                        );
                      }
                    }
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
      </ActionContextMenu>
      <OverlayScrollbar target={parentRef} />
    </div>
  );
});

export default TrackTable;
