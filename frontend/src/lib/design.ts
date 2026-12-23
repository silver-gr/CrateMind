/**
 * «Σχεδιασμός»: today's screens («Κλασικός») or the trial of «Μία οθόνη» (src/one/). Here stand which of the two is in force,
 * the one rule of when a switch waits, and the way back to the address today's design had. The shell and both deck players stay
 * mounted under both designs, so a switch only changes what is drawn (.claude/rules/one-screen.md).
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { firstRunOpen, useFirstRunOpen } from "./firstRun";
import { LayoutDashboard } from "./icons";
import { openSurfaceCount } from "./keyboardGuard";
import { getDeckPlayState, subscribeDeckPlayState } from "./lastPlayingDeck";
import type { MaybeEntry } from "./menus/entries";
import { deckTransportOf } from "./mix/deckTransport";
import { getMixSession, useMixStatus } from "./mix/mixSession";
import { activeRunner } from "./mix/transitionRunner";
import { alwaysTwoDecks, setAlwaysTwoDecks, useMidiConnected } from "./mixer";
import { isWindowOpen } from "./openWindows";
import { entryIndex } from "./pageHistory";
import { usePlayer } from "./player";
import { preferenceStorage } from "./preferenceStorage";
import { getPref, setPref, subscribePrefs, usePref, type LibraryProfile } from "./prefs";
import { getPreTrigger, usePreTrigger } from "./preTriggerStore";
import { visualsOpen } from "./visuals";

export type Design = "classic" | "one";

/** The smallest window «Μία οθόνη» lays out for. */
export const ONE_MIN = { W: 1280, H: 720 } as const;

// ---- Which design is in force --------------------------------------------------------------------------------------------

/** The choice counts only for the DJ, after the profile question and outside the first run; it is never rewritten for that.
 *  `firstRunOpen` comes last: asked before the preferences are read, it would remember that there is no first run. */
const designFor = (profile: LibraryProfile): Design =>
  getPref("design") === "one" && profile === "dj" && getPref("profileChosen") && !firstRunOpen() ? "one" : "classic";

export const currentDesign = (): Design => designFor(getPref("libraryProfile"));

/** One store read for everybody, so the shell, the page and the menus change in the same commit. */
export function useDesign(): Design {
  useFirstRunOpen();
  return useSyncExternalStore(subscribePrefs, currentDesign, currentDesign);
}

/**
 * «Two decks» follows the design, but never under a deck that plays alone: today's design plays a lone deck in another way (its
 * own volume, no pitch, EQ or loop), and a switch must not be heard. So while deck A plays, deck B is empty and no controller is
 * there, the state stays as it is; the stop, a track on B or a controller lets it follow, before the next paint. AppShell alone
 * calls this. No clean-up: it would drop the state under the deck.
 */
export function useDecksFollow(one: boolean): void {
  const plays = useSyncExternalStore(subscribeDeckPlayState, () => getDeckPlayState().playing.A, () => false);
  const midi = useMidiConnected();
  const single = usePlayer().slots.B.track === null && !midi;
  const lone = plays && single;
  useLayoutEffect(() => {
    if (lone) return;
    // Back to today's single deck, which has no button for a loop: it would turn for ever.
    if (!one && single && alwaysTwoDecks()) deckTransportOf("A")?.engine?.clearLoop();
    setAlwaysTwoDecks(one);
  }, [one, lone, single]);
}

// ---- When a switch waits -------------------------------------------------------------------------------------------------

/** What holds a switch back in both directions. `inMenu`: asked for an entry of a menu, which is itself an open window. */
function waitsFor(inMenu: boolean): string | null {
  const { status } = getMixSession();
  if (status === "armed" || status === "transitioning" || status === "stopping" || activeRunner.current?.ramping) return "γίνεται μίξη";
  // Aimed 15 to 50 ms ahead (lib/preTrigger.ts), while the window can stand still for half a second.
  if (getPreTrigger("A").items.length > 0 || getPreTrigger("B").items.length > 0) return "περιμένει μια ενέργεια στο τέλος του μέρους";
  // A window of the page would go with its page. «Ρυθμίσεις» stays open through a switch (lib/analysisWindow.ts counts the same).
  if (!inMenu && (visualsOpen() || openSurfaceCount() > (isWindowOpen("settings") ? 1 : 0))) return "κλείσε πρώτα το ανοιχτό παράθυρο";
  return null;
}

/** Why a switch to `to` has to wait, or null. */
export function designBusy(to: Design, inMenu = false): string | null {
  const why = waitsFor(inMenu);
  if (why) return why;
  return to === "one" && (window.innerWidth < ONE_MIN.W || window.innerHeight < ONE_MIN.H) ? `θέλει παράθυρο από ${ONE_MIN.W} × ${ONE_MIN.H}` : null;
}

/** Why the profile cannot change now: only when the change would switch the design in force, and never for the window's size. */
export const profileBusy = (next: LibraryProfile): string | null => (designFor(next) === currentDesign() ? null : waitsFor(false));

export const sayDesignWaits = (why: string): void => { toast.info(`Τώρα δεν αλλάζει: ${why}.`, { id: "design" }); };

/** Null: done. A reason: nothing was written. `force`: the way out of a broken «Μία οθόνη»; `at`: the address today's design opens on. */
export function setDesign(to: Design, { force = false, at }: { force?: boolean; at?: string } = {}): string | null {
  const why = force ? null : designBusy(to);
  if (why) return why;
  if (at && kept) kept.address = at;
  setPref("design", to);
  preferenceStorage.flush().catch(() => { /* it stands for this visit, and the storage says by itself that a save failed */ });
  return null;
}

/** A press outside a menu: it acts at once, and a refusal says why. */
export function switchDesign(to: Design, at?: string): void {
  const why = setDesign(to, { at });
  if (why) sayDesignWaits(why);
}

/** Radix menus and windows need this long to leave the page, and until then they count as open. */
const MENU_CLOSE_MS = 300;
/** A press in a menu or the palette: it waits for that to close, then asks the rule. */
const toggleDesign = (): void => { window.setTimeout(() => switchDesign(currentDesign() === "one" ? "classic" : "one"), MENU_CLOSE_MS); };

export interface DesignSwitch { shown: boolean; design: Design; toggle(): void }

/** Until the trial opens the switch shows only with «Εργαλεία δοκιμών»; with «Μία οθόνη» on there is always a way back. */
export function useDesignSwitch(): DesignSwitch {
  const design = useDesign();
  const [profile] = usePref("libraryProfile");
  const [testTools] = usePref("testTools");
  return { shown: profile === "dj" && (testTools || design === "one"), design, toggle: toggleDesign };
}

/** The entry of a menu; it asks the rule as its menu opens. `inMenu` is false for the Mac menu bar, which is not in the page. */
export function designSwitchEntry({ shown, design, toggle }: DesignSwitch, inMenu: boolean): MaybeEntry {
  const on = design === "one";
  const why = shown ? designBusy(on ? "classic" : "one", inMenu) : null;
  return shown && { type: "check", icon: LayoutDashboard, label: "Μία οθόνη", checked: on, disabled: why !== null, reason: why ?? undefined, onSelect: toggle };
}

/** The reason beside a switch on the screen. The glide after a mix, the windows and the window's size tell nobody, so while a
 *  reason stands it is asked again twice a second; the press asks once more, and that decides. */
export function useDesignWaits(to: Design): string | null {
  const status = useMixStatus(), queuedA = usePreTrigger("A"), queuedB = usePreTrigger("B");
  const [why, setWhy] = useState(() => designBusy(to));
  useEffect(() => {
    const ask = () => setWhy(designBusy(to));
    ask();
    if (!why) return;
    const timer = window.setInterval(ask, 500);
    return () => window.clearInterval(timer);
  }, [to, status, queuedA, queuedB, why]);
  return why;
}

// ---- The way back to the address today's design had ------------------------------------------------------------------------

/** `at`: the entry of the window's history it stood on. While «Μία οθόνη» is on, that entry reads /library. */
let kept: { address: string; at: number } | null = null;
const keptListeners = new Set<() => void>();
const subscribeKept = (listener: () => void) => { keptListeners.add(listener); return () => { keptListeners.delete(listener); }; };
function keep(next: typeof kept): void { kept = next; keptListeners.forEach(listener => listener()); }

/** src/one/routes.ts, when «Μία οθόνη» first comes; a second call keeps the first address. */
export function keepClassicAddress(here: string): void { if (!kept) keep({ address: here, at: entryIndex() }); }
export const hasClassicAddress = (): boolean => kept !== null;
/** The browser answers a step within moments. */
const STEP_MS = 1000;
/** How many entries the window stands past that place: what the menus pushed. Below 0 after the browser's own step back. */
export const awayFromHome = (): number => (kept ? entryIndex() - kept.at : 0);

/** «Χτίσιμο set» opens on the set that is active now: with the one in its old address it would make that one active again. */
function classicAddress(address: string): string {
  const url = new URL(address, "http://local");
  if (url.pathname !== "/sets") return address;
  const active = getPref("setsLastId");
  if (active === null) url.searchParams.delete("id"); else url.searchParams.set("id", String(active));
  return url.pathname + url.search + url.hash;
}

/**
 * App: true from the very render that leaves «Μία οθόνη» until the address today's design had stands in the window again; its page
 * mounts only then. One step per address: the browser goes back a moment later, while a replace acts at once and would write on
 * the wrong entry. Addresses are never compared, because a browser may write a Greek search in another way.
 */
export function useClassicReturn(one: boolean): boolean {
  const navigate = useNavigate();
  const { key } = useLocation();
  const waiting = useSyncExternalStore(subscribeKept, hasClassicAddress, hasClassicAddress);
  const returning = !one && waiting;
  const placed = useRef(false);
  useLayoutEffect(() => {
    if (!returning || !kept) { placed.current = false; return; }
    if (placed.current) { placed.current = false; keep(null); return; }
    const place = (address: string) => { placed.current = true; void navigate(classicAddress(address), { replace: true }); };
    const away = awayFromHome();
    if (away === 0) { place(kept.address); return; }
    void navigate(-away);
    // After the browser's own step back a push cuts off what lay ahead, that place too: the step never comes, and the address goes
    // where the window stands.
    const late = window.setTimeout(() => { if (kept) { kept.at = entryIndex(); place(kept.address); } }, STEP_MS);
    return () => window.clearTimeout(late);
  }, [returning, key, navigate]);
  return returning;
}

/** Tests: nothing is kept. */
export function resetDesignForTests(): void { keep(null); }
