import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { Glob } from "bun";

const root = fileURLToPath(new URL("../src/", import.meta.url));

// A plain <a href="/…"> inside the app is a document load: the frontend starts again, the playing decks
// stop and the Library list cache is lost. In-app links are react-router's <Link>; an <a> is only for a
// page that opens outside the app's window, so it must say target="_blank".
test("every raw anchor in src opens outside the app's window", () => {
  const files = [...new Glob("**/*.tsx").scanSync(root)];
  expect(files.length).toBeGreaterThan(50);
  const hits: string[] = [];
  let anchors = 0;
  for (const file of files) {
    const text = readFileSync(root + file, "utf8");
    for (const m of text.matchAll(/<a\b[^>]*>/g)) {
      anchors++;
      if (!/target="_blank"/.test(m[0])) hits.push(`${file}:${text.slice(0, m.index).split("\n").length}`);
    }
  }
  expect(anchors).toBeGreaterThan(0);
  expect(hits).toEqual([]);
});

test("the calibration report never loads in the app's own window, and is not offered on desktop", () => {
  const page = readFileSync(root + "pages/UnifiedLibrary.tsx", "utf8");
  const link = page.match(/<a\b[^>]*\/api\/identity\/calibration[^>]*>/)?.[0] ?? "";
  expect(link).toContain('target="_blank"');
  expect(page).toMatch(/providerWorkflows && !isDesktopRuntime\(\) && \(\s*<Button asChild/);
});
