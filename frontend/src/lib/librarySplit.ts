// The Library split (pages/Library.tsx, components/library/LibrarySplitColumn.tsx): the widths, the
// room rule and labels, and the part that currently has room to show.

import { useSyncExternalStore, type ReactNode } from "react";
import { Blend, Boxes, ChartLine, HistoryIcon, UserRound, type AppIcon } from "./icons";

export type LibrarySplitPart = "set" | "tag";

let shownPart: LibrarySplitPart | null = null;
const listeners = new Set<() => void>();

export function reportShownSplitPart(part: LibrarySplitPart | null): void {
  if (part === shownPart) return;
  shownPart = part;
  listeners.forEach(listener => listener());
}

function subscribeToShownPart(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useShownSplitPart(): LibrarySplitPart | null {
  return useSyncExternalStore(subscribeToShownPart, () => shownPart, () => null);
}

/** The Library part keeps at least this much of the page column. */
export const LIBRARY_SPLIT_MIN = 540;
/** The set column's narrowest, default (the owner's ~980 px) and widest width. */
export const SET_SPLIT_MIN = 470;
export const SET_SPLIT_DEFAULT = 980;
export const SET_SPLIT_MAX = 1600;
export const SPLIT_WIDTH_KEY = "cm:library-split-width";

export type PaneDrawerId = "crates" | "analysis" | "artists" | "history" | "mix";
export const SET_PANE_DRAWERS: Record<PaneDrawerId, { title: string; icon: AppIcon; width: number | "fill" }> = {
  crates: { title: "Crates", icon: Boxes, width: 336 },
  analysis: { title: "Ανάλυση set", icon: ChartLine, width: 336 },
  artists: { title: "Καλλιτέχνες", icon: UserRound, width: "fill" },
  history: { title: "Ιστορικό", icon: HistoryIcon, width: "fill" },
  mix: { title: "Προβολή μίξης", icon: Blend, width: "fill" },
};
export type PaneDrawerSpec = { id: PaneDrawerId; keepMounted?: boolean; body: ReactNode };
export type PaneDrawerMode = "column" | "overlay";
export type PaneLayout = { mode: PaneDrawerMode | null; covered: boolean };

export function paneDrawerMode(listWidth: number, width: number | "fill"): PaneDrawerMode {
  return typeof width === "number" && listWidth >= width + SET_SPLIT_MIN ? "column" : "overlay";
}

export function setPaneDrawerId(id: PaneDrawerId): string {
  return `library-pane-${id}-drawer`;
}

export function isPaneDrawerId(value: string | null): value is PaneDrawerId {
  return value !== null && Object.prototype.hasOwnProperty.call(SET_PANE_DRAWERS, value);
}

/**
 * The most the set column may take of a page column `pageWidth` px wide, or null when the split has no room (or the
 * page is not measured yet, 0): the Library part keeps `LIBRARY_SPLIT_MIN`, the set needs `SET_SPLIT_MIN`.
 */
export function splitRoom(pageWidth: number): number | null {
  if (pageWidth <= 0 || pageWidth - LIBRARY_SPLIT_MIN < SET_SPLIT_MIN) return null;
  return Math.min(SET_SPLIT_MAX, pageWidth - LIBRARY_SPLIT_MIN);
}

/** Side widths are null when the side takes no room. A side the user asked for takes priority over the split. */
export function panelToFold({ available, left, right, keep }: {
  available: number;
  left: number | null;
  right: number | null;
  keep: "left" | "right" | null;
}): "left" | "right" | "both" | null {
  if (splitRoom(available - (left ?? 0) - (right ?? 0)) !== null) return null;
  if (left !== null && keep !== "left" && splitRoom(available - (right ?? 0)) !== null) return "left";
  if (right !== null && keep !== "right" && splitRoom(available - (left ?? 0)) !== null) return "right";
  return keep === null && splitRoom(available) !== null ? "both" : null;
}

/** The set column's width: the stored one, given way to the room there is (never under `SET_SPLIT_MIN`). */
export function splitWidth(stored: number, room: number): number {
  return Math.max(SET_SPLIT_MIN, Math.min(stored, room));
}

export const SPLIT_EMPTY_HINT = "Σύρε εδώ κομμάτια από τον πίνακα ή κάνε δεξί κλικ σε ένα κομμάτι και διάλεξε «Προσθήκη στο…» με το όνομα του ενεργού set.";

export const SPLIT_PARTS = {
  set: {
    title: "Ενεργό set δίπλα στα Αρχεία",
    label: "Ενεργό set",
    name: "του ενεργού set",
    noRoom: "Το ενεργό set δεν χωράει δίπλα στον πίνακα σε αυτό το πλάτος. Κρύψε ένα panel ή μεγάλωσε το παράθυρο.",
    columnsNote: "Αυτές οι στήλες ισχύουν όσο το ενεργό set είναι ανοιχτό δίπλα στον πίνακα.",
  },
  tag: {
    title: "Χαρακτηρισμός tracks δίπλα στα Αρχεία",
    label: "Αξιολόγηση",
    name: "της Αξιολόγησης",
    noRoom: "Η Αξιολόγηση δεν χωράει δίπλα στον πίνακα σε αυτό το πλάτος. Κρύψε ένα panel ή μεγάλωσε το παράθυρο.",
    columnsNote: "Αυτές οι στήλες ισχύουν όσο η Αξιολόγηση είναι ανοιχτή δίπλα στον πίνακα.",
  },
} as const;
