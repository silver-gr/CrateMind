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

  describe("the mix strip", () => {
    test("display gives the mix strip a bar and the lanes box its own shape, with no facts corners", () => {
      const screen = box(80, 28, 2300, 196);
      const mix = box(80, 196, 2300, 248);
      const lanes = box(80, 248, 2300, 344);
      const corners = [
        { kind: "wedge", corner: "tl", x: 80, y: 248, r: 14, alpha: 0.6 },
        { kind: "wedge", corner: "tr", x: 2286, y: 248, r: 14, alpha: 0.6 },
        { kind: "wedge", corner: "bl", x: 80, y: 330, r: 14, alpha: 0.6 },
        { kind: "wedge", corner: "br", x: 2286, y: 330, r: 14, alpha: 0.6 },
      ];
      const bar = { kind: "rect", box: mix, alpha: 0.04 };
      const meter = box(864, 248, 1504, 344);
      expect(chromeShapes(facts({ mix, screen, lanes, lanesSolid: true, meter })).shapes).toEqual([
        bar,
        { kind: "round", box: screen, r: 14, alpha: 0 },
        { kind: "round", box: lanes, r: 14, alpha: 0 },
        ...corners,
      ]);
      expect(chromeShapes(facts({ mix, lanes, lanesSolid: false })).shapes).toEqual([bar, ...corners]);
    });

    test("in «Κυλιόμενες» the mix strip continues around the facts row's lower corners", () => {
      const factsRow = box(0, 300, 1370, 376);
      const mix = box(0, 376, 1370, 428);
      expect(chromeShapes(facts({ facts: factsRow, mix })).shapes).toEqual([
        { kind: "rect", box: mix, alpha: 0.04 },
        { kind: "wedge", corner: "bl", x: 0, y: 362, r: 14, alpha: 0.04 },
        { kind: "wedge", corner: "br", x: 1356, y: 362, r: 14, alpha: 0.04 },
      ]);
    });

    test("when both bars show, the mix strip meets the facts row and the meter meets the Library", () => {
      const factsRow = box(0, 300, 1370, 376);
      const mix = box(0, 376, 1370, 428);
      const meter = box(0, 428, 1370, 480);
      const column = box(0, 480, 1370, 1038);
      expect(chromeShapes(facts({ facts: factsRow, mix, meter, column, sideColumn: false })).shapes).toEqual([
        { kind: "rect", box: mix, alpha: 0.04 },
        { kind: "rect", box: meter, alpha: 0.04 },
        { kind: "wedge", corner: "bl", x: 0, y: 362, r: 14, alpha: 0.04 },
        { kind: "wedge", corner: "br", x: 1356, y: 362, r: 14, alpha: 0.04 },
        { kind: "wedge", corner: "tr", x: 1356, y: 480, r: 14, alpha: 0.04 },
      ]);
    });

    test("the strip alone is a bar and can continue around the Library's top right corner", () => {
      const mix = box(80, 28, 2300, 80);
      const bar = { kind: "rect", box: mix, alpha: 0.04 };
      expect(chromeShapes(facts({ mix }))).toEqual({ shapes: [bar], stripOverDock: false, dockRightBare: false });
      const column = box(80, 80, 2300, 1038);
      expect(chromeShapes(facts({ mix, column, sideColumn: false })).shapes).toEqual([
        bar,
        { kind: "wedge", corner: "tr", x: 2286, y: 80, r: 14, alpha: 0.04 },
      ]);
    });
  });

  describe("«Ολόκληρα tracks»: the lanes box under the facts row (2026-12-14)", () => {
    // The panel on top at 2300 wide: screen 168, facts row 60, lanes box 96; a 52 px meter strip and a 46 px next-up under it.
    const factsRow = box(80, 196, 2300, 256);
    const lanes = box(80, 256, 2300, 352);
    const lanesBits = (alpha: number) => [
      { kind: "wedge", corner: "tl", x: 80, y: 256, r: 14, alpha },
      { kind: "wedge", corner: "tr", x: 2286, y: 256, r: 14, alpha },
      { kind: "wedge", corner: "bl", x: 80, y: 338, r: 14, alpha },
      { kind: "wedge", corner: "br", x: 2286, y: 338, r: 14, alpha },
    ];

    test("\"full\", no strip: the solid lanes box is cut out and its four corner bits keep the columns' strength", () => {
      // The facts row's own lower corners are the mask's, at --cm-deck-bottom (its bottom): no shape here.
      expect(chromeShapes(facts({ facts: factsRow, lanes, lanesSolid: true })).shapes).toEqual([
        { kind: "round", box: lanes, r: 14, alpha: 0 },
        ...lanesBits(0.6),
      ]);
      // A vivid background's columns keep less, and so do the bits.
      expect(chromeShapes(facts({ facts: factsRow, lanes, lanesSolid: true, keep: 0.3 })).shapes.filter(s => s.kind === "wedge").map(s => s.alpha))
        .toEqual([0.3, 0.3, 0.3, 0.3]);
    });

    test("\"full\" with the meter strip and next-up under the lanes box: each strip a bar, no bits at the facts row", () => {
      const meter = box(80, 352, 2300, 404);
      const nextUp = box(80, 404, 2300, 450);
      expect(chromeShapes(facts({ facts: factsRow, lanes, lanesSolid: true, meter, nextUp })).shapes).toEqual([
        { kind: "rect", box: meter, alpha: 0.04 },
        { kind: "rect", box: nextUp, alpha: 0.04 },
        { kind: "round", box: lanes, r: 14, alpha: 0 },
        ...lanesBits(0.6),
      ]);
      // Next-up alone.
      expect(chromeShapes(facts({ facts: factsRow, lanes, lanesSolid: true, nextUp: box(80, 352, 2300, 398) })).shapes.filter(s => s.kind === "rect"))
        .toEqual([{ kind: "rect", box: box(80, 352, 2300, 398), alpha: 0.04 }]);
      expect(chromeShapes(facts({ facts: factsRow, lanes, lanesSolid: true, nextUp })).shapes.some(s => s.kind === "wedge" && s.y === 242)).toBe(false);
    });

    test("\"headers\" (no lanes box): today's rule, a strip under the facts row brings the row's corner bits", () => {
      const meter = box(80, 256, 2300, 308);
      expect(chromeShapes(facts({ facts: factsRow, meter, screen: box(80, 28, 2300, 196) })).shapes).toEqual([
        { kind: "rect", box: meter, alpha: 0.04 },
        { kind: "wedge", corner: "bl", x: 80, y: 242, r: 14, alpha: 0.04 },
        { kind: "wedge", corner: "br", x: 2286, y: 242, r: 14, alpha: 0.04 },
        { kind: "round", box: box(80, 28, 2300, 196), r: 14, alpha: 0 },
      ]);
    });

    test("«Διαφανές πάνελ κυματομορφών»: the clear lanes box keeps its own fill over the background, only its corner bits", () => {
      expect(chromeShapes(facts({ facts: factsRow, lanes, lanesSolid: false })).shapes).toEqual(lanesBits(0.6));
      expect(chromeShapes(facts({ facts: factsRow, lanes })).shapes).toEqual(lanesBits(0.6));
    });

    test("a meter standing in the lanes box is no bar, and neither moves the Library's corner", () => {
      const inBox = box(864, 256, 1504, 352);
      expect(chromeShapes(facts({ facts: factsRow, lanes, lanesSolid: true, meter: inBox })).shapes)
        .toEqual(chromeShapes(facts({ facts: factsRow, lanes, lanesSolid: true })).shapes);
      // Without the lanes box the same box is a bar (the strip), as before.
      expect(chromeShapes(facts({ meter: inBox })).shapes).toEqual([{ kind: "rect", box: inBox, alpha: 0.04 }]);
      // The Library's corner right under the panel keeps the columns' strength, not the bar's.
      const edge = { column: box(80, 352, 2300, 1038), sideColumn: false };
      expect(chromeShapes(facts({ ...edge, lanes, meter: inBox })).shapes.find(s => s.kind === "wedge" && s.corner === "tr" && s.y === 352))
        .toEqual({ kind: "wedge", corner: "tr", x: 2286, y: 352, r: 14, alpha: 0.6 });
    });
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
  expect(css).toContain(":root[data-see-through] :is([data-phrase-box], [data-next-up-box], [data-mix-strip-box]) { background: transparent; -webkit-backdrop-filter: none; backdrop-filter: none; }");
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
  expect(watcher).toContain('attributeFilter: ["data-screen-solid", "data-deck-view-mix"]');
});

test("the full table's rows fade above the dock only in the Mac see-through, whose header is then opaque (2026-12-17)", () => {
  const css = read("../src/index.css");
  expect(css).toContain(':root[data-see-through] [data-table-fade][data-at-bottom="false"] {');
  // The mask stops the header's blur, so the rows would read through its glass: it lies over the page's own colour instead.
  expect(css).toMatch(/:root\[data-see-through\] \[data-table-fade\] > \[data-table-head\] \{\n  background: linear-gradient\(var\(--cm-glass-strong\) 0 0\), var\(--cm-bg\);/);
  expect(read("../src/lib/scrollFades.ts")).toContain('const SELECTOR = ".scroll-fade, .scroll-fade-y, .scroll-fade-b, [data-table-fade]";');
  // The compact table already fades (scroll-fade-y); the full one carries no mask class of its own (Chromium's header blur).
  const table = read("../src/components/TrackTable.tsx");
  expect(table).toContain('data-table-fade={compact ? undefined : ""}');
  expect(table).toContain('compact ? "scroll-fade-y overflow-x-hidden" : "overflow-x-auto"');
});

describe("the panel's shape and the watched boxes in «Ολόκληρα tracks» (2026-12-14)", () => {
  type Rect = { top: number; bottom: number; left: number; right: number; width: number; height: number };
  const rect = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom, width: right - left, height: bottom - top });
  const el = (r: Rect) => ({ getBoundingClientRect: () => r });
  // A panel at the top: screen 28..196, optional 60 px facts row, optional 96 px lanes box, then a 52 px meter strip.
  const run = async (withLanes: boolean, withFacts = true) => {
    const vars = new Map<string, string>();
    const observed: unknown[] = [];
    const g = globalThis as Record<string, unknown>;
    const keys = ["document", "window", "ResizeObserver"];
    const saved = keys.map(key => [key, key in g, g[key]] as const);
    g.document = { documentElement: { style: { setProperty: (k: string, v: string) => vars.set(k, v), removeProperty: (k: string) => vars.delete(k) } } };
    g.window = { innerWidth: 2300 };
    g.ResizeObserver = class { observe(target: unknown) { observed.push(target); } disconnect() {} };
    try {
      const { watchDeckPanelShape } = await import("../src/lib/seeThrough");
      const screen = el(rect(80, 28, 2300, 196));
      const factsRow = withFacts ? el(rect(80, 196, 2300, 256)) : null;
      const lanesTop = withFacts ? 256 : 196;
      const lanes = el(rect(80, lanesTop, 2300, lanesTop + 96));
      const parts: Record<string, unknown> = { "[data-deck-screen]": screen, "[data-deck-facts-row]": factsRow, "[data-deck-lanes-row]": withLanes ? lanes : null };
      const panel = { ...el(rect(80, 28, 2300, lanesTop + (withLanes ? 96 : 0) + 52)), querySelector: (selector: string) => parts[selector] ?? null };
      const stop = watchDeckPanelShape(panel as unknown as HTMLElement);
      const result = { bottom: vars.get("--cm-deck-bottom"), mid: vars.get("--cm-deck-mid"), r: vars.get("--cm-deck-r"), observesLanes: observed.includes(lanes), observed: observed.length };
      stop?.();
      return { ...result, cleared: vars.size === 0 };
    } finally {
      for (const [key, had, value] of saved) if (had) g[key] = value; else delete g[key];
    }
  };

  test("with the lanes box the panel's shape ends at the facts row's bottom, and the lanes box is observed", async () => {
    expect(await run(true)).toEqual({ bottom: "256px", mid: "196px", r: "var(--radius-2xl)", observesLanes: true, observed: 3, cleared: true });
  });

  test("without it (\"headers\", and «Κυλιόμενες») the shape ends at the panel's bottom, as before", async () => {
    expect(await run(false)).toEqual({ bottom: "308px", mid: "196px", r: "var(--radius-2xl)", observesLanes: false, observed: 2, cleared: true });
  });

  test("with the lanes box and no facts row the panel's shape ends at the screen with no facts corners", async () => {
    expect(await run(true, false)).toEqual({ bottom: "196px", mid: "196px", r: "0px", observesLanes: true, observed: 3, cleared: true });
  });

  test("the shapes' watcher measures the lanes box, watches its size and reads whether it is solid", () => {
    const watcher = read("../src/lib/seeThroughShapes.ts");
    expect(watcher).toContain('const lanes = document.querySelector("[data-deck-lanes-row]");');
    expect(watcher).toContain("const next = [main, dock, panel, column, strip, split, screen, lanes, mix].filter(");
    expect(watcher).toContain('lanesSolid: lanes?.hasAttribute("data-screen-solid") ?? false,');
    // «Διαφανές πάνελ κυματομορφών» changes no size: the attribute observer anywhere in the body redraws.
    expect(watcher).toContain('marks.observe(document.body, { attributes: true, subtree: true, attributeFilter: ["data-screen-solid", "data-deck-view-mix"] });');
  });
});
