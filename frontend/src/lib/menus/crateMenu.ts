import { Activity, Download, Pin, Play, Search, Trash2, Wrench } from "../icons";
import { REKORDBOX_ITEM } from "../rekordboxExport";
import type { SavedSearch } from "../types";
import { SEPARATOR, tidy, type MenuEntry } from "./entries";

/** A crate (saved search). `edit` and `analyze` exist only in the Library «Crates» tab, where their dialogs live. */
export interface CrateMenuContext {
  mainCrateId: number | null;
  open(crate: SavedSearch): void;
  pin(crate: SavedSearch): void;
  toggleMain(crate: SavedSearch): void;
  edit?(crate: SavedSearch): void;
  analyze?(crate: SavedSearch): void;
  /** «Εξαγωγή για Rekordbox (XML)»: the crate's tracks as one playlist. */
  exportRekordbox?(crate: SavedSearch): void;
  /** «Αυτόματη μίξη…»: the crate's tracks as a mix, with no set made. */
  automix?(crate: SavedSearch): void;
  /** A menu entry cannot be held: the callers hand over to the card's held trash button (`focusCrateDelete`). */
  remove(crate: SavedSearch): void;
}

export function crateMenuEntries(crate: SavedSearch, ctx: CrateMenuContext): MenuEntry[] {
  const { edit, analyze, automix, exportRekordbox } = ctx;
  return tidy([
    { type: "item", icon: Search, label: "Άνοιγμα", onSelect: () => ctx.open(crate) },
    automix && { type: "item", icon: Play, label: "Αυτόματη μίξη…", onSelect: () => automix(crate) },
    { type: "item", icon: Pin, label: crate.pinned ? "Ξεκαρφίτσωμα" : "Καρφίτσωμα", onSelect: () => ctx.pin(crate) },
    { type: "check", label: "Κύριο crate", checked: ctx.mainCrateId === crate.id, onSelect: () => ctx.toggleMain(crate) },
    SEPARATOR,
    edit && { type: "item", icon: Wrench, label: "Επεξεργασία…", onSelect: () => edit(crate) },
    analyze && { type: "item", icon: Activity, label: "Ανάλυση BPM…", onSelect: () => analyze(crate) },
    exportRekordbox && { type: "item", icon: Download, label: REKORDBOX_ITEM, onSelect: () => exportRekordbox(crate) },
    SEPARATOR,
    { type: "item", icon: Trash2, label: "Διαγραφή crate…", danger: true, onSelect: () => ctx.remove(crate) },
  ]);
}

/** How long the menu takes to close and give the focus back, before the trash button can take it. */
const MENU_CLOSE_MS = 300;

/** The label both crate cards give their held trash button. */
export const crateDeleteLabel = (name: string) => `Διαγραφή: ${name}`;

/**
 * «Διαγραφή crate…» deletes nothing: it moves the focus to the crate card's trash button, which acts only when held
 * for a second (v1.0 audit, should 22: the menu deleted on one click while the card asked for a hold).
 */
export function focusCrateDelete(crate: SavedSearch): void {
  window.setTimeout(() => {
    const label = crateDeleteLabel(crate.name);
    const button = [...document.querySelectorAll<HTMLElement>("button[aria-label]")].find(b => b.getAttribute("aria-label") === label);
    button?.scrollIntoView({ block: "nearest" });
    button?.focus({ focusVisible: true } as FocusOptions);
  }, MENU_CLOSE_MS);
}
