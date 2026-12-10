import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

// A dialog is a layer of its own (its backdrop blur); on half a pixel WebKit draws its text soft (seen 2026-12-10).
test("dialogs are centred on whole pixels", () => {
  const dialog = read("components/ui/dialog.tsx");
  for (const part of ["top-[round(50%,1px)]", "left-[round(50%,1px)]", "translate-x-[round(-50%,1px)]", "translate-y-[round(-50%,1px)]"]) expect(dialog).toContain(part);
  expect(read("components/ui/command.tsx")).toContain("top-[round(18%,1px)]");
  expect(read("styles/about.css")).toContain("translate: round(-50%, 1px) round(-50%, 1px);");
  for (const path of ["components/ui/dialog.tsx", "components/ui/command.tsx"]) {
    expect(read(path)).not.toMatch(/translate-[xy]-\[-50%\]/);
  }
});
