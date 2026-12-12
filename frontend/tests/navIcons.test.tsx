// The nav bar's animated icons (components/layout/NavIcons.tsx): each one is the Tabler glyph the bar listed for its
// page, path for path, so the bar still matches the rest of the app; and the bar plays them on hover and on a click.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { AnimatedNavIcon, NAV_ICON_SHAPES, SEARCH_SHAPE, type Shape } from "../src/components/layout/NavIcons";
import { NavBarEntries, type NavBarGroup } from "../src/components/layout/NavBar";
import { Search, ClipboardCheck } from "../src/lib/icons";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const paths = (shape: Shape): string[] => shape.flatMap(part => ("parts" in part ? paths(part.parts) : [part.d]));
const tablerPaths = (name: string) =>
  [...read(`../node_modules/@tabler/icons-react/dist/esm/icons/Icon${name}.mjs`).matchAll(/"d": "([^"]+)"/g)].map(m => m[1]);
const icons = read("../src/lib/icons.ts");
const tablerName = (alias: string) => {
  const found = icons.match(new RegExp(`Icon(\\w+) as ${alias}\\b`));
  if (!found) throw new Error(`no Tabler icon for ${alias} in lib/icons.ts`);
  return found[1];
};

describe("the animated nav glyphs", () => {
  const sidebar = read("../src/components/layout/Sidebar.tsx");
  const routes = [...sidebar.matchAll(/to: "(\/[a-z]+)"[\s\S]*?icon: (\w+)/g)].map(m => ({ to: m[1], alias: m[2] }));

  test("every page the bar lists has one, drawn with exactly the Tabler icon the bar lists for it", () => {
    expect(routes.length).toBeGreaterThanOrEqual(10);
    for (const { to, alias } of routes) {
      expect(NAV_ICON_SHAPES[to], to).toBeDefined();
      // The same paths; a part grouped for its motion may draw in another order (one stroke colour, no fills).
      expect(paths(NAV_ICON_SHAPES[to]).sort(), to).toEqual(tablerPaths(tablerName(alias)).sort());
    }
    expect(Object.keys(NAV_ICON_SHAPES).sort()).toEqual(routes.map(r => r.to).sort());
    expect(paths(SEARCH_SHAPE).sort()).toEqual(tablerPaths(tablerName("Search")).sort());
  });

  test("rating uses the half star in the nav, the palette and the rating page heading", () => {
    expect(routes.find(route => route.to === "/tag")?.alias).toBe("ClipboardCheck");
    expect(read("../src/components/CommandPalette.tsx")).toContain('to: "/tag", label: "Χαρακτηρισμός tracks", icon: ClipboardCheck');
    expect(read("../src/pages/TaggingQueue.tsx")).toMatch(/<PageHeader\s+icon=\{ClipboardCheck\}\s+title="Χαρακτηρισμός tracks"/);
  });

  test("drawn at the app's stroke and hidden from assistive tech, at rest", () => {
    const html = renderToString(<AnimatedNavIcon shape={NAV_ICON_SHAPES["/settings"]} className="size-6.75" />);
    expect(html).toContain('stroke-width="1.5"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('class="size-6.75"');
    for (const d of paths(NAV_ICON_SHAPES["/settings"])) expect(html).toContain(`d="${d}"`);
  });

  test("they stay still under reduced motion, OS or in-app, and play only when asked", () => {
    const source = read("../src/components/layout/NavIcons.tsx");
    expect(source).toContain("const still = useReducedMotionConfig();");
    expect(source).toContain('play: () => { if (!still) void controls.start("animate"); },');
    expect(source).not.toMatch(/requestAnimationFrame|setInterval|repeat:/);
  });
});

describe("the bar plays them", () => {
  const groups: NavBarGroup[] = [{ items: [{ to: "/tag", label: "Χαρακτηρισμός tracks", short: "Αξιολόγηση", icon: ClipboardCheck }] }];
  test("each item draws its page's animated glyph, search included", () => {
    const html = renderToString(<MemoryRouter initialEntries={["/tag"]}><NavBarEntries groups={groups} vertical onSearch={() => {}} /></MemoryRouter>);
    for (const d of [...paths(NAV_ICON_SHAPES["/tag"]), ...paths(SEARCH_SHAPE)]) expect(html).toContain(`d="${d}"`);
  });
  test("on hover, again on a click, and back to rest when the pointer leaves", () => {
    const bar = read("../src/components/layout/NavBar.tsx");
    expect(bar).toContain("onMouseEnter: () => play(key), onMouseLeave: () => handles.current.get(key)?.rest()");
    expect(bar).toContain("onClick={event => { play(item.to); openSettingsFromClick(event, item.to); }}");
    expect(bar).toContain('onClick={() => { play("search"); onSearch(); }}');
  });
});
