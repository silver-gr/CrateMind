import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MixWritten, OutgoingRequest, PracticeNotes } from "../src/components/MixWritten";
import { ReportBody } from "../src/components/MixDebriefDialog";
import { elapsed, linkedPlay, metricText, playedKey, type Debrief, type MixedDeck } from "../src/lib/mixDebrief";
import type { PlaySession } from "../src/lib/playHistory";

const deck: MixedDeck = {
  title: "Κύμα", artist: "Σχήμα", keys: [null, null], rates: [1, 1], manual: [], auto: [],
};
const session: Debrief = {
  revision: "synthetic", can_write: false, written: null,
  start: 10000, end: 50000, precision_ms: 10, noise_ms: 2, logs: [], unclosed: 0,
  gaps: [{ reason: "post", count: 15, start: 12000, end: 12750 }],
  rows: [{ start: 21000, end: 25000, reference: "a", partial: false, decks: { a: deck, b: { ...deck, title: "Τροχιά" } },
    metrics: { start: 11, end: 15, bars: 2, low: 0, offset: null, level: 0 }, missing: { offset: "λείπει το beatgrid" },
    sync: [], relations: ["unknown"] }],
  recent: [{ start: 10000, count: 1, medians: { level: { value: 0, n: 1 }, offset: { value: null, n: 0 } }, keys: {}, movement: {} }],
};

test("a real zero, unknown reason, counts and interrupted coverage remain distinguishable", () => {
  const html = renderToStaticMarkup(<ReportBody data={session}/>);
  for (const word of ["Κύμα", "Τροχιά", "00:11,0", "00:15,0", "0 bars", "0 LU (1)", "άγνωστο · λείπει το beatgrid",
    "Κενά καταγραφής", "15 δείγματα", "αποτυχία αποστολής", "1 μετάβαση"]) expect(html).toContain(word);
  expect(html).not.toContain("NaN");
  expect(html).not.toContain("0 ms (0)");
  expect(renderToStaticMarkup(<ReportBody data={{ ...session, rows: [], recent: [] }}/>)).toContain("100 ms");
});

test("History links survive an earlier unlogged page and one of two files being removed", () => {
  const group = { plays: [{ id: 2 }, { id: 4, mix_logs: ["a", "b"] }] } as PlaySession;
  expect(linkedPlay(group, new Set(["a"]))).toBe(4);
  expect(linkedPlay(group, new Set(["a", "b"]))).toBeNull();
  expect(linkedPlay(null, new Set())).toBeNull();
});

test("signed short distances, elapsed hours and a rate-transposed key retain their units", () => {
  expect(metricText("phrase_b_end", -.25)).toBe("−0,25 bars");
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
    transitions: [{ transition: 1, a: { artist: "Σχήμα", title: "Κύμα" }, metrics: { sync: 0 } }],
    token: "local-only", body: 'Οδηγίες\n{"title":"<script>synthetic</script>","sync":0}' };
  const html = renderToStaticMarkup(<OutgoingRequest preview={preview}/>);
  for (const value of [preview.model, preview.destination, "Οδηγίες", "&lt;script&gt;synthetic", "sync", "Σχήμα — Κύμα", "Sync 0%"])
    expect(html).toContain(value);
  expect(html).not.toContain(preview.token);
  expect(html).not.toContain("<script>");
});
