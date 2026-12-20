// «Εισαγωγή αρχείου…» of «Πηγές» (plan 2026-12-20-streaming-sync, slice 3): the dialog's rules and words.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  ACTION_LABEL, FILE_ROUTE, FILE_SERVICES, MAX_FILE_BYTES, NEW_ACCOUNT, TOO_LARGE, canApply, canCheck, checkForm, countLines,
  optionLabel, overlapLabel, snapshotLabel, type ImportPreview,
} from "../src/lib/fileImport";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const file = new File(["Track URI,Track Name\n"], "liked.csv");

test("«Έλεγχος» needs a file, an account and at least one switch on", () => {
  const ready = { file, accountId: "a-key", newLabel: "", likes: true, lists: false };
  expect(canCheck(ready)).toBe(true);
  expect(canCheck({ ...ready, likes: false })).toBe(false);          // every switch off
  expect(canCheck({ ...ready, file: null })).toBe(false);
  expect(canCheck({ ...ready, accountId: NEW_ACCOUNT, newLabel: "  " })).toBe(false);
  expect(canCheck({ ...ready, accountId: NEW_ACCOUNT, newLabel: "Προσωπικός" })).toBe(true);
});

const preview = (over: Partial<ImportPreview> = {}): ImportPreview => ({
  preview_id: "p", expires_in: 900, service: "spotify", account: "Προσωπικός",
  counts: { records_added: 2, records_updated: 0, records_unchanged: 1, rows_skipped: 1, album_rows: 0, artist_rows: 0 },
  lists: [{ index: 0, kind: "playlist", name: "Night Drive", positions: 5, skipped: 0, complete: true, action: "ask",
            options: [{ value: "old", name: "Night Drive", positions: 4, date: "2026-12-01" }] }],
  older_likes: false, supersedes: 0, supersedes_kept: false, overlap: { total: 0, accounts: [] }, ...over,
});

test("«Εφαρμογή» waits for every answer and for the yes an older Likes file asks", () => {
  expect(canApply(preview(), {}, false)).toBe(false);
  expect(canApply(preview(), { "0": "old" }, false)).toBe(true);
  expect(canApply(preview({ older_likes: true }), { "0": "new" }, false)).toBe(false);
  expect(canApply(preview({ older_likes: true }), { "0": "new" }, true)).toBe(true);
});

test("an older snapshot is named by service, account, date and count, never by its id", () => {
  const label = snapshotLabel("spotify", { id: "spotify:file:secret-id:1", name: "Likes", positions: 1, account: "Παλιός", date: "2026-01-02" });
  expect(label).toBe("Spotify · Παλιός · 02/01/2026 · 1 θέση");
  expect(label).not.toContain("secret-id");
  expect(optionLabel({ value: "x", name: "Night Drive", positions: 12, date: null })).toBe("Night Drive · χωρίς ημερομηνία · 12 θέσεις");
  expect(countLines(preview().counts)).toEqual(["2 νέα κομμάτια", "0 με νέα στοιχεία", "1 χωρίς αλλαγή",
                                                "Γραμμές που δεν είναι κομμάτια ή δεν διαβάστηκαν: 1"]);
  expect(Object.values(ACTION_LABEL).every(word => /[α-ωά-ώ]/i.test(word))).toBe(true);
});

test("the check form sends the account key or the new label, and older snapshots only with Likes on", () => {
  const form = checkForm({ service: "soundcloud", accountId: NEW_ACCOUNT, newLabel: " SC ", likes: false, lists: true,
                           supersedes: ["old"], file });
  expect(form.get("account_id")).toBe("");
  expect(form.get("new_label")).toBe("SC");
  expect(form.get("likes")).toBe("false");
  expect(form.get("supersedes")).toBe("[]");
  expect((form.get("file") as File).name).toBe("liked.csv");
});

test("«Πηγές» offers the dialog; it describes a file in the plan's words and starts with nothing taken", () => {
  const page = read("pages/Collections.tsx");
  expect(page).toContain("Εισαγωγή αρχείου…");
  expect(page).toContain("<ImportFileDialog");
  const dialog = read("components/collections/ImportFileDialog.tsx");
  expect(FILE_ROUTE).toBe("Αντίγραφο που κατέβασες εσύ· μένει όσο θέλεις.");
  expect(dialog).toContain("{FILE_ROUTE}");
  expect(dialog).toContain("const [likes, setLikes] = useState(false);");
  expect(dialog).toContain("const [lists, setLists] = useState(false);");
  for (const words of ["Συνεχίζει τα παλιότερα στοιχεία;", "«Πριν από εισαγωγή αρχείου υπηρεσίας»", ">Likes<", ">Λίστες<"]) {
    expect(dialog).toContain(words);
  }
  // Whole pixels: full-width selects (a text-sized one is a fraction wide) and the 14 px switch, never the 18.4 px one.
  expect(dialog.match(/<SelectTrigger className="w-full"/g)?.length).toBe(3);
  expect(dialog.match(/<Switch size="sm"/g)?.length).toBe(2);
});

test("a TuneMyMusic file's album and artist rows are counted, and each account's overlap is named by its label", () => {
  const counts = { records_added: 1200, records_updated: 0, records_unchanged: 0, rows_skipped: 0, album_rows: 12, artist_rows: 3 };
  expect(countLines(counts)).toEqual(["1.200 νέα κομμάτια", "0 με νέα στοιχεία", "0 χωρίς αλλαγή",
                                      "Γραμμές άλμπουμ (δεν εισάγονται): 12", "Γραμμές καλλιτεχνών (δεν εισάγονται): 3"]);
  expect(overlapLabel({ label: "Κύριος", older: false, held: 950, percent: 95 }, 1000)).toBe("Κύριος: 950 από 1.000 (95%)");
  // An older list's account comes with its neutral label from the backend, never its stored string.
  expect(overlapLabel({ label: "Παλιότερος λογαριασμός 1", older: true, held: 0, percent: 0 }, 3))
    .toBe("Παλιότερος λογαριασμός 1: 0 από 3 (0%)");
  // Both services take a TuneMyMusic CSV beside their own format.
  expect(FILE_SERVICES.every(s => s.format.includes("TuneMyMusic (CSV)") && s.accept.split(",").includes(".csv"))).toBe(true);
  const dialog = read("components/collections/ImportFileDialog.tsx");
  expect(dialog).toContain("overlapLabel(entry, preview.overlap.total)");
  expect(dialog).not.toMatch(/overlap[^\n]*\.id\b/);
});

test("a file over the backend's cap is refused in the dialog, in Greek, before any request", () => {
  // The twin of readers.MAX_UPLOAD: the same number of bytes on both sides.
  const readers = readFileSync(new URL("../../backend/app/services/streaming_sync/readers.py", import.meta.url), "utf8");
  const cap = /^MAX_UPLOAD = (\d+) \* (\d+) \* (\d+)/m.exec(readers)!;
  expect(MAX_FILE_BYTES).toBe(Number(cap[1]) * Number(cap[2]) * Number(cap[3]));
  expect(TOO_LARGE).toContain(`${MAX_FILE_BYTES / 1024 / 1024} MB`);
  const dialog = read("components/collections/ImportFileDialog.tsx");
  expect(dialog).toContain("if (picked.size > MAX_FILE_BYTES) { setFile(null); setError(TOO_LARGE); } else setFile(picked);");
});
