// The owner's picture behind three pages, with its glow on a second picture behind it.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { PageMark, hasPageMark } from "../src/components/layout/PageMark";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (path: string) => renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><PageMark /></MemoryRouter>);

test("the mark stands behind the Library, Set Builder and the tagging page, and nowhere else", () => {
  for (const path of ["/library", "/sets", "/sets/12", "/tag"]) expect(hasPageMark(path)).toBe(true);
  for (const path of ["/dashboard", "/artists", "/glossary", "/history", "/settings", "/tags", "/library-x"]) expect(hasPageMark(path)).toBe(false);
  expect(at("/artists")).toBe("");
  const html = at("/library");
  // Decoration only: hidden from assistive tech, no pointer, in the page's own grid cell.
  expect(html).toContain('aria-hidden="true"');
  expect(html).toContain("pointer-events-none");
  expect(html).toContain("[grid-area:2/2]");
  // The picture itself is always there (a server render never has the neon chunk); index.css gives it its strength.
  expect(html).toContain('src="/page-mark.webp"');
  expect(html).toContain("cm-page-mark-picture");
});

test("the glow is a second picture behind the first, shown only while lit, and the picture is stronger meanwhile", () => {
  const mark = read("../src/components/layout/PageMark.tsx");
  // Its own chunk; the picture alone shows until it is in and where WebGL2 is missing.
  expect(mark).toContain('const NeonLogo = lazy(() => import("../ui/NeonLogo"));');
  expect(mark).toContain("<Suspense fallback={null}>");
  expect(mark).toContain("onUnsupported={() => setPlain(true)}");
  expect(mark).toContain("{!plain && (");
  // The glow is drawn from the halo of the picture's coloured lines, and unlit it draws nothing.
  expect(mark).toContain('<NeonLogo src="/page-mark-glow.png"');
  expect(mark).toContain("restOpacity={0}");
  // It comes first in the mark's box, so the picture lies over it (the owner, 2026-12-20: "a glow not on it but on a
  // 2nd picture that appears behind it").
  expect(mark.indexOf("cm-page-mark-glow")).toBeLessThan(mark.indexOf('src="/page-mark.webp"'));
  // No idle drift (a frame loop that never ends) and one flare when it appears.
  expect(mark).toContain('idle="none" igniteOnClick={false} igniteOnShow');
  expect(mark).toContain("dark: { lit: 1,");
  expect(mark).toContain("light: { lit: 0.55,");
  // The picture: 40% at rest and 50% while the glow shows, 10% and 30% in the light theme (his numbers).
  const css = read("../src/index.css");
  expect(css).toContain(".cm-page-mark-picture { opacity: 0.4; transition: opacity 600ms ease; }");
  expect(css).toContain(':is(.light, [data-theme="light"]) .cm-page-mark-picture { opacity: 0.1; }');
  expect(css).toContain(".cm-page-mark-glow:has([data-lit]) + div > .cm-page-mark-picture { opacity: 0.5; }");
  expect(css).toContain(':is(.light, [data-theme="light"]) .cm-page-mark-glow:has([data-lit]) + div > .cm-page-mark-picture { opacity: 0.3; }');
  const neon = read("../src/components/ui/NeonLogo.tsx");
  // Nothing in it is positioned: a positioned box would paint over the page that shares the mark's grid cell.
  expect(neon).not.toMatch(/className=[^\n]*\b(relative|absolute|fixed)\b/);
  expect(neon).toContain("float alpha = mix(grey * uRest, heat.a, m) * uOpacity;");
  // It says on its root when its canvas shows, which is what the CSS above follows.
  expect(neon).toContain("if (lit) containerRef.current?.setAttribute('data-lit', '');");
  // The unlit ink's edge, matched to the plain mark in WebKit: upstream's 70 / 45 drew every line 2 to 3 px wider.
  expect(neon).toContain("float grey = clamp((f * 255.0 - 155.0) / 55.0, 0.0, 1.0);");
  // The app's «Μειωμένη κίνηση» is handed down, so a change reaches the mark while it is on the page (neonRest.test.tsx).
  expect(mark).toContain('const [reduceMotion] = usePref("reduceMotion");');
  // At rest the canvas is out of the layout (an empty stand-in takes its place); it starts there, with no grow-in.
  expect(mark).toContain("intro={false} plain={<span />} still={reduceMotion}");
  // The loop runs on only while something settles, and never while the page is hidden.
  expect(neon).toContain("if (settling) raf = requestAnimationFrame(frame);");
  expect(neon).toContain("if (!alive || !visible || document.hidden || lost) return;");
  expect(neon).toContain("5427a690fb5f489113f83cbfbde0f29e7f345e0c");
});

test("it stands before <main> in the shell, so the page paints over it, and both layers share one grid cell", () => {
  const shell = read("../src/components/layout/AppShell.tsx");
  expect(shell).toMatch(/<PageMark decksTop=\{decksTop\} \/>\s*<main ref=\{mainRef\}/);
  // Unpositioned: a positioned box would paint over the page instead of under it.
  expect(read("../src/components/layout/PageMark.tsx")).not.toMatch(/className="[^"]*\b(relative|absolute|fixed)\b/);
  expect(read("../src/components/layout/PageMark.tsx").match(/\[grid-area:1\/1\]/g)).toHaveLength(2);
});
