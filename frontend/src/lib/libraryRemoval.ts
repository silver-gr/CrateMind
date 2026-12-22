// «Αφαίρεση από τη συλλογή» (backend services/library_removal.py): its words and the event that tells the pages
// which tracks went. Records only: no audio file is deleted, moved or changed. Pure: no fetch, no React.
import type { LibraryRemovalLost, LibraryRemovalResult } from "./types";

/** Track records were removed: the Library, its cached list, the Set Builder and «Κατάσταση» drop or reload them. */
export const TRACKS_REMOVED = "cratemind:tracks-removed";
export type TracksRemovedDetail = { trackIds: number[]; setIds: number[] };

export function announceTracksRemoved(trackIds: number[], setIds: number[] = [], target: EventTarget = window): void {
  if (trackIds.length === 0) return;
  target.dispatchEvent(new CustomEvent<TracksRemovedDetail>(TRACKS_REMOVED, { detail: { trackIds, setIds } }));
}

/** What the page asks to remove; `name` and `path` are only for the dialog's words. */
export type RemovalSubject =
  | { scope: "missing" }
  | { scope: "folder"; root_key: string; path: string }
  | { scope: "tracks"; track_ids: number[]; name?: string };

export const REMOVE_ITEM = "Αφαίρεση από τη συλλογή…";
export const REMOVE_TITLE = "Αφαίρεση από τη συλλογή";
export const NOTHING_TO_REMOVE = "Δεν υπάρχει κομμάτι για αφαίρεση.";
export const NOTHING_REMOVED = "Δεν αφαιρέθηκε τίποτα: τα κομμάτια έχουν ήδη φύγει.";

const count = (n: number) => n.toLocaleString("el-GR");

export function tracksText(n: number): string {
  return n === 1 ? "1 κομμάτι" : `${count(n)} κομμάτια`;
}

/** The button's count: «Αφαίρεση 12 tracks». */
function ofTracks(n: number): string {
  return n === 1 ? "1 track" : `${count(n)} tracks`;
}

const FILES_STAY = "Φεύγουν μόνο οι εγγραφές τους από το CrateMind: κανένα αρχείο ήχου δεν σβήνεται, δεν μετακινείται και δεν αλλάζει.";
const FILE_STAYS = "Φεύγει μόνο η εγγραφή του από το CrateMind: το αρχείο ήχου δεν σβήνεται, δεν μετακινείται και δεν αλλάζει.";
const BACKUP_NOTE =
  "Πριν από την αφαίρεση γίνεται αντίγραφο ασφαλείας της συλλογής· αν δεν γίνει, δεν αφαιρείται τίποτα. Η αφαίρεση δεν αναιρείται από την εφαρμογή.";

function lead(subject: RemovalSubject, n: number): string {
  if (subject.scope === "missing") {
    return n === 1
      ? `Θα αφαιρεθεί 1 κομμάτι που το αρχείο του λείπει. ${FILE_STAYS}`
      : `Θα αφαιρεθούν ${tracksText(n)} που τα αρχεία τους λείπουν. ${FILES_STAY}`;
  }
  if (subject.scope === "folder") {
    return n === 1
      ? `Θα αφαιρεθεί 1 κομμάτι του φακέλου «${subject.path}», που δεν χρησιμοποιείται πια. ${FILE_STAYS}`
      : `Θα αφαιρεθούν ${tracksText(n)} του φακέλου «${subject.path}», που δεν χρησιμοποιείται πια. ${FILES_STAY}`;
  }
  if (n === 1) return `${subject.name ? `Το «${subject.name}»` : "Το κομμάτι"} θα αφαιρεθεί από τη συλλογή. ${FILE_STAYS}`;
  return `Θα αφαιρεθούν ${tracksText(n)} από τη συλλογή. ${FILES_STAY}`;
}

/** One line per kind of data that goes with the tracks, with its real count; none when a count is 0. For one track
 *  (`total` 1) the lines name its own data instead of counting tracks. */
export function lostLines(lost: Partial<LibraryRemovalLost>, total = 2): string[] {
  const n = (key: keyof LibraryRemovalLost) => lost[key] ?? 0;
  const one = total === 1;
  const have = (k: number) => (k === 1 ? "έχει" : "έχουν");
  const lines: string[] = [];
  if (n("rated")) lines.push(one ? "οι βαθμολογίες, η κατάσταση και οι σημειώσεις του" : `${count(n("rated"))} ${have(n("rated"))} βαθμολογίες, κατάσταση ή σημειώσεις`);
  if (n("tagged")) lines.push(one ? "οι ετικέτες και οι τιμές λεξιλογίων του" : `${count(n("tagged"))} ${have(n("tagged"))} ετικέτες ή τιμές λεξιλογίων`);
  if (n("with_cues")) lines.push(one ? "τα cues του" : `${count(n("with_cues"))} ${have(n("with_cues"))} cues`);
  if (n("with_downbeat")) lines.push(one ? "το downbeat που όρισες εσύ" : `${count(n("with_downbeat"))} ${have(n("with_downbeat"))} downbeat που όρισες εσύ`);
  if (n("with_grid")) lines.push(one ? "το beatgrid του" : `${count(n("with_grid"))} ${have(n("with_grid"))} beatgrid`);
  if (n("in_sets")) {
    const sets = n("sets") === 1 ? "1 set" : `${count(n("sets"))} sets`;
    const transitions = n("transitions")
      ? `, μαζί με ${n("transitions") === 1 ? "1 αποθηκευμένη μετάβαση" : `${count(n("transitions"))} αποθηκευμένες μεταβάσεις`}`
      : "";
    if (one) {
      lines.push(`${n("set_rows") === 1 ? "η θέση του" : `οι ${count(n("set_rows"))} θέσεις του`} σε ${sets}${transitions}`);
    } else {
      const rows = n("set_rows") === 1 ? "η θέση του σβήνεται" : `οι ${count(n("set_rows"))} θέσεις τους σβήνονται`;
      lines.push(`${count(n("in_sets"))} είναι μέσα σε sets (${sets}): ${rows}${transitions}`);
    }
  }
  if (n("plays")) {
    lines.push(n("plays") === 1
      ? "1 αναπαραγωγή σβήνεται από το ιστορικό"
      : `${count(n("plays"))} αναπαραγωγές σβήνονται από το ιστορικό`);
  }
  if (n("pair_notes")) {
    lines.push(n("pair_notes") === 1 ? "1 σημείωση μετάβασης σβήνεται" : `${count(n("pair_notes"))} σημειώσεις μετάβασης σβήνονται`);
  }
  if (n("name_answers")) {
    lines.push(n("name_answers") === 1 ? "1 απάντησή σου για ονόματα σβήνεται" : `${count(n("name_answers"))} απαντήσεις σου για ονόματα σβήνονται`);
  }
  if (n("drop_answers")) {
    lines.push(n("drop_answers") === 1 ? "1 απάντησή σου για drops σβήνεται" : `${count(n("drop_answers"))} απαντήσεις σου για drops σβήνονται`);
  }
  if (n("source_links")) {
    lines.push(n("source_links") === 1 ? "1 σύνδεση με SoundCloud σβήνεται" : `${count(n("source_links"))} συνδέσεις με SoundCloud σβήνονται`);
  }
  return lines;
}

/** A file that stays inside a music folder that is switched on comes back with the next scan, as a new track. */
export function returningWarning(returning: number, total: number): string | null {
  if (returning === 0) return null;
  const where = "ακόμη μέσα σε ενεργό φάκελο μουσικής";
  const one = "Μένει στον δίσκο, και η επόμενη σάρωση θα το ξαναπεράσει στη λίστα ως νέο κομμάτι, χωρίς τις βαθμολογίες του. Για να μη γυρίσει, βγάλε πρώτα το αρχείο από τον φάκελο.";
  const many = "Μένουν στον δίσκο, και η επόμενη σάρωση θα τα ξαναπεράσει στη λίστα ως νέα κομμάτια, χωρίς τις βαθμολογίες τους. Για να μη γυρίσουν, βγάλε πρώτα τα αρχεία από τον φάκελο.";
  if (total === 1) return `Το αρχείο του βρίσκεται ${where}. ${one}`;
  if (returning === total) return `Τα αρχεία τους βρίσκονται ${where}. ${many}`;
  if (returning === 1) return `1 από αυτά έχει το αρχείο του ${where}. ${one}`;
  return `${count(returning)} από αυτά έχουν το αρχείο τους ${where}. ${many}`;
}

export interface RemovalConfirm {
  title: string;
  text: string;
  /** What goes with the tracks. */
  lines: string[];
  linesTitle: string;
  warning: string | null;
  note: string;
  button: string;
}

/** The dialog before a removal; `dry` is its dry run. */
export function removalConfirm(subject: RemovalSubject, dry: Pick<LibraryRemovalResult, "count" | "returning" | "lost">): RemovalConfirm {
  const lines = lostLines(dry.lost, dry.count);
  return {
    title: REMOVE_TITLE,
    text: lead(subject, dry.count),
    lines,
    linesTitle: lines.length === 0
      ? (dry.count === 1
        ? "Δεν έχει βαθμολογίες, cues, θέσεις σε sets ή ιστορικό."
        : "Κανένα δεν έχει βαθμολογίες, cues, θέσεις σε sets ή ιστορικό.")
      : dry.count === 1 ? "Τι φεύγει μαζί του:" : "Τι φεύγει μαζί τους:",
    warning: returningWarning(dry.returning, dry.count),
    note: BACKUP_NOTE,
    button: `Αφαίρεση ${ofTracks(dry.count)}`,
  };
}

export function removedTitle(n: number): string {
  return n === 1 ? "Αφαιρέθηκε 1 κομμάτι από τη συλλογή" : `Αφαιρέθηκαν ${tracksText(n)} από τη συλλογή`;
}

export function backupLine(path: string): string {
  return `Αντίγραφο ασφαλείας πριν από την αφαίρεση: ${path}`;
}

/** The toast's line before the backup's short path (the path itself never breaks: see useLibraryRemoval). */
export const BACKUP_LEAD = "Αντίγραφο ασφαλείας:";

/** The backup's place cut to its last two parts, so the toast's line fits on one row (the owner, 2026-12-10):
 *  «…/backups/cratemind-20261210T011551392415Z». The full path is the folder «Εμφάνιση στον φάκελο» opens. */
export function shortBackupPath(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : path;
}

/** The bundle's directory name, which `reveal_path {backup}` takes (never a path from the page). */
export const backupBundleName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? "";
