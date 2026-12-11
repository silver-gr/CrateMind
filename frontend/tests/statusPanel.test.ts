import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ATTENTION_QUERIES } from "../src/lib/libraryAttention";

const panel = readFileSync(new URL("../src/components/library/StatusPanel.tsx", import.meta.url), "utf8");

test("attention rows count and apply the same queries", () => {
  expect(ATTENTION_QUERIES.map(q => q.query)).toEqual(["-bpm:0+", "bpm:200+", "duration:10m+", "duration:3m-", "untagged added:30", "quality:suspect"]);
  expect(panel).toContain("ATTENTION_QUERIES.map(async q => [q.key, await count(q.query)");
  expect(panel).toContain("onClick={() => onQuery(q.query)}");
  expect(panel).toContain('onClick={() => onQuery("missing")}');
  expect(panel).toContain('label="Ύποπτα διπλότυπα" count={dupes} onClick={onDuplicates}');
  expect(panel).not.toContain("break:");
  expect(panel).not.toContain("μεγάλα breaks");
});

test("a failed attention count shows «—», not the loading «…»", () => {
  expect(panel).toContain('count={attention[q.key] === null ? "—" : attention[q.key]}');
});

test("therapy counts both approved statuses, skips weapons and uses individual energy levels", () => {
  expect(panel).toContain('approved: therapy ? "status:approved,weapon" : "status:approved"');
  expect(panel).toContain('...(therapy ? {} : { weapons: "weapons" })');
  expect(panel).toMatch(/\{!therapy && \(\s*<IntelRow\s+label="Bangers \/ σύνολο"/);
  expect(panel).toContain('untagged: "untagged"');
  expect(panel).toContain('Array.from({ length: 10 }, (_, i) => `energy:${i + 1}`)');
  expect(panel).toContain('BANDS.energy.map((_, i) => bandQuery("energy", i + 1))');
});

test("the two identity tiles keep their separate destinations", () => {
  expect(panel).toMatch(/\{identity && \([\s\S]*?Καθημερινές λίστες[\s\S]*?nav\("\/collections"\)/);
  expect(panel).toMatch(/Αρχικές παρατηρήσεις στο ιστορικό[\s\S]*?nav\("\/collections\?all_sources=true"\)/);
});
