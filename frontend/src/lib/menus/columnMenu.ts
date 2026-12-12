import { columnOffered } from "../soundcloudSeen";
import { ArrowUpDown, Columns3, Ear, RotateCcw, X } from "../icons";
import { LIBRARY_COLUMNS, columnLabel, type LibraryColumnId } from "../tablePreferences";
import type { SortKey } from "../trackSort";
import { SEPARATOR, tidy, type MenuEntry } from "./entries";

type Sort = { key: SortKey; dir: "asc" | "desc" } | null;
/** One choice of «Ταξινόμηση κατά ήχο». */
type SoundEntry = { checked: boolean; disabled: boolean; reason?: string; onSelect(): void };

/** A Library column header: the header click's sort, the «Στήλες» choices and the width resets, in one place. */
export interface ColumnMenuContext {
  sort: Sort;
  /** Absent while a `sort:` token orders the rows (the headers step aside then). */
  setSort?(next: Sort): void;
  visibility: Record<LibraryColumnId, boolean>;
  /** SoundCloud data was seen: only then are its two columns offered, as in the table and the «Στήλες συλλογής» list. */
  hasSoundCloud?: boolean;
  setVisible(id: LibraryColumnId, visible: boolean): void;
  resetWidth(id: LibraryColumnId): void;
  resetWidths(): void;
  /** «Ταξινόμηση κατά ήχο» on the «Track» column's menu; absent, every menu is as without it. */
  sound?: { playing: SoundEntry; selected: SoundEntry; clear?: () => void };
}

export function columnMenuEntries(id: LibraryColumnId, ctx: ColumnMenuContext): MenuEntry[] {
  const column = LIBRARY_COLUMNS.find(c => c.id === id);
  if (!column) return [];
  const sortKey: SortKey | undefined = "sortKey" in column ? column.sortKey : undefined;
  const { setSort } = ctx;
  const dir = sortKey && ctx.sort?.key === sortKey ? ctx.sort.dir : null;
  return tidy([
    setSort && sortKey && {
      type: "sub", icon: ArrowUpDown, label: "Ταξινόμηση",
      entries: [
        { type: "radio", label: "Αύξουσα", checked: dir === "asc", onSelect: () => setSort({ key: sortKey, dir: "asc" }) },
        { type: "radio", label: "Φθίνουσα", checked: dir === "desc", onSelect: () => setSort({ key: sortKey, dir: "desc" }) },
        // «Χωρίς ταξινόμηση» is shown for every column but this one's sort; choosing it then leaves another column's sort alone.
        { type: "radio", label: "Χωρίς ταξινόμηση", checked: dir === null, onSelect: () => { if (dir !== null) setSort(null); } },
      ],
    },
    id === "track" && ctx.sound && {
      type: "sub", icon: Ear, label: "Ταξινόμηση κατά ήχο",
      entries: tidy([
        { type: "check", label: "Παρόμοιος ήχος με το deck που παίζει", ...ctx.sound.playing },
        { type: "check", label: "Παρόμοιος ήχος με το επιλεγμένο track", ...ctx.sound.selected },
        ctx.sound.clear && SEPARATOR,
        ctx.sound.clear && { type: "item", label: "Κανονική σειρά", onSelect: ctx.sound.clear },
      ]),
    },
    id !== "track" && { type: "item", icon: X, label: "Απόκρυψη στήλης", onSelect: () => ctx.setVisible(id, false) },
    {
      // Every column at once, in compact rows (the owner, 2026-12-12: the list scrolled).
      type: "sub", icon: Columns3, label: "Στήλες", fit: true,
      entries: LIBRARY_COLUMNS.filter(c => columnOffered(c.id, !!ctx.hasSoundCloud)).map((c): MenuEntry => ({
        type: "check", label: columnLabel(c), checked: ctx.visibility[c.id], disabled: c.id === "track",
        onSelect: () => ctx.setVisible(c.id, !ctx.visibility[c.id]),
      })),
    },
    SEPARATOR,
    { type: "item", icon: RotateCcw, label: "Επαναφορά πλάτους στήλης", onSelect: () => ctx.resetWidth(id) },
    { type: "item", label: "Επαναφορά μεγεθών", onSelect: ctx.resetWidths },
  ]);
}
