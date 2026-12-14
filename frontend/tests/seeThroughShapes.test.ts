// The generated see-through shapes (lib/seeThroughShapes.ts): the bars under the facts row, the Library's right
// corner and the dock's corner under the strip (the owner, 2026-12-12).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { chromeShapes, shapeLayers, shapePath, type ShapeFacts } from "../src/lib/seeThroughShapes";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
const facts = (over: Partial<ShapeFacts> = {}): ShapeFacts => ({
  radius: 14, factsRadius: 14, ultra: 0.04, keep: 0.6, meter: null, nextUp: null, facts: null, column: null, strip: null,
  sideColumn: true, junction: null, dock: null, dockWedge: false, dockWedgeRight: false, ...over,
});

describe("shape paths", () => {
  test("a rectangle, and the bit outside each rounded corner (its square less the corner's quarter disc)", () => {
    expect(shapePath({ kind: "rect", box: box(0, 10, 100, 62), alpha: 0.04 })).toBe("M0 10H100V62H0Z");
    const wedge = (corner: "tl" | "tr" | "bl" | "br") => shapePath({ kind: "wedge", corner, x: 100, y: 200, r: 14, alpha: 1 });
    // Each starts on the square's outer corner and its arc ends on the far end of the box's curve.
    expect(wedge("tl")).toBe("M100 200H114A14 14 0 0 0 100 214Z");
    expect(wedge("tr")).toBe("M100 200H114V214A14 14 0 0 0 100 200Z");
    expect(wedge("bl")).toBe("M100 214V200A14 14 0 0 0 114 214Z");
    expect(wedge("br")).toBe("M114 214H100A14 14 0 0 0 114 200Z");
    // A box rounded at all four corners (the lanes' screen), its radius never more than half a side.
    expect(shapePath({ kind: "round", box: box(10, 20, 110, 80), r: 14, alpha: 0 }))
      .toBe("M24 20H96A14 14 0 0 1 110 34V66A14 14 0 0 1 96 80H24A14 14 0 0 1 10 66V34A14 14 0 0 1 24 20Z");
    expect(shapePath({ kind: "round", box: box(0, 0, 100, 10), r: 14, alpha: 0 })).toContain("A5 5 0 0 1");
  });

  test("the two images: an opaque cut with even-odd holes, and a fill at each shape's own strength", () => {
    expect(shapeLayers(800, 600, [])).toBeNull();
    expect(shapeLayers(0, 600, [{ kind: "rect", box: box(0, 0, 10, 10), alpha: 1 }])).toBeNull();
    const layers = shapeLayers(800, 600, [
      { kind: "rect", box: box(0, 10, 100, 62), alpha: 0.04 },
      { kind: "rect", box: box(5, 5, 5, 9), alpha: 1 },           // no area: left out
      { kind: "wedge", corner: "tr", x: 86, y: 100, r: 14, alpha: 0.6 },
    ])!;
    const svg = (url: string) => decodeURIComponent(url.slice('url("data:image/svg+xml,'.length, -2));
    // Stretched, never letterboxed, and opaque past every edge: no see-through line along the window's edge.
    expect(svg(layers.cut)).toBe('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600" preserveAspectRatio="none"><path fill-rule="evenodd" d="M-16 -16H816V616H-16ZM0 10H100V62H0ZM86 100H100V114A14 14 0 0 0 86 100Z"/></svg>');
    expect(svg(layers.fill)).toContain('<path fill-opacity="0.04" d="M0 10H100V62H0Z"/><path fill-opacity="0.6" d="M86 100H100V114A14 14 0 0 0 86 100Z"/>');
  });

  test("the cut keeps the solid share everywhere but in the shapes, and a shape at 0 is only a hole", () => {
    const svg = (url: string) => decodeURIComponent(url.slice('url("data:image/svg+xml,'.length, -2));
    const shapes = [
      { kind: "rect" as const, box: box(0, 10, 100, 62), alpha: 0.04 },
      { kind: "round" as const, box: box(10, 100, 110, 160), r: 14, alpha: 0 },
    ];
    const layers = shapeLayers(800, 600, shapes, 0.92)!;
    expect(svg(layers.cut)).toContain('<path fill-rule="evenodd" fill-opacity="0.92" d="M-16 -16H816V616H-16ZM0 10H100V62H0ZM24 100H96A14');
    expect(svg(layers.fill)).toBe('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600" preserveAspectRatio="none"><path fill-opacity="0.04" d="M0 10H100V62H0Z"/></svg>');
    // At the whole share the cut is exactly the old one.
    expect(svg(shapeLayers(800, 600, shapes, 1)!.cut)).toContain('<path fill-rule="evenodd" d="M-16');
  });
});

describe("chromeShapes", () => {
  test("nothing to measure gives no shape", () => {
    expect(chromeShapes(facts())).toEqual({ shapes: [], stripOverDock: false, dockRightBare: false });
  });

  test("the bars under the facts row take the strip's strength, with the bits outside the row's bottom corners", () => {
    const { shapes } = chromeShapes(facts({ facts: box(0, 300, 1370, 376), meter: box(0, 376, 1370, 428), nextUp: box(0, 428, 1370, 474) }));
    expect(shapes).toEqual([
      { kind: "rect", box: box(0, 376, 1370, 428), alpha: 0.04 },
      { kind: "rect", box: box(0, 428, 1370, 474), alpha: 0.04 },
      { kind: "wedge", corner: "bl", x: 0, y: 362, r: 14, alpha: 0.04 },
      { kind: "wedge", corner: "br", x: 1356, y: 362, r: 14, alpha: 0.04 },
    ]);
    // A bar that does not stand right under the row (the panel at the bottom of the page) brings no corner bits.
    expect(chromeShapes(facts({ facts: box(0, 300, 1370, 376), nextUp: box(0, 500, 1370, 546) })).shapes).toHaveLength(1);
    expect(chromeShapes(facts({ facts: box(0, 300, 1370, 376) })).shapes).toEqual([]);
  });

  test("the bit outside the Library content's top right corner takes the side column's strength", () => {
    expect(chromeShapes(facts({ column: box(0, 474, 1370, 1038), keep: 0.3 })).shapes)
      .toEqual([{ kind: "wedge", corner: "tr", x: 1356, y: 474, r: 14, alpha: 0.3 }]);
    // At the window's edge it continues the bar right above it; without a bar there it keeps the columns' strength.
    const edge = { column: box(0, 474, 2400, 1038), sideColumn: false };
    expect(chromeShapes(facts({ ...edge, nextUp: box(0, 428, 2400, 474) })).shapes.at(-1))
      .toEqual({ kind: "wedge", corner: "tr", x: 2386, y: 474, r: 14, alpha: 0.04 });
    expect(chromeShapes(facts(edge)).shapes).toEqual([{ kind: "wedge", corner: "tr", x: 2386, y: 474, r: 14, alpha: 0.6 }]);
    expect(chromeShapes(facts({ ...edge, sideColumn: true, nextUp: box(0, 428, 2400, 474) })).shapes.at(-1)).toMatchObject({ alpha: 0.6 });
  });

  test("the notch between the table's and the split's rounded corners shows what stands right over it", () => {
    const column = box(44, 474, 2070, 1038);
    const notch = (over: Partial<ShapeFacts> = {}) => chromeShapes(facts({ column, junction: 1090, ...over })).shapes.filter(shape => shape.kind === "wedge" && shape.x !== 2056);
    expect(notch()).toEqual([
      { kind: "wedge", corner: "tr", x: 1076, y: 474, r: 14, alpha: 0.6 },
      { kind: "wedge", corner: "tl", x: 1090, y: 474, r: 14, alpha: 0.6 },
    ]);
    expect(notch({ nextUp: box(0, 428, 2070, 474) }).map(shape => shape.alpha)).toEqual([0.04, 0.04]);
    expect(chromeShapes(facts({ column })).shapes).toHaveLength(1);
  });

  test("the bit outside the dock's top right corner is see-through like the dock, wherever the page's ground filled it", () => {
    const dock = box(0, 1038, 2070, 1300);
    expect(chromeShapes(facts({ dock, dockWedgeRight: true }))).toEqual({
      shapes: [{ kind: "wedge", corner: "tr", x: 2056, y: 1038, r: 14, alpha: 0.6 }], stripOverDock: false, dockRightBare: true,
    });
    expect(chromeShapes(facts({ dock })).dockRightBare).toBe(false);
  });

  test("a solid lanes' screen is cut out of the background inside its rounded corners", () => {
    const screen = box(80, 60, 2000, 320);
    expect(chromeShapes(facts({ screen })).shapes).toEqual([{ kind: "round", box: screen, r: 14, alpha: 0 }]);
    expect(chromeShapes(facts({ screen: null })).shapes).toEqual([]);
  });

  test("the dock's top left bit continues the strip only when the strip stands right over a filled bit", () => {
    const base = { strip: box(0, 474, 44, 1038), dock: box(0, 1038, 1700, 1300), dockWedge: true };
    expect(chromeShapes(facts(base))).toEqual({ shapes: [{ kind: "wedge", corner: "tl", x: 0, y: 1038, r: 14, alpha: 0.04 }], stripOverDock: true, dockRightBare: false });
    expect(chromeShapes(facts({ ...base, dockWedge: false })).stripOverDock).toBe(false);
    expect(chromeShapes(facts({ ...base, strip: box(0, 474, 44, 900) })).stripOverDock).toBe(false);          // a mix strip between
    expect(chromeShapes(facts({ ...base, strip: box(80, 474, 124, 1038) })).stripOverDock).toBe(false);       // a nav column on the left
  });
});

test("the mask takes the two images above its own layers, and nothing changes without them", () => {
  const css = read("../src/index.css");
  expect(css).toContain("--cm-mask-images: var(--cm-shapes-fill, linear-gradient(transparent, transparent)), var(--cm-shapes-cut, var(--cm-solid-cut)),");
  expect(css).toContain("--cm-mask-sizes: 100% 100%, 100% 100%,");
  expect(css).toContain("--cm-mask-places: 0 0, 0 0,");
  expect(css).toContain("-webkit-mask-composite: source-over, source-in,");
  expect(css).toContain("mask-composite: add, intersect,");
  // As many composite operators as images, in both spellings.
  const count = (value: string) => value.split(",").length;
  const list = (name: string) => css.slice(css.indexOf(`  ${name}:`), css.indexOf(";", css.indexOf(`  ${name}:`)));
  // Nested var() (the cut's fallback) folds from the inside out.
  let flat = list("--cm-mask-images").replace(/linear-gradient\([^)]*\)/g, "g");
  while (/var\([^()]*\)/.test(flat)) flat = flat.replace(/var\([^()]*\)/g, "v");
  const images = count(flat);
  expect(count(list("-webkit-mask-composite"))).toBe(images);
  expect(count(list("mask-composite"))).toBe(images);
  expect(css).toContain(":root[data-see-through] :is([data-phrase-box], [data-next-up-box]) { background: transparent; -webkit-backdrop-filter: none; backdrop-filter: none; }");
  expect(css).toContain(":root[data-see-through] main[data-library-views-shape] { border-top-right-radius: var(--radius-2xl); }");
  expect(css).toContain(':root[data-see-through][data-strip-over-dock] .cm-dock-wedge[data-dock-wedge="left"] { display: none; }');
  expect(read("../src/components/PhraseMeterStrip.tsx")).toContain("<div data-phrase-box ");
  expect(read("../src/components/NextUpStrip.tsx")).toContain("<div data-next-up-box ");
  expect(read("../src/components/layout/AppShell.tsx")).toContain("useLayoutEffect(() => watchSeeThroughShapes(mainRef.current, dockRef.current), []);");
  // The split's part stands in the table's frame, so the column's right corner is rounded with or without it.
  // The split's part is a rounded box like the table (no bottom line: the dock and the mixer start right under it).
  const split = read("../src/components/library/LibrarySplitColumn.tsx");
  expect(split).toContain('<span aria-hidden data-library-split-frame className="pointer-events-none absolute inset-0 z-20 rounded-t-2xl border border-b-0 border-cm-border" />');
  expect(split).toContain('className="relative flex h-full min-h-0 shrink-0 flex-col rounded-t-2xl">');
  // The page's tint stands on the Library's boxes, inside their own rounded corners, never on <main>.
  expect(css).toContain(':root[data-see-through] main[data-library-views-shape] :is([data-library-table] [role="table"], [data-library-view], [data-library-split]):not(:is(.light *, [data-theme="light"] *)) {');
  expect(css).not.toContain("border-top-right-radius: 0;");
  expect(css).toContain(':root[data-see-through][data-dock-right-bare] .cm-dock-wedge[data-dock-wedge="right"] { display: none; }');
  // The module only writes while the window is see-through.
  const module = read("../src/lib/seeThroughShapes.ts");
  expect(module).toContain('if (!root.hasAttribute("data-see-through")) { clear(); return; }');
});

test("the solid places keep the solid share and every part strength comes out as before (the owner, 2026-12-13)", () => {
  const css = read("../src/index.css");
  expect(css).toContain(":root { --cm-see-through-solid: 0.85; --cm-see-through-cards: 0.6; --cm-see-through-lanes: 0.85; }");
  // The cut multiplies every older layer by the share, so each part strength is divided by it first.
  expect(css).toContain("--cm-solid-cut: linear-gradient(rgb(0 0 0 / var(--cm-see-through-solid)), rgb(0 0 0 / var(--cm-see-through-solid)));");
  expect(css).toContain("rgb(0 0 0 / calc(var(--cm-see-through-top) / var(--cm-see-through-solid)))");
  expect(css).toContain("rgb(0 0 0 / calc(var(--cm-see-through-keep) / var(--cm-see-through-solid)))");
  expect(css).toContain("--cm-wedge-l: calc((var(--cm-see-through-keep) + (var(--cm-see-through-top) - var(--cm-see-through-keep)) * var(--cm-deck-edge-l, 0)) / var(--cm-see-through-solid));");
  // The lanes' screen paints its own ground at the share, over a hole in the background; the clear screen keeps its own fill.
  expect(css).toContain("--cm-wave-bg: oklch(0.14 0.006 274 / var(--cm-see-through-lanes));");
  expect(css).toContain("--cm-wave-bg: oklch(1 0 0 / var(--cm-see-through-lanes));");
  expect(read("../src/components/DeckViewSlot.tsx")).toContain('<div data-deck-screen data-screen-solid={translucent ? undefined : ""}');
  const watcher = read("../src/lib/seeThroughShapes.ts");
  expect(watcher).toContain('document.querySelector("[data-deck-screen][data-screen-solid]")');
  expect(watcher).toContain('attributeFilter: ["data-screen-solid"]');
});

test("the full table's rows fade above the dock only in the Mac see-through, where WebKit keeps the header's blur (2026-12-14)", () => {
  const css = read("../src/index.css");
  expect(css).toContain(':root[data-see-through] [data-table-fade][data-at-bottom="false"] {');
  expect(read("../src/lib/scrollFades.ts")).toContain('const SELECTOR = ".scroll-fade, .scroll-fade-y, .scroll-fade-b, [data-table-fade]";');
  // The compact table already fades (scroll-fade-y); the full one carries no mask class of its own (Chromium's header blur).
  const table = read("../src/components/TrackTable.tsx");
  expect(table).toContain('data-table-fade={compact ? undefined : ""}');
  expect(table).toContain('compact ? "scroll-fade-y overflow-x-hidden" : "overflow-x-auto"');
});
