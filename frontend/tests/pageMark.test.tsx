// The faint brand symbol behind three pages.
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
  // The plain mark stands in until the neon chunk is in (a server render never has it).
  expect(html).toContain("cm-page-mark");
  expect(html).toContain("opacity-[0.07]");
});

test("the mark is a neon tube that rests faint, lights round the pointer and draws nothing at rest", () => {
  const mark = read("../src/components/layout/PageMark.tsx");
  // Its own chunk, with the plain mark as the fallback and where WebGL2 is missing.
  expect(mark).toContain('const NeonLogo = lazy(() => import("../ui/NeonLogo"));');
  expect(mark).toContain("<Suspense fallback={still}>");
  expect(mark).toContain("onUnsupported={() => setPlain(true)}");
  // No idle drift (a frame loop that never ends), one flare when it appears, and the resting strength of the plain mark.
  expect(mark).toContain('idle="none" igniteOnClick={false} igniteOnShow');
  expect(mark).toContain("restOpacity={neon.rest / neon.lit}");
  expect(mark).toContain('dark: { ink: "#ffffff", rest: 0.07,');
  expect(mark).toContain('light: { ink: "#14161a", rest: 0.05,');
  const neon = read("../src/components/ui/NeonLogo.tsx");
  // Nothing in it is positioned: a positioned box would paint over the page that shares the mark's grid cell.
  expect(neon).not.toMatch(/className=[^\n]*\b(relative|absolute|fixed)\b/);
  expect(neon).toContain("float alpha = mix(grey * uRest, heat.a, m) * uOpacity;");
  // The unlit ink's edge, matched to the plain mark in WebKit: upstream's 70 / 45 drew every line 2 to 3 px wider.
  expect(neon).toContain("float grey = clamp((f * 255.0 - 155.0) / 55.0, 0.0, 1.0);");
  // The app's «Μειωμένη κίνηση» is handed down, so a change reaches the mark while it is on the page (neonRest.test.tsx).
  expect(mark).toContain('const [reduceMotion] = usePref("reduceMotion");');
  // At rest the plain mark stands in the canvas's place; it starts there too, so the mark never fades out to grow in.
  expect(mark).toContain("intro={false} plain={still} still={reduceMotion}");
  // The loop runs on only while something settles, and never while the page is hidden.
  expect(neon).toContain("if (settling) raf = requestAnimationFrame(frame);");
  expect(neon).toContain("if (!alive || !visible || document.hidden || lost) return;");
  expect(neon).toContain("5427a690fb5f489113f83cbfbde0f29e7f345e0c");
});

test("it stands before <main> in the shell, so the page paints over it, and is drawn from the logo's vector", () => {
  const shell = read("../src/components/layout/AppShell.tsx");
  expect(shell).toMatch(/<PageMark decksTop=\{decksTop\} \/>\s*<main ref=\{mainRef\}/);
  // Unpositioned: a positioned box would paint over the page instead of under it.
  expect(read("../src/components/layout/PageMark.tsx")).not.toMatch(/className="[^"]*\b(relative|absolute|fixed)\b/);
  expect(read("../src/index.css")).toContain('mask: url("/logo-mark.svg") center / contain no-repeat;');
});
