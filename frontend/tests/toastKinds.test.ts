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

// sonner listens for ⌥T by default: it unfolds the pile, takes the keyboard focus and stops every toast's clock. On
// «Μία οθόνη» ⌥T is the rating «δοκιμή» while a deck holds a track, so a few ratings in a row left the toasts standing.
test("the toasts take no key of their own", () => {
  const shell = readFileSync(root + "components/layout/AppShell.tsx", "utf8");
  expect(shell).toContain("const NO_TOAST_KEY: string[] = [];");
  expect(shell).toContain("hotkey={NO_TOAST_KEY}");
  // An empty list switches the listener off in the installed sonner (it asks for a length above 0 first).
  const sonner = readFileSync(fileURLToPath(new URL("../node_modules/sonner/dist/index.mjs", import.meta.url)), "utf8");
  expect(sonner).toContain("hotkey.length > 0 && hotkey.every(");
});
