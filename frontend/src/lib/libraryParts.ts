import { Activity, HistoryIcon, SplitView, StarHalf } from "./icons";
import { SPLIT_TITLE } from "./librarySplit";

export const LIBRARY_PARTS = [
  { id: "status", word: "Κατάσταση", name: "Κατάσταση συλλογής", icon: Activity, kind: "drawer" },
  { id: "continue", word: "Συνέχεια", name: "Συνέχεια: πρόσφατα φορτωμένα και παιγμένα", icon: HistoryIcon, kind: "drawer" },
  { id: "tag", word: "Αξιολόγηση", name: "Χαρακτηρισμός tracks δίπλα στα Αρχεία", icon: StarHalf, kind: "split" },
  { id: "set", word: "Sets", name: SPLIT_TITLE, icon: SplitView, kind: "split" },
] as const;

type LibraryPart = (typeof LIBRARY_PARTS)[number];
export type LibraryDrawerPart = Extract<LibraryPart, { kind: "drawer" }>["id"];
export type LibraryPartToggle = Exclude<LibraryPart["id"], "tag">;

export function isLibraryDrawerPart(value: string | null): value is LibraryDrawerPart {
  return LIBRARY_PARTS.some(part => part.id === value && part.kind === "drawer");
}

export function libraryPartDrawerId(part: LibraryDrawerPart): string {
  return `library-${part}-drawer`;
}
