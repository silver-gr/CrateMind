/** Pure helpers for the Library's deck-match chips, `sort:` override, list totals and session plays. */
import { camelotCode, neighbors, shownKey, toCamelot } from "./camelot";
import { playStartMs } from "./playHistory";
import { serializeTokens, tokenizeQuery, type QueryToken } from "./queryGrammar";
import { bandOf, bandQuery } from "./tasteProfile";
import { effectiveBpm } from "./tempo";
import type { PlayHistoryEntry, Track } from "./types";

/** The `sort:` fields of backend services/search.py (_SORT_FIELDS); an unknown one is ignored there. */
export const SORT_FIELDS = new Set([
  "bpm", "key", "added", "played", "plays", "lufs", "cutoff", "duration", "title", "artist",
  "energy", "intensity", "darkness", "melody", "weirdness", "mixability", "confidence", "chaos_level", "tempo_bridge_score", "valence",
]);

/** Whether the query orders its own results (`sort:bpm`, `sort:-energy`): the Library then keeps the server order. */
export function hasSortToken(query: string): boolean {
  return tokenizeQuery(query).some(t => t.field?.toLowerCase() === "sort" && SORT_FIELDS.has(t.value.toLowerCase().replace(/^-+/, "")));
}

/** What finds the «υφή» tracks; the second half of the deck chip's key term for a «υφή» deck track. */
const TEXTURE_QUERY = bandQuery("melody", 1);

/** Search terms for tracks that mix with `track`: a tempo within about 6 % and a compatible Camelot key
 * (the same, one step either way, the relative major/minor). Empty when the track has neither.
 * In the DJ profile (`dj`), a deck track rated «υφή» asks for a compatible key or a «υφή» track, as ONE term
 * (`key:… OR melody:0-3`; the search reads `a b OR c` as a and (b or c)): a key matters little between two of them. */
export function deckMatchTerms(track: Track, dj = true): string[] {
  const terms: string[] = [];
  const bpm = effectiveBpm(track);
  if (bpm) terms.push(`bpm:${Math.floor(bpm * 0.94)}-${Math.ceil(bpm * 1.06)}`);
  const key = toCamelot(shownKey(track)?.replace(/^~/, "").trim());
  if (key) {
    const keys = `key:${[key, ...neighbors(key)].map(camelotCode).join(",")}`;
    terms.push(dj && bandOf("melody", track.melody) === 1 ? `${keys} OR ${TEXTURE_QUERY}` : keys);
  }
  return terms;
}

const text = (t: QueryToken) => serializeTokens([t]);
/** A term as its tokens' texts: one for a plain term, several for a run such as `key:… OR melody:0-3`. */
const termRun = (term: string) => tokenizeQuery(term).map(text);
/** Whether a deck chip's «υφή» run (`key:… OR melody:0-3`) starts at `i`. */
const deckRunAt = (texts: readonly string[], i: number) =>
  /^key:/i.test(texts[i]) && texts[i + 1] === "OR" && texts[i + 2] === TEXTURE_QUERY;
/** Where `run` stands in `texts`, token after token. A plain term is not found in the key of a «υφή» run: that key
 * belongs to the run, and taking it alone would leave the run's `melody:0-3` behind. */
function runStarts(texts: readonly string[], run: readonly string[]): number[] {
  const starts: number[] = [];
  for (let i = 0; i + run.length <= texts.length; i++) {
    if (run.every((r, k) => texts[i + k] === r) && !(run.length === 1 && deckRunAt(texts, i))) starts.push(i);
  }
  return starts;
}

export function termsActive(query: string, terms: readonly string[]): boolean {
  const texts = tokenizeQuery(query).map(text);
  return terms.length > 0 && terms.every(term => runStarts(texts, termRun(term)).length > 0);
}

const isOr = (t: QueryToken) => !t.field && !t.neg && !t.quoted && t.value === "OR";

/** Removes the terms when they are all there; otherwise adds them in place of any positive filter on a `replace` field
 * (`bpm:`, `tempo:` and `key:` by default, for the deck-match chips; none for a tag chip). A removed term takes one `OR` next to it
 * along, so the OR never joins two other terms. A term that holds an OR (the deck chip's `key:… OR melody:0-3`) is a
 * run: it is there only token after token, and it goes as a whole; adding a `key:` term also takes an earlier such run
 * out as a whole, and never a `melody:0-3` that stands anywhere else. */
export function toggleTerms(query: string, terms: readonly string[], replace: readonly string[] = ["bpm", "tempo", "key"]): string {
  const active = termsActive(query, terms);
  const tokens = tokenizeQuery(query);
  const texts = tokens.map(text);
  const replaced = (t: QueryToken) => !t.neg && replace.includes(t.field?.toLowerCase() ?? "");
  // How many tokens go from each place: 1 for a plain term, the run's length for a run.
  const spans = new Map<number, number>();
  if (active) {
    for (const term of terms) {
      const run = termRun(term);
      for (const at of runStarts(texts, run)) spans.set(at, Math.max(spans.get(at) ?? 0, run.length));
    }
  } else {
    tokens.forEach((t, i) => {
      if (!replaced(t)) return;
      spans.set(i, deckRunAt(texts, i) && isOr(tokens[i + 1]) ? 3 : 1);
    });
  }
  const kept: QueryToken[] = [];
  let dropNextOr = false;
  for (let i = 0; i < tokens.length; i++) {
    const span = spans.get(i);
    if (span) {
      if (kept.length && isOr(kept[kept.length - 1])) kept.pop();
      else dropNextOr = true;
      i += span - 1;
    } else if (dropNextOr && isOr(tokens[i])) {
      dropNextOr = false;
    } else {
      dropNextOr = false;
      kept.push(tokens[i]);
    }
  }
  return serializeTokens(active ? kept : [...kept, ...tokenizeQuery(terms.join(" "))]);
}

/** «34 ώ 12 λ», or «12 λ» under an hour. */
export function totalDurationLabel(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} ώ ${minutes % 60} λ` : `${minutes} λ`;
}

/** The tracks of the plays that started at or after `sinceMs` (the app's start). */
export function sessionPlayedIds(plays: readonly PlayHistoryEntry[], sinceMs: number): Set<number> {
  return new Set(plays.filter(play => playStartMs(play) >= sinceMs).map(play => play.track_id));
}

/** The page width (inspector included) from which the Library shows its table and inspector side by side; narrower, they stack. */
/**
 * A stored play time as a moment. The backend keeps UTC and sends it without an offset («2026-12-04T23:30:00»), which
 * a browser would read as local time: such a string is read as UTC.
 */
export function playedAt(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const ms = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(iso) ? iso : `${iso}Z`);
  return Number.isNaN(ms) ? null : new Date(ms);
}

const playedDayFormat = new Intl.DateTimeFormat("sv-SE");
const playedDateOptions = { day: "numeric", month: "short", year: "numeric" } as const;
const playedTimeOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
const playedDateFormat = new Intl.DateTimeFormat("el-GR", playedDateOptions);
const playedTimeFormat = new Intl.DateTimeFormat("el-GR", playedTimeOptions);

/** The local calendar day of a play, «2026-12-05» (a set played after midnight belongs to the new day), or null. */
export function playedDay(iso: string | null | undefined, timeZone?: string): string | null {
  const at = playedAt(iso);
  if (!at) return null;
  return timeZone ? at.toLocaleDateString("sv-SE", { timeZone }) : playedDayFormat.format(at);
}

/** The day and the time of a play, for a cell's tooltip («5 Δεκ 2026, 01:30»). */
export function playedWhen(iso: string | null | undefined, timeZone?: string): string | undefined {
  const at = playedAt(iso);
  if (!at) return undefined;
  if (!timeZone) return `${playedDateFormat.format(at)}, ${playedTimeFormat.format(at)}`;
  const day = at.toLocaleDateString("el-GR", { ...playedDateOptions, timeZone });
  return `${day}, ${at.toLocaleTimeString("el-GR", { ...playedTimeOptions, timeZone })}`;
}

export const LIBRARY_SIDE_BY_SIDE_MIN = 896;

/**
 * Whether the Library shows the table and the inspector side by side. `pageWidth` is the page's own width: with the inspector
 * in the shell's right rail it leaves the inspector out, so its width is added back and the switch point stays the same
 * either way (no flicker as the inspector moves).
 */
export function librarySideBySide(pageWidth: number, inspectorWidth: number, inspectorInRail: boolean): boolean {
  return (inspectorInRail ? pageWidth + inspectorWidth : pageWidth) >= LIBRARY_SIDE_BY_SIDE_MIN;
}
