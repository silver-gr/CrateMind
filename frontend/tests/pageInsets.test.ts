import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("page content shares the header icon's 24 px inset, and sibling cards start at the same height", () => {
  expect(read("components/ui/PageHeader.tsx")).toContain("px-6");
  expect(read("components/collections/kit.tsx")).toContain("overflow-y-auto px-6 py-5");
  for (const file of ["pages/Artists.tsx", "pages/Duplicates.tsx", "pages/TagCloud.tsx"]) {
    expect(read(file)).toContain("min-h-0 flex-1 overflow-auto px-6 py-5");
  }
  // The names view, inside the Library: the same inset, and 96 px at the bottom for the Library's floating buttons.
  expect(read("pages/Names.tsx")).toContain("min-h-0 flex-1 overflow-auto px-6 pt-5 pb-24");
  // Phrase Finder is a Library view: its list starts on the view head's 24 px inset.
  expect(read("pages/PhraseFinder.tsx")).toContain('className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-6 @3xl/view:w-[clamp(340px,40%,600px)] @3xl/view:flex-none"');
  const dashboard = read("pages/Dashboard.tsx");
  for (const key of ["loads", "plays", "set"]) expect(dashboard).toContain(`<GlassCard key="${key}" className="min-w-0 py-3">`);
  expect(dashboard.split('<h3 className="mb-1 px-4 text-ui font-semibold text-cm-text">').length - 1).toBe(3);
  expect(read("pages/KeyHarmony.tsx")).not.toContain("sm:p-6");
  const tag = read("pages/TaggingQueue.tsx");
  expect(tag).not.toContain('<GlassPanel className="p-3">');
  expect(tag).toContain('<div className="grid grid-cols-1 gap-4">');
});
