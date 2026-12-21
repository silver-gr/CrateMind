import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MixWritten, OutgoingRequest, PracticeNotes } from "../src/components/MixWritten";
import { ReportBody } from "../src/components/MixDebriefDialog";
import {
  citationText, elapsed, exactText, gapReport, linkedPlay, metricText, playedKey, type Debrief, type Gap, type MixedDeck,
} from "../src/lib/mixDebrief";
import type { PlaySession } from "../src/lib/playHistory";

const deck: MixedDeck = {
  title: "Κύμα", artist: "Σχήμα", keys: [null, null], rates: [1, 1], manual: [], auto: [],
};
const session: Debrief = {
  revision: "synthetic", can_write: false, written: null,
  start: 10000, end: 50000, precision_ms: 10, noise_ms: 2, logs: [], unclosed: 0,
  gaps: [{ reason: "post", count: 15, start: 12000, end: 12750, holes: 1, hidden: null }],
  rows: [{ start: 21000, end: 25000, reference: "a", partial: false, decks: { a: deck, b: { ...deck, title: "Τροχιά" } },
    metrics: { start: 11, end: 15, bars: 2, low: 0, offset: null, level: 0 }, missing: { offset: "λείπει το beatgrid" },
    sync: [], relations: ["unknown"] }],
  recent: [{ start: 10000, count: 1, medians: { level: { value: 0, n: 1 }, offset: { value: null, n: 0 } }, keys: {}, movement: {} }],
};

test("a real zero, unknown reason, counts and interrupted coverage remain distinguishable", () => {
  const html = renderToStaticMarkup(<ReportBody data={session}/>);
  for (const word of ["Κύμα", "Τροχιά", "00:11,0", "00:15,0", "0 bars", "0 LU (1)", "Σχήμα - Κύμα",
    "«Beat»: δεν μετρήθηκε σε καμία μετάβαση (λείπει το beatgrid).", "Κενά καταγραφής · 0:00,8 από 0:40 (2%)", "Πώς μετριέται",
    "0:02 · 0:00,8 · αποτυχία αποστολής · 15 δείγματα", "1 μετάβαση"]) expect(html).toContain(word);
  expect(html.match(/λείπει το beatgrid/g)).toHaveLength(1);
  expect(html).not.toContain("<div>Beat</div>");
  // One transition with a value brings the column back, and the others say their own reason in it.
  const mixed = renderToStaticMarkup(<ReportBody data={{ ...session, rows: [...session.rows, { ...session.rows[0], start: 30000,
    metrics: { ...session.rows[0].metrics, offset: -10 }, missing: {} }] }}/>);
  for (const word of ["<div>Beat</div>", "−10 ms", "άγνωστο · λείπει το beatgrid"]) expect(mixed).toContain(word);
  expect(mixed).not.toContain("δεν μετρήθηκε σε καμία μετάβαση");
  expect(html).not.toContain("NaN");
  expect(html).not.toContain("0 ms (0)");
  expect(renderToStaticMarkup(<ReportBody data={{ ...session, rows: [], recent: [] }}/>)).toContain("100 ms");
});

test("a hidden window's holes are two spans with their share of the set, not a count of 904", () => {
  const at = (h: number, m: number, sec: number) => 1_000_000 + ((h * 60 + m) * 60 + sec) * 1000;
  const hole = (start: number, end: number, holes: number, hidden: boolean | null, reason = "clock", count: number | null = null): Gap =>
    ({ reason, start, end, holes, hidden, count });
  const gaps = [hole(at(0, 32, 25), at(0, 40, 25), 480, true), hole(at(1, 26, 37), at(1, 31, 43), 311, true),
    ...Array.from({ length: 113 }, (_, i) => hole(at(1, 40, i), at(1, 40, i) + 200, 1, false))];
  const report = gapReport({ gaps, start: at(0, 0, 0), end: at(1, 46, 12) });
  expect(report.text).toBe("13:29 από 1:46:12 (13%)");
  expect(report.lines).toEqual([
    "32:25–40:25 · 8:00 · το παράθυρο ήταν κρυφό ή καλυμμένο",
    "1:26:37–1:31:43 · 5:06 · το παράθυρο ήταν κρυφό ή καλυμμένο",
    "113 σύντομα κενά · 0:23 συνολικά · διακοπή δειγματοληψίας",
  ]);
  expect(report.hidden).toBe(true);
  // A log from before 1.3.1 did not note it: the report says «πιθανότατα».
  const old = gapReport({ gaps: [hole(at(0, 1, 0), at(0, 3, 0), 120, null), hole(at(0, 9, 0), at(0, 9, 1), 1, null)], start: at(0, 0, 0), end: at(0, 10, 0) });
  expect(old.lines).toEqual(["1:00–3:00 · 2:00 · αραιές ενδείξεις, πιθανότατα με κρυφό ή καλυμμένο παράθυρο", "9:00 · 0:01,0 · διακοπή δειγματοληψίας"]);
  expect(gapReport({ gaps: [hole(null as never, null as never, 1, null, "damaged")], start: 0, end: 9000 }))
    .toEqual({ text: "χωρίς γνωστή διάρκεια", lines: ["ελλιπής εγγραφή"], hidden: false });
});

test("bars read whole, the measured value stays in the hover, and a phrase distance says before or after", () => {
  expect(["bars", "low"].map(k => [metricText(k, 5.96), metricText(k, 31.98), metricText(k, 1.02), metricText(k, .3)]))
    .toEqual(Array(2).fill(["6 bars", "32 bars", "1 bar", "0,25 bars"]));
  expect([exactText("bars", 5.96), exactText("bars", 6), exactText("phrase_b_start", -1.98), exactText("bar_a_start", 8.98), exactText("sync", 41.3)])
    .toEqual(["5,96 bars", undefined, "−1,98 bars", "bar 8,98", undefined]);
  expect([metricText("phrase_b_start", -1.98), metricText("phrase_a_end", .25), metricText("phrase_a_end", -.02), metricText("bar_a_start", 8.98)])
    .toEqual(["2 bars πριν", "0,25 bars μετά", "στη γραμμή", "9"]);
  expect(citationText("phrase_b_start", -2, "a")).toBe("Το B μπήκε 2 bars πριν από τη γραμμή φράσης");
  expect(citationText("phrase_a_start", 1, "a")).toBe("Όταν μπήκε το B, το A ήταν 1 bar μετά τη γραμμή φράσης");
  expect(citationText("phrase_b_end", 0, "b")).toBe("Το B βγήκε πάνω στη γραμμή φράσης");
  expect(citationText("phrase_a_end", -4, "b")).toBe("Όταν βγήκε το B, το A ήταν 4 bars πριν από τη γραμμή φράσης");
  expect(citationText("level", -4.2, "a")).toBe("Στάθμη από REC · −4,2 LU");
});

test("every number the report writes has a real minus sign and a decimal comma", () => {
  const words = ["level", "offset", "drift", "tempo_a", "phrase_a_start", "start"].map(k => metricText(k, -20.26));
  words.push(exactText("phrase_a_start", -20.26)!, playedKey({ code: "8B", cents: -18.4, lock: true, shift: -1, rate: .99 }));
  for (const text of words) expect(text).not.toMatch(/-|\d\.\d/);
});

test("History links survive an earlier unlogged page and one of two files being removed", () => {
  const group = { plays: [{ id: 2 }, { id: 4, mix_logs: ["a", "b"] }] } as PlaySession;
  expect(linkedPlay(group, new Set(["a"]))).toBe(4);
  expect(linkedPlay(group, new Set(["a", "b"]))).toBeNull();
  expect(linkedPlay(null, new Set())).toBeNull();
});

test("signed short distances, elapsed hours and a rate-transposed key retain their units", () => {
  expect(metricText("phrase_b_end", -.25)).toBe("0,25 bars πριν");
  expect(metricText("offset", 10)).toBe("+10 ms");
  expect(elapsed(3661.1)).toBe("1:01:01,1");
  expect(playedKey({ code: "8B", cents: -18, lock: false, shift: 0, rate: .99 })).toContain("−18 cents");
});

test("practice is a separate opt-in dialog and an existing note stays readable offline", () => {
  const hidden = renderToStaticMarkup(<MixWritten data={session} playId={2}/>);
  expect(hidden).toBe("");
  const enabled = renderToStaticMarkup(<MixWritten data={{ ...session, can_write: true }} playId={2}/>);
  expect(enabled).toContain("Γραπτός απολογισμός");
  expect(enabled).not.toContain("Αποστολή στο μοντέλο");
  const items = [{ transition: 1, metric: "low" as const, value: 0, exercise: "Σύγκρινε τις αλλαγές των LOW." }];
  const saved = { ...session, written: items };
  expect(renderToStaticMarkup(<MixWritten data={saved} playId={2}/>)).toContain("Γραπτός απολογισμός");
  const reading = renderToStaticMarkup(<PracticeNotes data={saved} items={items}/>);
  for (const phrase of ["Κείμενο από γλωσσικό μοντέλο", "Μαζί τα LOW", "0 bars", "00:11,0", items[0].exercise])
    expect(reading).toContain(phrase);
  expect(renderToStaticMarkup(<ReportBody data={saved}/>)).not.toContain(items[0].exercise);
});

test("preview displays the full provider body as inert text and keeps its approval token private", () => {
  const preview = { destination: "https://provider.invalid/v1/chat/completions", model: "fixture",
    instructions: "Χρησιμοποίησε μόνο τις μετρήσεις.",
    transitions: [{ transition: 1, a: { artist: "Σχήμα", title: "Κύμα" }, b: { title: "Τροχιά" }, outgoing: "A" as const, incoming: "B" as const,
      metrics: { start: 11, end: 15, sync: 0, phrase_b_start: -2 } }, { transition: 2, a: { artist: "Σχήμα" }, metrics: { sync: 100 } }],
    token: "local-only", body: 'Οδηγίες\n{"title":"<script>synthetic</script>","sync":0}' };
  const html = renderToStaticMarkup(<OutgoingRequest preview={preview}/>);
  for (const value of [preview.model, preview.destination, "Οδηγίες", "&lt;script&gt;synthetic", "sync", "00:11,0–00:15,0",
    "Deck A · εξερχόμενο · Σχήμα - Κύμα", "Deck B · εισερχόμενο · τίτλος «Τροχιά» (ο καλλιτέχνης δεν επιβεβαιώνεται από τα tags)",
    "Deck A · καλλιτέχνης «Σχήμα» (ο τίτλος δεν επιβεβαιώνεται από τα tags)", "Deck B · χωρίς όνομα",
    "Χρόνος με Sync</dt><dd>0%", "Φράση B · αρχή</dt><dd>2 bars πριν", "Χρησιμοποίησε μόνο τις μετρήσεις."])
    expect(html).toContain(value);
  // One scroll for the whole body: no clipped box of its own. The exact request waits behind a disclosure.
  expect(html).not.toMatch(/max-h-|overflow-y-auto/);
  expect(html.indexOf("<details")).toBeLessThan(html.indexOf("&lt;script&gt;"));
  expect(html).not.toContain(preview.token);
  expect(html).not.toContain("<script>");
});
