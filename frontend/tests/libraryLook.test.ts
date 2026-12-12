import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("the chosen row is one recipe: a cyan tint with a 2 px bar on the left, never a border box", () => {
  const css = read("index.css").match(/@utility row-current \{([^}]+)\}/)?.[1].replace(/\s+/g, " ").trim();
  expect(css).toBe("background-color: color-mix(in oklab, var(--color-cm-cyan) 12%, transparent); box-shadow: inset 2px 0 0 var(--color-cm-cyan);");
  for (const file of ["components/library/LibraryHistory.tsx", "components/library/LibraryArtists.tsx", "pages/PlayHistory.tsx", "pages/PhraseFinder.tsx"]) {
    const text = read(file);
    expect(text).toContain('"row-current"');
    expect(text).not.toContain("border-cm-cyan/40 bg-cm-cyan/8");
    expect(text).not.toContain("shadow-[inset_2px_0_0_var(--color-cm-cyan)]");
  }
});

test("Phrase Finder's detail and /history's sessions are full-height panels with a hairline, a head edge and a fading scroll", () => {
  const phrase = read("pages/PhraseFinder.tsx");
  expect(phrase).not.toContain("GlassPanel");
  // A Library view: side by side on the view's own width (a container query, not the window's). The list is the narrow
  // column (40% of the box, between 340 and 600 px) and the detail takes the rest; stacked, they are two equal halves.
  expect(phrase).toContain("px-6 @3xl/view:w-[clamp(340px,40%,600px)] @3xl/view:flex-none");
  expect(phrase).toContain('"min-h-0 min-w-0 flex-1 flex-col border-t border-cm-border bg-cm-bg-2/40 @3xl/view:border-t-0 @3xl/view:border-l"');
  // Every scroller fills a positioned box, never the flex chain's height (in the Mac app's WebKit the nested columns
  // did not hold their height, and the lists ran on under the decks).
  expect(phrase.match(/<div (data-list-edge )?className="relative min-h-0 flex-1[^"]*">\s*<div className="(scroll-fade-y )?absolute inset-0 /g)).toHaveLength(3);
  expect(phrase).not.toMatch(/min-h-0 flex-1 [^"]*overflow-y-auto/);
  expect(phrase).not.toMatch(/\b(sm|md|lg|xl):/);
  // The detail's one large map names its parts in the app's tooltip; the list's small maps keep the native title.
  expect(phrase).toMatch(/anchors=\{structure\.anchors\}\s+levels=\{strip\?\.level\} selection=\{\{ index, onSelect: select \}\} tips className="h-24 rounded-none border-0"/);
  expect(phrase).toContain('<StructureMap sections={summary.sections} duration={durationOf(track, summary)} className="h-4 rounded-[3px] border-0" />');
  expect(phrase).toContain('<div className="panel-head-edge flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">');
  // Its end clears the Library's floating buttons.
  expect(phrase).toContain('<div className="scroll-fade-y absolute inset-0 space-y-5 overflow-y-auto p-4 pb-24">');
  const history = read("pages/PlayHistory.tsx");
  expect(history).not.toContain("GlassPanel");
  expect(history).toContain("border-cm-border bg-cm-bg-2/40 lg:min-h-0 lg:w-72 lg:border-r lg:border-b-0");
  expect(history).toContain("panel-head-edge flex shrink-0 flex-wrap items-center gap-3");
  // The head edge stays outside the masked scroller, or its shadow would fade with the list.
  expect(history.indexOf("panel-head-edge")).toBeLessThan(history.indexOf('<div className="scroll-fade-y px-4 pt-2'));
});

test("/history shows BPM and key as every other list does: mono, in the BPM colour and the harmonic colour", () => {
  const history = read("pages/PlayHistory.tsx");
  expect(history).toContain('font-mono text-xs tabular-nums text-cm-muted" style={{ color: bpmColor(bpm) }}');
  expect(history).toContain("style={{ color: keyColor(formatKey(shownKey(play.track))) }}><KeyLabel");
  const table = read("components/TrackTable.tsx");
  expect(table).toContain("style={{ color: bpmColor(effectiveBpm(t)) }}");
  expect(table).toContain("const harmonicColor = keyColor(formatKey(shownKey(t)));");
});
