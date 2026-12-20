// .claude/rules/whole-pixels.md: the owner's displays are 1x, and half a pixel of offset or size draws a picture soft.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the start screen's emblem is set in whole pixels, with no transform and no flex centring", () => {
  const page = read("../native/startup/index.html");
  // Measured in a WKWebView at 1x on 2026-12-20: 92% of 326 px, translated by half, was 299.9 px at y 165.5 and soft.
  expect(page).toContain(".mark img { position: absolute; inset: 0; margin: auto; -webkit-user-drag: none; }");
  expect(page).toContain(".mark > img { width: 200px; height: 200px; }");
  expect(page).toContain('body:not([data-state="error"]) .mark > img { width: 300px; height: 300px; }');
  // The old rule: a percentage size and a half-way translate. (The blurred glow copy keeps its 71%: it is a blur.)
  expect(page.includes("width: 92%; height: 92%; transform: translate(-50%, -50%)")).toBe(false);
  // The large stage is laid out from its top; centred, the symbol stood on half a pixel and moved with the texts.
  expect(page).toMatch(/body:not\(\[data-state="error"\]\) \.stage \{[^}]*justify-content: flex-start; padding: 112px 56px 40px; \}/);
});

test("the About emblem is rounded to whole pixels and placed from its box's corner", () => {
  const css = read("src/styles/about.css");
  const rule = css.slice(css.indexOf(".cm-about-emblem, .cm-about-emblem-glow {"), css.indexOf(".cm-about-emblem-glow { filter"));
  for (const part of ["left: round(calc(var(--about-mark) * -0.06), 1px);", "top: round(calc(var(--about-mark) * -0.06), 1px);",
    "width: round(calc(var(--about-mark) * 1.12), 1px);", "height: round(calc(var(--about-mark) * 1.12), 1px);"]) expect(rule).toContain(part);
  expect(rule).not.toContain("translate");
});

test("the rule is binding in the root guide and listed in the rules index", () => {
  expect(read("../AGENTS.md")).toContain("**Whole pixels, without exception.**");
  expect(read("../docs/AGENT_REFERENCE.md")).toContain("[whole-pixels](../.claude/rules/whole-pixels.md)");
});

test("the coverage tiles of «Ενοποιημένη συλλογή» stand in three whole-pixel columns", () => {
  // Measured in a WKWebView at 1x on 2026-12-20: equal thirds of a 1441 px window were 426.33 px wide.
  const page = read("src/pages/UnifiedLibrary.tsx");
  expect(page).toContain('className="grid gap-3 sm:grid-cols-[repeat(3,round(down,calc((100%_-_24px)/3),1px))]"');
  expect(page).not.toContain('className="grid gap-3 sm:grid-cols-3"');
});
