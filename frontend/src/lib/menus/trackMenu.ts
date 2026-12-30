import { Activity, CircleDot, Crosshair, ListCheck, Copy, Download, DoubleTempo, FileAudio, Folder, FolderOpen, Gauge, HalfTempo, Info, Layers, ListMusic, Music2, Repeat, Replace, RotateCcw, Trash2, UserRound, Play, Plus, SlidersHorizontal, Workflow, X } from "../icons";
import { editorStatus, statusLabel, statusValues } from "../labels";
import { REMOVE_ITEM } from "../libraryRemoval";
import { REPLACE_ITEM } from "../replaceFile";
import { REKORDBOX_ITEM } from "../rekordboxExport";
import { STATUS_LOOK } from "../roleLook";
import type { BpmFactor } from "../bpmUpdates";
import type { DeckId } from "../player";
import type { LibraryProfile } from "../prefs";
import { orderSetTargets } from "../setTargets";
import { effectiveBpm } from "../tempo";
import type { DJSet, Track } from "../types";
import { bulkFieldEntries, type BulkField, type BulkPatch } from "../bulkFields";
import { SEPARATOR, tidy, type MaybeEntry, type MenuButton, type MenuEntry } from "./entries";

/**
 * The track menu (single track) and the selection menu, as pure builders. A place shows an item by passing its
 * action; facts decide when a shown item is disabled, with a short reason. The order never changes.
 */
export interface TrackMenuContext {
  profile: LibraryProfile;
  /** Read when the menu opens. */
  deckPlaying: Record<DeckId, boolean>;
  /** A set mix is running: plays and deck loads would cut into it. */
  mixRunning: boolean;
  /** The other sets for «Προσθήκη σε set»; null while they load. */
  sets: DJSet[] | null;
  /** The place's own set (Library's active set, Set Builder's open set): left out of «Προσθήκη σε set». */
  ownSetId: number | null;
  /** Its title for «Προσθήκη στο «…»»; null when the place has none chosen (the item is disabled). */
  ownSetTitle?: string | null;
  /** Why the own set takes nothing right now («αποθήκευση…»); it also replaces «κανένα ενεργό set». */
  ownSetReason?: string;
  /** The track open in the Library inspector: its status belongs to the editor's draft. */
  editingTrackId?: number | null;
  /** Status keys that work in this place («Χαρακτηρισμός tracks»). */
  statusKeys?: Partial<Record<string, string>>;
  /** The applied query already filters this artist. */
  artistFiltered?(artist: string): boolean;

  play?(track: Track): void;
  load?(deck: DeckId, track: Track): void;
  addToOwnSet?(tracks: Track[]): void;
  addToSet(set: DJSet, tracks: Track[]): void;
  newSet(tracks: Track[]): void;
  edit?(track: Track): void;
  setStatus?(track: Track, status: string): void;
  bpm?(track: Track, action: BpmFactor | "reset"): void;
  /** The same change for every track of a selection that can take it. */
  bpmMany?(tracks: Track[], action: BpmFactor | "reset"): void;
  analyze?(tracks: Track[]): void;
  flowFinder?(track: Track): void;
  openArtist?(artist: string): void;
  reveal?(track: Track): void;
  /** «Εμφάνιση στη συλλογή»: the Library's table scrolls to the track and lights it for a moment. */
  showInLibrary?(track: Track): void;
  copy(text: string): void;
  bulkEdit?(): void;
  /** The DJ profile's bulk fields (lib/bulkFields.ts): with `bulkSet`, «Μαζική επεξεργασία» is a submenu of them. */
  bulkFields?: readonly BulkField[];
  /** Writes one field's value on every track of the selection at once; `what` names it for the toast. */
  bulkSet?(tracks: Track[], patch: BulkPatch, what: string): void;
  /** «Εξαγωγή για Rekordbox (XML)»: a selection's tracks as one playlist. */
  exportRekordbox?(tracks: Track[]): void;
  clearSelection?(): void;
  /** «Αφαίρεση από τη συλλογή…»: the tracks' records, never their files; its dialog counts and asks first. */
  remove?(tracks: Track[]): void;
  /** «Αντικατάσταση αρχείου…»: exactly two selected tracks, one's work to the other's file; its dialog asks first. */
  replaceFile?(tracks: Track[]): void;
  /** «Γρήγορη προετοιμασία…»: the selection, one track at a time (pages/Prep.tsx). */
  prep?(tracks: Track[]): void;
  /** «Αυτόματη μίξη…»: the selection as a mix, with no set made. */
  automix?(tracks: Track[]): void;
  /** «Αυτόματη μίξη από εδώ…»: this track and the recommender's next ones as a mix (never in a deck menu). */
  automixFrom?(track: Track): void;
  /** «Μίξη set από εδώ»: a set row's own entry, the set's mix from this row on; `reason` says why it cannot start. */
  setMixFrom?: { onSelect(): void; reason: string | false };
}

export const MENU_REASONS = {
  missing: "λείπει το αρχείο",
  mix: "τρέχει μίξη set",
  playing: "παίζει",
  noActiveSet: "κανένα ενεργό set",
  editing: "ανοιχτό στην καρτέλα Track",
  noBpm: "χωρίς BPM",
  noArtist: "χωρίς καλλιτέχνη",
} as const;

/** The ⓘ: opens the track's card, its facts and its profile. */
export const INFO_ITEM = "Πληροφορίες & προφίλ";
/** A set row's «Μίξη set από εδώ» (the owner, 2026-12-17: start the set's mix at any row). */
export const MIX_FROM_ITEM = "Μίξη set από εδώ";

/** «Καλλιτέχνης – τίτλος», or just the title (file name) without an artist. */
export function trackLine(track: Pick<Track, "artist" | "title" | "file_name">): string {
  const title = track.title || track.file_name;
  return track.artist ? `${track.artist} – ${title}` : title;
}

function disabledBy(...reasons: (string | false | null | undefined)[]): { disabled: boolean; reason?: string; warn?: boolean } {
  const reason = reasons.find((r): r is string => !!r);
  return reason ? { disabled: true, reason, ...(reason === MENU_REASONS.missing && { warn: true }) } : { disabled: false };
}

const OWN_SET_TITLE_MAX = 28;

function ownSetEntry(tracks: Track[], ctx: TrackMenuContext): MaybeEntry {
  if (!ctx.addToOwnSet) return null;
  const add = ctx.addToOwnSet;
  // A long title is cut inside the quotes, so the menu's own truncation never eats the closing ».
  // Counted in code points, so an emoji is never split into a lone surrogate.
  const chars = Array.from(ctx.ownSetTitle ?? "");
  const title = chars.length > OWN_SET_TITLE_MAX ? `${chars.slice(0, OWN_SET_TITLE_MAX - 1).join("")}…` : ctx.ownSetTitle;
  return title
    ? { type: "item", icon: Plus, label: `Προσθήκη στο «${title}»`, ...disabledBy(ctx.ownSetReason), onSelect: () => add(tracks) }
    : ctx.ownSetReason
      ? { type: "item", icon: Plus, label: "Προσθήκη στο set", disabled: true, reason: ctx.ownSetReason, onSelect: () => {} }
      : { type: "item", icon: Plus, label: "Προσθήκη στο ενεργό set", disabled: true, reason: MENU_REASONS.noActiveSet, onSelect: () => {} };
}

function setsEntry(tracks: Track[], ctx: TrackMenuContext): MenuEntry {
  const others = ctx.sets ? orderSetTargets(ctx.sets, ctx.ownSetId) : null;
  return {
    type: "sub",
    icon: ListMusic,
    label: "Προσθήκη σε set",
    entries: tidy([
      others === null && { type: "label", label: "Φόρτωση…" },
      others?.length === 0 && { type: "label", label: "Δεν υπάρχουν άλλα sets." },
      ...(others ?? []).map((set): MenuEntry => ({ type: "item", label: set.title, onSelect: () => ctx.addToSet(set, tracks) })),
      SEPARATOR,
      { type: "item", label: "Νέο set…", onSelect: () => ctx.newSet(tracks) },
    ]),
  };
}

export function trackMenuEntries(track: Track, ctx: TrackMenuContext, placeItems: MaybeEntry[] = []): MenuEntry[] {
  const missing = track.missing && MENU_REASONS.missing;
  const mix = ctx.mixRunning && MENU_REASONS.mix;
  const { play, load, setStatus, bpm, analyze, flowFinder, automixFrom, openArtist, reveal, showInLibrary, edit, remove } = ctx;
  const hasBpm = effectiveBpm(track) != null;
  const shown = editorStatus(track.personal_status, ctx.profile);
  const artist = track.artist?.trim() ?? "";
  const filename = track.absolute_path.split(/[\\/]/).pop() || track.file_name;
  const info = edit && { icon: Info, label: INFO_ITEM, onSelect: () => edit(track) };
  // The track card's own buttons on one line (the owner, 2026-12-16): play, «→ A», «→ B», ⓘ.
  const buttons: MenuButton[] = [
    ...(play ? [{ icon: Play, label: "Αναπαραγωγή", ...disabledBy(missing, mix), onSelect: () => play(track) }] : []),
    ...(load ? (["A", "B"] as const).map((deck): MenuButton => ({
      face: `→ ${deck}`, deck, label: `Φόρτωση στο Deck ${deck}`,
      ...disabledBy(missing, mix, ctx.deckPlaying[deck] && MENU_REASONS.playing),
      onSelect: () => load(deck, track),
    })) : []),
  ];
  return tidy([
    buttons.length > 0 && { type: "row", buttons: info ? [...buttons, info] : buttons },
    SEPARATOR,
    ownSetEntry([track], ctx),
    setsEntry([track], ctx),
    SEPARATOR,
    // A deck's menu has no such line: there the ⓘ is an entry of its own.
    buttons.length === 0 && info && { type: "item", ...info },
    setStatus && {
      type: "sub", icon: CircleDot, label: "Κατάσταση",
      ...disabledBy(ctx.editingTrackId === track.id && MENU_REASONS.editing),
      entries: statusValues(ctx.profile).map((status): MenuEntry => ({
        type: "radio",
        // The pads' icons (the owner, 2026-12-04); with them the group's check mark stands at the row's right end.
        icon: STATUS_LOOK[status as keyof typeof STATUS_LOOK]?.icon,
        label: statusLabel(status, ctx.profile),
        checked: shown === status,
        shortcut: ctx.statusKeys?.[status],
        // Choosing what is already shown would only erase a DJ «banger» shown as approved in therapy.
        onSelect: () => { if (shown !== status) setStatus(track, status); },
      })),
    },
    bpm && {
      type: "sub", icon: Gauge, label: "BPM",
      entries: tidy([
        { type: "item", icon: HalfTempo, label: "Μισό BPM (×½)", ...disabledBy(!hasBpm && MENU_REASONS.noBpm), onSelect: () => bpm(track, 0.5) },
        { type: "item", icon: DoubleTempo, label: "Διπλό BPM (×2)", ...disabledBy(!hasBpm && MENU_REASONS.noBpm), onSelect: () => bpm(track, 2) },
        !!track.bpm_consensus_sources?.startsWith("manual:") && { type: "item", icon: RotateCcw, label: "Επαναφορά αυτόματου BPM", onSelect: () => bpm(track, "reset") },
      ]),
    },
    analyze && { type: "item", icon: Activity, label: "Ανάλυση", onSelect: () => analyze([track]) },
    SEPARATOR,
    flowFinder && ctx.profile === "dj" && { type: "item", icon: Workflow, label: "Προτάσεις από εδώ", onSelect: () => flowFinder(track) },
    automixFrom && { type: "item", icon: Repeat, label: "Αυτόματη μίξη από εδώ…", ...disabledBy(missing), onSelect: () => automixFrom(track) },
    ctx.setMixFrom && { type: "item", icon: Play, label: MIX_FROM_ITEM, ...disabledBy(missing, ctx.setMixFrom.reason), onSelect: ctx.setMixFrom.onSelect },
    openArtist && !(artist && ctx.artistFiltered?.(artist)) && {
      type: "item", icon: UserRound, label: "Tracks του καλλιτέχνη",
      ...disabledBy(!artist && MENU_REASONS.noArtist), onSelect: () => openArtist(artist),
    },
    showInLibrary && { type: "item", icon: Crosshair, label: "Εμφάνιση στη συλλογή", onSelect: () => showInLibrary(track) },
    reveal && { type: "item", icon: Folder, label: "Εμφάνιση στον φάκελο", ...disabledBy(missing), onSelect: () => reveal(track) },
    {
      type: "sub", icon: Copy, label: "Αντιγραφή",
      entries: [
        { type: "item", icon: Music2, label: "Καλλιτέχνης – τίτλος", onSelect: () => ctx.copy(trackLine(track)) },
        { type: "item", icon: FileAudio, label: "Όνομα αρχείου", onSelect: () => ctx.copy(filename) },
        { type: "item", icon: FolderOpen, label: "Διαδρομή αρχείου", onSelect: () => ctx.copy(track.absolute_path) },
      ],
    },
    SEPARATOR,
    remove && { type: "item", icon: Trash2, label: REMOVE_ITEM, danger: true, onSelect: () => remove([track]) },
    SEPARATOR,
    ...placeItems,
  ]);
}

/**
 * «Μαζική επεξεργασία»: in the DJ profile a submenu that sets one field on the whole selection at once (the owner,
 * 2026-12-10), then «Περισσότερα στη μπάρα» for the bar's draft and its «Όλα τα αποτελέσματα»; elsewhere the one item
 * that shows the bar, as before.
 */
function bulkEntry(tracks: Track[], ctx: TrackMenuContext): MaybeEntry {
  const { bulkEdit, bulkSet, bulkFields } = ctx;
  if (ctx.profile !== "dj" || !bulkSet || !bulkFields?.length) {
    return bulkEdit && { type: "item", icon: Layers, label: "Μαζική επεξεργασία…", onSelect: bulkEdit };
  }
  return {
    type: "sub", icon: Layers, label: "Μαζική επεξεργασία",
    entries: tidy([
      ...bulkFieldEntries(bulkFields, (field, option) => bulkSet(tracks, { [field.key]: option.value }, `${field.label}: ${option.label}`)),
      SEPARATOR,
      bulkEdit && { type: "item", icon: SlidersHorizontal, label: "Περισσότερα στη μπάρα", onSelect: bulkEdit },
    ]),
  };
}

/** Right-click on a checked row while two or more are checked: the menu acts on all of them, in table order. */
export function selectionMenuEntries(tracks: Track[], ctx: TrackMenuContext): MenuEntry[] {
  const { analyze, automix, bpmMany, clearSelection, exportRekordbox, prep, remove, replaceFile } = ctx;
  const withBpm = tracks.some(track => effectiveBpm(track) != null);
  const byHand = tracks.some(track => !!track.bpm_consensus_sources?.startsWith("manual:"));
  return tidy([
    { type: "label", label: `${tracks.length.toLocaleString("el-GR")} επιλεγμένα κομμάτια` },
    ownSetEntry(tracks, ctx),
    setsEntry(tracks, ctx),
    SEPARATOR,
    bulkEntry(tracks, ctx),
    bpmMany && {
      type: "sub", icon: Gauge, label: "BPM",
      entries: tidy([
        { type: "item", icon: HalfTempo, label: "Μισό BPM (×½)", ...disabledBy(!withBpm && MENU_REASONS.noBpm), onSelect: () => bpmMany(tracks, 0.5) },
        { type: "item", icon: DoubleTempo, label: "Διπλό BPM (×2)", ...disabledBy(!withBpm && MENU_REASONS.noBpm), onSelect: () => bpmMany(tracks, 2) },
        byHand && { type: "item", icon: RotateCcw, label: "Επαναφορά αυτόματου BPM", onSelect: () => bpmMany(tracks, "reset") },
      ]),
    },
    analyze && { type: "item", icon: Activity, label: "Ανάλυση", onSelect: () => analyze(tracks) },
    prep && { type: "item", icon: ListCheck, label: "Γρήγορη προετοιμασία…", onSelect: () => prep(tracks) },
    automix && { type: "item", icon: Play, label: "Αυτόματη μίξη…", onSelect: () => automix(tracks) },
    SEPARATOR,
    { type: "item", icon: Copy, label: "Αντιγραφή λίστας", onSelect: () => ctx.copy(tracks.map(trackLine).join("\n")) },
    exportRekordbox && { type: "item", icon: Download, label: REKORDBOX_ITEM, onSelect: () => exportRekordbox(tracks) },
    SEPARATOR,
    replaceFile && tracks.length === 2 && { type: "item", icon: Replace, label: REPLACE_ITEM, onSelect: () => replaceFile(tracks) },
    remove && { type: "item", icon: Trash2, label: REMOVE_ITEM, danger: true, onSelect: () => remove(tracks) },
    SEPARATOR,
    clearSelection && { type: "item", icon: X, label: "Καθαρισμός επιλογής", onSelect: clearSelection },
  ]);
}
