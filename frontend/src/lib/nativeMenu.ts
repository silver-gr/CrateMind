import { useEffect } from "react";
import { isDesktopRuntime, nativeAction } from "./desktopRuntime";
import { isMacPlatform } from "./settingsWindow";

/** One entry of the macOS «Οθόνες» menu: an in-app route without its slash, and the name the sidebar gives it. */
export type MenuScreen = { route: string; label: string };

type NavItem = { to: string; label: string; subItems?: { to: string; label: string }[] };

/** Not in the sidebar (the Library's side panel and the palette reach them), but pages every install has. */
const EXTRA: MenuScreen[] = [
  { route: "artists", label: "Καλλιτέχνες" },
  { route: "history", label: "Ιστορικό" },
  { route: "glossary", label: "Λεξικό όρων" },
];

/** A view of «Αρχεία» (lib/libraryViews.ts), offered by its old address, which redirects to the view. */
type ViewItem = { route: string; label: string };

/**
 * The «Οθόνες» menu lists what the sidebar shows in this install and profile (its groups already filtered by
 * `visibleNavGroups` and relabelled for the profile), in the sidebar's order with sub-items after their parent, then the
 * extra pages, then «Ρυθμίσεις». The profile's views of «Αρχεία» (`libraryViews(profile)`) follow «Αρχεία» under their
 * full names, by their old addresses: the menu's routes take no query string, and each old address redirects to its
 * view. So a page a new install lacks («Ανάκτηση» without an identity library) or a profile hides is never offered. The
 * shell's list before the page loads (BASE_SCREENS in native lib.rs) uses the same names.
 */
export function menuScreens(groups: { items: NavItem[] }[], views: readonly ViewItem[] = []): MenuScreen[] {
  const viewScreens = views.map(view => ({ route: view.route.replace(/^\//, ""), label: view.label }));
  const listed = groups.flatMap(group => group.items.flatMap(item => [item, ...(item.subItems ?? [])]))
    .flatMap(item => {
      const screen = { route: item.to.replace(/^\//, ""), label: item.label };
      return screen.route === "library" ? [screen, ...viewScreens] : [screen];
    });
  const settings = listed.filter(screen => screen.route === "settings");
  const pages = listed.filter(screen => screen.route !== "settings");
  return [...pages, ...EXTRA.filter(extra => !pages.some(screen => screen.route === extra.route)), ...settings];
}

let lastSent = "";

/** Hands the list to the native shell (macOS desktop only; Windows has no menu bar). Sent again only when it changes. */
export function useNativeMenuScreens(screens: MenuScreen[]): void {
  const key = JSON.stringify(screens);
  useEffect(() => {
    if (!isDesktopRuntime() || !isMacPlatform() || key === lastSent) return;
    lastSent = key;
    // A failure leaves the menu as it was; nothing on screen depends on it.
    nativeAction("set_menu_screens", { screens: JSON.parse(key) }).catch(() => { lastSent = ""; });
  }, [key]);
}
