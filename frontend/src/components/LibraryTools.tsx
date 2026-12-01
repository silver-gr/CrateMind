import { Plus, Radio, Save, Scan } from "../lib/icons";
import { scanForNewMusic, useRunningJob } from "../lib/jobRun";
import type { DJSet } from "../lib/types";
import { Button } from "./ui/button";
import { NumberCount } from "./ui/NumberCount";
import { Tip } from "./ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

/** The section's buttons at the size of «Μαζική επεξεργασία»'s (28 px, 12 px text), so the toolbar's sections share one row height. */
const TOOL = "h-7 px-2 text-xs";

/** The library tools, always shown on the toolbar's second row, right after the «Μαζική επεξεργασία» heading (their own folding section until 2026-12-01): the scan for new music, the active set, crates, SoundCloud review. The column list is the arrow at the end of the table's caption row. */
export function LibraryTools({
  sets,
  activeSetId,
  onActiveSetChange,
  onCreateSet,
  canSaveCrate,
  onSaveCrate,
  pendingSoundCloud,
  onReviewSoundCloud,
}: {
  sets: readonly DJSet[];
  activeSetId: number | null;
  onActiveSetChange: (id: number | null) => void;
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
      <Select
        value={activeSetId === null ? "none" : String(activeSetId)}
        onValueChange={(value) => onActiveSetChange(value === "none" ? null : Number(value))}
      >
        <SelectTrigger id="library-active-set" className="h-7 min-w-0 max-w-full cursor-pointer rounded-lg px-2 py-1 text-xs text-cm-text">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">— κανένα —</SelectItem>
          {sets.map((set) => <SelectItem key={set.id} value={String(set.id)}>{set.title}</SelectItem>)}
        </SelectContent>
      </Select>
      <Button type="button" variant="outline" size="sm" className={TOOL} onClick={onCreateSet}>
        <Plus aria-hidden="true" /> Νέο set
      </Button>
      <Button type="button" variant="outline" size="sm" className={TOOL} onClick={onSaveCrate} disabled={!canSaveCrate}>
        <Save aria-hidden="true" /> Αποθήκευση ως crate
      </Button>
      {onReviewSoundCloud && (
        <Button type="button" variant="outline" size="sm" className={TOOL} onClick={onReviewSoundCloud}>
          <Radio aria-hidden="true" /> Έλεγχος SoundCloud
          <span className="rounded bg-cm-amber/15 px-1 font-mono text-[10px] tabular-nums">
            <NumberCount value={pendingSoundCloud} />
          </span>
        </Button>
      )}
    </div>
  );
}
