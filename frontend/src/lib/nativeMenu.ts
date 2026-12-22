import { HistoryIcon, BookOpen, UserRound, type AppIcon } from "./icons";
import { menuSymbol } from "./menuSymbols";
import type { MenuEntry } from "./menus/entries";

/**
 * The Mac app's menu bar. The shell (native/src-tauri/src/mac_menu.rs) owns the bar and its titles; what stands in «Αρχείο»,
 * «Προβολή», «Οθόνες», the two decks' menus and «Βοήθεια» is this page's, as the same `MenuEntry` lists the right-click menus
 * take. Nothing is pushed: each time a menu opens the shell calls `window.__cratemindMenu(opening)`, draws the answer, and a
 * pick comes back as the event `cm:menu` with the entry's id. So a menu always shows the app as it is at that moment.
 *
 * The keys beside the entries are shown, never taken: the shell puts them on the menu only while it is open, and the page
 * goes on handling every key itself, with its own guards (a dialog, a text field, the deck that owns the keys).
 */
export const PAGE_MENUS = ["file", "view", "screens", "deck-a", "deck-b", "help"] as const;
export type PageMenuId = (typeof PAGE_MENUS)[number];
export type PageMenus = Record<PageMenuId, MenuEntry[]>;

/** An entry as the shell reads it. `tip`: why it cannot act now, on hover. */
export type ShellEntry =
  | { kind: "separator" }
  | { kind: "item"; id: string; label: string; symbol?: string; keys?: string; checked?: boolean; disabled?: boolean; tip?: string }
  | { kind: "sub"; label: string; symbol?: string; disabled?: boolean; tip?: string; entries: ShellEntry[] };

type Actions = Map<string, () => void>;

/** One line of plain text: a title may hold anything a file's tags do. */
const line = (text: string) => {
  const chars = Array.from(text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim());
  return chars.length > 90 ? `${chars.slice(0, 89).join("")}…` : chars.join("");
};

function shellEntries(entries: readonly MenuEntry[], path: string, actions: Actions): ShellEntry[] {
  return entries.flatMap((entry, index): ShellEntry[] => {
    const id = `${path}.${index}`;
    switch (entry.type) {
      case "separator": return [{ kind: "separator" }];
      case "label": return [{ kind: "item", id, label: line(entry.label), disabled: true }];
      case "row": return shellEntries(entry.buttons.map(button => ({ ...button, type: "item" as const })), id, actions);
      case "sub": return [{
        kind: "sub", label: line(entry.label), symbol: menuSymbol(entry.icon), disabled: entry.disabled, tip: entry.reason,
        entries: shellEntries(entry.entries, id, actions),
      }];
      default: {
        if (!entry.disabled) actions.set(id, entry.onSelect);
        return [{
          kind: "item", id, label: line(entry.label), symbol: (entry.type === "item" && entry.symbol) || menuSymbol(entry.icon),
          keys: entry.shortcut, checked: entry.type === "item" ? undefined : entry.checked, disabled: entry.disabled,
          tip: entry.type === "radio" ? undefined : entry.reason,
        }];
      }
    }
  });
}

/** Every menu for the shell, and what each entry's id does. `serial` makes the ids of one answer its own. */
export function shellMenus(menus: PageMenus, serial: number): { menus: { id: PageMenuId; entries: ShellEntry[] }[]; actions: Actions } {
  const actions: Actions = new Map();
  return { menus: PAGE_MENUS.map(id => ({ id, entries: shellEntries(menus[id], `${serial}.${id}`, actions) })), actions };
}

/** A pick can name the answer before the last one: the menu on screen is redrawn a moment after the page answered. */
const KEPT_ANSWERS = 4;

/** Answers the shell and runs what it picks, until the returned function is called. `opening`: a menu of the bar opens (not
 *  one of its submenus), so what a menu fetches late is asked for now. */
export function installNativeMenu(build: (opening: boolean) => PageMenus): () => void {
  const host = window as unknown as { __cratemindMenu?: (opening: boolean) => string };
  const answers: Actions[] = [];
  let serial = 0;
  const answer = (opening: boolean) => {
    const { menus, actions } = shellMenus(build(opening), ++serial);
    answers.unshift(actions);
    answers.length = Math.min(answers.length, KEPT_ANSWERS);
    return JSON.stringify(menus);
  };
  const pick = (event: Event) => { answers.find(actions => actions.has((event as CustomEvent<string>).detail))?.get((event as CustomEvent<string>).detail)?.(); };
  host.__cratemindMenu = answer;
  window.addEventListener("cm:menu", pick);
  return () => {
    window.removeEventListener("cm:menu", pick);
    if (host.__cratemindMenu === answer) delete host.__cratemindMenu;
  };
}

// --- «Οθόνες» -----------------------------------------------------------------------------------------------------

/** One page of «Οθόνες»: an in-app route without its slash, the name the sidebar gives it, and its icon. */
export type MenuScreen = { route: string; label: string; icon?: AppIcon };

type NavItem = { to: string; label: string; icon?: AppIcon; subItems?: NavItem[] };

/** Not in the sidebar (the Library's side panel and the palette reach them), but pages every install has. */
const EXTRA: MenuScreen[] = [
  { route: "artists", label: "Καλλιτέχνες", icon: UserRound },
  { route: "history", label: "Ιστορικό", icon: HistoryIcon },
  { route: "glossary", label: "Λεξικό όρων", icon: BookOpen },
];

/** A view of «Αρχεία» (lib/libraryViews.ts), offered by its old address, which redirects to the view. */
type ViewItem = { route: string; label: string; icon?: AppIcon };

/**
 * «Οθόνες» in its groups: what the sidebar shows in this install and profile (its groups already filtered by
 * `visibleNavGroups` and relabelled for the profile), in the sidebar's order with sub-items after their parent, then the
 * extra pages, then «Ρυθμίσεις». The profile's views of «Αρχεία» (`libraryViews(profile)`) follow «Αρχεία» under their
 * full names, by their old addresses: the menu's routes take no query string, and each old address redirects to its
 * view. So a page a new install lacks («Ανάκτηση» without an identity library) or a profile hides is never offered.
 */
export function menuScreens(groups: { items: NavItem[] }[], views: readonly ViewItem[] = []): MenuScreen[][] {
  const screen = (item: { to: string; label: string; icon?: AppIcon }): MenuScreen => ({ route: item.to.replace(/^\//, ""), label: item.label, icon: item.icon });
  const listed = groups.map(group => group.items.flatMap(item => [item, ...(item.subItems ?? [])]).flatMap(item => {
    const own = screen(item);
    return own.route === "library" ? [own, ...views.map(view => screen({ ...view, to: view.route }))] : [own];
  }));
  const settings = listed.flat().filter(own => own.route === "settings");
  const pages = listed.map(group => group.filter(own => own.route !== "settings"));
  const extra = EXTRA.filter(own => !pages.flat().some(page => page.route === own.route));
  return [...pages, extra, settings].filter(group => group.length > 0);
}

let screens: MenuScreen[][] = [];
/** The sidebar says what it shows now; the menu reads it when it opens. */
export const publishMenuScreens = (next: MenuScreen[][]): void => { screens = next; };
export const currentMenuScreens = (): MenuScreen[][] => screens;
