// The top bar's wordmark and its echoes (React Bits EchoText, adapted).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import EchoText from "../src/components/ui/EchoText";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the word is drawn once for readers and its echoes are decoration behind it", () => {
  const html = renderToStaticMarkup(<EchoText text="CrateMind" pinned echoes={6} faceClassName="cm-wordmark" className="cm-wordmark-type" />);
  expect(html.match(/data-echo-index="[1-6]"/g)).toHaveLength(6);
  expect(html.match(/aria-hidden="true"[^>]*data-echo-index/g)).toHaveLength(6);
  // The word itself is the last copy, on top, with the caller's paint.
  expect(html).toMatch(/cm-wordmark"[^>]*data-echo-index="0"[^>]*>CrateMind</);
  expect(html).toContain("cm-wordmark-type");
  // Every echo starts hidden: nothing shows until the effect runs.
  expect(html.match(/opacity:0/g)).toHaveLength(6);
});

test("under the app's reduced motion there are no echoes at all", () => {
  const html = renderToStaticMarkup(<EchoText text="CrateMind" pinned still echoes={6} />);
  expect(html).not.toMatch(/data-echo-index="[1-6]"/);
  expect(html).toContain(">CrateMind<");
});

test("pinned, the word never moves and no frame loop runs while the pointer rests", () => {
  const echo = read("../src/components/ui/EchoText.tsx");
  expect(echo).toContain("const spreadAmount = pinned && index > 0 ? state.spread * safeOffset * (index + 0.35) : 0;");
  expect(echo).toContain("(pinned ? activityGap > 0.002 : state.activity > 0.002) ||");
  expect(echo).toContain("if (!settled) wake();");
  expect(echo).toContain("5427a690fb5f489113f83cbfbde0f29e7f345e0c");
  // The top bar: echoes to the left (away from the meter), the app's own reduced-motion switch, and no pointer taken,
  // so the wordmark still drags the window.
  const bar = read("../src/components/layout/TopBar.tsx");
  expect(bar).toContain('<EchoText text="CrateMind" pinned still={reduceMotion} mode="both" direction="right"');
  expect(bar).toContain('clickBurst={false} echoColors={["var(--cm-cyan)", "var(--cm-violet)"]}');
  expect(bar).toContain('<div aria-hidden data-top-bar-wordmark className={cn("pointer-events-none flex shrink-0 items-center px-0.5", updating ? "hidden" : WORDMARK_TIERS.any)}>');
  // Large in a wide bar, the 16 px one where the large would run into the controller status, none in a narrow bar.
  // The large one is a row since 2026-12-07, so the version chip beside it centres on the word's box.
  expect(bar).toContain('<span data-wordmark-size="large" className={cn("cm-wordmark-big inline-flex items-center gap-[8px]", WORDMARK_TIERS.large)}>');
  expect(bar).toContain('<span data-wordmark-size="small" className={WORDMARK_TIERS.small}>');
  expect(bar).toContain('export const WORDMARK_TIERS = { large: "@max-[1515px]/topbar:hidden", small: "hidden text-base @max-[1515px]/topbar:block", any: "@max-[1040px]/topbar:hidden" } as const;');
  expect(bar.match(/<EchoText text="CrateMind" pinned still=\{reduceMotion\}/g)).toHaveLength(2);
  // Smaller than the bar since 2026-12-05, so the window's edge no longer cuts the letters' tops.
  expect(read("../src/index.css")).toContain(".cm-wordmark-big { font-size: 36px; line-height: 1; position: relative; top: 3px; }");
  expect(read("../src/index.css")).toContain('.cm-wordmark-type { font-family: "Geist Variable", var(--font-sans); font-weight: 800; letter-spacing: -0.02em; }');
});
