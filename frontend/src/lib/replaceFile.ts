// «Αντικατάσταση αρχείου»: the words and the pure choices of the flow that moves a track's work to another file of
// the same track (backend/app/services/replace_file.py). The dialog is components/ReplaceFileDialog.tsx.
import type { DuplicateGroup, ReplaceMove, ReplacePreview, Track } from "./types";

export const REPLACE_ITEM = "Αντικατάσταση αρχείου…";
export const REPLACE_TITLE = "Αντικατάσταση αρχείου";
export const REPLACE_LEAD =
  "Η δουλειά σου στο παλιό κομμάτι περνά στο νέο αρχείο και η παλιά εγγραφή φεύγει από τη συλλογή. Κανένα αρχείο δεν αλλάζει.";
export const REPLACE_HERE = "Αντικατάσταση με αυτό…";
export const REPLACE_HERE_TITLE = "Τα δεδομένα του άλλου αντιγράφου περνούν σε αυτό το αρχείο";
export const REPLACE_DONE = "Τα δεδομένα πέρασαν στο νέο αρχείο";
export const REPLACE_MEASURING = "Σύγκριση του ήχου των δύο αρχείων…";
export const NOTHING_MOVES = "Το παλιό κομμάτι δεν έχει δικά σου δεδομένα: θα φύγει μόνο η εγγραφή του.";
export const OLD_FILE_STAYS =
  "Το παλιό αρχείο μένει στον δίσκο. Αν μείνει σε φάκελο μουσικής, η επόμενη σάρωση θα το περάσει ξανά ως νέο κομμάτι: μετακίνησέ το έξω από εκεί ή σβήσε το.";
export const BACKUP_FIRST = "Πριν από την αλλαγή παίρνεται αντίγραφο ασφαλείας της συλλογής.";

const MOVE_LABEL: Record<ReplaceMove, string> = {
  profile: "Προφίλ και βαθμολογία",
  tags: "Ετικέτες",
  cues: "Cues",
  downbeat: "Downbeat με το χέρι",
  drops: "Απαντήσεις για drops",
  sets: "Θέσεις σε sets",
  lists: "Θέσεις σε crates",
  transitions: "Αποθηκευμένες μεταβάσεις",
  pair_notes: "Σημειώσεις ζεύγους",
  plays: "Αναπαραγωγές",
};
/** One record per track: the row says that it is there, not how many. */
const SINGLE: ReadonlySet<ReplaceMove> = new Set(["profile", "downbeat"]);
const YES = "ναι";

/** What moves, as the rows of a two-column table (what, how many), in the order the user thinks of a track. */
export function moveRows(preview: Pick<ReplacePreview, "moves" | "bpm_by_hand" | "key_by_hand" | "kept_own">): [string, string][] {
  const kept = new Set<string>(preview.kept_own);
  const rows: [string, string][] = [];
  for (const key of Object.keys(MOVE_LABEL) as ReplaceMove[]) {
    const count = preview.moves[key] ?? 0;
    if (count > 0 && !kept.has(key)) rows.push([MOVE_LABEL[key], SINGLE.has(key) ? YES : count.toLocaleString("el-GR")]);
  }
  if (preview.bpm_by_hand) rows.push(["BPM με το χέρι", YES]);
  if (preview.key_by_hand) rows.push(["Key με το χέρι", YES]);
  return rows;
}

/** Seconds as «1:32.4»: a place in a track, to a tenth. */
export function placeText(seconds: number): string {
  const tenths = Math.round(Math.abs(seconds) * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor((tenths % 600) / 10)).padStart(2, "0")}.${tenths % 10}`;
}

const TIMED = "τα cues και τα άλλα χρονικά σημεία";

/** Where the old audio sits in the new file and what that does to the timed work; "" when none is carried. */
export function offsetText(preview: Pick<ReplacePreview, "offset_s" | "timed">): string {
  if (preview.timed === 0) return "";
  const offset = preview.offset_s;
  if (offset === null) return `Δεν μετρήθηκε πού πέφτει ο ήχος του παλιού αρχείου μέσα στο νέο: ${TIMED} μένουν στους ίδιους χρόνους. Έλεγξέ τα μετά.`;
  if (Math.abs(offset) < 0.05) return `Τα δύο αρχεία αρχίζουν στο ίδιο σημείο: ${TIMED} μένουν στους ίδιους χρόνους.`;
  return offset > 0
    ? `Το παλιό αρχείο αρχίζει στο ${placeText(offset)} του νέου: ${TIMED} πάνε τόσο αργότερα.`
    : `Το νέο αρχείο αρχίζει στο ${placeText(offset)} του παλιού: ${TIMED} πάνε τόσο νωρίτερα.`;
}

/** The timed work that would land outside the new file; "" when all of it fits. */
export function leftOutText(leftOut: number): string {
  if (leftOut <= 0) return "";
  return leftOut === 1
    ? "1 χρονικό σημείο πέφτει έξω από το νέο αρχείο και δεν μεταφέρεται."
    : `${leftOut.toLocaleString("el-GR")} χρονικά σημεία πέφτουν έξω από το νέο αρχείο και δεν μεταφέρονται.`;
}

const KEPT_OWN: Record<string, string> = {
  profile: "Το νέο αρχείο έχει ήδη δικό του προφίλ: μένει το δικό του.",
  downbeat: "Το νέο αρχείο έχει ήδη δικό του downbeat με το χέρι: μένει το δικό του.",
};

export const keptOwnLines = (keptOwn: readonly string[]): string[] => keptOwn.map(key => KEPT_OWN[key]).filter(Boolean);

/** In a duplicate group, the copy whose work would move to `newId`: the one other copy that carries the user's
 *  work. Null when the target's file is missing, or when no other copy or more than one carries work. */
export function oldCopyOf(group: Pick<DuplicateGroup, "tracks">, newId: number): DuplicateGroup["tracks"][number] | null {
  const target = group.tracks.find(track => track.track_id === newId);
  if (!target || target.missing) return null;
  const withWork = group.tracks.filter(track => track.track_id !== newId && track.has_taste);
  return withWork.length === 1 ? withWork[0] : null;
}

type Chosen = Pick<Track, "id" | "play_count" | "duration"> & { personal_status?: string | null };

/** Two selected tracks as [old, new]: the one in use is the old one, else the shorter (a preview), else the first
 *  added. A guess the dialog's «Αντιστροφή» turns round. */
export function replaceDirection<T extends Chosen>(a: T, b: T): [T, T] {
  const used = (track: T) => track.play_count > 0 || !!track.personal_status;
  if (used(a) !== used(b)) return used(a) ? [a, b] : [b, a];
  const lengthA = a.duration ?? 0;
  const lengthB = b.duration ?? 0;
  if (lengthA !== lengthB) return lengthA < lengthB ? [a, b] : [b, a];
  return a.id < b.id ? [a, b] : [b, a];
}
