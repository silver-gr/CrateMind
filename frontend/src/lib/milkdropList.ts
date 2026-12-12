import { UNCATEGORIZED, type MilkdropCatalog } from "./projectm";

type Group = { key: string; label: string };
type Preset = { name: string; label: string; search: string; groups: Group[] };
type RowPosition = { depth: number; posInSet: number; setSize: number };
export type PresetRow = RowPosition & (
  | { kind: "group"; key: string; label: string; count: number; open: boolean }
  | { kind: "preset"; key: string; name: string; label: string; favourite: boolean; current: boolean }
);

export function foldPresetSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Names arrive in folder order. Prepare paths and search text once, including for presets hidden by the filters. */
export function indexPresetList({ names, categories }: MilkdropCatalog): ReadonlyMap<string, Preset> {
  const grouped = names.some(name => categories.has(name));
  const groupsByPath = new Map<string, Group[]>();
  return new Map(names.map(name => {
    const category = categories.get(name);
    let groups = groupsByPath.get(category ?? "");
    if (!groups) {
      let path = "category:";
      groups = category ? category.split("/").map(label => {
        path += `/${label}`;
        return { key: path, label };
      }) : grouped ? [{ key: "uncategorized", label: UNCATEGORIZED }] : [];
      groupsByPath.set(category ?? "", groups);
    }
    return [name, { name, label: name.replace(/\.milk$/i, ""),
      search: foldPresetSearch(`${name} ${groups.map(group => group.label).join(" ")}`), groups }];
  }));
}

export function ancestorsOf(name: string, index: ReadonlyMap<string, Preset>): string[] {
  return index.get(name)?.groups.map(group => group.key) ?? [];
}

export const presetRowKey = (name: string) => `preset:${name}`;
export const presetSearchWords = (query: string) => foldPresetSearch(query).trim().split(/\s+/).filter(Boolean);

type Branch = Group & { count: number; children: Entry[] };
type Entry = Branch | { preset: Preset; favourite: boolean };

export function presetRows({ names, categories, favourites, favouritesOnly, query, isOpen, current,
  index = indexPresetList({ names, categories }) }: MilkdropCatalog & {
  favourites: ReadonlySet<string>; favouritesOnly: boolean; query: string; isOpen(key: string): boolean;
  current: string | null; index?: ReadonlyMap<string, Preset>;
}): { rows: PresetRow[]; matched: number; eligibleFavourites: number } {
  const words = presetSearchWords(query);
  const root: Entry[] = [];
  const branches = new Map<string, Branch>();
  let matched = 0;
  let eligibleFavourites = 0;
  for (const preset of index.values()) {
    const favourite = favourites.has(preset.name);
    if (favourite) eligibleFavourites++;
    if ((favouritesOnly && !favourite) || !words.every(word => preset.search.includes(word))) continue;
    matched++;
    let children = root;
    for (const group of preset.groups) {
      let branch = branches.get(group.key);
      if (!branch) {
        branch = { ...group, count: 0, children: [] };
        branches.set(group.key, branch);
        children.push(branch);
      }
      branch.count++;
      children = branch.children;
    }
    children.push({ preset, favourite });
  }
  const rows: PresetRow[] = [];
  function flatten(entries: Entry[], depth: number) {
    entries.forEach((entry, i) => {
      const position = { depth, posInSet: i + 1, setSize: entries.length };
      if ("preset" in entry) {
        const { name, label } = entry.preset;
        rows.push({ kind: "preset", key: presetRowKey(name), name, label, favourite: entry.favourite, current: name === current, ...position });
      } else {
        const open = isOpen(entry.key);
        rows.push({ kind: "group", key: entry.key, label: entry.label, count: entry.count, open, ...position });
        if (open) flatten(entry.children, depth + 1);
      }
    });
  }
  flatten(root, 0);
  return { rows, matched, eligibleFavourites };
}

/** Null represents the search field. Arrows enter the tree at the corresponding end and stop at its edges. */
export function nextPresetFocus(rows: readonly PresetRow[], key: string | null, direction: 1 | -1): number | null {
  if (!rows.length) return null;
  const from = key === null ? -1 : rows.findIndex(row => row.key === key);
  if (from < 0) return direction === 1 ? 0 : rows.length - 1;
  return Math.max(0, Math.min(from + direction, rows.length - 1));
}

export function presetFocusRemoved(rows: readonly PresetRow[], key: string | null): boolean {
  return key !== null && !rows.some(row => row.key === key);
}

export function printablePresetKey({ key, ctrlKey, metaKey, altKey, isComposing }: Pick<KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "altKey" | "isComposing">): boolean {
  // Space activates the focused button, just like Enter.
  return !ctrlKey && !metaKey && !altKey && !isComposing && key !== " " && [...key].length === 1;
}

export function samePresetCatalog(before: MilkdropCatalog | null, next: MilkdropCatalog): boolean {
  if (!before || before.names.length !== next.names.length || before.categories.size !== next.categories.size) return false;
  const oldNames = new Set(before.names);
  return next.names.every(name => oldNames.has(name) && before.categories.get(name) === next.categories.get(name));
}
