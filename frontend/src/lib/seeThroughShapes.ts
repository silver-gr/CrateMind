// Extra see-through shapes for the Mac app's window material (index.css, `.cm-background`'s mask): places that must
// let more (or less) of the desktop through than the surface they lie in. The hand-written mask layers of index.css
// stay as they are; these shapes are drawn into two generated SVG images laid over them: one cuts the shapes out of
// everything below (`intersect`), one fills each with its own share of the app's background (`add`). A new place is
// one more shape in `chromeShapes`, never one more mask layer.

/** A box in window coordinates. */
export interface Box { left: number; top: number; right: number; bottom: number }

export type Shape =
  | { kind: "rect"; box: Box; alpha: number }
  /** The square bit outside one rounded corner of a box: `x`, `y` are the square's top left, `corner` the box's corner. */
  | { kind: "wedge"; corner: "tl" | "tr" | "bl" | "br"; x: number; y: number; r: number; alpha: number };

const n = (value: number) => String(Math.round(value * 100) / 100);

/** The SVG path of a shape. A wedge is its square less the quarter disc of the box's rounded corner. */
export function shapePath(shape: Shape): string {
  if (shape.kind === "rect") {
    const { left, top, right, bottom } = shape.box;
    return `M${n(left)} ${n(top)}H${n(right)}V${n(bottom)}H${n(left)}Z`;
  }
  const { x, y, r } = shape;
  const arc = `A${n(r)} ${n(r)} 0 0 0`;
  switch (shape.corner) {
    case "tl": return `M${n(x)} ${n(y)}H${n(x + r)}${arc} ${n(x)} ${n(y + r)}Z`;
    case "tr": return `M${n(x)} ${n(y)}H${n(x + r)}V${n(y + r)}${arc} ${n(x)} ${n(y)}Z`;
    case "bl": return `M${n(x)} ${n(y + r)}V${n(y)}${arc} ${n(x + r)} ${n(y + r)}Z`;
    case "br": return `M${n(x + r)} ${n(y + r)}H${n(x)}${arc} ${n(x + r)} ${n(y)}Z`;
  }
}

const usable = (shape: Shape) => (shape.kind === "rect"
  ? shape.box.right > shape.box.left && shape.box.bottom > shape.box.top
  : shape.r > 0);

const svgUrl = (width: number, height: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}">${body}</svg>`)}")`;

/**
 * The two mask images for a window of this size: `cut` is opaque everywhere but in the shapes (an even-odd path),
 * `fill` paints each shape at its own alpha. Null without a shape or a size, so the mask keeps its fallbacks.
 */
export function shapeLayers(width: number, height: number, shapes: readonly Shape[]): { fill: string; cut: string } | null {
  const list = shapes.filter(usable);
  if (list.length === 0 || width <= 0 || height <= 0) return null;
  const holes = list.map(shapePath).join("");
  return {
    cut: svgUrl(width, height, `<path fill-rule="evenodd" d="M0 0H${n(width)}V${n(height)}H0Z${holes}"/>`),
    fill: svgUrl(width, height, list.map(shape => `<path fill-opacity="${n(shape.alpha)}" d="${shapePath(shape)}"/>`).join("")),
  };
}

export interface ShapeFacts {
  /** The panels' corner radius (`--radius-2xl`) and the facts row's (`--cm-deck-r`), in pixels. */
  radius: number;
  factsRadius: number;
  /** What the Library's strip keeps of the background (`--cm-see-through-views`), and the side columns (`--cm-see-through-keep`). */
  ultra: number;
  keep: number;
  /** «Μετρητής φράσεων» and the next-up strip under the two-deck facts row, and that row itself. */
  meter: Box | null;
  nextUp: Box | null;
  facts: Box | null;
  /** The Library's column (strip, table or view, split) and its strip. */
  column: Box | null;
  strip: Box | null;
  /** The dock, and whether the page's ground fills the bit outside its top left corner (`--cm-dock-wedge-l`). */
  dock: Box | null;
  dockWedge: boolean;
}

const near = (a: number, b: number) => Math.abs(a - b) <= 2;

/**
 * The shapes of the round of 2026-12-12 (the owner's): the two bars under the facts row let the desktop through as
 * the Library's strip does, with the bits outside the facts row's bottom corners; the bit outside the Library
 * column's rounded top right corner takes the side column's strength; and the bit outside the dock's top left corner
 * continues the strip when the strip stands right over it.
 */
export function chromeShapes(f: ShapeFacts): { shapes: Shape[]; stripOverDock: boolean } {
  const shapes: Shape[] = [];
  for (const box of [f.meter, f.nextUp]) if (box) shapes.push({ kind: "rect", box, alpha: f.ultra });
  const band = f.meter ?? f.nextUp;
  if (band && f.facts && near(band.top, f.facts.bottom)) {
    const r = f.factsRadius;
    shapes.push({ kind: "wedge", corner: "bl", x: f.facts.left, y: f.facts.bottom - r, r, alpha: f.ultra });
    shapes.push({ kind: "wedge", corner: "br", x: f.facts.right - r, y: f.facts.bottom - r, r, alpha: f.ultra });
  }
  if (f.column) shapes.push({ kind: "wedge", corner: "tr", x: f.column.right - f.radius, y: f.column.top, r: f.radius, alpha: f.keep });
  const stripOverDock = Boolean(f.strip && f.dock && f.dockWedge && near(f.strip.bottom, f.dock.top)
    && f.strip.left <= f.dock.left + 1 && f.strip.right > f.dock.left);
  if (stripOverDock && f.dock) shapes.push({ kind: "wedge", corner: "tl", x: f.dock.left, y: f.dock.top, r: f.radius, alpha: f.ultra });
  return { shapes, stripOverDock };
}

const FILL = "--cm-shapes-fill";
const CUT = "--cm-shapes-cut";

/**
 * Measures the page and writes the two images (`--cm-shapes-fill`, `--cm-shapes-cut` on <html>) and
 * `data-strip-over-dock`, only while the window is see-through; otherwise it removes them. It follows the window,
 * the page column, the dock, the top deck panel and the Library's column: nothing runs per frame. Mounted once, in
 * AppShell. Returns what stops it.
 */
export function watchSeeThroughShapes(page: HTMLElement | null, dock: HTMLElement | null): (() => void) | undefined {
  if (!page || typeof ResizeObserver === "undefined" || typeof MutationObserver === "undefined") return undefined;
  const root = document.documentElement;
  const main = page;
  const box = (el: Element | null): Box | null => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
  };
  const num = (value: string, fallback: number) => {
    const number = Number.parseFloat(value);
    if (!Number.isFinite(number)) return fallback;
    return value.trim().endsWith("rem") ? number * Number.parseFloat(getComputedStyle(root).fontSize) : number;
  };
  let watched: Element[] = [];
  let last = "";
  const sizes = new ResizeObserver(() => note());
  const clear = () => {
    last = "";
    root.style.removeProperty(FILL);
    root.style.removeProperty(CUT);
    delete root.dataset.stripOverDock;
  };
  function note() {
    const panel = document.querySelector("[data-deck-view-panel]");
    const column = main.querySelector("[data-library-column]");
    const strip = main.querySelector("[data-library-views]");
    // The watched boxes change with the page shown; re-observing an unchanged set would fire this again for ever.
    const next = [main, dock, panel, column, strip].filter((el): el is Element => el !== null);
    if (next.length !== watched.length || next.some((el, i) => el !== watched[i])) {
      sizes.disconnect();
      watched = next;
      for (const el of watched) sizes.observe(el);
    }
    if (!root.hasAttribute("data-see-through")) { clear(); return; }
    const style = getComputedStyle(root);
    const layer = document.querySelector(".cm-background");
    const radius = num(style.getPropertyValue("--radius-2xl"), 14);
    const facts = [...document.querySelectorAll("[data-deck-facts-curve]")].map(box).filter((b): b is Box => b !== null);
    const { shapes, stripOverDock } = chromeShapes({
      radius,
      factsRadius: num(style.getPropertyValue("--cm-deck-r"), radius),
      ultra: num(style.getPropertyValue("--cm-see-through-views"), 0.04),
      keep: num((layer ? getComputedStyle(layer) : style).getPropertyValue("--cm-see-through-keep"), 0.6),
      meter: box(document.querySelector("[data-phrase-meter]")),
      nextUp: box(document.querySelector("[data-next-up]")),
      facts: facts.length === 0 ? null : {
        left: Math.min(...facts.map(b => b.left)), top: Math.min(...facts.map(b => b.top)),
        right: Math.max(...facts.map(b => b.right)), bottom: Math.max(...facts.map(b => b.bottom)),
      },
      column: box(column),
      strip: box(strip),
      dock: box(dock),
      dockWedge: num(style.getPropertyValue("--cm-dock-wedge-l"), 0) > 0,
    });
    const layers = shapeLayers(window.innerWidth, window.innerHeight, shapes);
    if (!layers) { clear(); return; }
    if (stripOverDock) root.dataset.stripOverDock = ""; else delete root.dataset.stripOverDock;
    if (layers.fill + layers.cut === last) return;
    last = layers.fill + layers.cut;
    root.style.setProperty(FILL, layers.fill);
    root.style.setProperty(CUT, layers.cut);
  }
  note();
  // The see-through turning on, the Library's strip coming and going, the deck panel moving above or below the page.
  const marks = new MutationObserver(() => note());
  marks.observe(root, { attributes: true, attributeFilter: ["data-see-through", "style"] });
  marks.observe(page, { attributes: true, attributeFilter: ["data-library-views-shape"] });
  if (page.parentElement) marks.observe(page.parentElement, { childList: true });
  window.addEventListener("resize", note);
  return () => {
    sizes.disconnect();
    marks.disconnect();
    window.removeEventListener("resize", note);
    clear();
  };
}
