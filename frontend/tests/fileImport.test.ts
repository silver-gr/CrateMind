// «Εισαγωγή αρχείου…» of «Πηγές» (plan 2026-12-20-streaming-sync, slice 3): the dialog's rules and words.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  ACTION_LABEL, FILE_ROUTE, FILE_SERVICES, MAX_FILE_BYTES, MAY_STILL_RUN, NEW_ACCOUNT, POLL_MS, POLL_TRIES, TOO_LARGE, askLabel, canApply,
  canCheck, checkForm, elapsedText, firstAnswer, olderChoices, olderLabel, optionLabel, overlapLabel, previewFigures, previewNotes, previewRows,
  replacesLabel, reportFigures, reportRows, snapshotLabel, summaryLine, unchangedLine, waitForImport,
  type Continued, type Figures, type ImportPreview, type ImportReport, type ImportRunning, type PreviewList,
} from "../src/lib/fileImport";
import { API_UNREACHABLE, apiError } from "../src/lib/labels";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const file = new File(["Track URI,Track Name\n"], "liked.csv");
// The figures keep each one on one line with no-break spaces; the tests read them with plain ones.
const plain = (figures: Figures[]) => figures.map(group => ({ head: group.head, text: group.text.replace(/\u00a0/g, " ") }));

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
            options: [{ value: "old", name: "Night Drive", positions: 4, date: "2026-12-01" }], replaces: null }],
  older_likes: false, supersedes: 0, supersedes_kept: false, overlap: { total: 0, accounts: [] }, continued: null, ...over,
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
  // Figures, not sentences: a zero is left out, and so is a group with none.
  expect(plain(previewFigures(preview()))).toEqual([{ head: "Λίστες", text: "1 ρωτά" }, { head: "Κομμάτια", text: "2 νέα · 1 χωρίς αλλαγή" },
                                             { head: "Παραλείπονται", text: "1 γραμμή" }]);
  expect(previewFigures(preview({ lists: [] }))[0].text).toBe("2\u00a0νέα\u00a0· 1\u00a0χωρίς\u00a0αλλαγή");
  expect(Object.values(ACTION_LABEL).every(word => /[α-ωά-ώ]/i.test(word))).toBe(true);
});

test("the check form sends the account key or the new label, and older snapshots only with Likes on", () => {
  const form = checkForm({ service: "soundcloud", accountId: NEW_ACCOUNT, newLabel: " SC ", likes: false, lists: true,
                           supersedes: ["old"], continues: "2", file });
  expect(form.get("account_id")).toBe("");
  expect(form.get("new_label")).toBe("SC");
  expect(form.get("likes")).toBe("false");
  expect(form.get("supersedes")).toBe("[]");
  expect((form.get("file") as File).name).toBe("liked.csv");
  expect(form.get("continues")).toBe("2");   // the neutral number of «Παλιότερος λογαριασμός 2», never its stored string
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
  const counts = { records_added: 1200, records_updated: 0, records_unchanged: 0, rows_skipped: 0, album_rows: 12, artist_rows: 1 };
  expect(plain(previewFigures(preview({ counts, lists: [] })))).toEqual([{ head: "Κομμάτια", text: "1.200 νέα" },
    { head: "Παραλείπονται", text: "12 γραμμές άλμπουμ · 1 γραμμή καλλιτεχνών" }]);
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

const continued = (over: Partial<Continued> = {}): Continued => ({
  label: "Παλιότερος λογαριασμός 2", fixed: false, continued: 120, created: 4, asking: 0, left: 1200, standins_hidden: 3,
  standins_kept: 1, ...over,
});

test("continuing an older account: one choice after the check, nothing chosen, and «Εφαρμογή» waits for it", () => {
  const older = [{ label: "Παλιότερος λογαριασμός 1", older: true, held: 10, percent: 1, number: 1, suggested: false },
                 { label: "Παλιότερος λογαριασμός 2", older: true, held: 900, percent: 90, number: 2, suggested: true }];
  const offered = preview({ lists: [], overlap: { total: 1000, accounts: [{ label: "Τωρινός", older: false, held: 0, percent: 0 }, ...older] } });
  expect(olderChoices(offered).map(entry => entry.number)).toEqual([1, 2]);
  expect(canApply(offered, {}, false, null)).toBe(false);    // nothing preselected
  expect(canApply(offered, {}, false, "")).toBe(true);       // «Κανένας (νέες λίστες)» is a choice too
  expect(canApply(offered, {}, false, "2")).toBe(true);
  // An account that already continues one gets a line naming it, not the choice.
  const fixed = preview({ ...offered, continued: continued({ fixed: true }) });
  expect(olderChoices(fixed)).toEqual([]);
  expect(canApply(fixed, {}, false, null)).toBe(true);
  // An older account another account already continues is not offered: choosing it would be refused.
  const taken = preview({ ...offered, overlap: { total: 1000, accounts: [older[0], { ...older[1], suggested: false, taken: true }] } });
  expect(olderChoices(taken).map(entry => entry.number)).toEqual([1]);
  const dialog = read("components/collections/ImportFileDialog.tsx");
  for (const words of ["Συνέχεια παλιότερου λογαριασμού", "Κανένας (νέες λίστες)", "...olderLabel(entry, preview.overlap)"]) expect(dialog).toContain(words);
  // The row leads with the file's playlists the account holds: twin accounts share their tracks, not their lists.
  expect(olderLabel({ ...older[1], matched: 72 }, { total: 1000, lists: 78, accounts: [] })).toEqual({
    title: "Παλιότερος λογαριασμός 2 · Προτείνεται", detail: "72 από 78 λίστες του αρχείου · 900 από 1.000 κομμάτια (90%)" });
  expect(olderLabel(older[0], { total: 1000, lists: 0, accounts: [] })).toEqual({
    title: "Παλιότερος λογαριασμός 1", detail: "10 από 1.000 κομμάτια (1%)" });
  expect(dialog).toContain('<fieldset className="min-w-0 space-y-2" data-import-continue>');   // a fieldset is as wide as its text otherwise
  expect(dialog).toContain('const [continues, setContinues] = useState<string | null>(null);');
  expect(dialog).toContain('type="radio"');
  expect(dialog).toContain('const TICK = "m-0 size-4 shrink-0 accent-cm-cyan";');   // whole pixels in a 20 px line
  expect(dialog.match(/className=\{(TICK|cn\(TICK, "mt-0\.5"\))\}/g)?.length).toBe(3);   // the radios and both checkboxes
  expect(dialog).not.toMatch(/overlap[^\n]*\.id\b/);
});

test("the preview says what continuing does, in Greek, and names the account only when it is fixed", () => {
  // The words name the switch of «Πηγές» exactly as it reads there.
  expect(read("pages/Collections.tsx")).toContain("Όλες οι αρχικές παρατηρήσεις (ιστορικό)");
  const lists = (...actions: PreviewList["action"][]) => actions.map((action, index) => ({ ...preview().lists[0], index, action }));
  const chosen = preview({ lists: lists("continue", "continue", "create", "ask"), continued: continued(), supersedes_kept: true });
  // Counted before the answers: the lists that still ask are counted apart, and the older lists the file leaves stay.
  expect(plain(previewFigures(chosen))[0]).toEqual({ head: "Λίστες", text: "2 συνεχίζονται · 1 νέα · 1 ρωτά · 1.200 παλιότερες μένουν όπως ήταν" });
  expect(previewNotes(chosen)).toEqual([
    "Οι παλιότερες λίστες κρύβονται και μένουν στο «Όλες οι αρχικές παρατηρήσεις (ιστορικό)».",
    "3 λίστες CrateMind με το ίδιο περιεχόμενο κρύβονται μαζί τους.",
    "1 λίστα CrateMind μένει, γιατί την άλλαξες με το χέρι.",
    "Τα Likes του αρχείου δεν διαβάστηκαν ολόκληρα, οπότε τα παλιότερα μένουν Likes."]);
  // A fixed continuation names its account; nothing moves to the history while nothing continues or asks.
  const fixed = continued({ fixed: true, continued: 0, standins_hidden: 1, standins_kept: 0, left: 1 });
  expect(previewNotes(preview({ lists: lists("create"), continued: fixed }))).toEqual([
    "Συνεχίζει: Παλιότερος λογαριασμός 2", "1 λίστα CrateMind με το ίδιο περιεχόμενο κρύβεται μαζί τους."]);
  expect(plain(previewFigures(preview({ lists: lists("create"), continued: fixed })))[0].text).toBe("1 νέα · 1 παλιότερη μένει όπως ήταν");
  expect(previewNotes(preview({ continued: continued({ continued: 0, asking: 1, standins_hidden: 0, standins_kept: 0 }) })))
    .toEqual(["Οι παλιότερες λίστες κρύβονται και μένουν στο «Όλες οι αρχικές παρατηρήσεις (ιστορικό)»."]);
  expect(previewNotes(preview())).toEqual([]);
  expect(ACTION_LABEL.continue).toBe("Συνεχίζει παλιότερη λίστα");
  // An older list is never updated, a new one continues it: the question says so.
  const asks = preview().lists[0];
  expect(askLabel(asks)).toBe("Ποια λίστα ενημερώνεται;");
  expect(askLabel({ ...asks, older: true })).toBe("Ποια παλιότερη λίστα συνεχίζει;");
  expect(replacesLabel({ value: "x", name: "Night_Drive.csv", positions: 12, date: "2026-09-01" }))
    .toBe("Συνεχίζει παλιότερη λίστα · Night_Drive.csv · 12 θέσεις · 01/09/2026");
  expect(replacesLabel({ value: "x", name: "Set Ideas", positions: 1, date: null }, ACTION_LABEL.rewrite)).toBe("Ενημερώνεται · Set Ideas · 1 θέση");
});

test("the table of lists: questions first, then what continues or updates, then new ones; the unchanged folded", () => {
  const row = (index: number, name: string, action: PreviewList["action"], replaces: PreviewList["replaces"] = null): PreviewList =>
    ({ ...preview().lists[0], index, name, action, positions: 1000 + index, replaces, options: [] });
  const old = (name: string, renamed: boolean) => ({ value: "x", name, positions: 9, date: "2026-09-03", renamed });
  const table = previewRows(preview({ lists: [
    row(0, "Brand New", "create"), row(1, "Same", "unchanged"), row(2, "Night Drive", "continue", old("Night_Drive.csv", false)),
    row(3, "Chill", "ask"), row(4, "Set Ideas, renamed", "continue", old("Set Ideas", true)), row(5, "Mine", "rewrite", old("Mine", false)),
    row(6, "Half", "kept_incomplete"), row(7, "Also Same", "unchanged")] }));
  expect(table.rows.map(r => [r.name, r.word, r.from, r.to])).toEqual([
    ["Chill", "", "", "1.003"],
    ["Night Drive", "Συνεχίζει", "9 →", "1.002"],                        // its older name is the same under the matching's key
    ["Set Ideas, renamed ← Set Ideas", "Συνεχίζει", "9 →", "1.004"],    // found by its id under another name
    ["Mine", "Ενημερώνεται", "9 →", "1.005"],
    ["Half", "Μένει όπως ήταν", "", "1.006"],
    ["Brand New", "Νέα", "", "1.000"]]);
  expect(table.unchanged.map(r => r.name)).toEqual(["Same", "Also Same"]);
  expect(unchangedLine(table.unchanged.length)).toBe("2 χωρίς αλλαγή");
  // The hover text: the full name and, under it, the list it continues or updates with its date.
  expect(table.rows[1].hover).toBe("Night Drive\nΣυνεχίζει παλιότερη λίστα · Night_Drive.csv · 9 θέσεις · 03/09/2026");
  expect(table.rows[3].hover).toBe("Mine\nΕνημερώνεται · Mine · 9 θέσεις · 03/09/2026");
  expect(table.rows[4].hover).toBe(`Half\n${ACTION_LABEL.kept_incomplete}`);
  expect(table.rows[0].list?.action).toBe("ask");   // its select sits under its line
  // The report: the same table and figures, from what was written.
  const report = { service: "spotify", account: "Κύριος", backup: "b", superseded: [],
    counts: { records_added: 0, records_updated: 22, records_unchanged: 0, rows_skipped: 3, album_rows: 0, artist_rows: 0,
              lists_create: 1, lists_continue: 5, lists_rewrite: 0, lists_unchanged: 1, lists_kept_incomplete: 0 },
    lists: [{ collection_id: "a", name: "Same", kind: "playlist", action: "unchanged", positions: 2, skipped: 0 },
            { collection_id: "b", name: "Brand New", kind: "playlist", action: "create", positions: 1, skipped: 0 },
            { collection_id: "c", name: "Likes", kind: "likes", action: "continue", positions: 12, skipped: 0 }] } as ImportReport;
  expect(plain(reportFigures(report))).toEqual([{ head: "Λίστες", text: "5 συνεχίζονται · 1 νέα · 1 χωρίς αλλαγή" },
    { head: "Κομμάτια", text: "22 με νέα στοιχεία" }, { head: "Παραλείπονται", text: "3 γραμμές" }]);
  expect(reportRows(report).rows.map(r => [r.name, r.word, r.to])).toEqual([["Likes", "Συνεχίζει", "12"], ["Brand New", "Νέα", "1"]]);
  expect(reportRows(report).unchanged.map(r => r.key)).toEqual(["a"]);
  // One summary line in place of the form, and the elapsed time of an import as m:ss.
  expect(summaryLine("spotify", "Κύριος", "liked.zip")).toBe("Spotify · Κύριος · liked.zip");
  expect(summaryLine("soundcloud", "SC", "")).toBe("SoundCloud · SC");
  expect([0, 999, 9_000, 61_000, 600_000, -5].map(elapsedText)).toEqual(["0:00", "0:00", "0:09", "1:01", "10:00", "0:00"]);
});

test("after an import the list browser starts again from its first page, and an old list links to the one that continues it", () => {
  const page = read("pages/Collections.tsx");
  expect(page).toMatch(/onImported=\{\(\) => \{[^}]*setOffset\(0\);/);
  expect(page).toContain("Συνεχίζεται από νεότερη εισαγωγή");
  expect(read("components/CollectionConsolidation.tsx")).toContain("Συνεχίζεται από νεότερη εισαγωγή");
  // Whole pixels (measured in WebKit at 1x): the two columns of an odd width, the line as a block, and the table's
  // cells as fixed columns beside a name that fills the rest.
  expect(page).toContain("xl:grid-cols-[round(down,calc((100%_-_20px)/2),1px)_minmax(0,1fr)]");
  expect(page).toContain('<Link className={cn(LINK, "block")}');
  const dialog = read("components/collections/ImportFileDialog.tsx");
  for (const cell of ['<span className="min-w-0 flex-1 truncate">{row.name}</span>', '<span className="w-28 shrink-0 truncate text-cm-muted">{row.word}</span>',
                      '<span className="w-16 shrink-0 text-right text-cm-muted">{row.from}</span>', '<span className="w-14 shrink-0 text-right">{row.to}</span>',
                      '<dl className="grid grid-cols-[112px_minmax(0,1fr)] gap-x-3 gap-y-1">']) expect(dialog).toContain(cell);
  // The older-account rows: a title line and a detail line that wraps, both filling the row.
  expect(dialog).toContain('<span className="block truncate">{row.title}</span>');
  expect(dialog).toContain('<span className="block text-xs leading-4 text-cm-muted">{row.detail}</span>');
  // The lists and the body show no scrollbar; the unchanged lists open from one line.
  expect(dialog).toContain('const BODY = "cm-no-scrollbar ');
  expect(dialog).toContain("aria-expanded={open}");
});

test("while it works: a spinner in the middle of the body and in the pressed button, still under reduced motion", () => {
  const dialog = read("components/collections/ImportFileDialog.tsx");
  for (const words of ["Διαβάζω το αρχείο…", "Γίνεται η εισαγωγή…", "<Elapsed />"]) expect(dialog).toContain(words);
  // Centred with rounding (a box on half a pixel draws soft in WebKit), shown after 200 ms as LoadingLine is, and
  // spinning only where motion is allowed (the OS setting and the in-app «Μειωμένη κίνηση»).
  expect(dialog).toContain("top-[round(50%,1px)] translate-y-[round(-50%,1px)]");
  expect(dialog).toContain("ml-[round(down,calc(50%_-_10px),1px)]");
  expect(dialog).toContain("animate-in fade-in-0 duration-150 delay-200 fill-mode-backwards");
  expect(dialog).toContain('const HIDDEN = "invisible [transition:visibility_0s_200ms]";');
  expect(dialog.match(/motion-safe:animate-spin/g)?.length).toBe(2);
  expect(dialog).not.toMatch(/[^:]animate-spin/);
  // The pressed button keeps its label and width; its spinner stands at a fixed place.
  expect(dialog).toContain('className="absolute top-2.5 left-4 motion-safe:animate-spin"');
  expect(dialog.match(/\{phase === "(checking|applying)" && <ButtonSpinner \/>\}(Έλεγχος|Εφαρμογή)\n/g)?.length).toBe(2);
  expect(dialog).not.toMatch(/"(Έλεγχος|Εφαρμογή)…"/);
});

test("a long import: after a 202 the dialog asks every 2 s until the report or a refusal, and gives up only on lost polls", async () => {
  const report = { service: "spotify", account: "Κύριος", backup: "b", counts: {}, lists: [], superseded: [] } as unknown as ImportReport;
  const running: ImportRunning = { running: true, preview_id: "p" };
  const answers = (...steps: (ImportReport | ImportRunning | Error)[]) => {
    let polls = 0;
    const poll = async () => { const step = steps[polls++]; if (step instanceof Error) throw step; return step; };
    return { poll, polls: () => polls };
  };
  const slept: number[] = [];
  const sleep = async (ms: number) => { slept.push(ms); };   // no real waiting
  // A report on the POST itself: no poll.
  const none = answers();
  expect(await waitForImport(report, none.poll, sleep)).toBe(report);
  expect(none.polls()).toBe(0);
  // 202, still running once, then the report.
  const later = answers(running, report);
  expect(await waitForImport(running, later.poll, sleep)).toBe(report);
  expect(later.polls()).toBe(2);
  expect(slept).toEqual([POLL_MS, POLL_MS]);
  expect(POLL_MS).toBe(2000);
  // 202, then the refusal the POST would have given: its status, code and text reach the dialog as they are.
  const stale = apiError(409, "Κάτι άλλαξε από τον έλεγχο — κάνε ξανά έλεγχο.", "stale");
  await expect(waitForImport(running, answers(running, stale).poll, sleep)).rejects.toBe(stale);
  // Polls that cannot reach the backend are tried again; a reached one resets the count.
  const lost = () => new Error(API_UNREACHABLE);
  const back = answers(lost(), lost(), running, ...Array.from({ length: POLL_TRIES - 1 }, lost), report);
  expect(await waitForImport(running, back.poll, sleep)).toBe(report);
  // POLL_TRIES lost polls in a row: the dialog says the import may still run and how to see whether it was applied.
  const gone = answers(...Array.from({ length: POLL_TRIES + 3 }, lost));
  await expect(waitForImport(running, gone.poll, sleep)).rejects.toThrow(MAY_STILL_RUN);
  expect(gone.polls()).toBe(POLL_TRIES);
  expect(POLL_TRIES).toBeGreaterThan(1);
  expect(MAY_STILL_RUN).toContain("μπορεί να τρέχει ακόμη");
  expect(MAY_STILL_RUN).toContain("Πάτα ξανά «Έλεγχος»");
  expect(MAY_STILL_RUN).not.toMatch(/δεν (άλλαξε|έγινε) τίποτα|έμεινε όπως ήταν/);
  // The dialog applies through it, and keeps the line about a large collection.
  const dialog = read("components/collections/ImportFileDialog.tsx");
  expect(dialog).toContain("waitForImport(await firstAnswer(api.applyFileImport(previewId, answers, confirmOlder)), () => api.fileImportState(previewId))");
  expect(dialog).toContain("Σε μεγάλη συλλογή η εφαρμογή παίρνει λίγα λεπτά");
});

test("a first apply request that never reaches the backend says the import may still run", async () => {
  const report = { service: "spotify" } as unknown as ImportReport;
  expect(await firstAnswer(Promise.resolve(report))).toBe(report);
  await expect(firstAnswer(Promise.reject(new Error(API_UNREACHABLE)))).rejects.toThrow(MAY_STILL_RUN);
  // A refusal the backend gave passes as it is: it did not start.
  const busy = apiError(409, "Τρέχει ήδη μια εισαγωγή.", "busy_import");
  await expect(firstAnswer(Promise.reject(busy))).rejects.toBe(busy);
});
