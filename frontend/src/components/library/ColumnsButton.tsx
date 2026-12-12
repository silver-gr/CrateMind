import { ChevronDown, RotateCcw } from "../../lib/icons";
import { LIBRARY_COLUMNS, columnLabel, type ColumnSet } from "../../lib/tablePreferences";
import { SPLIT_PARTS } from "../../lib/librarySplit";
import { tablePreferenceStore, useTablePreferences } from "../../lib/useTablePreferences";
import { cn } from "../../lib/cn";
import { usePref } from "../../lib/prefs";
import { columnOffered } from "../../lib/soundcloudSeen";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

/**
 * The Library table's two column controls at the end of the caption row: an icon that puts the column widths back, and a small
 * arrow that opens the column list. The table places the pair and shows it while the caption row is hovered, one of the two has
 * the focus or the list is open. They replaced the «Στήλες» and «Επαναφορά μεγεθών» buttons of the old «Εργαλεία συλλογής» section.
 */
export function ColumnsButton({ className, set = "main" }: { className?: string; set?: ColumnSet }) {
  const preferences = useTablePreferences(set);
  const [hasSoundCloud] = usePref("hasSoundCloud");
  const [splitPart] = usePref("librarySplitPart");
  return (
    <div data-columns-button data-head-tool className={cn("flex items-center gap-0.5 rounded-md", className)}>
      <button type="button" aria-label="Επαναφορά μεγεθών στηλών" title="Επαναφορά πλάτους στηλών · οι επιλογές εμφάνισης διατηρούνται"
        onClick={() => tablePreferenceStore.resetWidths()} className="flex size-6 cursor-pointer items-center justify-center rounded-md text-cm-muted transition hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan">
        <RotateCcw aria-hidden="true" className="size-3.5" />
      </button>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" aria-label="Στήλες συλλογής" title="Στήλες"
            className="flex size-6 cursor-pointer items-center justify-center rounded-md text-cm-muted transition hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan aria-expanded:bg-cm-cyan/15 aria-expanded:text-cm-cyan">
            <ChevronDown aria-hidden="true" className="size-4" />
          </button>
        </PopoverTrigger>
        {/* Every column at once, in compact rows, as tall as the window allows (the owner, 2026-12-12: the list scrolled);
            it scrolls only in a window too short for it, and lies over the decks like every popover. */}
        <PopoverContent align="end" collisionPadding={8} className="flex max-h-(--radix-popover-content-available-height) w-64 flex-col p-3" aria-label="Εμφάνιση στηλών συλλογής">
          <p className="mb-2 shrink-0 text-sm font-medium">Στήλες συλλογής</p>
          {set === "split" && <p className="-mt-1 mb-2 shrink-0 text-2xs text-cm-muted">{SPLIT_PARTS[splitPart].columnsNote}</p>}
          <div className="min-h-0 overflow-y-auto">
            {LIBRARY_COLUMNS.filter(column => columnOffered(column.id, hasSoundCloud)).map(column => (
              <label key={column.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-xs hover:bg-cm-line/5 dark:hover:bg-white/5">
                <input type="checkbox" className="size-3.5 accent-cm-cyan" checked={preferences.visibility[column.id]}
                  disabled={column.id === "track"}
                  onChange={event => tablePreferenceStore.setVisible(column.id, event.target.checked, set)} />
                {columnLabel(column)}
              </label>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
