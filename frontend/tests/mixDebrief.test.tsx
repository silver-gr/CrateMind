import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ReportBody } from "../src/components/MixDebriefDialog";
import { elapsed, linkedPlay, metricText, playedKey, type Debrief, type MixedDeck } from "../src/lib/mixDebrief";
import type { PlaySession } from "../src/lib/playHistory";

const deck: MixedDeck = {
  title: "Κύμα", artist: "Σχήμα", keys: [null, null], rates: [1, 1], manual: [], auto: [],
};
const session: Debrief = {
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
