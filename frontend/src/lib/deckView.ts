import { useSyncExternalStore } from "react";
import type { DeckId } from "./player";

export const WAVE_MIN_HEIGHT = 48;
/** The tallest lane, and since 2026-12-01 also the default (the owner's choice: resizing is mostly to make it smaller): 2 x 130 + 60 = 320. */
export const WAVE_MAX_HEIGHT = 130;
export const WAVE_DEFAULT_HEIGHT = 130;
export const WHOLE_CHIPS_HEIGHT = 20;
export const WHOLE_WAVE_HEIGHT = 64;
export const WHOLE_BLOCK_HEIGHT = 2 * (WHOLE_CHIPS_HEIGHT + WHOLE_WAVE_HEIGHT);
export const TRACKS_LANE_DEFAULT = 96;
/** The smallest scrolling lane in the "display" shape, whose 60 px box also holds the centre's buttons. */
export const TRACKS_LANE_MIN = 60;
export const TRACKS_LANE_KEY = "cm:deck-tracks-lane-height";
export const TRACKS_METER_MIN_ROW = 1396;
/** The facts row under the waveforms: each deck's numbers (30 px) over its overview (26 px), 2 px above and below. */
export const DECK_BAR_HEIGHT = 60;
/** The same row in a window too short for the overviews: the numbers alone. */
export const DECK_BAR_COMPACT_HEIGHT = 34;
/** The top bar over the window's first 40 px, in every host. */
export const TOP_BAR_HEIGHT = 40;
/** «Γραμμή φράσεων»: the row of phrase blocks under each deck's seek overview (lib/phraseBlocks.ts), in modes full and headers. */
export const PHRASE_BLOCKS_HEIGHT = 22;
/** The routed page always keeps at least this much height. */
export const MAIN_MIN_HEIGHT = 240;

export type DeckViewLayout = "lanes" | "tracks";
export const deckViewLayoutOf = (value: unknown): DeckViewLayout => value === "tracks" ? "tracks" : "lanes";
/**
 * The panel's shape, derived and never stored: "lanes" («Κυλιόμενες»), "tracks" («Ολόκληρα tracks» with the dock folded)
 * and "display" («Ολόκληρα tracks» with the dock open: each deck's facts move into its display beside the pads, so the
 * panel has no facts row and the centre's buttons stand in the lanes box).
 */
export type DeckPanelShape = DeckViewLayout | "display";

/** "full" adds the scrolling lanes to "headers". "compact" keeps only the facts row's numbers. */
export type DeckViewMode = "full" | "headers" | "compact" | "hidden";

/**
 * Both lanes stacked edge to edge plus the facts row; headers-only keeps just the row. `blocks`: the phrase block row under it (not in compact).
 * "display": the whole tracks plus the lanes box (its 60 px height with the centre alone in headers); no compact form.
 */
export function deckViewHeight(mode: DeckViewMode, waveHeight: number, blocks = false, layout: DeckPanelShape = "lanes"): number {
  if (mode === "hidden") return 0;
  if (layout === "display") return mode === "compact" ? 0 : WHOLE_BLOCK_HEIGHT + (mode === "full" ? waveHeight : DECK_BAR_HEIGHT);
  if (mode === "compact") return DECK_BAR_COMPACT_HEIGHT;
  if (layout === "tracks") return WHOLE_BLOCK_HEIGHT + DECK_BAR_HEIGHT + (mode === "full" ? waveHeight : 0);
  return DECK_BAR_HEIGHT + (mode === "full" ? 2 * waveHeight : 0) + (blocks ? PHRASE_BLOCKS_HEIGHT : 0);
}

/** Full panel if it fits between the top bar and the dock, else the facts row only, else its numbers only, else hidden. */
export function deckViewMode(windowHeight: number, dockHeight: number, waveHeight: number, chrome = TOP_BAR_HEIGHT, blocks = false, layout: DeckPanelShape = "lanes"): DeckViewMode {
  const room = windowHeight - dockHeight - chrome - MAIN_MIN_HEIGHT;
  const modes = layout === "display" ? (["full", "headers"] as const) : (["full", "headers", "compact"] as const);
  return modes.find(mode => room >= deckViewHeight(mode, waveHeight, blocks, layout)) ?? "hidden";
}

/**
 * The lane height to show: the wanted one, or less when the window is too short for it (down to the smallest lane), so a tall
 * default never folds the lanes away in a window that still has room for smaller ones. Below that it stays the wanted height,
 * and `deckViewMode` then folds the panel as before. "display" has no facts row: only the whole tracks are subtracted, and
 * the lane goes no lower than `TRACKS_LANE_MIN` (a full panel there is never shorter than its headers).
 */
export function fittedWaveHeight(windowHeight: number, dockHeight: number, wanted: number, chrome = TOP_BAR_HEIGHT, blocks = false, layout: DeckPanelShape = "lanes"): number {
  const rows = layout === "lanes" ? 2 : 1;
  const fixed = layout === "display" ? WHOLE_BLOCK_HEIGHT : deckViewHeight("headers", 0, blocks, layout);
  const floor = layout === "display" ? TRACKS_LANE_MIN : WAVE_MIN_HEIGHT;
  const room = Math.floor((windowHeight - dockHeight - chrome - MAIN_MIN_HEIGHT - fixed) / rows);
  return room >= wanted || room < floor ? wanted : room;
}

/** What feeds `--cm-player-height` and the Toaster offset: the dock plus the panel. */
export const combinedPlayerHeight = (dockHeight: number, panelHeight: number) => dockHeight + panelHeight;

// The panel's DOM slots: each MiniPlayer portals its lane and facts, plus its overview in the whole-track layout.
// The lane height is not in the store, so dragging the panel's handle never re-renders a MiniPlayer.
interface ViewState {
  waveA: HTMLElement | null; waveB: HTMLElement | null;
  factsA: HTMLElement | null; factsB: HTMLElement | null;
  overviewA: HTMLElement | null; overviewB: HTMLElement | null;
  mode: DeckViewMode;
  meter: boolean;
}
interface DeckSlots { wave: HTMLElement | null; facts: HTMLElement | null; overview: HTMLElement | null; mode: DeckViewMode }
let state: ViewState = { waveA: null, waveB: null, factsA: null, factsB: null, overviewA: null, overviewB: null, mode: "hidden", meter: false };
const EMPTY: DeckSlots = { wave: null, facts: null, overview: null, mode: "hidden" };
let snaps: Record<DeckId, DeckSlots> = { A: EMPTY, B: EMPTY };
const listeners = new Set<() => void>();

function snapFor(deck: DeckId, prev: DeckSlots): DeckSlots {
  const wave = deck === "A" ? state.waveA : state.waveB;
  const facts = deck === "A" ? state.factsA : state.factsB;
  const overview = deck === "A" ? state.overviewA : state.overviewB;
  return prev.wave === wave && prev.facts === facts && prev.overview === overview && prev.mode === state.mode
    ? prev : { wave, facts, overview, mode: state.mode };
}

export function setDeckView(patch: Partial<ViewState>) {
  const next = { ...state, ...patch };
  if ((Object.keys(next) as (keyof ViewState)[]).every(k => next[k] === state[k])) return;
  state = next;
  snaps = { A: snapFor("A", snaps.A), B: snapFor("B", snaps.B) };
  listeners.forEach(fn => fn());
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** For tests: the snapshot a deck's MiniPlayer sees. */
export const getDeckSlots = (deck: DeckId) => snaps[deck];

/** A deck's own slots. The object only changes when one of that deck's slots or the mode changes. */
export function useDeckView(deck: DeckId): DeckSlots {
  return useSyncExternalStore(subscribe, () => snaps[deck]);
}

/** Whether the panel shows the phrase meter, either between the lanes or in a strip. */
const meterShown = () => state.meter;
export function useDeckViewMeter(): boolean {
  return useSyncExternalStore(subscribe, meterShown, meterShown);
}
