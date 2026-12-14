import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { SearchField } from "../src/components/ui/SearchField";
import { Input } from "../src/components/ui/input";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("a search field is an Input with a faint magnifier in front", () => {
  const html = renderToString(<SearchField aria-label="Αναζήτηση" placeholder="Ψάξε…" wrapperClassName="min-w-52 flex-1" defaultValue="" />);
  expect(html).toContain('data-slot="search-field"');
  expect(html).toContain("min-w-52 flex-1");
  expect(html).toMatch(/<svg[^>]*class="[^"]*text-cm-faint left-3 size-4"[^>]*aria-hidden="true"/);
  expect(html).toMatch(/<input[^>]*class="[^"]*\bpl-9\b/);
  expect(html).toContain('aria-label="Αναζήτηση"');
});

test("the small search field is 32 px with a smaller magnifier, and a caller's text size wins", () => {
  const html = renderToString(<SearchField size="sm" className="text-xs md:text-xs" defaultValue="" />);
  expect(html).toMatch(/<svg[^>]*class="[^"]*left-2\.5 size-3\.5/);
  const input = html.match(/<input[^>]*class="([^"]*)"/)![1];
  expect(input).toContain("h-8");
  expect(input).toContain("pl-8");
  expect(input).toContain("text-xs");
  expect(input.split(" ")).not.toContain("text-sm");
  expect(input.split(" ")).not.toContain("md:text-sm");
});

test("the clear button is a 24 px box with a soft hover, never an opaque block", () => {
  const html = renderToString(<Input aria-label="Όνομα" defaultValue="κάτι" />);
  const button = html.match(/<button[^>]*aria-label="Καθαρισμός: Όνομα"[^>]*>/)![0];
  expect(button).toContain("size-6 ");
  expect(button).toContain("rounded-md text-cm-faint");
  expect(button).toContain("hover:bg-cm-contrast/10 hover:text-cm-text");
  expect(button).not.toContain("hover:bg-muted");
  expect(html).toMatch(/<svg[^>]*class="[^"]*size-3\.5/);
});

test("every page's plain search goes through SearchField, and the two main query bars share one wrapper", () => {
  for (const file of ["pages/Glossary.tsx", "components/library/LibraryArtists.tsx", "pages/Collections.tsx",
    "pages/UnifiedLibrary.tsx", "pages/CollectionProvenance.tsx", "pages/Recovery.tsx", "pages/CanonicalMetadata.tsx"]) {
    expect(read(file)).toContain("<SearchField");
  }
  // Phrase Finder is a Library view since 2026-12-05: it lists the Library's own search, so it has no field of its own.
  expect(read("pages/PhraseFinder.tsx")).not.toContain("<SearchField");
  const bar = "items-center gap-2 rounded-xl px-3 transition-[border-color,box-shadow] duration-(--cm-dur-fast) ease-out focus-within:border-cm-cyan/50 focus-within:ring-[3px] focus-within:ring-cm-cyan/15";
  expect(read("pages/Artists.tsx")).toContain(`glass flex h-9 flex-1 ${bar}`);
  // The Library's bar is the floating search since 2026-12-04: a round 40 px bar with the same focus glow, on the floating
  // buttons' glass since 2026-12-14.
  expect(read("pages/Library.tsx")).toContain("surface-menu flex h-10 items-center rounded-full border border-cm-border-hi px-3 shadow-lg transition-[border-color,box-shadow,background-color]");
  expect(read("pages/Library.tsx")).toContain("focus-within:border-cm-cyan/50 focus-within:ring-[3px] focus-within:ring-cm-cyan/15");
});
