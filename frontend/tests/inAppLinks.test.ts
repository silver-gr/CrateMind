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

// The same loss without an anchor: a page that sends the window to an address of the app. «Πληρότητα & ανάκτηση» did
// so after saving a list, until 2026-12-25. Only the error screen may load the document again.
test("no page of the app loads the document again to move inside the app", () => {
  const hits: string[] = [];
  for (const file of new Glob("**/*.{ts,tsx}").scanSync(root)) {
    if (file === "components/ErrorBoundary.tsx") continue;
    const text = readFileSync(root + file, "utf8");
    for (const m of text.matchAll(/\blocation\.(assign|replace|reload)\(|\blocation\.href\s*=[^=]/g)) hits.push(`${file}:${text.slice(0, m.index).split("\n").length}`);
  }
  expect(hits).toEqual([]);
  const recovery = readFileSync(root + "pages/Recovery.tsx", "utf8");
  expect(recovery).toContain("invalidateCollectionOptions();");
  expect(recovery).toContain("navigate(`/collections?id=${encodeURIComponent(r.saved_collection_id)}`);");
});
