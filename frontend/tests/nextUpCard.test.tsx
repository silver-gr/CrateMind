import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextUpCard } from "../src/components/NextUpCard";
import type { NextUpEntry } from "../src/lib/nextUpEntry";

const rec = { track_id: 17, artist: "Atria", title: "Night Drive", match: 85, score: 90, bpm: 160, key: "9A",
  bpm_delta_pct: 0, style: null, personal_status: "approved", reasons: [] };
const entry: NextUpEntry = {
  placement: { cue: 72, pressAt: 120, leadBars: 16, placed: true,
    drop: { time: 96, kind: "drop" }, target: { time: 144, kind: "outro" } },
  beatsToPress: 32, fold: 1, run: { bars: 64, until: "break", end: 192 },
};

test("timed placement and ordinary load are separate, named controls", () => {
  const html = renderToStaticMarkup(<NextUpCard rec={rec} target="B" onLoad={() => {}} blocked={false}
    timed={{ entry, place: () => {}, replacing: "Παλιά επιλογή" }} />);
  expect(html.match(/<button /g)).toHaveLength(2);
  expect(html.indexOf("</button>")).toBeLessThan(html.indexOf("data-next-up-entry"));
  expect(html).toContain("Αντικατάσταση του «Παλιά επιλογή»");
  expect(html).toContain("Atria — Night Drive");
  expect(html).toContain("Cue 1:12 στο Deck B");
  expect(html).toContain("σε 8 bars στο Deck A");
  expect(html).toContain("64 bars");
  expect(html).toContain("Sync στο Deck B");
});

test("a playing target never advertises cue placement", () => {
  const html = renderToStaticMarkup(<NextUpCard rec={rec} target="A" onLoad={() => {}} blocked
    timed={{ entry, place: () => {} }} />);
  expect(html).toContain('aria-disabled="true"');
  expect(html).not.toContain("data-next-up-entry");
});
