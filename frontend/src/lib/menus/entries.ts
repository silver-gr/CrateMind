import type { AppIcon as LucideIcon } from "../icons";

/** One button of a `row` entry: `label` is its name and tooltip, `face` what it shows in place of an icon («→ A»), `deck` its colour. */
export interface MenuButton {
  label: string;
  onSelect(): void;
  icon?: LucideIcon;
  face?: string;
  deck?: "A" | "B";
  reason?: string;
  disabled?: boolean;
}

/** One row of a context menu, as data: the builders stay pure and the same list can feed any menu surface. */
export type MenuEntry =
  /** `symbol`: the Mac menu bar's own glyph, where the app's pack has none for it (lib/menuSymbols.ts). */
  /** `warn`: the reason is a fault to put right (a missing file), drawn in amber with an icon. */
  | { type: "item"; label: string; onSelect(): void; icon?: LucideIcon; symbol?: string; reason?: string; warn?: boolean; shortcut?: string; disabled?: boolean; danger?: boolean }
  /** `shortcut` here is shown by the Mac menu bar only (lib/nativeMenu.ts). */
  | { type: "check"; label: string; checked: boolean; onSelect(): void; icon?: LucideIcon; shortcut?: string; disabled?: boolean; reason?: string }
  | { type: "radio"; label: string; checked: boolean; onSelect(): void; icon?: LucideIcon; shortcut?: string; disabled?: boolean }
  /** `fit`: a long list (the table's columns) shown whole, in compact rows, as tall as the window allows; other subs stop at 288 px. */
  | { type: "sub"; label: string; icon?: LucideIcon; reason?: string; disabled?: boolean; fit?: boolean; entries: MenuEntry[] }
  /** Buttons side by side on one line. */
  | { type: "row"; buttons: MenuButton[] }
  | { type: "label"; label: string }
  | { type: "separator" };

/** What builders may write: `cond && item`, so a hidden item is just `false`. */
export type MaybeEntry = MenuEntry | false | null | undefined;

export const SEPARATOR: MenuEntry = { type: "separator" };

/** Drops hidden entries and the separators they leave behind: none first, none last, never two in a row. */
export function tidy(entries: readonly MaybeEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const entry of entries) {
    if (!entry) continue;
    if (entry.type === "separator" && (out.length === 0 || out[out.length - 1].type === "separator")) continue;
    out.push(entry);
  }
  while (out.length && out[out.length - 1].type === "separator") out.pop();
  return out;
}

/** A source of menu entries for one kind of target; `onOpenChange` lets it fetch late data. */
export interface MenuSource<T> {
  entries(target: T): MenuEntry[];
  onOpenChange?(open: boolean, target: T): void;
}

/** What an open menu shows: its target's entries; after it closes (no target), the last list while it fades out. */
export function shownEntries<T>(menu: MenuSource<T>, target: { value: T } | null, last: MenuEntry[]): MenuEntry[] {
  return target ? menu.entries(target.value) : last;
}

/** A target in a list with two kinds of rows (a play and its session, a track and its column header). */
export type Either<A, B> = { first: A } | { second: B };

/** One menu for two kinds of rows: the picked target says which menu it belongs to. */
export function eitherMenu<A, B>(first: MenuSource<A> | undefined, second: MenuSource<B> | undefined): MenuSource<Either<A, B>> | undefined {
  if (!first && !second) return undefined;
  return {
    entries: target => ("first" in target ? first?.entries(target.first) : second?.entries(target.second)) ?? [],
    onOpenChange(open, target) {
      if ("first" in target) first?.onOpenChange?.(open, target.first);
      else second?.onOpenChange?.(open, target.second);
    },
  };
}

/** The same menu for a different target type (a table row → a menu subject); a target that is gone (null) shows nothing. */
export function mapMenu<A, B>(menu: MenuSource<B>, map: (target: A) => B | null): MenuSource<A> {
  return {
    entries: target => {
      const mapped = map(target);
      return mapped === null ? [] : menu.entries(mapped);
    },
    onOpenChange: (open, target) => {
      const mapped = map(target);
      if (mapped !== null) menu.onOpenChange?.(open, mapped);
    },
  };
}
