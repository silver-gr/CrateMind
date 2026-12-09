/**
 * Search suggestions (the Library's and the «Καλλιτέχνες» page's query bars): pure matching, ranking and the query
 * rewrite of a pick. No React, no fetch: the lists are built once from what the browser already holds (the artist
 * names of GET /artists/names, the Library's blank list) and a keystroke only scans them. Measured on 5,000 tracks
 * and 2,000 artists in tests/searchSuggest.test.ts.
 */
import { foldText, tokenRanges, type QueryToken } from "./queryGrammar";
import type { ArtistName, Track } from "./types";

/** The most rows a list shows (the list scrolls); 8 until 2026-12-03, which the owner found too few. */
export const SUGGEST_LIMIT = 24;
/** Artists never get fewer rows than this while tracks fill the rest. */
export const ARTISTS_BESIDE_TRACKS = 5;
export const MIN_NEEDLE = 2;
/** How many typed plain words can complete one name («ace ven» → «Ace Ventura»). */
export const RUN_WORDS = 4;

export interface ArtistEntry { name: string; count: number; loose: string }
/** `stored` is the artist as the file's row holds it, when the list row says so: the spelling `artist:` always matches
 *  (the shown one can differ: «A ◉ B» is shown as «A, B»). */
export interface TrackEntry { id: number; title: string; artist: string; stored?: string; loose: string; by: string }
/** `from`/`to` is the span of the query a pick replaces; `needle` is the folded text that matched, for the mark.
 *  A track with `via: "artist"` is offered for its artist's name, not its own title (`by` in its entry is that name, folded). */
export type Suggestion =
  | { kind: "artist"; name: string; count: number; needle: string; from: number; to: number }
  | { kind: "track"; id: number; title: string; artist: string; stored?: string; via?: "artist"; needle: string; from: number; to: number }
  /** «Κατάλαβα: …»: the whole field read as a phrase (lib/askLibrary.ts); a pick runs `query` in place of what is typed. */
  | { kind: "ask"; query: string; needle: string; from: number; to: number };

const NOT_WORD = /[^\p{L}\p{N}\s]/gu;
const HAS_WORD = /[\p{L}\p{N}]/u;

/** `foldText`, then punctuation dropped and whitespace runs made one space: «S.U.N. Project» → "sun project". */
export function looseFold(text: string): string {
  return foldText(text).replace(NOT_WORD, "").replace(/\s+/g, " ").trim();
}

/** Where `needle` sits in a loose-folded name: 0 at its start, 1 at the start of a later word, 2 in the middle. */
export function bestMatch(loose: string, needle: string): { at: number; tier: 0 | 1 | 2 } | null {
  if (!needle) return null;
  if (loose.startsWith(needle)) return { at: 0, tier: 0 };
  const word = loose.indexOf(` ${needle}`);
  if (word >= 0) return { at: word + 1, tier: 1 };
  const inside = loose.indexOf(needle);
  return inside >= 0 ? { at: inside, tier: 2 } : null;
}

/** The part of `display` that `needle` matched, as [start, end) in its UTF-16 indices, or null. */
export function markRange(display: string, needle: string): [number, number] | null {
  let loose = "";
  const from: number[] = [];
  const to: number[] = [];
  let i = 0;
  for (const point of display) {
    const end = i + point.length;
    for (const ch of foldText(point)) {
      if (/\s/.test(ch)) {
        if (loose && !loose.endsWith(" ")) { loose += " "; from.push(i); to.push(end); }
      } else if (HAS_WORD.test(ch)) {
        for (let unit = 0; unit < ch.length; unit++) { from.push(i); to.push(end); }
        loose += ch;
      }
    }
    i = end;
  }
  const match = bestMatch(loose, needle);
  if (!match) return null;
  let end = to[match.at + needle.length - 1];
  // An accent written as its own code point belongs to the letter before it.
  while (end < display.length && /^\p{M}/u.test(display.slice(end))) end += 1;
  return [from[match.at], end];
}

/** What can stand inside double quotes for `value`: itself when it holds none, else its longest part without one.
 *  Null when nothing with a letter or a digit is left (the search language has no escapes). */
export function quotable(value: string): string | null {
  let best = "";
  for (const part of value.split('"')) {
    const trimmed = part.trim();
    if (trimmed.length > best.length) best = trimmed;
  }
  return HAS_WORD.test(best) ? best : null;
}

/** The route's rows as entries, in its order (most tracks first). */
export function artistEntries(rows: readonly ArtistName[]): ArtistEntry[] {
  const out: ArtistEntry[] = [];
  for (const row of rows) {
    const name = row.name.trim();
    if (quotable(name) === null) continue;
    out.push({ name, count: row.track_count, loose: looseFold(name) });
  }
  return out;
}

const trackMemo = new WeakMap<readonly Track[], readonly TrackEntry[]>();

/** The Library rows as entries: one per shown (title, artist), the lowest id kept. Built once per rows array. */
export function trackEntries(rows: readonly Track[] | null): readonly TrackEntry[] | null {
  if (!rows) return null;
  const known = trackMemo.get(rows);
  if (known) return known;
  const byName = new Map<string, TrackEntry>();
  for (const row of rows) {
    const title = (row.title ?? "").trim();
    if (!title || quotable(title) === null) continue;
    const loose = looseFold(title);
    if (!loose) continue;
    const artist = (row.artist ?? "").trim();
    const key = `${loose}\n${foldText(artist)}`;
    const seen = byName.get(key);
    if (seen && seen.id <= row.id) continue;
    const entry: TrackEntry = { id: row.id, title, artist, loose, by: looseFold(artist) };
    if (row.original_artist !== undefined) entry.stored = (row.original_artist ?? "").trim();
    byName.set(key, entry);
  }
  const out = [...byName.values()];
  trackMemo.set(rows, out);
  return out;
}

type Word = { start: number; end: number; text: string };

function plainWord(token: QueryToken, text: string): boolean {
  return !token.neg && !token.field && !token.quoted && token.value !== "OR"
    && !text.includes('"') && !text.includes(":") && !text.startsWith("-");
}

/** The plain words a suggestion may complete: the word under the caret and up to three plain words right before it.
 *  Null when the caret is in whitespace, on a token's first character, or in a field, negated or quoted token. */
export function wordRun(query: string, caret: number): Word[] | null {
  const ranges = tokenRanges(query);
  const at = ranges.findIndex(r => r.start < caret && caret <= r.end);
  if (at < 0) return null;
  const run: Word[] = [];
  for (let i = at; i >= 0 && run.length < RUN_WORDS; i--) {
    const text = query.slice(ranges[i].start, ranges[i].end);
    if (!plainWord(ranges[i].token, text)) break;
    run.unshift({ start: ranges[i].start, end: ranges[i].end, text });
  }
  return run.length ? run : null;
}

type Ranked<T> = { entry: T; words: number; tier: number; needle: string; from: number };

/** Keeps the best `SUGGEST_LIMIT` of what it is offered, in order, without sorting everything. */
function topList<T>(before: (a: Ranked<T>, b: Ranked<T>) => boolean) {
  const kept: Ranked<T>[] = [];
  let seen = 0;
  return {
    kept,
    get seen() { return seen; },
    offer(item: Ranked<T>) {
      seen += 1;
      if (kept.length === SUGGEST_LIMIT && !before(item, kept[kept.length - 1])) return;
      let i = kept.length;
      while (i > 0 && before(item, kept[i - 1])) i -= 1;
      kept.splice(i, 0, item);
      if (kept.length > SUGGEST_LIMIT) kept.pop();
    },
  };
}

function artistBefore(a: Ranked<ArtistEntry>, b: Ranked<ArtistEntry>): boolean {
  if (a.words !== b.words) return a.words > b.words;
  if (a.tier !== b.tier) return a.tier < b.tier;
  if (a.entry.count !== b.entry.count) return a.entry.count > b.entry.count;
  if (a.entry.loose !== b.entry.loose) return a.entry.loose < b.entry.loose;
  return a.entry.name < b.entry.name;
}

function trackBefore(a: Ranked<TrackEntry>, b: Ranked<TrackEntry>): boolean {
  if (a.words !== b.words) return a.words > b.words;
  if (a.tier !== b.tier) return a.tier < b.tier;
  if (a.entry.loose !== b.entry.loose) return a.entry.loose < b.entry.loose;
  return a.entry.id < b.entry.id;
}

const artistRow = (r: Ranked<ArtistEntry>, to: number): Suggestion =>
  ({ kind: "artist", name: r.entry.name, count: r.entry.count, needle: r.needle, from: r.from, to });
/** Tracks offered for their artist's name: the artists in name order, each one's titles in order. */
function byArtistBefore(a: Ranked<TrackEntry>, b: Ranked<TrackEntry>): boolean {
  if (a.words !== b.words) return a.words > b.words;
  if (a.tier !== b.tier) return a.tier < b.tier;
  if (a.entry.by !== b.entry.by) return a.entry.by < b.entry.by;
  return trackBefore(a, b);
}

const trackRow = (r: Ranked<TrackEntry>, to: number, via?: "artist"): Suggestion =>
  ({ kind: "track", id: r.entry.id, title: r.entry.title, artist: r.entry.artist, stored: r.entry.stored, ...(via ? { via } : {}), needle: r.needle, from: r.from, to });

/** The Library's list for the word at the caret, at most `SUGGEST_LIMIT` rows: artists first, then the tracks whose
 *  title matches, then the tracks of artists whose name matches (a track is never in both). */
export function librarySuggestions(
  query: string, caret: number, artists: readonly ArtistEntry[] | null, tracks: readonly TrackEntry[] | null,
): Suggestion[] {
  const run = wordRun(query, caret);
  if (!run) return [];
  const last = looseFold(run[run.length - 1].text);
  if (!last) return [];
  // Every suffix of the run is a phrase, longest first. One that starts with a word of punctuation only («& co»)
  // is the next shorter phrase and is left to it. A phrase shorter than the whole run must start a name or a word:
  // in «vapor tr» the «tr» alone never matches inside «Ástra».
  const phrases: { needle: string; words: number; from: number }[] = [];
  for (let i = 0; i < run.length; i++) {
    if (!looseFold(run[i].text)) continue;
    const needle = looseFold(run.slice(i).map(word => word.text).join(" "));
    if (needle.length >= MIN_NEEDLE) phrases.push({ needle, words: run.length - i, from: run[i].start });
  }
  if (!phrases.length) return [];
  const to = run[run.length - 1].end;
  /** Offers `entry` for the longest phrase its `text` holds; false when none does. */
  const offer = <T>(top: { offer(item: Ranked<T>): void }, entry: T, text: string): boolean => {
    if (!text.includes(last)) return false;
    for (const phrase of phrases) {
      const match = bestMatch(text, phrase.needle);
      if (match && (phrase === phrases[0] || match.tier < 2)) { top.offer({ entry, words: phrase.words, tier: match.tier, needle: phrase.needle, from: phrase.from }); return true; }
    }
    return false;
  };
  const a = topList<ArtistEntry>(artistBefore);
  for (const entry of artists ?? []) offer(a, entry, entry.loose);
  const t = topList<TrackEntry>(trackBefore);
  const by = topList<TrackEntry>(byArtistBefore);
  for (const entry of tracks ?? []) if (!offer(t, entry, entry.loose)) offer(by, entry, entry.by);
  const artistsShown = Math.min(a.seen, Math.max(ARTISTS_BESIDE_TRACKS, SUGGEST_LIMIT - t.seen - by.seen));
  // The two kinds of track share what the artists leave: each is sure of half, and takes what the other does not use.
  const room = SUGGEST_LIMIT - artistsShown;
  const titlesShown = Math.min(t.seen, Math.max(room - by.seen, Math.ceil(room / 2)));
  const byShown = Math.min(by.seen, room - titlesShown);
  return [
    ...a.kept.slice(0, artistsShown).map(r => artistRow(r, to)),
    ...t.kept.slice(0, titlesShown).map(r => trackRow(r, to)),
    ...by.kept.slice(0, byShown).map(r => trackRow(r, to, "artist")),
  ];
}

/** The «Καλλιτέχνες» page's list: the whole field is the needle. */
export function artistSuggestions(text: string, artists: readonly ArtistEntry[] | null): Suggestion[] {
  const needle = looseFold(text);
  if (needle.length < MIN_NEEDLE) return [];
  const top = topList<ArtistEntry>(artistBefore);
  for (const entry of artists ?? []) {
    const match = bestMatch(entry.loose, needle);
    if (match) top.offer({ entry, words: 1, tier: match.tier, needle, from: 0 });
  }
  return top.kept.map(r => artistRow(r, text.length));
}

const isOr = (t: QueryToken) => !t.field && !t.neg && !t.quoted && t.value === "OR";

/**
 * The query after a pick, and where the caret goes (right after what was inserted). The matched words become
 * `artist:"Name"`, or `artist:"Name" "Title"` for a track (the language has no title field). A track's artist token
 * holds the stored spelling when the row gave one, else the shown one, and is left out for a track without one. With an artist token inserted, every other positive `artist:` token that
 * is not next to an OR is dropped: two of them AND together and would show only collaborations (the «Καλλιτέχνες»
 * tab's one-artist rule). Every other token stays byte for byte; tokens are joined by single spaces.
 */
export function applyPick(query: string, pick: Suggestion): { query: string; caret: number } {
  if (pick.kind === "ask") return { query: pick.query, caret: pick.query.length };
  const artist = quotable(pick.kind === "artist" ? pick.name : pick.stored ?? pick.artist);
  const title = pick.kind === "track" ? quotable(pick.title) : null;
  const inserted = [artist !== null ? `artist:"${artist}"` : null, title !== null ? `"${title}"` : null]
    .filter(part => part !== null).join(" ");
  if (!inserted) return { query, caret: pick.to };
  const ranges = tokenRanges(query);
  const out: string[] = [];
  let caret = -1;
  let length = 0;
  const push = (text: string) => { length += (out.length ? 1 : 0) + text.length; out.push(text); };
  ranges.forEach((range, i) => {
    if (range.start >= pick.from && range.end <= pick.to) {
      if (caret < 0) { push(inserted); caret = length; }
      return;
    }
    const besideOr = (i > 0 && isOr(ranges[i - 1].token)) || (i + 1 < ranges.length && isOr(ranges[i + 1].token));
    const { token } = range;
    if (artist !== null && !token.neg && token.field?.toLowerCase() === "artist" && !besideOr) return;
    push(query.slice(range.start, range.end));
  });
  if (caret < 0) { push(inserted); caret = length; }
  return { query: out.join(" "), caret };
}

export interface SuggestState { open: boolean; active: number; count: number }
export interface SuggestKey { key: string; shift: boolean; alt: boolean; ctrl: boolean; meta: boolean; composing: boolean }
export interface SuggestStep { open: boolean; active: number; pick: number | null; prevent: boolean; stop: boolean }

const CLOSING_KEYS = new Set(["Tab", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "ArrowUp", "ArrowDown"]);

/** What a key does to the list. The list never takes over typing: nothing is highlighted until an arrow or the
 *  pointer chooses a row, Enter without a row is the field's own Enter, and a closed list changes no key. */
export function suggestKey(state: SuggestState, key: SuggestKey): SuggestStep {
  const same: SuggestStep = { open: state.open, active: state.active, pick: null, prevent: false, stop: false };
  if (!state.open || key.composing) return same;
  const plain = !key.shift && !key.alt && !key.ctrl && !key.meta;
  if (plain && key.key === "ArrowDown") {
    return { ...same, active: state.active >= state.count - 1 ? -1 : state.active + 1, prevent: true };
  }
  if (plain && key.key === "ArrowUp") {
    return { ...same, active: state.active < 0 ? state.count - 1 : state.active - 1, prevent: true };
  }
  if (key.key === "Enter") {
    if (plain && state.active >= 0 && state.active < state.count) return { open: false, active: -1, pick: state.active, prevent: true, stop: false };
    return { ...same, open: false, active: -1 };
  }
  if (key.key === "Escape") return { open: false, active: -1, pick: null, prevent: true, stop: true };
  if (CLOSING_KEYS.has(key.key)) return { ...same, open: false, active: -1 };
  return same;
}

export const optionId = (listId: string, index: number) => `${listId}-${index}`;

/** The WAI-ARIA combobox attributes of the field that owns the list; focus stays in the field. */
export function comboboxAttrs(open: boolean, listId: string, active: number) {
  return {
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-expanded": open,
    "aria-controls": open ? listId : undefined,
    "aria-activedescendant": open && active >= 0 ? optionId(listId, active) : undefined,
    autoComplete: "off",
  } as const;
}
