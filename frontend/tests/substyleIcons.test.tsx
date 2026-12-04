import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { SUBSTYLE_HUE, SUBSTYLE_ICON, substyleColor } from "../src/lib/icons";
import { ProfileSelect } from "../src/components/ProfileSelect";
import { TooltipProvider } from "../src/components/ui/tooltip";

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

// ProfileEditor.tsx does not load under bun test: its list is read from the source.
const substyles = (): string[] => {
  const list = /export const SUBSTYLES = \[([^\]]+)\]/.exec(src("components/ProfileEditor.tsx"));
  if (!list) throw new Error("UNKNOWN: SUBSTYLES not found in ProfileEditor.tsx");
  return [...list[1].matchAll(/"([^"]+)"/g)].map(match => match[1]);
};

describe("sub-genre glyphs", () => {
  test("every pickable sub-genre has exactly one glyph, and no glyph is left over", () => {
    const keys = substyles();
    expect(keys.length).toBeGreaterThan(0);
    expect(Object.keys(SUBSTYLE_ICON).sort()).toEqual([...keys].sort());
  });

  test("each is a 24 px line drawing in the text colour, and no two are the same drawing", () => {
    const drawn = Object.entries(SUBSTYLE_ICON).map(([key, Icon]) => {
      const html = renderToStaticMarkup(<Icon className="size-4" />);
      expect(html).toContain('viewBox="0 0 24 24"');
      expect(html).toContain('stroke="currentColor"');
      expect(html).toContain(`data-substyle-icon="${key}"`);
      expect(html).toContain('class="size-4"');
      return html.replace(/data-substyle-icon="[^"]+"/, "");
    });
    expect(new Set(drawn).size).toBe(drawn.length);
  });

  test("each sub-genre has a hue of its own, at least 20 degrees from every other, in the theme's lightness and chroma", () => {
    const keys = substyles();
    expect(Object.keys(SUBSTYLE_HUE).sort()).toEqual([...keys].sort());
    const hues = Object.values(SUBSTYLE_HUE);
    for (const [i, a] of hues.entries()) for (const b of hues.slice(i + 1)) {
      const apart = Math.abs(a - b) % 360;
      expect(Math.min(apart, 360 - apart)).toBeGreaterThanOrEqual(20);
    }
    expect(substyleColor("forest")).toBe("oklch(var(--cm-substyle-ink) 150)");
    expect(substyleColor("an older value")).toBeUndefined();
    // Both themes define the ink, the light one darker.
    const inks = [...src("index.css").matchAll(/--cm-substyle-ink: (0\.\d+) (0\.\d+);/g)].map(match => Number(match[1]));
    expect(inks.length).toBe(2);
    expect(inks[1]).toBeLessThan(inks[0]);
  });

  test("a glyph is drawn in its sub-genre's colour unless given one", () => {
    const Forest = SUBSTYLE_ICON.forest;
    expect(renderToStaticMarkup(<Forest />)).toContain("color:oklch(var(--cm-substyle-ink) 150)");
    expect(renderToStaticMarkup(<Forest color="inherit" />)).toContain("color:inherit");
  });

  test("the module takes its types from lib/icons and no glyph from the pack", () => {
    expect(src("lib/substyleIcons.tsx")).not.toMatch(/from "(lucide-react|@tabler\/icons-react)"/);
  });

  test("the profile select hands a glyph to its options only when given the map", () => {
    const info = { goa: { bpm: "135–150", description: "…" } };
    const render = (icons?: typeof SUBSTYLE_ICON) => renderToStaticMarkup(
      <TooltipProvider><ProfileSelect label="Υποείδος" value="goa" options={["goa"]} info={info} icons={icons} onChange={() => {}} /></TooltipProvider>,
    );
    // The closed select renders its label row and trigger only; the callers pass the map.
    expect(render(SUBSTYLE_ICON)).toContain("Υποείδος");
    expect(render()).toContain("Υποείδος");
    for (const file of ["components/DjRatingPanel.tsx", "pages/TaggingQueue.tsx"]) expect(src(file)).toContain("icons={SUBSTYLE_ICON}");
    const select = src("components/ProfileSelect.tsx");
    expect(select).toContain('mark(o, "size-4") ?? <Info className="h-3 w-3" />');
    expect(select).toContain('mark(key, "size-3.5 shrink-0")');
    // The closed select shows the chosen value's glyph.
    expect(render(SUBSTYLE_ICON)).toContain('data-substyle-icon="goa"');
    expect(render()).not.toContain("data-substyle-icon");
  });
});
