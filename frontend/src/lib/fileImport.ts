/** «Εισαγωγή αρχείου…» of «Πηγές» (backend api/streaming_sync.py): the shapes the routes answer and the words the dialog
 * shows for them. An account is chosen by its label; its id is a key the page sends back and never shows. */

export type FileService = "spotify" | "soundcloud";
export type StreamingAccount = { id: string; service: string; label: string };
export type LikesSnapshot = { id: string; name: string; positions: number; account: string; date: string | null };
export type ImportOption = { value: string; name: string; positions: number; date: string | null };
export type ImportAction = "create" | "rewrite" | "unchanged" | "kept_incomplete" | "ask";
export type ImportCounts = {
  records_added: number; records_updated: number; records_unchanged: number; rows_skipped: number;
  album_rows: number; artist_rows: number;   // a TuneMyMusic file's album and artist rows: counted, never imported
};
/** How many of the file's tracks an account's lists already hold; an account is named by its label, never its id. */
export type AccountOverlap = { label: string; older: boolean; held: number; percent: number };
export type ImportPreview = {
  preview_id: string;
  expires_in: number;
  service: FileService;
  account: string;
  counts: ImportCounts;
  lists: { index: number; kind: string; name: string; positions: number; skipped: number; complete: boolean;
           action: ImportAction; options: ImportOption[] }[];
  older_likes: boolean;
  supersedes: number;
  supersedes_kept: boolean;
  overlap: { total: number; accounts: AccountOverlap[] };
};
export type ImportReport = {
  service: FileService;
  account: string;
  backup: string;
  counts: ImportCounts & Record<`lists_${Exclude<ImportAction, "ask">}`, number>;
  lists: { collection_id: string; name: string; kind: string; action: Exclude<ImportAction, "ask">; positions: number; skipped: number }[];
  superseded: string[];
};
export type ImportCheck = {
  service: FileService;
  accountId: string;          // "" for a new account
  newLabel: string;
  likes: boolean;
  lists: boolean;
  supersedes: string[];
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

/** «Εφαρμογή» needs an answer to every «Ποια λίστα ενημερώνεται;» and the yes an older Likes file asks for. */
export function canApply(preview: ImportPreview, answers: Record<string, string>, confirmOlder: boolean) {
  return preview.lists.every(list => list.action !== "ask" || Boolean(answers[String(list.index)]))
    && (!preview.older_likes || confirmOlder);
}

export function snapshotLabel(service: FileService, snapshot: LikesSnapshot) {
  const name = FILE_SERVICES.find(s => s.value === service)?.label ?? service;
  return [name, snapshot.account, day(snapshot.date), positions(snapshot.positions)].filter(Boolean).join(" · ");
}

export function optionLabel(option: ImportOption) {
  return `${option.name} · ${day(option.date)} · ${positions(option.positions)}`;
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

export function checkForm(check: ImportCheck): FormData {
  const body = new FormData();
  body.append("file", check.file);
  body.append("service", check.service);
  body.append("account_id", check.accountId === NEW_ACCOUNT ? "" : check.accountId);
  body.append("new_label", check.accountId === NEW_ACCOUNT ? check.newLabel.trim() : "");
  body.append("likes", String(check.likes));
  body.append("lists", String(check.lists));
  body.append("supersedes", JSON.stringify(check.likes ? check.supersedes : []));
  return body;
}
