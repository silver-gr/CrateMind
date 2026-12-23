/** What a search filters: which column's title shows a mark for it, and its parts as the field shows them. Pure. */
import { capFirst } from "../../components/ui/StatusBadge";
import { parseQueryChips } from "../../lib/queryChips";
import { serializeTokens, tokenizeQuery, type QueryToken } from "../../lib/queryGrammar";
import type { ColumnKey } from "../layout";

const isOr = (t: QueryToken) => !t.field && !t.neg && !t.quoted && t.value === "OR";

/** As the server reads it: OR joins a term to the next one, everything else is «and». */
function groupsOf(q: string): QueryToken[][] {
  const groups: QueryToken[][] = [];
  let join = false;
  for (const token of tokenizeQuery(q)) {
    if (isOr(token)) join = groups.length > 0;
    else if (join) { groups[groups.length - 1].push(token); join = false; }
    else groups.push([token]);
  }
  return groups;
}
const textOf = (group: readonly QueryToken[]) => group.map(token => serializeTokens([token])).join(" OR ");
/** A term that loses its neighbour keeps its meaning, and no OR stays behind alone. */
const without = (q: string, drop: (token: QueryToken) => boolean): string =>
  groupsOf(q).map(group => group.filter(token => !drop(token))).filter(group => group.length > 0).map(textOf).join(" ");

/** The fields of a column in the search, and the words that stand for one of its filters. */
const FIELDS: Partial<Record<ColumnKey, readonly string[]>> = {
  bpm: ["bpm", "tempo"], key: ["key"], e: ["energy"], d: ["darkness"], m: ["melody"], status: ["status"], role: ["role"], sub: ["substyle"], dur: ["duration"],
  lufs: ["lufs"], played: ["not_recent", "played_recently"], plays: ["plays"], added: ["added"], quality: ["quality", "cutoff"], genre: ["genre"], made: ["created"],
};
const WORDS: Partial<Record<ColumnKey, readonly string[]>> = { status: ["approved", "weapons", "untagged"], played: ["never_played"] };
const ofColumn = (key: ColumnKey) => (t: QueryToken): boolean =>
  !!(t.field ? FIELDS[key]?.includes(t.field.toLowerCase()) : !t.quoted && WORDS[key]?.includes(t.value.toLowerCase()));

export const isFiltered = (q: string, key: ColumnKey): boolean => tokenizeQuery(q).some(ofColumn(key));
export const withoutFilter = (q: string, key: ColumnKey): string => without(q, ofColumn(key));
/** A `sort:` in the search wins over every title, so an order from a title takes its place. */
export const withoutSort = (q: string): string => without(q, t => t.field?.toLowerCase() === "sort");

const labels = (text: string) => parseQueryChips(text, [], "dj").map(chip => chip.label);
/** What means itself: looked for in titles and artists. */
const isWord = (t: QueryToken) => !t.field && !t.neg && (labels(serializeTokens([t]))[0] ?? `"${t.value}"`) === `"${t.value}"`;

/** «Σκοτεινότητα πολύ», in Greek, with the text it stands for. */
export interface Chip { text: string; label: string }
/** The filters apart from the words he looks for. */
export function splitSearch(q: string): { chips: Chip[]; words: string } {
  const groups = groupsOf(q), plain = (group: QueryToken[]) => group.every(isWord);
  return {
    chips: groups.filter(group => !plain(group)).map(textOf).map(text => ({ text, label: capFirst(labels(text).join(" ")) })),
    words: groups.filter(plain).map(textOf).join(" "),
  };
}
