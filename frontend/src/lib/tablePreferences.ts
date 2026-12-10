import { axisLabel } from "./labels";
import { getPref, type LibraryProfile } from "./prefs";
import type { SortKey } from "./trackSort";

export const TABLE_PREFERENCES_KEY = "cratemind:table:full:v2";
export const LEGACY_COLUMN_WIDTHS_KEY = "cratemind:colw:v1";
export const MAX_COLUMN_WIDTH = 640;

/**
 * `width` is the default that «Επαναφορά μεγεθών» restores (the user's tuned widths, 2026-11-02) and also the
 * minimum, except where `minWidth` lets a column shrink further. The array order is the column order (the owner's,
 * 2026-12-10: the track, its waveform with its parts, the sub-genre, then the status, the role and the ratings).
 */
export const LIBRARY_COLUMNS = [
  { id: "track", label: "Track", width: 381, minWidth: 261, sortKey: "title" },
  // The mini waveform with the track's parts in their colours (components/WaveStripCell.tsx); it took the place of the
  // «Δομή» column on 2026-12-10, and is shown by default since.
  { id: "wave", label: "Κυματομορφή", width: 148, minWidth: 72 },
  { id: "substyle", label: "Υποείδος", width: 124, sortKey: "substyle" },
  { id: "status", label: "Κατάσταση", width: 122, sortKey: "status" },
  // Right after the status since 2026-12-04 (the owner's): a filled pill, then an outlined one.
  { id: "role", label: "Ρόλος", width: 98, sortKey: "role" },
  // The three DJ ratings share one width (the owner's, 2026-12-10): bands or a bar fit at 72.
  { id: "energy", label: "Ενέργεια", width: 112, minWidth: 72, sortKey: "energy" },
  { id: "darkness", label: "Σκοτεινότητα", width: 112, minWidth: 72, sortKey: "darkness" },
  { id: "valence", label: "Συναισθηματικό σθένος", width: 136, minWidth: 96, sortKey: "valence", hidden: true },
  { id: "melody", label: "Μελωδία", width: 112, minWidth: 72, sortKey: "melody" },
  { id: "weirdness", label: "Ιδιορρυθμία", width: 139, minWidth: 99, sortKey: "weirdness" },
  { id: "bpm", label: "BPM", width: 52, sortKey: "bpm" },
  { id: "key", label: "Key", width: 52, sortKey: "key" },
  { id: "loudness", label: "LUFS", width: 50, minWidth: 50, sortKey: "loudness" },
  // The file-quality verdict (lib/fileQuality.ts), hidden until switched on in the column list (2026-12-09).
  { id: "quality", label: "Ποιότητα", width: 140, sortKey: "quality", hidden: true },
  { id: "duration", label: "Διάρκεια", width: 50, minWidth: 50, sortKey: "duration" },
  { id: "genre", label: "Είδος", width: 72, sortKey: "genre", hidden: true },
  { id: "soundcloud-plays", label: "SC Plays", width: 50, minWidth: 50, sortKey: "soundcloud_plays" },
  { id: "soundcloud-likes", label: "SC Likes", width: 50, minWidth: 50, sortKey: "soundcloud_likes" },
  // The last recorded play (the play history bumps `last_played_at`); «Παίχτηκε» beside «Προστέθηκε» since 2026-12-04.
  { id: "last", label: "Παίχτηκε", width: 97, sortKey: "last", hidden: true },
  // How many plays the history holds for the track (`play_count`), named as the «SC Plays» column beside it is.
  { id: "plays", label: "Plays", width: 56, sortKey: "plays", hidden: true },
  { id: "added", label: "Προστέθηκε", width: 97, sortKey: "added" },
  { id: "created", label: "Δημιουργήθηκε", width: 81, sortKey: "created", hidden: true },
] as const satisfies ReadonlyArray<{ id: string; label: string; width: number; minWidth?: number; sortKey?: SortKey; hidden?: boolean }>;

export type LibraryColumnId = typeof LIBRARY_COLUMNS[number]["id"];
/** A snapshot for one profile: shared widths, that profile's column visibility. */
export type TablePreferences = {
  version: 2;
  widths: Record<LibraryColumnId, number>;
  visibility: Record<LibraryColumnId, boolean>;
};
/** Stored form: `visibility` holds one map per profile (a legacy flat map belongs to DJ). */
type StoredVisibility = Partial<Record<LibraryProfile, Record<string, unknown>>>;

/** Header text: the shared axes follow the profile («Ενέργεια» / «Διέγερση»). */
export function columnLabel(column: { id: string; label: string }, profile?: LibraryProfile): string {
  return column.id === "energy" || column.id === "darkness" || column.id === "valence"
    ? axisLabel(column.id, profile)
    : column.label;
}

/** Therapy hides darkness and shows valence, until the user toggles a column in that profile. */
function defaultVisible(column: typeof LIBRARY_COLUMNS[number], profile: LibraryProfile): boolean {
  if (profile === "therapy" && column.id === "darkness") return false;
  if (profile === "therapy" && column.id === "valence") return true;
  return !("hidden" in column && column.hidden);
}

/**
 * The stored object's revision (`rev`, beside `version: 2`, which the native QA reads). Without `rev >= 1` the widths
 * were stored before the 2026-12-10 defaults: a width that still equals its column's old default moves to the new one,
 * once (`migrate()` writes `rev: 1`); a width the user tuned stays.
 */
export const TABLE_PREFERENCES_REV = 1;
export const OLD_DEFAULT_WIDTHS: Partial<Record<LibraryColumnId, number>> = {
  duration: 96, loudness: 72, "soundcloud-plays": 65, "soundcloud-likes": 64, energy: 136, darkness: 138, melody: 135,
};

/**
 * Whether «Κυματομορφή» shows, from a profile's stored map. A map that still holds a `structure` key was written before
 * the «Δομή» column joined it (2026-12-10), and every save wrote each column's boolean, so its `wave: false` is the old
 * default written out, not a choice: the merged column shows (the owner asked for it). `migrate()` then writes the map
 * without `structure`, so this runs once per profile; afterwards `wave` reads as stored.
 */
function waveVisible(visibility: Record<string, unknown>): boolean {
  if ("structure" in visibility) return true;
  return typeof visibility.wave === "boolean" ? visibility.wave : true;
}
type PreferenceSource = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  subscribe?: (listener: () => void) => () => void;
  flush?: () => Promise<void>;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function parse(raw: string | null): Record<string, unknown> | null {
  if (!raw || raw.length > 8192) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return record(value) ? value : null;
  } catch { return null; }
}
export function columnMinWidth(id: LibraryColumnId): number {
  const column: { width: number; minWidth?: number } = LIBRARY_COLUMNS.find(c => c.id === id)!;
  return column.minWidth ?? column.width;
}
/** Clamped to [minimum, MAX_COLUMN_WIDTH]; a non-finite value falls back to the default width. */
export function clampColumnWidth(id: LibraryColumnId, value: number): number {
  if (!Number.isFinite(value)) return LIBRARY_COLUMNS.find(c => c.id === id)!.width;
  return Math.round(Math.max(columnMinWidth(id), Math.min(MAX_COLUMN_WIDTH, value)));
}

function storedVisibility(current: Record<string, unknown> | null): StoredVisibility {
  const visibility = current && record(current.visibility) ? current.visibility : null;
  if (!visibility) return {};
  if (!record(visibility.dj) && !record(visibility.therapy)) return { dj: visibility };
  return {
    ...(record(visibility.dj) ? { dj: visibility.dj } : {}),
    ...(record(visibility.therapy) ? { therapy: visibility.therapy } : {}),
  };
}

function readStored(raw: string | null) {
  const parsed = parse(raw);
  const current = parsed?.version === 2 ? parsed : null;
  return { current, visibility: storedVisibility(current) };
}

export function readTablePreferences(
  raw: string | null, legacyRaw: string | null = null, profile: LibraryProfile = getPref("libraryProfile"),
): TablePreferences {
  const { current, visibility: stored } = readStored(raw);
  const widths: Record<string, unknown> = current && record(current.widths) ? current.widths : current ? {} : parse(legacyRaw) ?? {};
  const oldDefaults = !(current && typeof current.rev === "number" && current.rev >= TABLE_PREFERENCES_REV);
  const width = (column: typeof LIBRARY_COLUMNS[number]) => {
    const value = widths[column.id];
    if (typeof value !== "number") return column.width;
    if (oldDefaults && Math.round(value) === OLD_DEFAULT_WIDTHS[column.id]) return column.width;
    return clampColumnWidth(column.id, value);
  };
  const visibility: Record<string, unknown> = stored[profile] ?? {};
  return {
    version: 2,
    widths: Object.fromEntries(LIBRARY_COLUMNS.map(column => [column.id, width(column)])) as TablePreferences["widths"],
    visibility: Object.fromEntries(LIBRARY_COLUMNS.map(column => [
      column.id, column.id === "track" ? true
        : column.id === "wave" ? waveVisible(visibility)
        : typeof visibility[column.id] === "boolean" ? visibility[column.id] : defaultVisible(column, profile),
    ])) as TablePreferences["visibility"],
  };
}

/**
 * Reads before every edit so separate table instances cannot overwrite each other's preferences.
 * Snapshots are for the active `profile`; a save rewrites only that profile's visibility map.
 */
export function createTablePreferenceStore(storage: PreferenceSource, profile: () => LibraryProfile = () => "dj") {
  const listeners = new Set<() => void>();
  let lastRaw: string | null | undefined;
  let lastLegacy: string | null | undefined;
  let lastProfile: LibraryProfile | undefined;
  let snapshot: TablePreferences | undefined;
  function getSnapshot() {
    const raw = storage.getItem(TABLE_PREFERENCES_KEY);
    const legacy = storage.getItem(LEGACY_COLUMN_WIDTHS_KEY);
    const active = profile();
    if (!snapshot || raw !== lastRaw || legacy !== lastLegacy || active !== lastProfile) {
      lastRaw = raw;
      lastLegacy = legacy;
      lastProfile = active;
      snapshot = readTablePreferences(raw, legacy, active);
    }
    return snapshot;
  }
  function emit() { listeners.forEach(listener => listener()); }
  function serialize(next: TablePreferences) {
    const others = readStored(storage.getItem(TABLE_PREFERENCES_KEY)).visibility;
    return JSON.stringify({ version: 2, rev: TABLE_PREFERENCES_REV, widths: next.widths, visibility: { ...others, [profile()]: next.visibility } });
  }
  function save(next: TablePreferences) {
    storage.setItem(TABLE_PREFERENCES_KEY, serialize(next));
    emit();
    void storage.flush?.().catch(() => {});
  }
  return {
    getSnapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      const unsubscribe = storage.subscribe?.(listener);
      const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key === TABLE_PREFERENCES_KEY || event.key === LEGACY_COLUMN_WIDTHS_KEY) listener();
      };
      if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(listener);
        unsubscribe?.();
        if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
      };
    },
    migrate() {
      // Reading is side-effect free (including React's repeated snapshot reads).
      const current = getSnapshot();
      if (storage.getItem(TABLE_PREFERENCES_KEY) !== serialize(current)) save(current);
    },
    setWidth(id: LibraryColumnId, width: number) {
      const current = getSnapshot();
      save({ ...current, widths: { ...current.widths, [id]: clampColumnWidth(id, width) } });
    },
    setVisible(id: LibraryColumnId, visible: boolean) {
      if (id === "track") return;
      const current = getSnapshot();
      save({ ...current, visibility: { ...current.visibility, [id]: visible } });
    },
    resetWidths(id?: LibraryColumnId) {
      const current = getSnapshot();
      const defaults = readTablePreferences(null).widths;
      save({ ...current, widths: id ? { ...current.widths, [id]: defaults[id] } : defaults });
    },
  };
}
