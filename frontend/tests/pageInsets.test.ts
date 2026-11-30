import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("page content shares the header icon's 24 px inset, and sibling cards start at the same height", () => {
  expect(read("components/ui/PageHeader.tsx")).toContain("px-6");
  expect(read("components/collections/kit.tsx")).toContain("overflow-y-auto px-6 py-5");
  for (const file of ["pages/Artists.tsx", "pages/Duplicates.tsx", "pages/TagCloud.tsx", "pages/Names.tsx"]) {
    expect(read(file)).toContain("min-h-0 flex-1 overflow-auto px-6 py-5");
  }
  for (const file of ["pages/PhraseFinder.tsx", "pages/PlayHistory.tsx"]) expect(read(file)).toContain("px-4 pt-5 pb-4 sm:px-6");
  const dashboard = read("pages/Dashboard.tsx");
  for (const key of ["loads", "plays", "set"]) expect(dashboard).toContain(`<GlassCard key="${key}" className="min-w-0 py-3">`);
  expect(dashboard.split('<h3 className="mb-1 px-4 text-[13px] font-semibold text-cm-text">').length - 1).toBe(3);
  expect(read("pages/KeyHarmony.tsx")).not.toContain("sm:p-6");
  const tag = read("pages/TaggingQueue.tsx");
  expect(tag).not.toContain('<GlassPanel className="p-3">');
  expect(tag).toContain('<div className="grid grid-cols-1 gap-4">');
});
