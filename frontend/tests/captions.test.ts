import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const utility = (name: string) => read("index.css").match(new RegExp(`@utility ${name} \\{([^}]+)\\}`))?.[1].replace(/\s+/g, " ").trim();

const CARD_TITLE = "text-ui leading-5 font-semibold text-cm-text";

test("there are two caption utilities, both sentence case: the section head (12 px) and the smaller field caption (11 px)", () => {
  expect(utility("micro-label")).toBe("font-size: 0.75rem; line-height: 1rem; font-weight: 500; letter-spacing: 0.005em;");
  expect(utility("micro-caption")).toBe("font-size: 0.6875rem; line-height: 1rem; font-weight: 500; letter-spacing: 0.01em;");
});

test("the field caption is the track table's column head", () => {
  expect(read("components/TrackTable.tsx")).toContain('const HEAD_CLASS = "px-3 micro-caption text-cm-faint";');
  expect(read("components/TrackTable.tsx")).toContain('const COMPACT_HEAD_CLASS = "px-1 micro-caption text-cm-faint";');
});

test("labels above a field, a value, a stat or a column use micro-caption", () => {
  for (const file of ["components/FacetEditor.tsx", "components/ProfileSelect.tsx", "components/DjRatingPanel.tsx", "components/SetInfoCards.tsx", "components/RecommendationCard.tsx",
    "pages/PlayHistory.tsx", "components/BulkTagBar.tsx"]) {
    expect(read(file)).toContain("micro-caption text-cm-faint");
  }
  expect(read("components/RecommendationCard.tsx")).not.toContain("text-[9px]");
});

test("section and group heads use micro-label, and the day labels look the same on /history and in the Library's tab", () => {
  expect(read("components/FacetFilterPanel.tsx")).toContain("micro-label text-cm-faint");
  expect(read("pages/PhraseFinder.tsx")).toContain("micro-label text-cm-faint");
  expect(read("pages/PlayHistory.tsx")).toContain('micro-label text-cm-muted">{day.label}');
  expect(read("components/library/LibraryHistory.tsx")).toContain('micro-label text-cm-muted">{day.label}');
});

test("a card title under a section head is 13 px semibold, as in Settings and on the Dashboard", () => {
  expect(read("components/settings/SettingRow.tsx")).toContain(CARD_TITLE);
  for (const [file, count] of [["pages/KeyHarmony.tsx", 2], ["pages/CollectionProvenance.tsx", 1], ["pages/UnifiedLibrary.tsx", 1],
    ["components/LibraryExchangeSettings.tsx", 1], ["components/BpmAnalysisCard.tsx", 1]] as const) {
    expect(read(file).split(CARD_TITLE).length - 1).toBe(count);
  }
});
