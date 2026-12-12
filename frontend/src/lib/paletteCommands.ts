/**
 * The command palette as a keyboard way to DJ (⌘K): pure matching, parsing and guards. No React, no fetch.
 *
 * - Tracks: typed words are matched against what the browser already holds (the Library's blank list, indexed once
 *   per rows array by `trackEntries` in searchSuggest.ts), accent- and case-insensitive in Greek and Latin; a keystroke
 *   only scans that index.
 * - Commands: «ενέργεια 4», «σκοτάδι 2», «μελωδία 1», «κατάσταση εγκεκριμένο», «ρόλος γέφυρα», «sync A», «loop B»,
 *   «eject B», «επόμενο από το set». A partial word lists every command it can still become («ενέρ» → the five bands).
 * - Every command is described against the decks as they are at that moment (`PaletteWorld`): what it will do, to
 *   which track, or why it cannot act now. The palette runs it through the app's own paths (writeRating, the
 *   `cratemind:deck` commands, the player's load and eject), so undo and the announcements work as they always did.
 */
import { fieldLabel, statusLabel, statusValues, valueLabel } from "./labels";
import type { LibraryProfile } from "./prefs";
import { artistSuggestions, bestMatch, looseFold, MIN_NEEDLE, quotable, type ArtistEntry, type TrackEntry } from "./searchSuggest";
import { BANDS, ROLE_LABEL, ROLE_VALUES, bandOf, type BandScale, type RoleValue } from "./tasteProfile";
import { bandAction, roleAction, writeLabel, type TagKeyAction } from "./tagKeys";
import { statusAction } from "./fastRating";
import { DECK_REASONS, deckControlReasons } from "./menus/deckMenu";
import type { Profile, Track } from "./types";

export type DeckId = "A" | "B";
const DECKS: readonly DeckId[] = ["A", "B"];

/** How many tracks the palette lists for typed words. */
export const PALETTE_TRACKS = 12;
/** How many commands one typed text can expand to. */
export const PALETTE_COMMANDS = 10;
/** How many recent commands the empty palette shows first. */
export const RECENT_MAX = 6;
export const RECENT_KEY = "cratemind:palette-recent";

// --- tracks -----------------------------------------------------------------------------------------------------

/** One Library row as the palette matches it: every row, copies included (the palette acts on one id, so a present
 *  copy must never hide behind a missing one with the same name), and a row without a title by its file name. */
export type PaletteEntry = TrackEntry & { missing: boolean };

const paletteMemo = new WeakMap<readonly Track[], readonly PaletteEntry[]>();

/** The Library rows as palette entries, in the list's order. Built once per rows array. */
export function paletteEntries(rows: readonly Track[] | null): readonly PaletteEntry[] | null {
  if (!rows) return null;
  const known = paletteMemo.get(rows);
  if (known) return known;
  const out: PaletteEntry[] = [];
  for (const row of rows) {
    const title = ((row.title ?? "").trim() || (row.file_name ?? "").trim());
    const loose = looseFold(title);
    if (!loose) continue;
    const artist = (row.artist ?? "").trim();
    out.push({ id: row.id, title, artist, loose, by: looseFold(artist), missing: !!row.missing });
  }
  paletteMemo.set(rows, out);
  return out;
}

type TrackHit<E> = { entry: E; best: number; sum: number; title: number };

/**
 * The tracks whose title and artist hold every typed word (each word at the start of the text, at the start of a
 * word, or inside one), best first: the whole phrase at the start of the title or the artist, then words that start
 * words, then the title's order. At most `limit`.
 */
export function matchTracks<E extends TrackEntry & { missing?: boolean }>(text: string, entries: readonly E[] | null, limit = PALETTE_TRACKS): E[] {
  const phrase = looseFold(text);
  if (!entries || phrase.length < MIN_NEEDLE) return [];
  const words = phrase.split(" ").filter(Boolean);
  const hits: TrackHit<E>[] = [];
  for (const entry of entries) {
    let sum = 0;
    let all = true;
    for (const word of words) {
      const inTitle = bestMatch(entry.loose, word);
      const inArtist = bestMatch(entry.by, word);
      const tier = Math.min(inTitle?.tier ?? 9, inArtist?.tier ?? 9);
      if (tier === 9) { all = false; break; }
      sum += tier;
    }
    if (!all) continue;
    const title = bestMatch(entry.loose, phrase)?.tier ?? 3;
    const artist = bestMatch(entry.by, phrase)?.tier ?? 3;
    // «artist title» typed in that order is as good as the title's own start.
    const both = bestMatch(`${entry.by} ${entry.loose}`, phrase)?.tier ?? 3;
    hits.push({ entry, best: Math.min(title, artist, both), sum, title });
  }
  // A present copy before a missing one of the same rank.
  hits.sort((a, b) => a.best - b.best || a.sum - b.sum || a.title - b.title || Number(!!a.entry.missing) - Number(!!b.entry.missing)
    || (a.entry.loose < b.entry.loose ? -1 : a.entry.loose > b.entry.loose ? 1 : a.entry.id - b.entry.id));
  return hits.slice(0, limit).map(hit => hit.entry);
}

const rowMemo = new WeakMap<readonly Track[], Map<number, Track>>();
/** The rows by id, built once per rows array. */
export function rowsById(rows: readonly Track[]): Map<number, Track> {
  const known = rowMemo.get(rows);
  if (known) return known;
  const map = new Map(rows.map(row => [row.id, row]));
  rowMemo.set(rows, map);
  return map;
}

/** Text the palette must leave to the server's search (the Library's search language: a field, a negation, quotes). */
export const needsServerSearch = (text: string): boolean => /[:"]/.test(text) || /(^|\s)-\S/.test(text);

// --- artists ----------------------------------------------------------------------------------------------------

export const ARTIST_VALUE_PREFIX = "artist-";

/** The first five artist suggestions whose names can be used in a Library query. */
export function matchArtists(text: string, entries: readonly ArtistEntry[] | null) {
  if (!entries || needsServerSearch(text)) return [];
  return artistSuggestions(text, entries).flatMap(option => {
    if (option.kind !== "artist") return [];
    const name = quotable(option.name);
    return name === null ? [] : [{ name: option.name, count: option.count, needle: option.needle, query: `artist:"${name}"` }];
  }).slice(0, 5);
}

export function artistLibraryHref(query: string, pathname: string, search: string): string {
  const params = new URLSearchParams(pathname === "/library" ? search : "");
  params.delete("view");
  params.delete("section");
  params.delete("track");
  params.set("q", query);
  return `/library?${params.toString()}`;
}

// --- commands ---------------------------------------------------------------------------------------------------

export type PaletteCommand =
  | { kind: "rate"; scale: BandScale; band: number; deck: DeckId | null }
  | { kind: "status"; status: string; deck: DeckId | null }
  | { kind: "role"; role: RoleValue; deck: DeckId | null }
  | { kind: "sync" | "loop" | "eject"; deck: DeckId }
  | { kind: "next" };

type Verb = "energy" | "darkness" | "melody" | "status" | "role" | "sync" | "loop" | "eject" | "next";

/** The words that start a command, folded (no accents). The first one is the command's own name. */
const VERBS: Record<Verb, readonly string[]> = {
  energy: ["ενεργεια", "energy"],
  darkness: ["σκοταδι", "σκοτεινοτητα", "darkness", "dark"],
  melody: ["μελωδια", "melody"],
  status: ["κατασταση", "status"],
  role: ["ρολοσ", "role"],
  sync: ["sync", "συγχρονισμοσ"],
  loop: ["loop", "λουπα"],
  eject: ["eject", "αφαιρεση", "βγαλε"],
  next: ["επομενο", "next"],
};
const VERB_ORDER = Object.keys(VERBS) as Verb[];
const DJ_ONLY: ReadonlySet<Verb> = new Set(["energy", "darkness", "melody", "role"]);
const DECK_WORDS: Record<string, DeckId> = { a: "A", b: "B", α: "A", β: "B" };
const FILLER = new Set(["deck", "ντεκ", "στο", "στον", "to", "on"]);
const NEXT_TAIL = ["απο", "το", "set", "του", "track", "from", "the"];

/** A typed word that can still become `word`: its start, two letters at least (or the whole of a shorter word). */
const startsWord = (typed: string, word: string) => typed.length > 0 && word.startsWith(typed) && (typed.length >= 2 || word.length <= typed.length);

/** The choices of a command's argument whose folded names start with `rest` (all of them for an empty rest). */
function pick<T>(rest: string, choices: readonly { value: T; names: readonly string[] }[]): T[] {
  if (!rest) return choices.map(choice => choice.value);
  return choices.filter(choice => choice.names.some(name => name.startsWith(rest))).map(choice => choice.value);
}

/** What the typed text can be as commands, at most `PALETTE_COMMANDS`; none when the first word starts no command. */
export function parseCommands(text: string, profile: LibraryProfile): PaletteCommand[] {
  const words = looseFold(text).split(" ").filter(Boolean);
  if (!words.length) return [];
  const verbs = VERB_ORDER.filter(verb => (profile === "dj" || !DJ_ONLY.has(verb)) && VERBS[verb].some(word => startsWord(words[0], word)));
  if (!verbs.length) return [];
  let deck: DeckId | null = null;
  const rest: string[] = [];
  for (const word of words.slice(1)) {
    if (DECK_WORDS[word] && deck === null) deck = DECK_WORDS[word];
    else if (!FILLER.has(word)) rest.push(word);
  }
  const arg = rest.join(" ");
  const out: PaletteCommand[] = [];
  for (const verb of verbs) {
    if (verb === "energy" || verb === "darkness" || verb === "melody") {
      const bands = BANDS[verb].map((band, i) => ({ value: i + 1, names: [String(i + 1), looseFold(band.name)] }));
      for (const band of pick(arg, bands)) out.push({ kind: "rate", scale: verb, band, deck });
    } else if (verb === "status") {
      const choices = statusValues(profile).map(status => ({ value: status, names: [looseFold(statusLabel(status, profile)), status] }));
      for (const status of pick(arg, choices)) out.push({ kind: "status", status, deck });
    } else if (verb === "role") {
      const choices = ROLE_VALUES.map(role => ({ value: role, names: [looseFold(ROLE_LABEL[role]), role] }));
      for (const role of pick(arg, choices)) out.push({ kind: "role", role, deck });
    } else if (verb === "next") {
      if (rest.every(word => NEXT_TAIL.some(tail => tail.startsWith(word)))) out.push({ kind: "next" });
    } else if (!arg) {
      for (const d of deck ? [deck] : DECKS) out.push({ kind: verb, deck: d });
    }
  }
  return out.slice(0, PALETTE_COMMANDS);
}

/**
 * The command the typed text names in full, the only one that may take a plain Enter: a band, status or role with its
 * value typed (one choice left), a deck command with its deck letter, or «επόμενο» spelled out. A verb alone or a
 * partial word («εν», «lo») names none, so Enter keeps opening a page or a track while a name is still being typed.
 */
export function completeCommand(text: string, profile: LibraryProfile): PaletteCommand | null {
  const commands = parseCommands(text, profile);
  if (commands.length !== 1) return null;
  const command = commands[0];
  const words = looseFold(text).split(" ").filter(Boolean);
  const rest = words.slice(1).filter(word => !DECK_WORDS[word] && !FILLER.has(word));
  if (command.kind === "next") return VERBS.next.includes(words[0]) ? command : null;
  if (command.kind === "sync" || command.kind === "loop" || command.kind === "eject") return words.slice(1).some(word => DECK_WORDS[word]) ? command : null;
  return rest.length > 0 ? command : null;
}

/** A stable key: the row's identity in the list, and what «Πρόσφατα» stores. */
export function commandKey(command: PaletteCommand): string {
  switch (command.kind) {
    case "rate": return `rate:${command.scale}:${command.band}:${command.deck ?? ""}`;
    case "status": return `status:${command.status}:${command.deck ?? ""}`;
    case "role": return `role:${command.role}:${command.deck ?? ""}`;
    case "next": return "next";
    default: return `${command.kind}:${command.deck}`;
  }
}

/** The command a stored key names, or null for one this build (or this profile) does not know. */
export function commandFromKey(key: string, profile: LibraryProfile): PaletteCommand | null {
  const [kind, a, b, c] = key.split(":");
  const deckOf = (value: string | undefined): DeckId | null | undefined => value === "" || value === undefined ? null : value === "A" || value === "B" ? value : undefined;
  if (kind === "next" && a === undefined) return { kind: "next" };
  if (kind === "sync" || kind === "loop" || kind === "eject") {
    const deck = deckOf(a);
    return deck ? { kind, deck } : null;
  }
  if (kind === "rate" && profile === "dj" && (a === "energy" || a === "darkness" || a === "melody")) {
    const band = Number(b);
    const deck = deckOf(c);
    return Number.isInteger(band) && band >= 1 && band <= BANDS[a].length && deck !== undefined ? { kind, scale: a, band, deck } : null;
  }
  if (kind === "status" && statusValues(profile).some(status => status === a)) {
    const deck = deckOf(b);
    return deck !== undefined ? { kind, status: a, deck } : null;
  }
  if (kind === "role" && profile === "dj" && (ROLE_VALUES as readonly string[]).includes(a)) {
    const deck = deckOf(b);
    return deck !== undefined ? { kind, role: a as RoleValue, deck } : null;
  }
  return null;
}

// --- the world the palette acts in --------------------------------------------------------------------------------

export interface PaletteDeck {
  track: Track | null;
  playing: boolean;
  /** A transition owns the deck (`transportOwnerOf`). */
  owned: boolean;
  /** The deck plays on the stretch engine (loop needs it). */
  onEngine: boolean;
  /** The engine has the track decoded. */
  ready: boolean;
}

export interface PaletteWorld {
  profile: LibraryProfile;
  twoDeck: boolean;
  /** A set mix runs: loads, ejects and deck commands would cut into it. */
  mixRunning: boolean;
  decks: Record<DeckId, PaletteDeck>;
  lastPlaying: DeckId | null;
  /** The track open in the Library's inspector, with its profile (lib/openTrack.ts). */
  openTrack: Track | null;
  /** The one active set (the set open last in «Χτίσιμο set», else the newest), which «επόμενο από το set» reads and
   *  «Προσθήκη στο set» writes to, as Shift + pad 6 does. `title` is null until the palette's read of the list lands. */
  set: { id: number; title: string | null } | null;
  /** The deck whose Sync is on (`getMixer().syncLock`): its «sync» turns the lock off, as the deck's button does. */
  syncLock?: DeckId | null;
}

export const REASONS = {
  mix: "τρέχει μίξη set",
  // The deck menu's own words for the same states (lib/menus/deckMenu.ts).
  ...DECK_REASONS,
  playing: "παίζει",
  twoDeck: "μόνο με δύο decks",
  missing: "λείπει το αρχείο",
  noTarget: "κανένα track σε deck ή ανοιχτό στα Αρχεία",
  whichDeck: "και τα δύο decks έχουν track: γράψε A ή B",
  noSet: "κανένα ενεργό set",
} as const;

const empty = (deck: DeckId) => `το Deck ${deck} είναι άδειο`;

/** «Καλλιτέχνης – τίτλος», or the title (file name) alone. */
export function trackLine(track: Pick<Track, "artist" | "title" | "file_name">): string {
  const title = track.title || track.file_name;
  return track.artist ? `${track.artist} – ${title}` : title;
}

export type Target = { track: Track; deck: DeckId | null; where: string } | { reason: string };

/**
 * The track a rating, status or role command writes to: the named deck's; else the playing deck's (the one that
 * started last when both play); else the track open in the Library; else the one loaded deck's.
 */
export function ratingTarget(world: PaletteWorld, deck: DeckId | null): Target {
  const at = (d: DeckId): Target => {
    const track = world.decks[d].track;
    return track ? { track, deck: d, where: `Deck ${d}${world.decks[d].playing ? " (παίζει)" : ""}` } : { reason: empty(d) };
  };
  if (deck) return at(deck);
  const playing = DECKS.filter(d => world.decks[d].playing && world.decks[d].track);
  if (playing.length === 1) return at(playing[0]);
  if (playing.length === 2) return at(world.lastPlaying && playing.includes(world.lastPlaying) ? world.lastPlaying : "A");
  if (world.openTrack) return { track: world.openTrack, deck: null, where: "Αρχεία" };
  const loaded = DECKS.filter(d => world.decks[d].track);
  if (loaded.length === 1) return at(loaded[0]);
  if (loaded.length === 2) return world.lastPlaying ? at(world.lastPlaying) : { reason: REASONS.whichDeck };
  return { reason: REASONS.noTarget };
}

/** The write a rating, status or role command makes. */
export function commandAction(command: PaletteCommand, profile: LibraryProfile): TagKeyAction | null {
  if (command.kind === "rate") return bandAction(command.scale, command.band, profile);
  if (command.kind === "status") return statusAction(command.status, profile);
  if (command.kind === "role") return roleAction(command.role);
  return null;
}

/** The track's shown values of the fields `action` writes, so the toast names the change and offers «Αναίρεση»; none
 *  when the track came without them (a set row's track), as the deck strip does. */
export function shownValues(track: Track, action: TagKeyAction): Partial<Profile> | undefined {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(action.patch)) {
    const value = (track as unknown as Record<string, unknown>)[key];
    if (value === undefined) return undefined;
    out[key] = value;
  }
  return out as Partial<Profile>;
}

/** Why a deck command cannot act now, by the rules the deck and its menu apply; null when it can. */
export function deckReason(world: PaletteWorld, kind: "sync" | "loop" | "eject", deck: DeckId): string | null {
  const state = world.decks[deck];
  if (!state.track) return empty(deck);
  if (world.mixRunning) return REASONS.mix;
  if (state.owned) return REASONS.transition;
  if (kind === "eject") return state.playing ? REASONS.playing : null;
  if (!world.twoDeck) return REASONS.twoDeck;
  // The deck menu's rule: loop needs the engine with the track decoded; Sync, like key lock, needs the engine.
  const controls = deckControlReasons({ onEngine: state.onEngine, ready: state.ready }, state.owned);
  if (kind === "loop") return controls.loop;
  if (world.syncLock === deck) return null; // turning the lock off always works
  if (controls.keylock) return controls.keylock;
  const other: DeckId = deck === "A" ? "B" : "A";
  return world.decks[other].track ? null : empty(other);
}

/** Why «Προσθήκη στο set» cannot write: there is no set at all. */
export function addSetReason(world: PaletteWorld): string | null {
  return world.set ? null : REASONS.noSet;
}

/** Why a track cannot be loaded on `deck` now (the track menu's rules, and never under a transition); null when it can. */
export function loadReason(world: PaletteWorld, deck: DeckId, track: Pick<Track, "missing">): string | null {
  if (track.missing) return REASONS.missing;
  if (world.mixRunning) return REASONS.mix;
  if (world.decks[deck].owned) return REASONS.transition;
  if (world.decks[deck].playing) return REASONS.playing;
  return null;
}

export interface CommandView {
  /** The row's name: «Ενέργεια: ώθηση». */
  label: string;
  /** What Enter will do, said before it is pressed, or why it cannot act now. */
  detail: string;
  /** Set when the command cannot act now. */
  reason: string | null;
}

const cap = (text: string) => text.charAt(0).toLocaleUpperCase("el") + text.slice(1);

/** The command's name as the row shows it. */
export function commandLabel(command: PaletteCommand, profile: LibraryProfile): string {
  const onDeck = "deck" in command && command.deck ? ` · Deck ${command.deck}` : "";
  switch (command.kind) {
    case "rate": return `${cap(fieldLabel(command.scale, profile))}: ${BANDS[command.scale][command.band - 1].name}${onDeck}`;
    case "status": return `Κατάσταση: ${command.status === "weapon" && profile === "dj" ? "BANGER" : statusLabel(command.status, profile)}${onDeck}`;
    case "role": return `Ρόλος: ${valueLabel(command.role)}${onDeck}`;
    case "sync": return `Sync · Deck ${command.deck}`;
    case "loop": return `Loop · Deck ${command.deck}`;
    case "eject": return `Αφαίρεση από το Deck ${command.deck}`;
    case "next": return "Επόμενο track από το set";
  }
}

/** The row for a command in this world: its name, what it will do, or why it cannot. */
export function describeCommand(command: PaletteCommand, world: PaletteWorld): CommandView {
  const label = commandLabel(command, world.profile);
  const refuse = (reason: string): CommandView => ({ label, detail: reason, reason });
  if (command.kind === "rate" || command.kind === "status" || command.kind === "role") {
    const target = ratingTarget(world, command.deck);
    if ("reason" in target) return refuse(target.reason);
    return { label, detail: `${target.where}: ${trackLine(target.track)} · ${changeText(command, target.track, world.profile)}`, reason: null };
  }
  if (command.kind === "next") {
    if (world.mixRunning) return refuse(REASONS.mix);
    if (!world.set) return refuse(REASONS.noSet);
    const named = world.set.title ? `«${world.set.title}»` : "το ενεργό set";
    const plan = nextPlan(world);
    if ("reason" in plan) return refuse(plan.reason);
    const after = plan.after ? `μετά το «${plan.after.title || plan.after.file_name}»` : "το πρώτο του";
    const cued = world.decks[plan.deck].track;
    const instead = cued ? ` · αντί για «${cued.title || cued.file_name}»` : "";
    return { label, detail: `Φορτώνει στο Deck ${plan.deck} ${after}, από ${named}${instead}`, reason: null };
  }
  const reason = deckReason(world, command.kind, command.deck);
  if (reason) return refuse(reason);
  const track = world.decks[command.deck].track!;
  const what = command.kind === "sync"
    ? world.syncLock === command.deck ? `Sync ανενεργό: το Deck ${command.deck} σταματά να ακολουθεί το άλλο deck` : `Ταιριάζει το tempo του Deck ${command.deck} στο άλλο deck`
    : command.kind === "loop" ? "Loop ενεργό ή ανενεργό"
      : "Βγάζει το track από το deck";
  return { label, detail: `${what} · ${trackLine(track)}`, reason: null };
}

/** What a rating, status or role command will change on `track`: «ενέργεια ροή → ώθηση», or «το έχει ήδη». */
export function changeText(command: PaletteCommand, track: Track, profile: LibraryProfile): string {
  const action = commandAction(command, profile);
  if (!action) return "";
  return alreadyHolds(command, track, profile) ? "το έχει ήδη" : writeLabel(action, shownValues(track, action), profile);
}

/** True when the track already holds what the command writes (a DJ band counts by band, as the meters do): then the
 *  palette writes nothing, as its row said. False when the track came without the field. */
export function alreadyHolds(command: PaletteCommand, track: Track, profile: LibraryProfile): boolean {
  const action = commandAction(command, profile);
  if (!action) return false;
  const values = shownValues(track, action);
  return !!values && Object.keys(action.patch).every(key => sameValue(command, key, values, action));
}

/** True when the track already holds what the command writes (a DJ band counts by band, as the meters do). */
function sameValue(command: PaletteCommand, key: string, values: Partial<Profile>, action: TagKeyAction): boolean {
  const before = (values as Record<string, unknown>)[key] ?? null;
  const next = (action.patch as Record<string, unknown>)[key] ?? null;
  if (command.kind === "rate") return bandOf(command.scale, before as number | null) === command.band;
  return before === next;
}

/**
 * Where «επόμενο από το set» loads, from the decks alone: the track playing now (the deck that started last when
 * both play; else the one loaded deck) is the one the set continues from, and the other deck takes the next row.
 * With no deck loaded, the set's first row goes to Deck A. The row itself is read from the set when it runs.
 */
export function nextPlan(world: PaletteWorld): { deck: DeckId; after: Track | null } | { reason: string } {
  const playing = DECKS.filter(d => world.decks[d].playing && world.decks[d].track);
  const loaded = DECKS.filter(d => world.decks[d].track);
  const from: DeckId | null = playing.length === 1 ? playing[0]
    : playing.length === 2 ? (world.lastPlaying ?? "A")
      : loaded.length === 1 ? loaded[0]
        : loaded.length === 2 ? world.lastPlaying : null;
  if (loaded.length === 2 && !from) return { reason: REASONS.whichDeck };
  // With one deck shown, cueing the other deck opens the two-deck dock, as the palette's own loads do.
  const deck: DeckId = from ? (from === "A" ? "B" : "A") : "A";
  if (world.decks[deck].owned) return { reason: REASONS.transition };
  if (world.decks[deck].playing) return { reason: `το Deck ${deck} παίζει` };
  return { deck, after: from ? world.decks[from].track : null };
}

/** The set row after `afterId` (its first appearance); the first row when `afterId` is null. Null at the set's end;
 *  "absent" when the track is not in the set. */
export function nextInSet(ids: readonly number[], afterId: number | null): number | null | "absent" {
  if (afterId === null) return ids[0] ?? null;
  const at = ids.indexOf(afterId);
  if (at < 0) return "absent";
  return ids[at + 1] ?? null;
}

// --- recent commands ----------------------------------------------------------------------------------------------

/** A recent entry: a command's key ("cmd:" + commandKey), a page ("nav:" + href) or a settings section ("settings:" + id). */
export function parseRecent(stored: string | null | undefined): string[] {
  if (!stored) return [];
  try {
    const value: unknown = JSON.parse(stored);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length < 200).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

/** The list with `key` first, once, at most `RECENT_MAX`. */
export function pushRecent(list: readonly string[], key: string): string[] {
  return [key, ...list.filter(item => item !== key)].slice(0, RECENT_MAX);
}

/**
 * Whether the typed text names a page or a setting: a word of a row's name or keywords starts with it (folded). Then the
 * palette lists the pages before artists and tracks, so «sets» still goes to Sets.
 */
export function namesAPage(text: string, rows: readonly (readonly string[])[]): boolean {
  const needle = looseFold(text);
  if (needle.length < MIN_NEEDLE) return true;
  return rows.some(names => names.some(name => {
    const loose = looseFold(name);
    return loose.startsWith(needle) || loose.includes(` ${needle}`);
  }));
}

/** A complete command goes first, then a named page. Artists lead the music results. */
export function paletteResultOrder({ hasTracks, hasArtists, namesPage, complete }: {
  hasTracks: boolean;
  hasArtists: boolean;
  namesPage: boolean;
  complete: boolean;
}) {
  const hasMusic = hasTracks || hasArtists;
  const pagesFirst = namesPage || !hasMusic;
  const commandsFirst = complete || (!namesPage && !hasMusic);
  const firstArtist = hasArtists && !pagesFirst && !commandsFirst ? `${ARTIST_VALUE_PREFIX}0` : null;
  return { pagesFirst, commandsFirst, firstArtist };
}
