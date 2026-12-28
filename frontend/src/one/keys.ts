/**
 * Which pane of «Μία οθόνη» the keys mean, and its current row: the pane with the browse focus (lib/browseTarget.ts) while it
 * stands here, else the list. So the keys, the controller's knob, ⌘1, ⌘2 and the preview on an empty deck speak of one row.
 */
import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { focusBrowseList, getFocusedBrowseId } from "../lib/browseTarget";
import { hasOpenSurface, isTypingTarget, suppressPlaybackShortcut } from "../lib/keyboardGuard";
import { historyStep } from "../lib/pageHistory";
import { usePlayer, type DeckSlots } from "../lib/player";
import { isMacPlatform } from "../lib/settingsWindow";
import { letterFromEvent } from "../lib/tagKeys";
import type { Track } from "../lib/types";
import { visualsOpen } from "../lib/visuals";
import { isPopOpen } from "./blocks/pop";
import { rateRows, rowRating } from "./list/rowRating";
import { loadOnDeck } from "./loadDeck";
import { addToSet } from "./set/OneSet";
import { goStep } from "./steps";

export interface PaneKeys {
  step(delta: 1 | -1): void;
  /** The same object until the row or what it shows changes; then `paneChanged()`. */
  current(): Track | null;
  /** The scroller, where the focus returns. */
  element(): HTMLElement | null;
  edge?(to: "first" | "last"): void;
  toggleOpen?(): void;
  /** Space with empty decks. */
  listen?(): void;
  /** Esc: lets go of the selection. */
  clear?(): void;
  /** What a rating and «S» write on: the selection when it holds the current row. Without it, the current row. */
  targets?(): readonly Track[];
  /** A search is out: true once its rows stand, false when nothing came of it. */
  waiting?(): Promise<boolean> | null;
  /** The list's own, whichever pane is active. */
  find?(): void; sources?(): void; byFit?(): void;
}

/** The list's name, here and in `useBrowseList`; the set's column keeps today's, «library-set». */
export const LIST = "one-list";

const panes = new Map<string, PaneKeys>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const active = (): PaneKeys | null => panes.get(getFocusedBrowseId() ?? "") ?? panes.get(LIST) ?? null;

/** A pane calls it when its row changed, or which pane is active: a push on the knob tells no pane. */
export function paneChanged(): void { listeners.forEach(listener => listener()); }

/**
 * Once, for as long as the pane is open: `keys` reads what is current by itself. The undo gives the keys, the knob and the focus
 * back to the list, but leaves the focus in a drawer that lies over the pane, whose Esc needs it.
 */
export function registerPane(id: string, keys: PaneKeys): () => void {
  panes.set(id, keys);
  paneChanged();
  return () => {
    if (panes.get(id) !== keys) return;
    panes.delete(id);
    if (id !== LIST) {
      const { activeElement } = document;
      focusBrowseList(LIST);
      if (keys.element()?.contains(activeElement) && !activeElement?.closest("[data-set-pane-drawer]")) panes.get(LIST)?.element()?.focus({ preventScroll: true });
    }
    paneChanged();
  };
}

const currentRow = (): Track | null => active()?.current() ?? null;
/** The active pane's row: what ⌘1, ⌘2, a rating key and the preview on an empty deck mean. */
export const useCurrentRow = (): Track | null => useSyncExternalStore(subscribe, currentRow, currentRow);
/** Where a pop-up and a menu give the focus back (`back`). */
export const activePane = (): HTMLElement | null => active()?.element() ?? null;

// ---- The keys ------------------------------------------------------------------------------------------------------------

/** Nothing is written or loaded behind a window, a menu, a pop-up or «Οπτικά». */
const covered = () => visualsOpen() || hasOpenSurface() || isPopOpen();
const within = (e: KeyboardEvent, selector: string) => !!(e.target as Element | null)?.closest?.(selector);
const FIELD = 'input:not([type="range"]), textarea, select, [contenteditable="true"]';
const ONE_FIELD = "[data-one-find]";
/** The pitch keeps the focus after the mouse; it takes its arrows by itself and needs no letter. */
const PITCH = '[data-one-decks] [role="slider"]';
/** Of all sliders here only the pitch has the focus without having been asked for it, so only there are these keys taken away. */
const PITCH_ITSELF = `${PITCH}[aria-label^="Pitch Deck"]`;

/** ⌘ alone on a Mac, Ctrl alone elsewhere. */
const isCommand = (e: KeyboardEvent) => (isMacPlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey;

function targetsOf(pane: PaneKeys): readonly Track[] {
  const track = pane.current();
  return pane.targets?.() ?? (track ? [track] : []);
}
function load(pane: PaneKeys, deck: "A" | "B"): void {
  const track = pane.current();
  const why = track && loadOnDeck(deck, track);
  if (why) toast.info(why);
}

function add(pane: PaneKeys): void {
  const tracks = targetsOf(pane);
  if (tracks.length > 0) void addToSet(tracks);
}

/** In the bubble phase: the deck's own keys (`MiniPlayer`, capture) come first, and what they take arrives here prevented. */
function onKey(e: KeyboardEvent, slots: DeckSlots): void {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || covered()) return;
  const pane = active();
  if (!pane) return;
  const { code, repeat } = e;
  const bare = !e.metaKey && !e.ctrlKey && !e.shiftKey;

  const deck = isCommand(e) ? ({ Digit1: "A", Digit2: "B" } as const)[code] : undefined;
  if (deck || (bare && e.altKey && code === "KeyS")) {
    if (within(e, FIELD) && !within(e, ONE_FIELD)) return;
    e.preventDefault();
    if (repeat) return;
    const act = () => (deck ? load(pane, deck) : add(pane));
    // With a search out the row he means is the first of what he typed, not the one that still shows.
    const rows = pane.waiting?.();
    if (rows) void rows.then(stand => { if (stand) act(); }); else act();
    return;
  }

  if (/^(Space|ArrowUp|ArrowDown|Home|End)$/.test(code) ? suppressPlaybackShortcut(e.target, code) : isTypingTarget(e.target) && !within(e, PITCH)) return;
  if (bare && !e.altKey) {
    const letter = letterFromEvent(e), list = panes.get(LIST);
    const by = letter === "j" || code === "ArrowDown" ? 1 : letter === "k" || code === "ArrowUp" ? -1 : 0;
    const empty = !slots.A.track && !slots.B.track, onButton = within(e, 'button, a[href], [role="button"]');
    const act = by ? () => pane.step(by)
      : code === "Home" || code === "End" ? pane.edge && (() => pane.edge?.(code === "Home" ? "first" : "last"))
      : code === "Space" ? empty && !onButton && pane.listen
      : e.key === "Enter" ? !onButton && pane.toggleOpen
      : letter === "s" ? () => add(pane)
      : letter === "n" ? list?.byFit : letter === "g" ? list?.sources : e.key === "/" ? list?.find : undefined;
    if (act) {
      e.preventDefault();
      if (by || !repeat) act();
      return;
    }
    if (e.key === "Escape") { pane.clear?.(); return; }
  }
  const action = repeat ? null : rowRating(e, !!slots.A.track || !!slots.B.track);
  if (!action) return;
  e.preventDefault();
  rateRows(action, targetsOf(pane));
}

/** Before everybody else: ⌘[ and ⌘] go through the lists, never through the browser's history, where today's design stands;
 *  ⌘K takes the list's field, from where a second one goes on to the palette; and on the pitch Home and End are still the list's. */
function onKeyFirst(e: KeyboardEvent): void {
  const by = historyStep(e, isMacPlatform());
  if (by) {
    if (!e.defaultPrevented && !e.repeat && !covered()) goStep(by);
    e.preventDefault();
  } else if ((e.metaKey || e.ctrlKey) && letterFromEvent(e) === "k" && !covered()) {
    const find = panes.get(LIST)?.find, command = isCommand(e);
    // What goes on to the palette: a second ⌘K, and with no field under it any other combination, as in today's design.
    if (!find || (command ? within(e, ONE_FIELD) : !within(e, FIELD))) return;
    // The palette's own listener looks neither at which key is held nor at whether somebody has taken the letter.
    e.stopImmediatePropagation();
    // In a field the Mac's Ctrl+K deletes to the end of the line.
    if (!command) return;
    e.preventDefault();
    find();
  } else if (/^(Home|End|PageUp|PageDown)$/.test(e.key) && within(e, PITCH_ITSELF)) {
    // Radix would throw the tempo of a playing deck to the end of its range, or ten steps on, whatever is held with them.
    e.preventDefault();
    e.stopImmediatePropagation();
    const plain = !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (plain && !covered() && !e.key.startsWith("Page")) active()?.edge?.(e.key === "Home" ? "first" : "last");
  }
}

/** The keys of the list and the set; `OneScreen` calls it once. */
export function useOneKeys(): void {
  const { getSlots } = usePlayer();
  useEffect(() => {
    const keys = (e: KeyboardEvent) => onKey(e, getSlots());
    window.addEventListener("keydown", keys);
    window.addEventListener("keydown", onKeyFirst, true);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("keydown", onKeyFirst, true);
    };
  }, [getSlots]);
}
