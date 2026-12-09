import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { KeyCodePill, KEY_MATCH_TITLE } from "../src/components/ui/KeyBadge";

// lib/activeDeckKey.ts imports the player, which does not load under bun test, so its rule is checked by reading the source.
const source = readFileSync(new URL("../src/lib/activeDeckKey.ts", import.meta.url), "utf8");

describe("the key pill's match line", () => {
  test("a matching key carries the dashed outline and says so; any other pill is as before", () => {
    const plain = renderToStaticMarkup(createElement(KeyCodePill, { keyText: "8A" }));
    const match = renderToStaticMarkup(createElement(KeyCodePill, { keyText: "8A", match: true }));
    expect(plain).not.toContain("outline-dashed");
    expect(plain).not.toContain("data-key-match");
    expect(match).toContain("outline-dashed");
    expect(match).toContain("data-key-match");
    expect(match).toContain(KEY_MATCH_TITLE);
    expect(match.replace(/ data-key-match="true"| title="[^"]*"| outline-[^\s"]+/g, "")).toBe(plain.replace(/ title="[^"]*"/g, ""));
  });
  test("an uncertain key that matches keeps its own look and gains the line", () => {
    const match = renderToStaticMarkup(createElement(KeyCodePill, { keyText: "8A", uncertain: true, match: true }));
    expect(match).toContain('data-key-pill="unsure"');
    expect(match).toContain("outline-dashed");
  });
});

describe("which deck the lists match against", () => {
  test("the last playing deck first, then the deck loaded last, then the one that holds a track", () => {
    expect(source).toContain("if (lastPlaying && loaded[lastPlaying]) return lastPlaying;");
    expect(source).toContain('return at("B") > at("A") ? "B" : "A";');
    expect(source).toContain("if (held.length < 2) return held[0] ?? null;");
  });
  test("both lists pass the key to their table", () => {
    for (const page of ["Library", "SetBuilder"]) {
      const text = readFileSync(new URL(`../src/pages/${page}.tsx`, import.meta.url), "utf8");
      expect(text).toContain("matchKey={deckKey}");
    }
  });
});
