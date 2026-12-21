/** «Εισαγωγή αρχείου…» of «Πηγές» (backend api/streaming_sync.py): the shapes the routes answer and the words the dialog
 * shows for them. An account is chosen by its label; its id is a key the page sends back and never shows. */
import { errorStatus } from "./labels";

export type FileService = "spotify" | "soundcloud";
export type StreamingAccount = { id: string; service: string; label: string };
export type LikesSnapshot = { id: string; name: string; positions: number; account: string; date: string | null };
export type ImportOption = { value: string; name: string; positions: number; date: string | null };
export type ImportAction = "create" | "continue" | "rewrite" | "unchanged" | "kept_incomplete" | "ask";
export type ImportCounts = {
  records_added: number; records_updated: number; records_unchanged: number; rows_skipped: number;
  album_rows: number; artist_rows: number;   // a TuneMyMusic file's album and artist rows: counted, never imported
};
/** How many of the file's tracks an account's lists already hold; an account is named by its label, never its id. An
 * older account's row also carries the neutral number «Συνέχεια παλιότερου λογαριασμού» sends back, whether another
 * account already continues it (`taken`) and whether it is the one suggested. */
export type AccountOverlap = {
  label: string; older: boolean; held: number; percent: number; number?: number; suggested?: boolean; taken?: boolean; matched?: number;
};
/** What continuing an older account does: its label, whether the account already continues it (`fixed`), and counts
 * before the answers (`asking`: lists that still ask which older list they continue). */
export type Continued = {
  label: string; fixed: boolean; continued: number; created: number; asking: number; left: number; standins_hidden: number;
  standins_kept: number;
};
export type PreviewList = {
  index: number; kind: string; name: string; positions: number; skipped: number; complete: boolean;
  action: ImportAction; options: ImportOption[]; replaces: ImportOption | null; older?: boolean;   // older: its options are older lists
};
export type ImportPreview = {
  preview_id: string;
  expires_in: number;
  service: FileService;
  account: string;
  counts: ImportCounts;
  lists: PreviewList[];
  older_likes: boolean;
  supersedes: number;
  supersedes_kept: boolean;
  overlap: { total: number; lists?: number; accounts: AccountOverlap[] };
  continued: Continued | null;
};
export type ImportReport = {
  service: FileService;
  account: string;
  backup: string;
  counts: ImportCounts & Record<`lists_${Exclude<ImportAction, "ask">}`, number>;
  lists: { collection_id: string; name: string; kind: string; action: Exclude<ImportAction, "ask">; positions: number; skipped: number }[];
  superseded: string[];
};
/** The apply's answer (202) while the import still runs; GET /streaming/imports/apply/{preview_id} gives its state. */
export type ImportRunning = { running: true; preview_id: string };
export type ImportCheck = {
  service: FileService;
  accountId: string;          // "" for a new account
  newLabel: string;
  likes: boolean;
  lists: boolean;
  supersedes: string[];
  continues: string;          // the number of the older account the file continues, "" for none
  file: File;
};

/** The words that describe a file, kept apart from those of a live connection. */
export const FILE_ROUTE = "Αντίγραφο που κατέβασες εσύ· μένει όσο θέλεις.";
export const NEW_ACCOUNT = "new";
/** The backend's cap on the uploaded file (readers.MAX_UPLOAD); a larger file is refused here, before any request. */
export const MAX_FILE_BYTES = 64 * 1024 * 1024;
export const TOO_LARGE = "Το αρχείο είναι πολύ μεγάλο για εισαγωγή (έως 64 MB).";

export const FILE_SERVICES: { value: FileService; label: string; format: string; accept: string }[] = [
  { value: "spotify", label: "Spotify", format: "Exportify (CSV ή ZIP) ή TuneMyMusic (CSV)", accept: ".csv,.zip" },
  { value: "soundcloud", label: "SoundCloud", format: "JSON για το CrateMind ή TuneMyMusic (CSV)", accept: ".json,.csv" },
];

export const ACTION_LABEL: Record<ImportAction, string> = {
  create: "Νέα λίστα",
  continue: "Συνεχίζει παλιότερη λίστα",
  rewrite: "Ενημερώνεται",
  unchanged: "Χωρίς αλλαγή",
  kept_incomplete: "Δεν διαβάστηκε ολόκληρη· μένει όπως ήταν",
  ask: "Ποια λίστα ενημερώνεται;",
};

const number = (value: number) => value.toLocaleString("el-GR");
export const positions = (value: number) => (value === 1 ? "1 θέση" : `${number(value)} θέσεις`);
const day = (value: string | null) => (value ? value.split("-").reverse().join("/") : "χωρίς ημερομηνία");

/** «Έλεγχος» needs a file, an account (chosen, or a new label) and at least one switch on. */
export function canCheck(state: { file: File | null; accountId: string; newLabel: string; likes: boolean; lists: boolean }) {
  return Boolean(state.file) && (state.likes || state.lists)
    && (state.accountId === NEW_ACCOUNT ? state.newLabel.trim().length > 0 : state.accountId.length > 0);
}

/** The older accounts «Συνέχεια παλιότερου λογαριασμού» offers: none when the account already continues one, and never
 * one another account continues (choosing it is refused). */
export function olderChoices(preview: ImportPreview) {
  return preview.continued?.fixed ? [] : preview.overlap.accounts.filter(entry => entry.older && !entry.taken);
}

/** «Εφαρμογή» needs an answer to every «Ποια λίστα ενημερώνεται;», the yes an older Likes file asks for and, when older
 * accounts are offered, a choice among them (`continues`: null until he picks one, «Κανένας» included). */
export function canApply(preview: ImportPreview, answers: Record<string, string>, confirmOlder: boolean, continues: string | null = "") {
  return preview.lists.every(list => list.action !== "ask" || Boolean(answers[String(list.index)]))
    && (!preview.older_likes || confirmOlder) && (continues !== null || olderChoices(preview).length === 0);
}

export function snapshotLabel(service: FileService, snapshot: LikesSnapshot) {
  const name = FILE_SERVICES.find(s => s.value === service)?.label ?? service;
  return [name, snapshot.account, day(snapshot.date), positions(snapshot.positions)].filter(Boolean).join(" · ");
}

export function optionLabel(option: ImportOption) {
  return `${option.name} · ${day(option.date)} · ${positions(option.positions)}`;
}

/** The older list a list continues: its name as «Πηγές» shows it, its positions and its date when it has one. */
export function replacesLabel(option: ImportOption) {
  return [ACTION_LABEL.continue, option.name, positions(option.positions), option.date && day(option.date)].filter(Boolean).join(" · ");
}

/** A list that asks: which of the account's lists it updates or, when its options are older lists, which one it
 * continues (an older list is never updated: a new list continues it). */
export const askLabel = (list: PreviewList) => (list.older ? "Ποια παλιότερη λίστα συνεχίζει;" : ACTION_LABEL.ask);

/** What a preview row says it does. */
export function actionLabel(list: PreviewList) {
  if (list.action === "continue" && list.replaces) return replacesLabel(list.replaces);
  return list.action === "ask" ? askLabel(list) : ACTION_LABEL[list.action];
}

/** The preview's lines for a continuation, counted before the answers. The account is named here only when it is
 * fixed; otherwise the chosen row of «Συνέχεια παλιότερου λογαριασμού» names it. */
export function continuedLines(continued: Continued): string[] {
  const lines = continued.fixed ? [`Συνεχίζει: ${continued.label}`] : [];
  lines.push([`Λίστες που συνεχίζονται: ${number(continued.continued)}`, `νέες: ${number(continued.created)}`,
              continued.asking && `ρωτούν: ${number(continued.asking)}`,
              `παλιότερες που μένουν όπως ήταν: ${number(continued.left)}`].filter(Boolean).join(" · "));
  if (continued.continued || continued.asking) lines.push("Οι παλιότερες λίστες κρύβονται και μένουν στο «Όλες οι αρχικές παρατηρήσεις (ιστορικό)».");
  if (continued.standins_hidden) lines.push(`Λίστες CrateMind με το ίδιο περιεχόμενο που κρύβονται μαζί τους: ${number(continued.standins_hidden)}`);
  if (continued.standins_kept) lines.push(`Λίστες CrateMind που μένουν, γιατί τις άλλαξες με το χέρι: ${number(continued.standins_kept)}`);
  return lines;
}

export function countLines(counts: ImportCounts): string[] {
  const lines = [`${number(counts.records_added)} νέα κομμάτια`, `${number(counts.records_updated)} με νέα στοιχεία`,
                 `${number(counts.records_unchanged)} χωρίς αλλαγή`];
  if (counts.rows_skipped) lines.push(`Γραμμές που δεν είναι κομμάτια ή δεν διαβάστηκαν: ${number(counts.rows_skipped)}`);
  if (counts.album_rows) lines.push(`Γραμμές άλμπουμ (δεν εισάγονται): ${number(counts.album_rows)}`);
  if (counts.artist_rows) lines.push(`Γραμμές καλλιτεχνών (δεν εισάγονται): ${number(counts.artist_rows)}`);
  return lines;
}

/** One account's line in the check: «Κύριος: 950 από 1.000 (95%)»; an older list's account comes labelled
 * «Παλιότερος λογαριασμός N» by the backend. */
export function overlapLabel(entry: AccountOverlap, total: number) {
  return `${entry.label}: ${number(entry.held)} από ${number(total)} (${entry.percent}%)`;
}

/** An older account's row under «Συνέχεια παλιότερου λογαριασμού»: its name (with «Προτείνεται» on the suggested one)
 * and, on a second line, what it already holds of the file. The file's playlists come first: two accounts with twin
 * playlists share most of their tracks, so the tracks alone do not tell which one the file is. */
export function olderLabel(entry: AccountOverlap, overlap: ImportPreview["overlap"]) {
  const lists = overlap.lists ? `${number(entry.matched ?? 0)} από ${number(overlap.lists)} λίστες του αρχείου · ` : "";
  return { title: `${entry.label}${entry.suggested ? " · Προτείνεται" : ""}`,
           detail: `${lists}${number(entry.held)} από ${number(overlap.total)} κομμάτια (${entry.percent}%)` };
}

/** A large import takes minutes, and the Mac app's web view drops a request that gets no answer for about a minute: the
 * apply answers 202 while it runs, and the dialog asks for its state every POLL_MS. */
export const POLL_MS = 2000;
/** Polls in a row that cannot reach the backend before the dialog gives up; the import may still be running then. */
export const POLL_TRIES = 5;
export const MAY_STILL_RUN = "Χάθηκε η σύνδεση με την υπηρεσία του CrateMind όσο γινόταν η εισαγωγή, που μπορεί να τρέχει ακόμη. "
  + "Πάτα ξανά «Έλεγχος» σε λίγο για να δεις αν έγινε.";

/** Waits for an import the apply left running: the report, or the refusal the backend gives (thrown as the apply would
 * throw it). A poll that cannot reach the backend is tried again, up to POLL_TRIES in a row. */
export async function waitForImport(
  answer: ImportReport | ImportRunning,
  poll: () => Promise<ImportReport | ImportRunning>,
  sleep: (ms: number) => Promise<unknown> = ms => new Promise(resolve => setTimeout(resolve, ms)),
): Promise<ImportReport> {
  let failed = 0;
  while ("running" in answer) {
    await sleep(POLL_MS);
    try {
      answer = await poll();
      failed = 0;
    } catch (cause) {
      if (errorStatus(cause) !== undefined) throw cause;   // the backend answered: a refusal or an unknown import
      if (++failed >= POLL_TRIES) throw new Error(MAY_STILL_RUN);
    }
  }
  return answer;
}

export function checkForm(check: ImportCheck): FormData {
  const body = new FormData();
  body.append("file", check.file);
  body.append("service", check.service);
  body.append("account_id", check.accountId === NEW_ACCOUNT ? "" : check.accountId);
  body.append("new_label", check.accountId === NEW_ACCOUNT ? check.newLabel.trim() : "");
  body.append("likes", String(check.likes));
  body.append("lists", String(check.lists));
  body.append("supersedes", JSON.stringify(check.likes ? check.supersedes : []));
  body.append("continues", check.continues);
  return body;
}
