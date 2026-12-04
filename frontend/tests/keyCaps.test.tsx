import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { Keys, shortcutKeys } from "../src/components/ui/KeyboardHint";
import { TipWithKey } from "../src/components/ui/PanelToggle";
import { navBarShortcutText } from "../src/lib/navBarState";
import { rightPanelShortcutText } from "../src/lib/pagePanels";

const caps = (html: string) => [...html.matchAll(/<kbd[^>]*>([^<]*)<\/kbd>/g)].map(match => match[1]);

test("a shortcut is one cap per key, never a modifier and a letter in one cap", () => {
  expect(shortcutKeys("⌘B")).toEqual(["⌘", "B"]);
  expect(shortcutKeys("⌘.")).toEqual(["⌘", "."]);
  expect(shortcutKeys("⇧⌘K")).toEqual(["⇧", "⌘", "K"]);
  expect(shortcutKeys("Ctrl+B")).toEqual(["Ctrl", "B"]);
  expect(shortcutKeys("Ctrl + .")).toEqual(["Ctrl", "."]);
  expect(shortcutKeys("Ctrl++")).toEqual(["Ctrl", "+"]);
  expect(shortcutKeys("Esc")).toEqual(["Esc"]);
  expect(shortcutKeys("J ↓")).toEqual(["J ↓"]);
  // Every shortcut text the app builds splits into more than one cap.
  for (const mac of [true, false]) for (const text of [navBarShortcutText(mac), rightPanelShortcutText(mac)]) {
    expect(shortcutKeys(text).length).toBe(2);
    expect(caps(renderToStaticMarkup(<Keys combo={text} />))).toEqual(shortcutKeys(text));
  }
});

test("the ⌘ cap is set in the system's font, a letter's in the mono", () => {
  const html = renderToStaticMarkup(<TipWithKey shortcut="⌘B">Απόκρυψη μπάρας πλοήγησης</TipWithKey>);
  expect(caps(html)).toEqual(["⌘", "B"]);
  const [glyph, letter] = [...html.matchAll(/<kbd class="([^"]*)">/g)].map(match => match[1]);
  expect(glyph).toContain("cm-key-glyph");
  expect(letter).not.toContain("cm-key-glyph");
  expect(letter).toContain("font-mono");
  expect(readFileSync(new URL("../src/index.css", import.meta.url), "utf8")).toMatch(/\.cm-key-glyph \{ font-family: system-ui/);
});

test("no source file puts a modifier glyph and a key into one cap", () => {
  const glob = new Bun.Glob("**/*.tsx");
  const joined: string[] = [];
  for (const file of glob.scanSync(new URL("../src", import.meta.url).pathname)) {
    const text = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
    if (/<Kbd[^>]*>\s*[⌘⌥⇧⌃][^<\s]/.test(text) || /<Kbd[^>]*>\{[a-zA-Z.]*[sS]hortcut[a-zA-Z.]*\}<\/Kbd>/.test(text)) joined.push(file);
  }
  expect(joined).toEqual([]);
});
