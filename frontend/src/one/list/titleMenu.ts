/** What a column's title opens: its order, and its filters as today's «Φίλτρα» write them into the search. */
import { capFirst, pillLabel } from "../../components/ui/StatusBadge";
import { formatKey } from "../../lib/camelot";
import { SUBSTYLE_ICON, type AppIcon } from "../../lib/icons";
import { valueLabel } from "../../lib/labels";
import { deckMatchTerms, hasSortToken, termsActive, toggleTerms } from "../../lib/libraryExtras";
import type { GroupKey } from "../../lib/libraryGrouping";
import { statusValues } from "../../lib/labels";
import { SEPARATOR, tidy, type MenuEntry } from "../../lib/menus/entries";
import type { DeckId } from "../../lib/player";
import { getPref } from "../../lib/prefs";
import { ROLE_LOOK, STATUS_LOOK } from "../../lib/roleLook";
import { bandsFromQuery, fieldValues, keyMarks, setKeyMarks, toggleBand, toggleValue, WHEEL_CODES } from "../../lib/tasteFilters";
import { BANDS, ROLE_LABEL, ROLE_VALUES, type BandScale } from "../../lib/tasteProfile";
import type { Track } from "../../lib/types";
import { writeListAddress, type ListAddress, type OneOrder } from "../address";
import type { ColumnKey } from "../layout";
import { changeStep } from "../steps";
import { isFiltered, withoutFilter, withoutSort } from "./filters";

export const FIT_WORDS = "Σειρά: τι μπαίνει μετά";

const ORDERS: Partial<Record<ColumnKey, OneOrder["key"]>> = {
  track: "title", bpm: "bpm", key: "key", e: "energy", fit: "fit", dur: "duration", status: "status", d: "darkness", m: "melody", sub: "substyle", role: "role",
  played: "last", plays: "plays", lufs: "loudness", added: "added", quality: "quality", genre: "genre", made: "created", scp: "soundcloud_plays", scl: "soundcloud_likes",
};
const SCALES: Partial<Record<ColumnKey, BandScale>> = { e: "energy", d: "darkness", m: "melody" };
const GROUPS: [GroupKey, string][] = [
  ["none", "Καμία"], ["status", "Κατάσταση"], ["energy", "Ενέργεια"], ["role", "Ρόλος"], ["substyle", "Υποείδος"], ["bpm", "BPM"], ["key", "Key"], ["genre", "Είδος tag"],
  ["year", "Χρονιά"], ["folder", "Φάκελος"], ["crates", "Crates"],
];
const SUBS = Object.keys(SUBSTYLE_ICON);

/** The list as it stands, with this in place of that. */
export const change = (a: ListAddress, patch: Partial<ListAddress>): void => changeStep(writeListAddress({ ...a, ...patch }));
const order = (a: ListAddress, next: OneOrder | null) => change(a, { order: next, q: withoutSort(a.q) });

/** The order that «Μετά» took the place of. */
let before: OneOrder | null = null;
/** N, the head's word and the title. */
export function toggleFit(a: ListAddress): void {
  const on = a.order?.key === "fit";
  if (!on) before = a.order;
  order(a, on ? before : { key: "fit", dir: "desc" });
}

/** Which way a title orders the list now: 1 rising, -1 falling. */
export const sortedBy = (key: ColumnKey, a: ListAddress): 1 | -1 | undefined =>
  !a.order || a.order.key !== ORDERS[key] || hasSortToken(a.q) ? undefined : a.order.dir === "asc" ? 1 : -1;
export const hasMenu = (key: ColumnKey): boolean => key in ORDERS;
/** ⇧ and a press: at once, and again for the other way. */
export function sortTitle(key: ColumnKey, a: ListAddress): void {
  const by = ORDERS[key]!;
  if (by === "fit") toggleFit(a); else order(a, { key: by, dir: sortedBy(key, a) === 1 ? "desc" : "asc" });
}

export function titleMenu(key: ColumnKey, a: ListAddress, decks: readonly { deck: DeckId; track: Track }[]): MenuEntry[] {
  const by = ORDERS[key]!, now = sortedBy(key, a), scale = SCALES[key], { q } = a;
  const filter = (next: string) => change(a, { q: next });
  const check = (label: string, checked: boolean, next: () => string, icon?: AppIcon): MenuEntry => ({ type: "check", label, checked, icon, onSelect: () => filter(next()) });
  /** What mixes with a loaded deck: one term of the deck's two. */
  const near = (field: "bpm" | "key", words: string) => decks.flatMap(({ deck, track }) => {
    const terms = deckMatchTerms(track).filter(term => term.startsWith(field));
    return terms.length ? [check(`${words} ${deck}`, termsActive(q, terms), () => toggleTerms(q, terms, field === "bpm" ? ["bpm", "tempo"] : ["key"]))] : [];
  });
  const filters = (): MenuEntry[] => {
    if (scale) return BANDS[scale].map(({ name }, i) => check(capFirst(name), bandsFromQuery(q, scale).includes(i + 1), () => toggleBand(q, scale, i + 1)));
    if (key === "bpm") return near("bpm", "Γύρω από το");
    if (key === "status") {
      const all = statusValues("dj"), lit = fieldValues(q, "status", true);
      return all.map(status => check(pillLabel(status, "dj"), lit.includes(status), () => toggleValue(q, "status", status, all, true), STATUS_LOOK[status as keyof typeof STATUS_LOOK]?.icon as AppIcon));
    }
    if (key === "role") return ROLE_VALUES.map(role => check(capFirst(ROLE_LABEL[role]), fieldValues(q, "role").includes(role), () => toggleValue(q, "role", role, ROLE_VALUES), ROLE_LOOK[role].icon as AppIcon));
    if (key === "sub") return SUBS.map(sub => check(valueLabel(sub), fieldValues(q, "substyle").includes(sub), () => toggleValue(q, "substyle", sub, SUBS), SUBSTYLE_ICON[sub]));
    if (key !== "key") return [];
    const marks = keyMarks(q), format = getPref("keyFormat");
    return [...near("key", "Όσα ταιριάζουν με το"), {
      type: "sub", label: "Key", entries: WHEEL_CODES.map(code => check(formatKey(code, null, format), marks[code] === "in", () => {
        const { [code]: mark, ...rest } = marks;
        return setKeyMarks(q, mark === "in" ? rest : { ...rest, [code]: "in" });
      })),
    }];
  };
  return tidy([
    ...(by === "fit"
      ? [{ type: "item", label: now ? "Χωρίς σειρά" : FIT_WORDS, shortcut: "N", onSelect: () => toggleFit(a) } as const]
      : [
        { type: "radio", label: "Αύξουσα", checked: now === 1, onSelect: () => order(a, { key: by, dir: "asc" }) } as const,
        { type: "radio", label: "Φθίνουσα", checked: now === -1, onSelect: () => order(a, { key: by, dir: "desc" }) } as const,
        now && { type: "item", label: "Χωρίς σειρά", onSelect: () => order(a, null) } as const,
      ]), SEPARATOR,
    ...filters(),
    ...(key === "track" ? [{ type: "label", label: "Ομαδοποίηση" } as const, ...GROUPS.map(([group, label]): MenuEntry => ({ type: "radio", label, checked: a.group === group, onSelect: () => change(a, { group }) }))] : []), SEPARATOR,
    isFiltered(q, key) && { type: "item", label: "Χωρίς φίλτρο", onSelect: () => filter(withoutFilter(q, key)) },
  ]);
}
