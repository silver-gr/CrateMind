/**
 * «Τι νέο»: the tours' state, their pacing rules and their events. One tour per version that has one (TOUR_ORDER; 1.4's also covers 1.3): an
 * install takes them in order, the next one offered at a launch once the card of the one before it was answered. Pure apart from the preference it reads and writes
 * and the two window events, so it loads under `bun test` (it imports nothing that imports the player).
 *
 * The tips themselves are `TOUR_TIPS` (lib/tourTips.ts); components/TourCoach.tsx shows them ambiently, one at a time, and
 * walks them on request; components/WhatsNewDialog.tsx lists them. Every write of the state goes through updateTourState.
 */
import { useMemo } from "react";
import { getPref, setPref, usePref, type LibraryPanelTab, type LibraryProfile, type Prefs, type WhatsNewPrefs } from "./prefs";
import type { LibraryViewId } from "./libraryViews";
import type { PaneDrawerId } from "./librarySplit";

/** The tours, oldest first; each has its tips in lib/tourTips.ts (TOUR_LISTS). */
export const TOUR_ORDER = ["1.0", "1.1", "1.2", "1.4"] as const;
/** The newest tour: a new install starts on it, with its tips off. */
export const TOUR_ID: string = TOUR_ORDER[TOUR_ORDER.length - 1];
/** A tour whose name is not just its version: 1.3 had too little for a guide of its own, so the 1.4 tour holds both
 *  (the owner, 2026-12-28: "if not enough for either then do combined"). */
const TOUR_TITLES: Readonly<Record<string, string>> = { "1.4": "Τι νέο στις 1.3 και 1.4" };
export const whatsNewTitle = (tour: string): string => TOUR_TITLES[tour] ?? `Τι νέο στην ${tour}`;
export const WHATS_NEW_TITLE = whatsNewTitle(TOUR_ID);
export const HINTS_LABEL = "Διαδραστικός οδηγός νέων χαρακτηριστικών";
export const HINTS_HELP = "Μικρές συμβουλές για τα νέα κάθε έκδοσης, μία κάθε φορά, εκεί που σε αφορούν. Καθεμία εμφανίζεται μία μόνο φορά.";

export type TourGroupId = "start" | "library" | "sets" | "gig" | "decks" | "after";
export const TOUR_GROUPS: readonly { id: TourGroupId; label: string }[] = [
  { id: "start", label: "Μετά την ενημέρωση" }, { id: "library", label: "Αρχεία" }, { id: "sets", label: "Sets" },
  { id: "gig", label: "Πριν από το gig" }, { id: "decks", label: "Decks" }, { id: "after", label: "Μετά το set / stream" },
];

export type TourTarget =
  | { kind: "go"; path: string; view?: LibraryViewId | "table"; panel?: LibraryPanelTab; pane?: PaneDrawerId }
  /** `rows`: the labels of the rows it is about, scrolled to and lit in the walk (else the whole group is). */
  | { kind: "settings"; target: string; rows?: readonly string[] }                            // a SETTINGS_SECTIONS id or SETTINGS_ANCHORS id
  | { kind: "palette" }                                              // dispatches the existing window event "cm:palette"
  | { kind: "prep" }
  | { kind: "stay" };                                                // the control is on every page (the decks)

/** A real control. `file` is relative to frontend/src; `text` is a literal that must occur in that file (tested as text). */
export interface TourAnchor { selector: string; file: string; text: string }

export interface TourFacts {
  path: string;                       // location.pathname
  view: LibraryViewId | "table" | null; // libraryView(?view, profile) on "/library", else null
  profile: LibraryProfile; desktop: boolean; twoDeck: boolean;
  loaded: Record<"A" | "B", boolean>; playing: Record<"A" | "B", boolean>;
  recorded: boolean;                  // a set recording ended during this app run
  prefs: Pick<Prefs, "phraseMeter" | "mixPointHelper" | "preTrigger" | "deckNextUp" | "purePlay" | "filterFxA" | "filterFxB" | "learnedDrops">;
  has(selector: string): boolean;     // a visible element matches (lib/tourDom.ts findAnchor)
}

export interface TourTip {
  id: string; group: TourGroupId;
  title: string;                      // Greek, at most 5 words
  body: string;                       // Greek, at most 2 sentences and 300 characters
  profile?: "dj"; desktop?: true;     // offered only there (window list and ambient)
  ambient: boolean;                   // false: only in the window and the walk
  where?: { path: string; view?: LibraryViewId | "table" };  // ambient: the page it belongs to
  area?: "decks";                     // ambient: two decks, first shown only while no deck plays
  anchor?: TourAnchor; fallback?: TourAnchor;
  needsAnchor?: boolean;              // ambient only while `anchor` is on screen; default: true when `anchor` is given
  when?: (facts: TourFacts) => boolean;
  show?: TourTarget;                  // «Δείξε μου» in the window; absent: the step has no button
  action?: { label: string; target: TourTarget };            // the bubble's one action button; absent: none (the coach adds no default)
}

export type TourState = WhatsNewPrefs;

/** Null for anything that is not a well-formed state; non-string seen ids are dropped and duplicates removed. */
export function readTourState(raw: unknown): TourState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.tour !== "string" || !value.tour) return null;
  if (typeof value.hints !== "boolean") return null;
  if (value.card !== "pending" && value.card !== "done") return null;
  if (!Array.isArray(value.seen)) return null;
  const seen = [...new Set(value.seen.filter((id): id is string => typeof id === "string"))];
  return { tour: value.tour, hints: value.hints, card: value.card, seen };
}

/** A new install's state: ProfileChooser stores it when the profile is chosen; nothing is stored before that. */
export const FRESH_TOUR_STATE: TourState = { tour: TOUR_ID, hints: false, card: "done", seen: [] };

/**
 * What main.tsx must store at launch, or null for "leave it". An updated install starts on the first tour; one whose card
 * was answered moves on to the next tour, with its switch and the tips it has seen; one whose card still waits stays
 * (the owner, 2026-12-17: the 1.1 tour is offered only after the 1.0 one). A tour this build does not know starts over.
 */
export function initialTourState(stored: TourState | null, existingInstall: boolean): TourState | null {
  if (!stored) return existingInstall ? { tour: TOUR_ORDER[0], hints: true, card: "pending", seen: [] } : null;
  const at = (TOUR_ORDER as readonly string[]).indexOf(stored.tour);
  if (at === TOUR_ORDER.length - 1 || (at >= 0 && stored.card === "pending")) return null;
  return { tour: TOUR_ORDER[at + 1], hints: stored.hints, card: "pending", seen: stored.seen };
}

/** At launch, before the first render: an updated install is offered the tour; a fresh one stores nothing yet. */
export function initTour(): void {
  const next = initialTourState(readTourState(getPref("whatsNew")), getPref("profileChosen"));
  if (next) setPref("whatsNew", next);
}

/** The tour's state, read only. */
export function useTourState(): TourState | null {
  const [raw] = usePref("whatsNew");
  return useMemo(() => readTourState(raw), [raw]);
}

/** The one writer: reads the stored state afresh, does nothing while it is null, stores fn's result when it is another object. */
export function updateTourState(fn: (current: TourState) => TourState): void {
  const current = readTourState(getPref("whatsNew"));
  if (!current) return;
  const next = fn(current);
  if (next !== current) setPref("whatsNew", next);
}

/** The state with these tips seen; the same object when none is new. */
export function markSeen(state: TourState, ids: readonly string[]): TourState {
  const fresh = [...new Set(ids)].filter(id => !state.seen.includes(id));
  return fresh.length ? { ...state, seen: [...state.seen, ...fresh] } : state;
}

const NOT_TEXT_INPUTS = new Set(["range", "checkbox", "radio", "button", "submit", "reset", "file", "color"]);

/** The focus is in a text field: a textarea, a contenteditable element, or an <input> that takes typing. */
export function isTextEntry(el: { tag: string; type?: string | null; editable?: boolean } | null): boolean {
  if (!el) return false;
  if (el.editable) return true;
  const tag = el.tag.toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (tag !== "INPUT") return false;
  return !NOT_TEXT_INPUTS.has((el.type ?? "").toLowerCase());
}

/** The tips this profile and host are offered (the window's list, the walk, the ambient tips). */
export function listTips(tips: readonly TourTip[], profile: LibraryProfile, desktop: boolean): TourTip[] {
  return tips.filter(tip => (!tip.profile || tip.profile === profile) && (!tip.desktop || desktop));
}

/** A walk from this tip to the end of its group: only the tips with a place to show. */
export function walkIds(tips: readonly TourTip[], fromId: string): string[] {
  const start = tips.findIndex(tip => tip.id === fromId);
  if (start < 0) return [];
  const group = tips[start].group;
  return tips.slice(start).filter(tip => tip.group === group && tip.show).map(tip => tip.id);
}

const withQuery = (params: URLSearchParams): string => {
  const text = params.toString();
  return text ? `?${text}` : "";
};

/** Where a `go` target leads from here; null when the app is already there. On the Library its search survives. */
export function tourHref(target: Extract<TourTarget, { kind: "go" }>, pathname: string, search: string): string | null {
  if (target.path !== "/library") return pathname === target.path ? null : target.path;
  const params = new URLSearchParams(pathname === "/library" ? search : "");
  if (target.view && target.view !== "table") params.set("view", target.view); else params.delete("view");
  if (target.panel) params.set("panel", target.panel);
  if (target.pane) params.set("pane", target.pane);
  params.delete("section");
  const to = `/library${withQuery(params)}`;
  const here = `${pathname}${withQuery(new URLSearchParams(search))}`;
  return to === here ? null : to;
}

const WHATS_NEW_EVENT = "cm:whats-new";
const WALK_EVENT = "cm:tour-walk";

/** Open the window «Τι νέο» (components/WhatsNewDialog.tsx) on this tour; without one, on the tour in progress. */
export function openWhatsNew(tour?: string): void {
  window.dispatchEvent(new CustomEvent(WHATS_NEW_EVENT, { detail: { tour: tour ?? null } }));
}

/** The listener gets the asked tour, or null for the tour in progress. */
export function onWhatsNewRequest(listener: (tour: string | null) => void): () => void {
  const handle = (event: Event) => {
    const tour = ((event as CustomEvent).detail as { tour?: unknown } | null)?.tour;
    listener(typeof tour === "string" && tour ? tour : null);
  };
  window.addEventListener(WHATS_NEW_EVENT, handle);
  return () => window.removeEventListener(WHATS_NEW_EVENT, handle);
}

/** Start the walk at this tip (components/TourCoach.tsx). */
export function startTourWalk(id: string): void {
  window.dispatchEvent(new CustomEvent(WALK_EVENT, { detail: { id } }));
}

export function onTourWalkRequest(listener: (id: string) => void): () => void {
  const handle = (event: Event) => {
    const id = ((event as CustomEvent).detail as { id?: unknown } | null)?.id;
    if (typeof id === "string" && id) listener(id);
  };
  window.addEventListener(WALK_EVENT, handle);
  return () => window.removeEventListener(WALK_EVENT, handle);
}

// ── Ambient pacing ──

/** The coach's pacing timer while no bubble shows; no frame loop anywhere. */
export const TICK_MS = 2_000;
/** Nothing ambient before this after the coach mounted. */
export const LAUNCH_QUIET_MS = 90_000;
/** The entry card's earliest moment. */
export const CARD_DELAY_MS = 8_000;
/** The same tip must stay the candidate, unblocked, this long before it shows. */
export const REST_MS = 6_000;
/** After a bubble went, no other for 4 minutes. */
export const COOLDOWN_MS = 240_000;
/** No second tip on the same screen within 15 minutes. */
export const SAME_SCREEN_MS = 900_000;
/** Ambient tips per app run. */
export const RUN_CAP = 4;
/** On screen this long counts as seen. */
export const SEEN_AFTER_MS = 8_000;
/** An untouched bubble leaves by itself. */
export const LINGER_MS = 60_000;

export const screenOf = (tip: TourTip): string => tip.area === "decks" ? "decks" : tip.where?.path ?? "any";

export interface TourBlockers {            // each read by the coach at the tick, none stored
  setup: boolean;     // !getPref("profileChosen") || firstRunOpen()
  card: boolean;      // the entry card is pending
  surface: boolean;   // hasOpenSurface() || a non-modal dialog (a Library drawer) is open
  window: boolean;    // anyWindowOpen()
  asking: boolean;    // the deck-restore question shows
  mix: boolean;       // a set or list mix runs
  recording: boolean; // a set recording runs
  visuals: boolean;   // «Οπτικά» is open
  bothPlaying: boolean; // both decks play
  typing: boolean;    // isTextEntry(document.activeElement)
  hidden: boolean;    // document.hidden
}
export const blocked = (b: TourBlockers): boolean => Object.values(b).some(Boolean);

/** Ambient relevance of one tip. `first`: before it shows (the deck rule applies); false while it shows. */
export function relevant(tip: TourTip, facts: TourFacts, first: boolean): boolean {
  if (!tip.ambient) return false;
  if (tip.profile && tip.profile !== facts.profile) return false;
  if (tip.desktop && !facts.desktop) return false;
  if (tip.where) {
    if (facts.path !== tip.where.path) return false;
    if (tip.where.view && facts.view !== tip.where.view) return false;
  }
  if (tip.area === "decks") {
    if (!facts.twoDeck) return false;
    if (first && (facts.playing.A || facts.playing.B)) return false;
  }
  if (tip.needsAnchor ?? !!tip.anchor) {
    if (!tip.anchor || !facts.has(tip.anchor.selector)) return false;
  }
  return tip.when?.(facts) ?? true;
}

export interface TourRun { startedAt: number; shown: number; lastEndedAt: number | null; byScreen: Record<string, number>; pending: { id: string; since: number } | null }
export const newRun = (now: number): TourRun => ({ startedAt: now, shown: 0, lastEndedAt: null, byScreen: {}, pending: null });

/** The first tip, in registry order, that is ambient, unseen, relevant(first) and whose screen is past SAME_SCREEN_MS. */
export function candidate(tips: readonly TourTip[], state: TourState, run: TourRun, facts: TourFacts, now: number): TourTip | null {
  for (const tip of tips) {
    if (!tip.ambient || state.seen.includes(tip.id)) continue;
    const last = run.byScreen[screenOf(tip)];
    if (last !== undefined && now - last < SAME_SCREEN_MS) continue;
    if (relevant(tip, facts, true)) return tip;
  }
  return null;
}

/** One tick while no bubble shows. Returns the run to keep and whether to show the tip now. */
export function stepPacing(run: TourRun, tip: TourTip | null, isBlocked: boolean, now: number): { run: TourRun; show: boolean } {
  const rest = { run: run.pending ? { ...run, pending: null } : run, show: false };
  if (now - run.startedAt < LAUNCH_QUIET_MS || isBlocked || tip === null || run.shown >= RUN_CAP) return rest;
  if (run.lastEndedAt !== null && now - run.lastEndedAt < COOLDOWN_MS) return rest;
  if (run.pending?.id !== tip.id) return { run: { ...run, pending: { id: tip.id, since: now } }, show: false };
  if (now - run.pending.since >= REST_MS) return { run, show: true };
  return { run, show: false };
}

/** A tip went up: one more this run, its screen stamped, nothing pending. */
export function shownRun(run: TourRun, tip: TourTip, now: number): TourRun {
  return { ...run, shown: run.shown + 1, byScreen: { ...run.byScreen, [screenOf(tip)]: now }, pending: null };
}

/** A tip went away: the cooldown starts. */
export function endedRun(run: TourRun, now: number): TourRun {
  return { ...run, lastEndedAt: now };
}
