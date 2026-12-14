// A right panel is its cards (the owner, 2026-12-02): on «Χαρακτηρισμός tracks», the Library's inspector (side by side) and
// Set Builder's «Επιλεγμένο set» the panel has no frame, fill or padding of its own; its cards span the rail's width, the
// fixed head is a card too, and the app's background shows under the last card.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../src/pages/${path}`, import.meta.url), "utf8");

describe("right panels are their cards", () => {
  test("«Χαρακτηρισμός tracks»: no frame or fill, cards from the top with no padding round them", () => {
    const tag = read("TaggingQueue.tsx");
    expect(tag).toContain('className={`relative shrink-0 flex-col min-h-0 ${panelHidden ? "hidden" : "flex"}`}');
    expect(tag).toContain('<aside data-rail-cards className="flex min-h-0 flex-1 flex-col overflow-y-auto">');
    expect(tag).not.toContain("my-auto flex shrink-0 flex-col");
  });

  test("the Library's Track cards scroll in a single column and set analysis cards scroll in their drawer", () => {
    const library = read("Library.tsx");
    expect(library).toContain('? "h-full w-[var(--library-sidebar-width)] gap-3"');
    expect(library).not.toContain('wide ? "glass-strong rounded-2xl" : "panel-head-edge"');
    expect(library).toContain('wide ? "min-h-0 flex-1 overflow-y-auto" : "p-4"');
    expect(library).not.toContain("border-l bg-cm-bg/30");
    // The crate and analysis cards live in their own scrollers outside Track.
    const inspector = library.slice(library.indexOf('<PageRail inline={!wide}>'), library.indexOf("</PageRail>"));
    expect(inspector).toContain("data-library-track-column");
    expect(inspector).not.toMatch(/<LibraryCrates|<ActiveSetPanel|data-rail-head/);
    const crates = read("../components/library/LibraryCrates.tsx");
    expect(crates).toMatch(/panel-head-edge[\s\S]*scroll-fade-y[\s\S]*<CrateCard/);
    expect(library).toMatch(/\{ id: "analysis", body: \(\s*<div className="scroll-fade-y[^"]*overflow-y-auto[^"]*"[^>]*>\s*<ActiveSetPanel/);
    expect(library).not.toMatch(/<GlassPanel className="p-3">\s*<ActiveSetPanel/);
    const activeSet = read("../components/library/ActiveSetPanel.tsx");
    expect(activeSet).toMatch(/\} else \{\s*body = \(\s*<>\s*<SetInfoCards[\s\S]*?<SetKeyWheelCard/);
    expect(activeSet).not.toContain("data-active-set-head");
  });

  test("Set Builder's «Επιλεγμένο set»: the set picker is a card, the rest scroll edge to edge", () => {
    const sets = read("SetBuilder.tsx");
    expect(sets).toContain('className={`relative shrink-0 flex-col h-full gap-3 ${analysisFolded ? "hidden" : "flex"}`}');
    expect(sets).toContain('<div className="glass-strong shrink-0 rounded-2xl p-3" data-set-controls data-rail-head>');
    expect(sets).toContain('<aside data-rail-cards className="scroll-fade-y min-h-0 flex-1 space-y-3 overflow-y-auto">');
  });
});

describe("a right panel's cards match, over a hairline frame", () => {
  const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
  test("every card takes the first card's strong glass and brighter border", () => {
    expect(css).toContain("[data-page-rail] .glass { background: var(--cm-glass-strong); border-color: var(--cm-border-hi); box-shadow: var(--cm-elev-2); }");
  });
  test("a frame in that border colour runs from the panel's top to its end, behind the cards", () => {
    expect(css).toContain("[data-page-rail] > * > * { position: relative; isolation: isolate; }");
    const frame = css.slice(css.indexOf("[data-page-rail] > * > *::before {"), css.indexOf("}", css.indexOf("[data-page-rail] > * > *::before {")));
    for (const rule of ["z-index: -1;", "border: 1px solid var(--cm-border-hi);", "border-bottom: 0;", "pointer-events: none;"]) expect(frame).toContain(rule);
    // The left column's host draws the same frame; the panel's own right border gives way there.
    const shell = readFileSync(new URL("../src/components/layout/AppShell.tsx", import.meta.url), "utf8");
    expect(shell).toContain("border border-b-0 border-cm-border-hi bg-cm-bg/30 light:bg-transparent [&>*>*>*]:rounded-t-2xl [&>*>*>*]:border-r-0!");
  });
});
