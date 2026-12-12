import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Dialog } from "radix-ui";
import { MAXIMIZER_BUILT } from "../src/lib/audio/maximizer";
import { filterGlossary, glossaryFor } from "../src/lib/glossary";
import { getPref } from "../src/lib/prefs";
import { GlossaryBody, glossaryTermFromHash } from "../src/pages/Glossary";

const render = (query = "") => renderToStaticMarkup(createElement(Dialog.Root, { open: true },
  createElement(GlossaryBody, { query, request: {}, onQuery: () => {}, onHiddenTerm: () => {} }),
));
const ids = (html: string) => [...html.matchAll(/data-reading-section="([^"]+)"/g)].map(match => match[1]);

describe("the glossary window's contents", () => {
  test("every eligible card is rendered in a named region with a matching contents button", () => {
    const html = render();
    const glossary = glossaryFor(MAXIMIZER_BUILT, getPref("libraryProfile"));
    expect(ids(html)).toEqual(glossary.map(term => term.id));
    const nav = html.match(/<nav\b[^>]*aria-label="Περιεχόμενα λεξικού"[\s\S]*?<\/nav>/)![0];
    expect(nav.match(/<button\b/g)).toHaveLength(glossary.length);
    expect(nav.match(/aria-current="location"/g)).toHaveLength(1);
    expect(nav).toContain("row-current");
    expect(nav).toContain("max-sm:overflow-x-auto");
    expect(html).toContain('role="region" aria-label="Όροι"');
  });

  test("one search field filters contents and cards without accents or case", () => {
    const glossary = glossaryFor(MAXIMIZER_BUILT, getPref("libraryProfile"));
    const html = render("ΜΠΑΣΑ");
    const matches = filterGlossary(glossary, "μπάσα").map(term => term.id);
    expect(matches.length).toBeGreaterThan(0);
    expect(ids(html)).toEqual(matches);
    expect(html.match(/<nav\b[\s\S]*?<\/nav>/)![0].match(/<button\b/g)).toHaveLength(matches.length);
    expect(html.match(/<input\b/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Αναζήτηση όρου"');
    expect(render("Clipping")).toContain('data-reading-section="clipping"');
  });

  test("an empty filter result removes the index and keeps the search available", () => {
    const html = render("xyz-find-no-term");
    expect(ids(html)).toEqual([]);
    expect(html).not.toContain("<nav");
    expect(html).toContain('aria-label="Αναζήτηση όρου"');
    expect(html).toContain("Κανένας όρος δεν ταιριάζει");
  });

  test("a glossary bookmark can name a term with an encoded hash", () => {
    expect(glossaryTermFromHash("#lufs")).toBe("lufs");
    expect(glossaryTermFromHash("#clean%2Dnames")).toBe("clean-names");
    expect(glossaryTermFromHash("")).toBeUndefined();
    expect(glossaryTermFromHash("#%")).toBeUndefined();
  });
});
