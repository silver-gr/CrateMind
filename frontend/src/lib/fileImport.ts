/** «Εισαγωγή αρχείου…» of «Πηγές» (backend api/streaming_sync.py): the shapes the routes answer and the words the dialog
 * shows for them. An account is chosen by its label; its id is a key the page sends back and never shows. */
import { errorStatus } from "./labels";

export type FileService = "spotify" | "soundcloud";
export type StreamingAccount = { id: string; service: string; label: string };
export type LikesSnapshot = { id: string; name: string; positions: number; account: string; date: string | null };
/** A list a question offers, or the one a row continues or updates (`replaces`, which also says whether its name
 * differs from the file's under the key the matching compares: `renamed`). */
export type ImportOption = { value: string; name: string; positions: number; date: string | null; renamed?: boolean };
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
  action: ImportAction; options: ImportOption[];
  replaces: ImportOption | null;   // the list it continues or updates
  older?: boolean;                 // its options are older lists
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

/** The list a row continues (or, with «Ενημερώνεται», updates): its name as «Πηγές» shows it, its positions and its
 * date when it has one. */
export function replacesLabel(option: ImportOption, word = ACTION_LABEL.continue) {
  return [word, option.name, positions(option.positions), option.date && day(option.date)].filter(Boolean).join(" · ");
}

/** A list that asks: which of the account's lists it updates or, when its options are older lists, which one it
 * continues (an older list is never updated: a new list continues it). */
export const askLabel = (list: PreviewList) => (list.older ? "Ποια παλιότερη λίστα συνεχίζει;" : ACTION_LABEL.ask);

/** Once the file is checked the form folds into this one line: «Spotify · Κύριος · liked.zip». */
export function summaryLine(service: FileService, account: string, file: string) {
  return [FILE_SERVICES.find(s => s.value === service)?.label ?? service, account, file].filter(Boolean).join(" · ");
}

const plural = (value: number, one: string, many: string) => `${number(value)} ${value === 1 ? one : many}`;

/** The figures of a check or a report, one line per group (a figure that is zero is left out, and so is a group with
 * none): «Λίστες» «5 συνεχίζονται · 1 νέα · 1 ρωτά», «Κομμάτια» «22 με νέα στοιχεία», «Παραλείπονται» «3 γραμμές». */
export type Figures = { head: string; text: string };
function figureLines(lists: Partial<Record<ImportAction, number>>, left: number, counts: ImportCounts): Figures[] {
  const groups: [string, (string | false)[]][] = [
    ["Λίστες", [
      Boolean(lists.continue) && plural(lists.continue!, "συνεχίζεται", "συνεχίζονται"),
      Boolean(lists.create) && plural(lists.create!, "νέα", "νέες"),
      Boolean(lists.rewrite) && plural(lists.rewrite!, "ενημερώνεται", "ενημερώνονται"),
      Boolean(lists.unchanged) && `${number(lists.unchanged!)} χωρίς αλλαγή`,
      Boolean(lists.ask) && plural(lists.ask!, "ρωτά", "ρωτούν"),
      Boolean(lists.kept_incomplete) && plural(lists.kept_incomplete!, "δεν διαβάστηκε ολόκληρη", "δεν διαβάστηκαν ολόκληρες"),
      left > 0 && plural(left, "παλιότερη μένει όπως ήταν", "παλιότερες μένουν όπως ήταν"),
    ]],
    ["Κομμάτια", [
      counts.records_added > 0 && plural(counts.records_added, "νέο", "νέα"),
      counts.records_updated > 0 && `${number(counts.records_updated)} με νέα στοιχεία`,
      counts.records_unchanged > 0 && `${number(counts.records_unchanged)} χωρίς αλλαγή`,
    ]],
    // Rows that are not tracks or could not be read, and a TuneMyMusic file's album and artist rows: never imported.
    ["Παραλείπονται", [
      counts.rows_skipped > 0 && plural(counts.rows_skipped, "γραμμή", "γραμμές"),
      counts.album_rows > 0 && plural(counts.album_rows, "γραμμή άλμπουμ", "γραμμές άλμπουμ"),
      counts.artist_rows > 0 && plural(counts.artist_rows, "γραμμή καλλιτεχνών", "γραμμές καλλιτεχνών"),
    ]],
  ];
  // A figure never breaks across lines: its spaces are no-break ones, and so is the one before each dot, so a wrapped
  // line ends on «·» and starts with a figure.
  return groups.map(([head, parts]) => ({
    head, text: parts.filter((part): part is string => Boolean(part)).map(part => part.replace(/ /g, NBSP)).join(`${NBSP}· `),
  })).filter(group => group.text);
}
const NBSP = "\u00a0";

/** The check's figures: its lists by what happens to each, counted before the answers, with the older lists the
 * file leaves as they were. */
export function previewFigures(preview: ImportPreview): Figures[] {
  const lists: Partial<Record<ImportAction, number>> = {};
  for (const list of preview.lists) lists[list.action] = (lists[list.action] ?? 0) + 1;
  return figureLines(lists, preview.continued?.left ?? 0, preview.counts);
}

export function reportFigures(report: ImportReport): Figures[] {
  const { lists_create, lists_continue, lists_rewrite, lists_unchanged, lists_kept_incomplete } = report.counts;
  return figureLines({ create: lists_create, continue: lists_continue, rewrite: lists_rewrite, unchanged: lists_unchanged,
                       kept_incomplete: lists_kept_incomplete }, 0, report.counts);
}

/** The facts a figure cannot carry, one quiet line each, only when they apply: the account a fixed continuation
 * continues, where the older lists go, the CrateMind lists that leave with them or stay, and Likes read in part. */
export function previewNotes(preview: ImportPreview): string[] {
  const continued = preview.continued;
  const notes: string[] = [];
  if (continued?.fixed) notes.push(`Συνεχίζει: ${continued.label}`);
  if (continued && (continued.continued || continued.asking)) {
    notes.push("Οι παλιότερες λίστες κρύβονται και μένουν στο «Όλες οι αρχικές παρατηρήσεις (ιστορικό)».");
  }
  const hidden = continued?.standins_hidden ?? 0;
  const kept = continued?.standins_kept ?? 0;
  if (hidden) notes.push(hidden === 1 ? "1 λίστα CrateMind με το ίδιο περιεχόμενο κρύβεται μαζί τους."
    : `${number(hidden)} λίστες CrateMind με το ίδιο περιεχόμενο κρύβονται μαζί τους.`);
  if (kept) notes.push(kept === 1 ? "1 λίστα CrateMind μένει, γιατί την άλλαξες με το χέρι."
    : `${number(kept)} λίστες CrateMind μένουν, γιατί τις άλλαξες με το χέρι.`);
  if (preview.supersedes_kept) notes.push("Τα Likes του αρχείου δεν διαβάστηκαν ολόκληρα, οπότε τα παλιότερα μένουν Likes.");
  return notes;
}

/** One line of the table of lists: the name (with the list it continues or updates after «←» when that one's name
 * differs under the matching's key), the hover text (the full name and, below it, that list with its date), what
 * happens as one short word, and the positions, old to new when it continues or updates a list. */
export type TableRow = { key: string; name: string; hover: string; word: string; from: string; to: string; list: PreviewList | null };
export type TableRows = { rows: TableRow[]; unchanged: TableRow[] };

const WORD: Record<ImportAction, string> = {
  create: "Νέα", continue: "Συνεχίζει", rewrite: "Ενημερώνεται", unchanged: "Χωρίς αλλαγή",
  kept_incomplete: "Μένει όπως ήταν", ask: "",   // a question's line has its select under it instead
};
// Questions first, then the lists that continue or update one (and one that stays, unread), then new ones.
const RANK: Record<ImportAction, number> = { ask: 0, continue: 1, rewrite: 1, kept_incomplete: 1, create: 2, unchanged: 3 };

function tableRows<T extends { action: ImportAction }>(items: T[], row: (item: T) => TableRow): TableRows {
  const order = items.map((item, at) => ({ item, at })).filter(({ item }) => item.action !== "unchanged")
    .sort((a, b) => RANK[a.item.action] - RANK[b.item.action] || a.at - b.at);
  return { rows: order.map(({ item }) => row(item)), unchanged: items.filter(item => item.action === "unchanged").map(row) };
}

export function previewRows(preview: ImportPreview): TableRows {
  return tableRows(preview.lists, list => {
    const from = (list.action === "continue" || list.action === "rewrite") ? list.replaces : null;
    const detail = from ? replacesLabel(from, list.action === "rewrite" ? ACTION_LABEL.rewrite : ACTION_LABEL.continue)
      : list.action === "kept_incomplete" ? ACTION_LABEL.kept_incomplete : "";
    return { key: String(list.index), name: from?.renamed ? `${list.name} ← ${from.name}` : list.name,
             hover: [list.name, detail].filter(Boolean).join("\n"), word: WORD[list.action],
             from: from ? `${number(from.positions)} →` : "", to: number(list.positions), list };
  });
}

export function reportRows(report: ImportReport): TableRows {
  return tableRows(report.lists, list => ({
    key: list.collection_id, name: list.name, word: WORD[list.action], from: "", to: number(list.positions), list: null,
    hover: list.action === "kept_incomplete" ? `${list.name}\n${ACTION_LABEL.kept_incomplete}` : list.name,
  }));
}

/** The folded line of the unchanged lists, which opens them. */
export const unchangedLine = (count: number) => `${number(count)} χωρίς αλλαγή`;

/** The time an import has run, as m:ss. */
export function elapsedText(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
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

/** The apply's own answer. A request that never reached the backend (an error with no status: the connection dropped)
 * may still have started the import, so it says what lost polls say (MAY_STILL_RUN), never that nothing happened. */
export async function firstAnswer<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (cause) {
    if (errorStatus(cause) !== undefined) throw cause;   // the backend answered: its refusal, as it is
    throw new Error(MAY_STILL_RUN);
  }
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
