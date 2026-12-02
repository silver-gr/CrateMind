// The Library «Φίλτρα» tab's DJ sections (the owner, 2026-12-02): status, the three band scales, role, voice, floor
// risk and the key wheel. Pure: a query in, a query out; the text query stays the single source of truth.
import { camelotCode, isCompatible, toCamelot, WHEEL_NUMBERS } from "./camelot";
import { serializeTokens, tokenRanges, type QueryToken } from "./queryGrammar";
import { bandCount, bandRange, type BandScale } from "./tasteProfile";

const isOr = (t: QueryToken | undefined) => !!t && !t.field && !t.neg && !t.quoted && t.value === "OR";
const ofField = (t: QueryToken | undefined, field: string, neg = false) => !!t && t.neg === neg && t.field?.toLowerCase() === field;
const OR = "OR";

/**
 * The places of the panel's own positive `field:` tokens. A token that an OR joins to a token of ANOTHER field belongs to
 * someone else (the deck chip's `key:… OR melody:0-3`): the panel neither reads nor rewrites it.
 */
function ownIndexes(tokens: readonly QueryToken[], field: string): number[] {
  const foreign = (t: QueryToken | undefined) => t !== undefined && !ofField(t, field);
  return tokens.flatMap((t, i) => {
    if (!ofField(t, field)) return [];
    const before = isOr(tokens[i - 1]) ? tokens[i - 2] : undefined;
    const after = isOr(tokens[i + 1]) ? tokens[i + 2] : undefined;
    return foreign(before) || foreign(after) ? [] : [i];
  });
}

/** The values of the panel's own `field:` tokens, in the query's order; `split` reads `status:a,b` as two. */
export function fieldValues(query: string, field: string, split = false): string[] {
  const tokens = tokenRanges(query).map(r => r.token);
  const values = ownIndexes(tokens, field).flatMap(i => (split ? tokens[i].value.split(",") : [tokens[i].value]));
  return [...new Set(values.filter(Boolean))];
}

/**
 * Replaces the panel's own `field:` tokens (each with the OR that joined it to its neighbour) by one run at the query's
 * end: `field:a OR field:b`. No value removes them. Every other token stays as typed.
 */
export function setFieldValues(query: string, field: string, values: readonly string[]): string {
  const ranges = tokenRanges(query);
  const tokens = ranges.map(r => r.token);
  const drop = new Set<number>();
  for (const i of ownIndexes(tokens, field)) {
    drop.add(i);
    if (isOr(tokens[i + 1])) drop.add(i + 1);
    else if (isOr(tokens[i - 1])) drop.add(i - 1);
  }
  const kept = ranges.filter((_, i) => !drop.has(i)).map(r => query.slice(r.start, r.end));
  const run = values.map(value => serializeTokens([{ neg: false, field, value, quoted: false }])).join(` ${OR} `);
  return [...kept, ...(run ? [run] : [])].join(" ");
}

/** A chip's press: its value joins the field's values, or leaves them. `order` keeps the tokens in the chips' order. */
export function toggleValue(query: string, field: string, value: string, order: readonly string[], oneToken = false): string {
  const now = fieldValues(query, field, oneToken);
  const next = now.includes(value) ? now.filter(v => v !== value) : [...now, value];
  next.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  // `status:a,b` is one token (the backend's exact fields take a list); the others are an OR run.
  return setFieldValues(query, field, oneToken && next.length > 0 ? [next.join(",")] : next);
}

const SPEC = /^(\d+)(?:-(\d+)|([+-]))?$/;
/** What a `field:` range token covers on the 0-10 scale: `lo-hi`, `N`, `N+`, `N-`; null for anything else. */
function specRange(spec: string): [number, number] | null {
  const m = SPEC.exec(spec);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] !== undefined ? [n, Number(m[2])] : m[3] === "+" ? [n, 10] : m[3] === "-" ? [0, n] : [n, n];
}

/** The bands (1-based) the query's own `scale:` tokens cover whole. A range that cuts a band does not light it. */
export function bandsFromQuery(query: string, scale: BandScale): number[] {
  const ranges = fieldValues(query, scale).map(specRange).filter((r): r is [number, number] => r !== null);
  return Array.from({ length: bandCount(scale) }, (_, i) => i + 1).filter(band => {
    const [lo, hi] = bandRange(scale, band);
    return ranges.some(([a, b]) => a <= lo && b >= hi);
  });
}

/** The query with exactly these bands: neighbours merge into one range (`energy:5-8`), gaps make an OR run. */
export function setBands(query: string, scale: BandScale, bands: readonly number[]): string {
  const sorted = [...new Set(bands)].sort((a, b) => a - b);
  const specs: string[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    let j = i;
    while (sorted[j + 1] === sorted[j] + 1) j += 1;
    specs.push(`${bandRange(scale, sorted[i])[0]}-${bandRange(scale, sorted[j])[1]}`);
    i = j;
  }
  return setFieldValues(query, scale, specs);
}

export function toggleBand(query: string, scale: BandScale, band: number): string {
  const now = bandsFromQuery(query, scale);
  return setBands(query, scale, now.includes(band) ? now.filter(b => b !== band) : [...now, band]);
}

/** The bare `risky` token («Ρίσκο για το floor»): there, or not. */
export function riskyActive(query: string): boolean {
  return tokenRanges(query).some(r => !r.token.field && !r.token.neg && !r.token.quoted && r.token.value.toLowerCase() === "risky");
}

export function toggleRisky(query: string): string {
  const ranges = tokenRanges(query);
  const is = (t: QueryToken) => !t.field && !t.neg && !t.quoted && t.value.toLowerCase() === "risky";
  if (!ranges.some(r => is(r.token))) return [query.trim(), "risky"].filter(Boolean).join(" ");
  return ranges.filter(r => !is(r.token)).map(r => query.slice(r.start, r.end)).join(" ");
}

/** A key on the wheel: wanted («in»), kept out («out»), or neither. */
export type KeyMark = "in" | "out";

/** Every Camelot code, in the wheel's order: the order the key tokens are written in. */
export const WHEEL_CODES: readonly string[] = WHEEL_NUMBERS.flatMap(n => [`${n}A`, `${n}B`]);

const codesOf = (value: string) => value.split(",").flatMap(part => { const c = toCamelot(part); return c ? [camelotCode(c)] : []; });

/** The wheel's state from the query: the panel's own `key:` lists are «in», every `-key:` list is «out» (out wins). */
export function keyMarks(query: string): Record<string, KeyMark> {
  const tokens = tokenRanges(query).map(r => r.token);
  const marks: Record<string, KeyMark> = {};
  for (const i of ownIndexes(tokens, "key")) for (const code of codesOf(tokens[i].value)) marks[code] = "in";
  for (const t of tokens) if (ofField(t, "key", true)) for (const code of codesOf(t.value)) marks[code] = "out";
  return marks;
}

/** The query with these marks: one `key:8A,9A` for the wanted keys and one `-key:5A` for the ones kept out. */
export function setKeyMarks(query: string, marks: Readonly<Record<string, KeyMark>>): string {
  const of = (mark: KeyMark) => WHEEL_CODES.filter(code => marks[code] === mark);
  const positive = setFieldValues(query, "key", of("in").length > 0 ? [of("in").join(",")] : []);
  const kept = tokenRanges(positive).filter(r => !ofField(r.token, "key", true)).map(r => positive.slice(r.start, r.end));
  return [...kept, ...(of("out").length > 0 ? [`-key:${of("out").join(",")}`] : [])].join(" ");
}

/** A press on a key: wanted, then kept out, then neither. */
export function cycleKey(query: string, code: string): string {
  const marks = { ...keyMarks(query) };
  if (marks[code] === "in") marks[code] = "out";
  else if (marks[code] === "out") delete marks[code];
  else marks[code] = "in";
  return setKeyMarks(query, marks);
}

/** The unmarked keys that mix with EVERY wanted key (same, adjacent or relative): the wheel tones them. */
export function keysMatchingAll(marks: Readonly<Record<string, KeyMark>>): Set<string> {
  const wanted = WHEEL_CODES.filter(code => marks[code] === "in").map(code => toCamelot(code));
  if (wanted.length === 0) return new Set();
  return new Set(WHEEL_CODES.filter(code => !marks[code] && wanted.every(w => isCompatible(w, toCamelot(code)))));
}

const TASTE_FIELDS = ["status", "energy", "darkness", "melody", "role", "vocal"] as const;

/** Whether the query holds any token these sections write (for «Καθαρισμός φίλτρων»). */
export function hasTasteTokens(query: string): boolean {
  return TASTE_FIELDS.some(field => fieldValues(query, field).length > 0) || riskyActive(query) || Object.keys(keyMarks(query)).length > 0;
}

/** The query without the tokens these sections write. */
export function clearTasteTokens(query: string): string {
  let next = query;
  for (const field of TASTE_FIELDS) next = setFieldValues(next, field, []);
  if (riskyActive(next)) next = toggleRisky(next);
  return setKeyMarks(next, {});
}
