import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const source = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

test.each([
  ["components/BulkTagBar.tsx", "preparePreview", "setPreview", "preview"],
  ["components/names/ReviewList.tsx", "startBulk", "setBulk", "bulk"],
  ["lib/useLibraryRemoval.tsx", "request", "setPending", "pending"],
  ["components/OldFieldConversions.tsx", "startRun", "setPending", "pending"],
  ["components/OldFieldConversions.tsx", "startUndo", "setPending", "pending"],
  ["components/VocabularySettings.tsx", "write", "setConfirm", "confirm"],
  ["components/library/SetSplitColumn.tsx", "openAutoSet", "setAutoSet", "autoSet"],
] as const)("%s carries the opener through %s", (file, handler, save, state) => {
  const code = source(file);
  const start = code.indexOf(handler === "request" ? "const request = useCallback(async" : `async function ${handler}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const action = code.slice(start, code.indexOf("\n  }", start));
  const capture = handler === "openAutoSet" ? "const opener = splitHead\\.current" : "captureDialogOpener\\(\\)";
  expect(action).toMatch(new RegExp(`${capture}[\\s\\S]*?await [\\s\\S]*?${save}\\(\\{[\\s\\S]*?\\bopener\\b`));
  expect(code).toContain(`returnFocus={${state}?.opener}`);
});

test("nested dialog components pass the captured opener to the shared dialog", () => {
  for (const file of ["components/names/BulkConfirmDialog.tsx", "components/AutoSetDialog.tsx"]) {
    expect(source(file)).toMatch(/<Dialog\s+open=[^\n]+returnFocus=\{returnFocus\}/);
  }
});

test("a held vocabulary delete identifies its button even when the pointer did not focus it", () => {
  const vocabulary = source("components/VocabularySettings.tsx");
  expect(vocabulary).toContain("valueDeleteButtons.current.set(value.id, button)");
  expect(vocabulary).toContain("valueDeleteButtons.current.get(value.id)");
  expect(vocabulary).toContain("button ?? captureDialogOpener()");
});
