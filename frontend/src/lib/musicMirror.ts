// Settings › «Συλλογή» › «Αντίγραφο μουσικής» (desktop app): a one-way copy of the music folders onto another drive.
// The backend (api/music_mirror.py, services/music_mirror.py) opens the system's folder dialog itself, checks the
// folder, copies and verifies; here are the card's words and the Greek for its status and reason codes, which
// tests/musicMirror.test.tsx compares with the Python file.
import { backupDate, backupSize } from "./backups";

export type MirrorStatus = "done" | "stopped" | "full" | "no_room" | "away" | "music_away" | "failed";
export type MirrorReason =
  | "read" | "write" | "read_back" | "changed" | "link" | "missing" | "differs" | "clash" | "unlisted" | "unlisted_copy";

export type MirrorRecord = {
  kind: "copy" | "verify";
  destination: string;
  started_at: string;
  finished_at: string;
  status: MirrorStatus;
  failed?: number;
  failures?: { path: string; reason: MirrorReason }[];
  only_in_copy?: number;
  only_in_copy_list?: string[];
  away?: string[];
  // copy
  copied?: number;
  copied_bytes?: number;
  unchanged?: number;
  links?: number;
  needed?: number;
  free?: number | null;
  reserve?: number;
  // verify
  matched?: number;
  differs?: number;
  missing?: number;
};

export type MirrorProgress = {
  kind: "copy" | "verify";
  phase: "planning" | "copying" | "verifying";
  files_done: number;
  files_total: number;
  bytes_done: number;
  bytes_total: number;
  current: string | null;
  waiting: boolean;
  stopping: boolean;
};

/** What `GET /api/music-mirror` answers. */
export type MusicMirror = {
  destination: { path: string; available: boolean } | null;
  folders: { name: string; path: string }[];
  away: string[];
  running: MirrorProgress | null;
  last_copy: MirrorRecord | null;
  last_verify: MirrorRecord | null;
};
export type MusicMirrorChoice = MusicMirror & { canceled: boolean };

export const MIRROR_TITLE = "Αντίγραφο μουσικής";
export const MIRROR_DESCRIPTION = "Αντιγράφει τα αρχεία ήχου των ενεργών φακέλων μουσικής σε άλλον δίσκο, έναν φάκελο "
  + "για κάθε φάκελο μουσικής, μαζί με τους υποφακέλους που παραλείπει η σάρωση. Κάθε φορά παίρνει μόνο τα νέα και τα "
  + "αλλαγμένα αρχεία, και ένα αρχείο μπαίνει στη θέση του μόνο ολόκληρο και ελεγμένο. Τη μουσική σου μόνο τη διαβάζει. Στο αντίγραφο δεν "
  + "σβήνει τίποτα: ό,τι δεν υπάρχει πια στη μουσική μένει εκεί, και ένα αρχείο που άλλαξε κρατά την προηγούμενη "
  + "εκδοχή του στον φάκελο «Προηγούμενες εκδοχές (CrateMind)».";
/** The closed card: what it does, in short. */
export const MIRROR_SHORT = "Κρατά αντίγραφο της μουσικής σου σε άλλον δίσκο. Κάθε φορά παίρνει μόνο τα νέα και τα αλλαγμένα αρχεία, "
  + "και από το αντίγραφο δεν σβήνει ποτέ τίποτα.";
export const DEST_LABEL = "Φάκελος αντιγράφου";
export const DEST_HELP = "Σε άλλον δίσκο από τη μουσική: ένα αντίγραφο στον ίδιο δίσκο δεν σε προστατεύει αν ο δίσκος χαλάσει ή χαθεί. "
  + "Ούτε σε άλλο διαμέρισμα (partition) του ίδιου δίσκου: αυτό η εφαρμογή δεν μπορεί να το καταλάβει.";
export const CHOOSE = "Επιλογή φακέλου…";
export const CHANGE = "Αλλαγή φακέλου…";
export const FOLDERS_LABEL = "Τι αντιγράφεται";
export const NO_FOLDERS = "Κανένας ενεργός φάκελος μουσικής δεν είναι συνδεδεμένος.";
export const RUN_LABEL = "Αντιγραφή";
export const COPY_NOW = "Αντιγραφή τώρα";
export const VERIFY = "Επαλήθευση";
export const STOP = "Διακοπή";
export const IDLE_HELP = "Η πρώτη αντιγραφή παίρνει όλη τη μουσική και μπορεί να κρατήσει πολύ· μπορείς να τη "
  + "σταματήσεις και να συνεχίσεις αργότερα από εκεί που έμεινε. Η «Επαλήθευση» διαβάζει ξανά και τις δύο πλευρές και "
  + "τις συγκρίνει, χωρίς να αλλάζει τίποτα. Για να διαβαστεί ο ίδιος ο δίσκος και όχι όσα θυμάται ακόμη ο υπολογιστής, "
  + "αποσύνδεσε και ξανασύνδεσε τον δίσκο του αντιγράφου πριν από την «Επαλήθευση».";
export const LAST_COPY = "Τελευταία αντιγραφή";
export const LAST_VERIFY = "Τελευταία επαλήθευση";
export const ONLY_IN_COPY = "Μόνο στο αντίγραφο";
export const PROBLEMS = "Αρχεία με πρόβλημα";

const n = (value: number | undefined) => (value ?? 0).toLocaleString("el-GR");
const files = (value: number) => (value === 1 ? "1 αρχείο" : `${n(value)} αρχεία`);

export const STATUS_TEXT: Record<MirrorStatus, string> = {
  done: "Ολοκληρώθηκε",
  stopped: "Διακόπηκε· η επόμενη συνεχίζει από εκεί που έμεινε",
  full: "Σταμάτησε: ο δίσκος του αντιγράφου γέμισε",
  no_room: "Δεν ξεκίνησε: δεν χωράει στον δίσκο του αντιγράφου",
  away: "Σταμάτησε: ο δίσκος του αντιγράφου αποσυνδέθηκε",
  music_away: "Σταμάτησε: ένας φάκελος μουσικής αποσυνδέθηκε",
  failed: "Απέτυχε",
};

export const REASON_TEXT: Record<MirrorReason, string> = {
  read: "δεν διαβάστηκε",
  write: "δεν γράφτηκε στο αντίγραφο",
  read_back: "το αντίγραφο δεν ταίριαξε όταν διαβάστηκε ξανά· δεν κρατήθηκε",
  changed: "άλλαζε την ώρα της αντιγραφής· θα αντιγραφεί την επόμενη φορά",
  link: "ένας φάκελος του αντιγράφου οδηγεί αλλού (σύνδεσμος)· δεν γράφτηκε",
  missing: "λείπει από το αντίγραφο",
  differs: "διαφέρει από τη μουσική",
  clash: "ένα άλλο αρχείο του ίδιου φακέλου έχει το ίδιο όνομα με άλλα κεφαλαία· ο δίσκος του αντιγράφου κρατά ένα από τα δύο",
  unlisted: "ο φάκελος της μουσικής δεν διαβάστηκε· τα αρχεία του δεν ελέγχθηκαν",
  unlisted_copy: "ο φάκελος του αντιγράφου δεν διαβάστηκε· τα αρχεία του δεν ελέγχθηκαν",
};

/** The mark of a finished run: a check when all went well, a cross for a problem, and a bar for a run that did not
 *  cover everything (a stop, or switched-on folders that were not connected): never a pass for a part. */
export function recordMark(record: MirrorRecord): "done" | "failed" | "cancelled" {
  if (record.status === "stopped") return "cancelled";
  if (record.status !== "done") return "failed";
  const problems = record.kind === "copy" ? record.failed ?? 0 : (record.differs ?? 0) + (record.missing ?? 0) + (record.failed ?? 0);
  if (problems > 0) return "failed";
  return record.away?.length ? "cancelled" : "done";
}

/** How a run ended, in words: a run that left out folders that were not connected does not say «Ολοκληρώθηκε» alone. */
export function statusText(record: MirrorRecord): string {
  const text = STATUS_TEXT[record.status] ?? STATUS_TEXT.failed;
  return record.status === "done" && record.away?.length ? `${text}, χωρίς τους φακέλους που δεν ήταν συνδεδεμένοι` : text;
}

/** The counts of a finished run, for CountText (a size is not in it: CountText reads «1,2» as two numbers). */
export function recordCounts(record: MirrorRecord): string {
  const parts = record.kind === "copy"
    ? [`Αντιγράφηκαν: ${n(record.copied)}`, `ίδια: ${n(record.unchanged)}`, `Αποτυχίες: ${n(record.failed)}`]
    : [`Ίδια: ${n(record.matched)}`, `Διαφέρουν: ${n(record.differs)}`, `Λείπουν από το αντίγραφο: ${n(record.missing)}`,
        `Αποτυχίες ανάγνωσης: ${n(record.failed)}`];
  parts.push(`μόνο στο αντίγραφο: ${n(record.only_in_copy)}`);
  return parts.join(", ");
}

/** The line above the counts: when, how it ended, and for a copy what it wrote or why it did not start. */
export function recordHead(record: MirrorRecord, timeZone?: string): string {
  const head = `${backupDate(record.finished_at, timeZone)} · ${statusText(record)}`;
  if (record.kind !== "copy") return head;
  if (record.status === "no_room" && record.needed != null && record.free != null)
    return `${head}: χρειάζονται ${backupSize(record.needed)}`
      + (record.reserve ? ` και ${backupSize(record.reserve)} να μείνουν ελεύθερα στον δίσκο` : "")
      + `, ελεύθερα ${backupSize(record.free)}.`;
  return record.copied_bytes ? `${head} · γράφτηκαν ${backupSize(record.copied_bytes)}` : head;
}

/** A copy's linked files left out, and the switched-on folders that were away: each one sentence, or nothing. */
export function recordNotes(record: MirrorRecord): string[] {
  const notes: string[] = [];
  if (record.links) notes.push(`${files(record.links)} ήταν σύνδεσμοι (links) έξω από τον φάκελο μουσικής και δεν αντιγράφηκαν.`);
  if (record.away?.length)
    notes.push(`Δεν ήταν συνδεδεμένοι και δεν ${record.kind === "copy" ? "αντιγράφηκαν" : "ελέγχθηκαν"}: ${record.away.join(", ")}.`);
  return notes;
}

/** One problem file: «Music/Psy/one.mp3: δεν γράφτηκε στο αντίγραφο». */
export function failureLine(failure: { path: string; reason: string }): string {
  return `${failure.path}: ${REASON_TEXT[failure.reason as MirrorReason] ?? REASON_TEXT.read}`;
}

/** The share done of a run under way, 0..1, by bytes when it copies, by files when it verifies; null while counting. */
export function progressShare(run: MirrorProgress): number | null {
  if (run.phase === "planning") return null;
  if (run.bytes_total > 0) return run.bytes_done / run.bytes_total;
  return run.files_total > 0 ? run.files_done / run.files_total : null;
}

/** The line of a run under way. */
export function progressText(run: MirrorProgress): string {
  if (run.stopping) return "Σταματά μόλις τελειώσει το αρχείο που έχει πιάσει…";
  if (run.phase === "planning") return "Μέτρηση των αρχείων…";
  const what = run.phase === "copying" ? "Αντιγραφή" : "Επαλήθευση";
  const line = `${what}: ${n(run.files_done)} από ${files(run.files_total)}`
    + (run.bytes_total > 0 ? ` · ${backupSize(run.bytes_done)} από ${backupSize(run.bytes_total)}` : "");
  return run.waiting ? `${line} · περιμένει όσο παίζουν τα decks` : line;
}

/** The music folders a copy takes, each with where it lands: «Music → /Volumes/Backup/Music». */
export function folderLines(state: MusicMirror): string[] {
  const base = state.destination?.path;
  const sep = base && base.includes("\\") && !base.includes("/") ? "\\" : "/";   // a Windows path keeps its own
  return state.folders.map(folder => (base ? `${folder.path} → ${base.replace(/[\\/]+$/, "")}${sep}${folder.name}` : folder.path));
}

/** A chosen folder that is not there: nothing can be copied until it is back or another is chosen. */
export function destinationAway(state: MusicMirror | null): string | null {
  return state?.destination && !state.destination.available
    ? `Ο φάκελος δεν βρέθηκε. Σύνδεσε τον δίσκο του ή διάλεξε άλλον.`
    : null;
}
