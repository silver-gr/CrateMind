import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { RELEASE_HISTORY } from "../src/lib/releaseHistory";

test("the release archive follows every dated changelog entry in order", () => {
  const changelog = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
  const headings = [...changelog.matchAll(/^## \[([^\]]+)\] - (\d{4}-\d{2}-\d{2})\b/gm)];
  const releases = headings.map(([, version, date]) => ({ version, date }));

  expect(RELEASE_HISTORY.map(({ version, date }) => ({ version, date }))).toEqual(releases);
  expect(new Set(releases.map(({ version }) => version)).size).toBe(releases.length);
});

test("entries have Greek summaries and rc.3 has no feature highlights", () => {
  for (const { title, summary, changes } of RELEASE_HISTORY) {
    expect(title).toMatch(/\p{Script=Greek}/u);
    expect(summary).toMatch(/\p{Script=Greek}/u);
    for (const change of changes) {
      expect(change.title.trim()).not.toBe("");
      expect(change.body).toMatch(/\p{Script=Greek}/u);
    }
  }
  expect(RELEASE_HISTORY.find(({ version }) => version === "1.0.0-rc.3")?.changes).toEqual([]);
});
