/**
 * «Μία οθόνη» has no addresses of its own. While it is on, the browser stands on one entry that reads /library, and what
 * today's menus, toasts, palette and «Οθόνες» push is taken back and answered here: a list, the set, a window, or a word that
 * the screen is only in today's design. The one file of src/one/ that knows the router.
 */
import { useEffect, useRef } from "react";
import { useLocation, useNavigate, useNavigationType, type Location } from "react-router-dom";
import { toast } from "sonner";
import { CHANGELOG_PATH, openReleaseHistory } from "../lib/appInfo";
import { awayFromHome, keepClassicAddress, switchDesign } from "../lib/design";
import { openGlossary } from "../lib/glossary";
import { libraryViews } from "../lib/libraryViews";
import { currentMenuScreens } from "../lib/nativeMenu";
import { setOne } from "../lib/onePrefs";
import { setPref } from "../lib/prefs";
import { parsePrepSource, PREP_PATH } from "../lib/prepQueue";
import { openPrep } from "../lib/prepWindow";
import { openSettings } from "../lib/settingsWindow";
import { readListAddress } from "./address";
import { openStep } from "./steps";

/** Opens the set's column, on that set when there is one; both designs share which set is active (lib/activeSet.ts). */
export function openSet(id: number | null): void {
  if (id) setPref("setsLastId", id);
  setOne({ setOpen: true });
}

/** `name`: as the message starts, a screen's own name in its quotes. */
export type OneTarget = { to: "list" } | { to: "set"; id: number | null } | { to: "window"; open(): void } | { to: "classic"; name: string };

/** What today's menus and nav bar call a screen. In the Library `view` is one of its views, and `panel` a page by its route. */
function screenName(pathname: string, params: URLSearchParams): string {
  const library = pathname === "/library";
  const view = libraryViews("dj").find(({ id, route }) => (library ? id === params.get("view") : route === pathname));
  const route = library ? `/${params.get("panel")}` : pathname;
  const label = (view ?? currentMenuScreens().flat().find(screen => `/${screen.route}` === route))?.label;
  return label ? `«${label}»` : "Αυτή η οθόνη";
}

export function oneTarget(pathname: string, search: string, hash: string): OneTarget {
  if (readListAddress(pathname, search)) return { to: "list" };
  const params = new URLSearchParams(search);
  const id = params.get("id") ?? "";
  switch (pathname) {
    // Without a set's id nothing may be written: Number(null) is 0, and lib/activeSet.ts would then take the newest set.
    case "/sets": return { to: "set", id: /^[1-9]\d*$/.test(id) ? Number(id) : null };
    case "/playlists": return { to: "set", id: null };
    case "/settings": return { to: "window", open: () => openSettings(params.get("section")) };
    case "/glossary": return { to: "window", open: () => openGlossary(hash.slice(1) || undefined) };
    case CHANGELOG_PATH: return { to: "window", open: () => openReleaseHistory(params.get("version") ?? undefined) };
    case PREP_PATH: return { to: "window", open: () => openPrep(parsePrepSource(search)) };
  }
  return params.get("tab") === "sets" ? { to: "set", id: null } : { to: "classic", name: screenName(pathname, params) };
}

function follow({ pathname, search, hash }: Location): void {
  const target = oneTarget(pathname, search, hash);
  switch (target.to) {
    case "list": openStep(pathname + search); break;
    case "set": openSet(target.id); break;
    case "window": target.open(); break;
    case "classic": toast.info(`${target.name}: ακόμα μόνο στον κλασικό.`, {
      action: { label: "Άνοιγμα εκεί", onClick: () => switchDesign("classic", pathname + search + hash) },
    });
  }
}

const HOME = "/library";
/** The browser answers a step within moments. One that never came must not hold back the next for ever. */
const STEP_MS = 1000;

/**
 * Keeps the browser on its one entry. One step per address, never two at once: a step back lands a moment later, while a
 * replace acts at once and would write over an entry of today's design. Whatever stands there as this mounts is only put
 * right, never followed: it is today's own address, or one that was on its way when the new screen came.
 */
export function OneRoutes(): null {
  const navigate = useNavigate();
  const location = useLocation();
  const type = useNavigationType();
  const seen = useRef<Location | null>(null);
  const asked = useRef<Location | null>(null);
  const stepped = useRef(-Infinity);
  useEffect(() => {
    // Once per address: StrictMode runs an effect twice, and `navigate` is a new function on every path.
    if (seen.current === location) return;
    const first = seen.current === null;
    seen.current = location;
    const here = location.pathname + location.search + location.hash;
    if (first) keepClassicAddress(here);
    // Only a push is somebody's wish; a step of the browser itself is undone and that is all.
    else if (type === "PUSH") asked.current = location;
    if (type === "POP") stepped.current = -Infinity;   // the step has landed
    const away = awayFromHome();
    if (away !== 0) {
      if (performance.now() - stepped.current < STEP_MS) return;
      stepped.current = performance.now();
      void navigate(-away);
    } else if (here !== HOME) {
      void navigate(HOME, { replace: true });
    } else if (asked.current) {
      // Only now: today's windows close on a pushed address and on the step back, and one opened here has to stay.
      const wish = asked.current;
      asked.current = null;
      follow(wish);
    }
  }, [location, type, navigate]);
  return null;
}
