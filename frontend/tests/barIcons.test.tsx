// The top bar and Library use the same Tabler glyphs, path for path, and play them on hover and on a click.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { BAR_ICON_SHAPES, BarIcon, roundedRect } from "../src/components/layout/BarIcons";
import type { Shape } from "../src/components/layout/NavIcons";
import {
  Activity, ArrowBackUp, ArrowUpDown, AudioWaveform, ChartLine, Checklist, ClipboardCheck, Clusters, Compass, Copy, Download,
  Heart, HistoryIcon, Link2, List, ListCheck, ListFilter, ListPlus, Moon, Palette, PanelLeft, PanelRight, Pencil, Piano,
  Play, Plus, Puzzle, Repeat, Replace, Save, Scan, Search, SettingsIcon, SkipForward, SlidersHorizontal, Spline, SplitView,
  Sun, Tags, TextSpellcheck, Trash2, Volume2, Wrench, X, Zap, type AppIcon,
} from "../src/lib/icons";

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

describe("the top bar and Library's animated glyphs", () => {
  test("a Tabler icon's shape is that icon, path for path", () => {
    const tabler: Array<[string, AppIcon]> = [["Palette", Palette], ["Sun", Sun], ["Moon", Moon], ["Volume2", Volume2], ["Repeat", Repeat],
      ["Compass", Compass], ["AudioWaveform", AudioWaveform], ["SettingsIcon", SettingsIcon], ["Search", Search],
      ["Activity", Activity], ["ChartLine", ChartLine], ["Clusters", Clusters], ["Copy", Copy], ["Replace", Replace],
      ["HistoryIcon", HistoryIcon], ["List", List], ["ListFilter", ListFilter], ["Piano", Piano], ["Puzzle", Puzzle],
      ["ClipboardCheck", ClipboardCheck], ["Tags", Tags], ["TextSpellcheck", TextSpellcheck], ["Wrench", Wrench], ["Zap", Zap],
      ["Scan", Scan], ["Save", Save], ["Plus", Plus], ["Link2", Link2],
      ["ListPlus", ListPlus], ["Pencil", Pencil], ["Spline", Spline], ["ArrowUpDown", ArrowUpDown],
      ["Checklist", Checklist], ["ListCheck", ListCheck], ["Download", Download], ["Trash2", Trash2],
      ["SkipForward", SkipForward], ["SlidersHorizontal", SlidersHorizontal], ["ArrowBackUp", ArrowBackUp], ["Play", Play], ["X", X]];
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
      ["../src/components/RecordingControls.tsx", '<RecDot ref={glyph.icon} />'],
      ["../src/components/layout/AppearanceControls.tsx", '<BarIcon ref={glyph.icon} icon={Volume2} className="size-4" />'],
      ["../src/components/layout/TopBar.tsx", '<BarIcon ref={glyph.icon} icon={AudioWaveform} className="size-4 shrink-0 text-cm-cyan" />'],
    ]) {
      expect(read(file)).toContain(mark);
      expect(read(file)).toContain("{...glyph.hover}");
    }
  });

  test("the idle REC dot swells once and returns to rest, with motion disabled when requested", async () => {
    const source = read("../src/components/layout/BarIcons.tsx");
    const dot = source.slice(source.indexOf("export const RecDot"), source.indexOf("/** One top-bar glyph"));
    expect(dot).toContain("const controls = useAnimationControls()");
    expect(dot).toContain("const still = useReducedMotionConfig()");
    expect(dot).toContain('play: () => { if (!still) void controls.start("animate"); },');
    expect(dot).toContain('rest: () => { void controls.start("normal"); },');
    expect(source).toContain("normal: { scale: 1, opacity: 0.7 }");
    expect(source).toMatch(/scale: \[1, 1\.6, 0\.9, 1\], opacity: \[0\.7, 1, 0\.7\], transition: \{ duration: 0\.6\b/);
    const { RecDot } = await import("../src/components/layout/BarIcons");
    const html = renderToString(<RecDot />);
    expect(html).toMatch(/<span aria-hidden="true"[^>]*class="size-\[8px\] shrink-0 rounded-full bg-cm-rose"[^>]*style="opacity:0\.7/);
  });

  test("the Library plays the switcher and floating glyphs without changing their click targets", () => {
    const switcher = read("../src/components/library/LibraryViewSwitch.tsx");
    expect(switcher).toContain('{...glyph.hover} onClick={event => { glyph.play(); onClick?.(event); }}');
    expect(switcher).toContain('<BarIcon ref={glyph.icon} icon={icon} className="relative mx-auto size-[18px]" />');
    const library = read("../src/pages/Library.tsx");
    for (const [glyph, icon, action] of [
      ["searchGlyph", "Search", "suggest.inputRef.current?.focus();"],
    ]) {
      expect(library).toContain(`{...${glyph}.hover}`);
      expect(library).toContain(`onClick={() => { ${glyph}.play(); ${action} }}`);
      expect(library).toContain(`<BarIcon ref={${glyph}.icon} icon={${icon}}`);
    }
    expect(library).toContain('{...presetsGlyph.hover} onMouseDown={searchOpen ? event => event.preventDefault() : undefined} onClick={togglePresets}');
    expect(library).toMatch(/const togglePresets = \(\) => \{\s*presetsGlyph\.play\(\);/);
    expect(library).toContain('<BarIcon ref={presetsGlyph.icon} icon={ListFilter}');
    const actions = read("../src/components/library/LibraryActionFabs.tsx");
    expect(actions).toContain('<BarIcon ref={glyph.icon} icon={icon}');
    expect(actions).toContain("{...(disabledReason === undefined ? glyph.hover : undefined)}");
    expect(actions).toContain("onClick={() => { glyph.play(); onClick(); }}");
    expect(actions).toContain("icon={Scan}");
    expect(actions).toContain("icon={Save}");
    expect(actions).toContain("onClick={() => void scanForNewMusic()}");
    expect(actions).toContain("onClick={onSave}");
  });
});
