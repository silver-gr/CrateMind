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

  test("the Library's inspector: framed only when stacked under the table; side by side the tabs are a card", () => {
    const library = read("Library.tsx");
    expect(library).toContain('? "h-full w-[var(--library-sidebar-width)] gap-3"');
    expect(library).toContain('wide ? "glass-strong rounded-2xl" : "panel-head-edge"');
    expect(library).toContain('wide ? "min-h-0 flex-1 overflow-y-auto" : "p-4"');
    expect(library).not.toContain("border-l bg-cm-bg/30");
    // What is not a card by itself gets one, or it would lie on the app's background.
    expect(library.match(/<GlassPanel className="p-3">\s*<Library(Crates|Sets)/g)).toHaveLength(2);
  });

  test("Set Builder's «Επιλεγμένο set»: the set picker is a card, the rest scroll edge to edge", () => {
    const sets = read("SetBuilder.tsx");
    expect(sets).toContain('className={`relative shrink-0 flex-col h-full gap-3 ${analysisFolded ? "hidden" : "flex"}`}');
    expect(sets).toContain('<div className="glass-strong shrink-0 rounded-2xl p-3" data-set-controls data-rail-head>');
    expect(sets).toContain('<aside data-rail-cards className="scroll-fade-y min-h-0 flex-1 space-y-3 overflow-y-auto">');
  });
});
