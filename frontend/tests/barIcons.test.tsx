// The top bar's animated icons (components/layout/BarIcons.tsx): each one is the glyph the bar showed before, path for
// path, and its buttons play it on hover and on a click.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { BAR_ICON_SHAPES, BarIcon, roundedRect } from "../src/components/layout/BarIcons";
import type { Shape } from "../src/components/layout/NavIcons";
import { AudioWaveform, Compass, Heart, Moon, Palette, PanelLeft, PanelRight, Repeat, Search, SettingsIcon, SplitView, Sun, Volume2, type AppIcon } from "../src/lib/icons";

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
const shapeOf = (icon: AppIcon) => {
  const shape = BAR_ICON_SHAPES.get(icon);
  if (!shape) throw new Error("no shape");
  return shape;
};

describe("the top bar's animated glyphs", () => {
  test("a Tabler icon's shape is that icon, path for path", () => {
    const tabler: Array<[string, AppIcon]> = [["Palette", Palette], ["Sun", Sun], ["Moon", Moon], ["Volume2", Volume2], ["Repeat", Repeat],
      ["Compass", Compass], ["AudioWaveform", AudioWaveform], ["SettingsIcon", SettingsIcon], ["Search", Search]];
    for (const [alias, icon] of tabler) expect(paths(shapeOf(icon)).sort(), alias).toEqual(tablerPaths(tablerName(alias)).sort());
  });

  test("the app's own panel glyphs are drawn from the numbers of lib/panelIcons.tsx", () => {
    // Each <rect> of the still glyph as the path the animated one draws, and each <path> as it is.
    const drawn = (icon: AppIcon) => {
      const Icon = icon;
      const html = renderToString(<Icon />);
      const rects = [...html.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="([\d.]+)"/g)]
        .map(m => roundedRect(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])));
      return [...rects, ...[...html.matchAll(/<path d="([^"]+)"/g)].map(m => m[1])];
    };
    for (const icon of [PanelLeft, PanelRight, SplitView]) {
      expect(drawn(icon).length).toBeGreaterThanOrEqual(2);
      expect(paths(shapeOf(icon)).sort()).toEqual(drawn(icon).sort());
    }
    // The bar is filled, as in the still glyph.
    const html = renderToString(<BarIcon icon={PanelLeft} />);
    expect(html).toMatch(/<path d="M7 7\.6[^"]*" fill="currentColor" stroke="none"/);
  });

  test("an icon with no shape is drawn as itself and nudged whole", () => {
    expect(BAR_ICON_SHAPES.has(Heart)).toBe(false);
    const html = renderToString(<BarIcon icon={Heart} nudge={-1} />);
    expect(html).toContain('<span class="inline-flex"');
    for (const d of tablerPaths(tablerName("Heart"))) expect(html).toContain(`d="${d}"`);
  });

  test("still under reduced motion, nothing at rest, and played by the button on hover and on a click", () => {
    const source = read("../src/components/layout/BarIcons.tsx");
    expect(source).toContain('play: () => { if (!still) void controls.start("animate"); },');
    expect(source).not.toMatch(/requestAnimationFrame|setInterval|repeat:/);
    expect(source).toContain("hover: { onMouseEnter: play, onMouseLeave: () => icon.current?.rest() }");
    const toggle = read("../src/components/ui/PanelToggle.tsx");
    expect(toggle).toContain("onClick={() => { glyph.play(); onToggle(); }} {...glyph.hover}");
    expect(toggle).toContain('<BarIcon ref={glyph.icon} icon={Icon} nudge={side === "left" ? -1 : 1} />');
    for (const [file, mark] of [
      ["../src/components/ui/ThemeToggle.tsx", '<BarIcon ref={glyph.icon} icon={isDark ? Sun : Moon} className="h-4 w-4" />'],
      ["../src/components/AutomixBarButton.tsx", '<BarIcon ref={glyph.icon} icon={Repeat} className="size-[16px]" />'],
      ["../src/components/layout/AppearanceControls.tsx", '<BarIcon ref={glyph.icon} icon={Volume2} className="size-4" />'],
      ["../src/components/layout/TopBar.tsx", '<BarIcon ref={glyph.icon} icon={AudioWaveform} className="size-4 shrink-0 text-cm-cyan" />'],
    ]) {
      expect(read(file)).toContain(mark);
      expect(read(file)).toContain("{...glyph.hover}");
    }
  });
});
