import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { Glob } from "bun";

const root = fileURLToPath(new URL("../src/", import.meta.url));

// Every toast carries a kind, so it shows that kind's icon: a notice is toast.info (the cyan info icon), never a
// bare toast() or toast.message(), which show none (the owner, 2026-12-13). The deck-rescue question is the one
// exception: it brings its own restore icon. `deps.toast(...)` and `toast(text: string): void` are injected
// callbacks, not sonner's.
test("no toast in src goes out without a kind", () => {
  const files = [...new Glob("**/*.{ts,tsx}").scanSync(root)];
  expect(files.length).toBeGreaterThan(50);
  const hits: string[] = [];
  for (const file of files) {
    if (file.endsWith("useDeckRescue.ts")) continue;
    const text = readFileSync(root + file, "utf8");
    for (const m of text.matchAll(/(?<![.\w])toast\((?!(?:text|message): string\))|\btoast\.message\(/g))
      hits.push(`${file}:${text.slice(0, m.index).split("\n").length}`);
  }
  expect(hits).toEqual([]);
  expect(readFileSync(root + "lib/useDeckRescue.ts", "utf8")).toContain("toast(RESCUE_PROMPT, {");
});
