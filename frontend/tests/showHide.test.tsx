import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { FADE_IN } from "../src/lib/fadeIn";
import { Tabs, TabsContent } from "../src/components/ui/tabs";
import { LibraryToolbarTabPanels } from "../src/components/library/LibraryToolbarTabs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

// One show rule: the layout snaps and the content fades in. Hiding stays instant (display: none).
test("the fade is opacity only, honours «Μειωμένη κίνηση» and has no exit", () => {
  expect(FADE_IN).toBe("motion-safe:transition-opacity motion-safe:duration-(--cm-dur-fast) ease-out motion-safe:starting:opacity-0");
  // The app's motion-safe variant covers the OS setting and the in-app preference.
  expect(read("../src/index.css")).toMatch(/@custom-variant motion-safe \{\s*@media \(prefers-reduced-motion: no-preference\) \{\s*&:not\(:where\(\[data-reduce-motion\] \*\)\) \{ @slot; \}/);
});

test("every tab body and the Library's toolbar sections carry it", () => {
  const body = renderToStaticMarkup(<Tabs value="a"><TabsContent value="a" className="p-2">x</TabsContent></Tabs>);
  expect(body).toContain(`flex-1 outline-none ${FADE_IN} p-2`);
  const html = renderToStaticMarkup(<LibraryToolbarTabPanels open="presets" panels={{ presets: <i /> }} keepMounted={[]} />);
  expect(html.match(/<section/g)).toHaveLength(1);
  expect(html.split(FADE_IN)).toHaveLength(2);
  // The Library's bulk bar is display: none through `hidden` while no row is selected, so it shows again with the fade and hides at once.
  const library = readFileSync(new URL("../src/pages/Library.tsx", import.meta.url), "utf8");
  expect(library).toMatch(/hidden=\{!bulkShown\} data-bulk-bar\s+className=\{cn\("cm-nav-panel [^"]*", FADE_IN\)\}/);
});

test("Deck A comes in from the left as Deck B does from the right, with a plain fade under reduced motion", () => {
  const dock = read("../src/components/DeckDock.tsx");
  expect(dock).toMatch(/<div className="cm-deck-enter-a min-w-0 flex-1">\s*<MiniPlayer deck="A"/);
  expect(dock).toMatch(/<div className="cm-deck-enter min-w-0 flex-1">\s*<MiniPlayer deck="B"/);
  const css = read("../src/styles/deck.css");
  expect(css).toContain(".cm-deck-enter { @starting-style { opacity: 0; transform: translateX(12px); } }");
  expect(css).toContain(".cm-deck-enter-a { @starting-style { opacity: 0; transform: translateX(-12px); } }");
  expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.cm-deck-enter, \.cm-deck-enter-a \{\s*transition: opacity 120ms var\(--ease-out\);\s*@starting-style \{ opacity: 0; transform: none; \}/);
  expect(read("../src/index.css")).toContain(":root[data-reduce-motion] :is(.cm-deck-enter, .cm-deck-enter-a) { transition: opacity 120ms var(--ease-out); @starting-style { opacity: 0; transform: none; } }");
});
