// The faint brand symbol behind four pages.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { PageMark, hasPageMark } from "../src/components/layout/PageMark";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (path: string) => renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><PageMark /></MemoryRouter>);

test("the mark stands behind the Dashboard, the Library, Set Builder and the tagging page, and nowhere else", () => {
  for (const path of ["/dashboard", "/library", "/sets", "/sets/12", "/tag"]) expect(hasPageMark(path)).toBe(true);
  for (const path of ["/artists", "/glossary", "/history", "/settings", "/tags", "/library-x"]) expect(hasPageMark(path)).toBe(false);
  expect(at("/artists")).toBe("");
  const html = at("/library");
  // Decoration only: hidden from assistive tech, no pointer, in the page's own grid cell.
  expect(html).toContain('aria-hidden="true"');
  expect(html).toContain("pointer-events-none");
  expect(html).toContain("[grid-area:2/2]");
  expect(html).toContain("cm-page-mark");
  expect(html).toContain("opacity-[0.07]");
});

test("it stands before <main> in the shell, so the page paints over it, and is drawn from the logo's vector", () => {
  const shell = read("../src/components/layout/AppShell.tsx");
  expect(shell).toMatch(/<PageMark \/>\s*<main ref=\{mainRef\}/);
  // Unpositioned: a positioned box would paint over the page instead of under it.
  expect(read("../src/components/layout/PageMark.tsx")).not.toMatch(/className="[^"]*\b(relative|absolute|fixed)\b/);
  expect(read("../src/index.css")).toContain('mask: url("/logo-mark.svg") center / contain no-repeat;');
});
