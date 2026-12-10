import { useState } from "react";
import { Radio, Save, Scan, TextSize } from "../lib/icons";
import { usePref } from "../lib/prefs";
import { FONT_SIZE_LABEL, FONT_SIZE_OPTIONS, ROW_SIZE_LABEL, ROW_SIZE_OPTIONS, TABLE_SIZE_HELP, fontSizeOf, rowSizeOf } from "../lib/tableLook";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { scanForNewMusic, useRunningJob } from "../lib/jobRun";
import type { DJSet } from "../lib/types";
import { Button } from "./ui/button";
import { NumberCount } from "./ui/NumberCount";
import { Tip } from "./ui/tooltip";
import SetSelect from "./SetSelect";

/** The set list's state, for the select's placeholder: read, still loading, or a read that failed. */
export type SetsState = "loading" | "ready" | "failed";

/** What the set select says with no set to show, by the state of the list. */
export function setsPlaceholder(state: SetsState): string {
  return state === "loading" ? "Φόρτωση…" : state === "failed" ? "Τα sets δεν φορτώθηκαν" : "Χωρίς sets";
}

/** The section's buttons at the size of «Μαζική επεξεργασία»'s (28 px, 12 px text), so the toolbar's sections share one row height. */
const TOOL = "h-7 px-2 text-xs";

/** The library tools, always shown on the toolbar's second row, right after the «Μαζική επεξεργασία» heading (their own folding section until 2026-12-01): the scan for new music, the active set (its list starts with «Νέο set»), crates, SoundCloud review. The column list is the arrow at the end of the table's caption row. */
export function LibraryTools({
  sets,
  setsState,
  activeSetId,
  onActiveSetChange,
  onCreateSet,
  canSaveCrate,
  onSaveCrate,
  pendingSoundCloud,
  onReviewSoundCloud,
}: {
  sets: readonly DJSet[];
  setsState: SetsState;
  activeSetId: number | null;
  onActiveSetChange: (id: number) => void;
  onCreateSet: () => void;
  canSaveCrate: boolean;
  onSaveCrate: () => void;
  pendingSoundCloud: number;
  onReviewSoundCloud?: () => void;
}) {
  const job = useRunningJob();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* The «Μόνο αλλαγές» scan of Settings, where the music is looked at: its progress and «Διακοπή» are in the top bar's chip. */}
      {/* The explanation is the app's own bubble; a disabled button gets no pointer events for one, so its reason stays a native title. */}
      <Tip side="bottom" off={job !== null} text="Βρίσκει νέα, αλλαγμένα και μετακινημένα αρχεία στους φακέλους μουσικής. Τα αρχεία ήχου δεν αλλάζουν">
        <Button type="button" variant="outline" size="sm" className={`${TOOL} disabled:pointer-events-auto disabled:cursor-not-allowed`}
          disabled={job !== null}
          title={job !== null ? "Τρέχει ήδη μια εργασία· περίμενε να τελειώσει" : undefined}
          onClick={() => void scanForNewMusic()}>
          <Scan aria-hidden="true" /> Σάρωση για νέα μουσική
        </Button>
      </Tip>
      <label htmlFor="library-active-set" className="text-xs text-cm-faint">Ενεργό set</label>
      {/* «Νέο set» is the list's first entry: no separate button. */}
      <SetSelect id="library-active-set" sets={sets} value={activeSetId} onChange={onActiveSetChange} onNew={onCreateSet}
        placeholder={setsPlaceholder(setsState)}
        triggerClassName="h-7 min-w-0 max-w-full cursor-pointer rounded-lg px-2 py-1 text-xs text-cm-text" />
      <Button type="button" variant="outline" size="sm" className={TOOL} onClick={onSaveCrate} disabled={!canSaveCrate}>
        <Save aria-hidden="true" /> Αποθήκευση ως crate
      </Button>
      <TableSizeButton />
      {onReviewSoundCloud && (
        <Button type="button" variant="outline" size="sm" className={TOOL} onClick={onReviewSoundCloud}>
          <Radio aria-hidden="true" /> Έλεγχος SoundCloud
          <span className="rounded bg-cm-amber/15 px-1 font-mono text-2xs tabular-nums">
            <NumberCount value={pendingSoundCloud} />
          </span>
        </Button>
      )}
    </div>
  );
}

/** The «Μέγεθος γραμμάτων και ύψος γραμμών» button: the table's text size and row height, the same two choices as Settings › «Εμφάνιση» › «Πίνακας των Αρχείων».
 *  While it is open its trigger is `aria-expanded`, which keeps the tools bar shown. */
export function TableSizeButton() {
  const [open, setOpen] = useState(false);
  const [font, setFont] = usePref("libraryFontSize");
  const [row, setRow] = usePref("libraryRowSize");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip side="bottom" off={open} text="Μέγεθος γραμμάτων και ύψος γραμμών του πίνακα">
        <PopoverTrigger asChild>
          {/* An icon alone: the bar is long, and the buttons beside it move left as it opens. */}
          <Button type="button" variant="outline" size="sm" aria-label="Μέγεθος γραμμάτων και ύψος γραμμών"
            className="h-7 w-7 px-0 aria-expanded:border-cm-cyan/40 aria-expanded:bg-cm-cyan/18 aria-expanded:text-cm-cyan">
            <TextSize aria-hidden="true" />
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="top" align="end" collisionPadding={8} className="w-auto max-w-[calc(100vw-1rem)] space-y-3" data-table-size>
        <div className="space-y-1.5">
          <div className="micro-caption text-cm-faint">{FONT_SIZE_LABEL}</div>
          <ChoiceSwitch size="xs" ariaLabel={FONT_SIZE_LABEL} value={fontSizeOf(font)} onChange={setFont} options={FONT_SIZE_OPTIONS} />
        </div>
        <div className="space-y-1.5">
          <div className="micro-caption text-cm-faint">{ROW_SIZE_LABEL}</div>
          <ChoiceSwitch size="xs" ariaLabel={ROW_SIZE_LABEL} value={rowSizeOf(row)} onChange={setRow} options={ROW_SIZE_OPTIONS} />
        </div>
        <p className="max-w-72 text-2xs text-cm-muted">{TABLE_SIZE_HELP}</p>
      </PopoverContent>
    </Popover>
  );
}
