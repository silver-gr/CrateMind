import { Activity, HistoryIcon, ListMusic, ClipboardCheck } from "./icons";
import { SPLIT_PARTS } from "./librarySplit";

export const LIBRARY_PARTS = [
  { id: "status", word: "Κατάσταση", name: "Κατάσταση συλλογής", icon: Activity, kind: "drawer" },
  { id: "continue", word: "Συνέχεια", name: "Συνέχεια: πρόσφατα φορτωμένα και παιγμένα", icon: HistoryIcon, kind: "drawer" },
  { id: "tag", word: SPLIT_PARTS.tag.label, name: SPLIT_PARTS.tag.title, icon: ClipboardCheck, kind: "split" },
  { id: "set", word: "Sets", name: SPLIT_PARTS.set.title, icon: ListMusic, kind: "split" },
] as const;

type LibraryPart = (typeof LIBRARY_PARTS)[number];
export type LibraryDrawerPart = Extract<LibraryPart, { kind: "drawer" }>["id"];
export type LibraryPartToggle = LibraryPart["id"];

export function isLibraryDrawerPart(value: string | null): value is LibraryDrawerPart {
  return LIBRARY_PARTS.some(part => part.id === value && part.kind === "drawer");
}

export function libraryPartDrawerId(part: LibraryDrawerPart): string {
  return `library-${part}-drawer`;
}
