// Extra see-through shapes for the Mac app's window material (index.css, `.cm-background`'s mask): places that must
// let more (or less) of the desktop through than the surface they lie in. The hand-written mask layers of index.css
// stay as they are; these shapes are drawn into two generated SVG images laid over them: one cuts the shapes out of
// everything below (`intersect`), one fills each with its own share of the app's background (`add`). A new place is
// one more shape in `chromeShapes`, never one more mask layer.

/** Sent on `window` by AppShell after «Decks στην κορυφή» flips (never on mount): a class-only move of the page, the dock
 *  and the mixer that resizes none of them, so the see-through watchers re-measure on it. */
export const LAYOUT_MOVED = "cm:layout-moved";

/** A box in window coordinates. */
export interface Box { left: number; top: number; right: number; bottom: number }

export type Shape =
  | { kind: "rect"; box: Box; alpha: number }
  /** The square bit outside one rounded corner of a box: `x`, `y` are the square's top left, `corner` the box's corner. */
  | { kind: "wedge"; corner: "tl" | "tr" | "bl" | "br"; x: number; y: number; r: number; alpha: number }
  /** A box with four rounded corners, the bits outside them left to the layers below. */
  | { kind: "round"; box: Box; r: number; alpha: number };

const n = (value: number) => String(Math.round(value * 100) / 100);

/** The SVG path of a shape. A wedge is its square less the quarter disc of the box's rounded corner. */
export function shapePath(shape: Shape): string {
  if (shape.kind === "rect") {
    const { left, top, right, bottom } = shape.box;
    return `M${n(left)} ${n(top)}H${n(right)}V${n(bottom)}H${n(left)}Z`;
  }
  if (shape.kind === "round") {
    const { left, top, right, bottom } = shape.box;
    const r = Math.min(shape.r, (right - left) / 2, (bottom - top) / 2);
    const arc = `A${n(r)} ${n(r)} 0 0 1`;
    return `M${n(left + r)} ${n(top)}H${n(right - r)}${arc} ${n(right)} ${n(top + r)}V${n(bottom - r)}${arc} ${n(right - r)} ${n(bottom)}`
      + `H${n(left + r)}${arc} ${n(left)} ${n(bottom - r)}V${n(top + r)}${arc} ${n(left + r)} ${n(top)}Z`;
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

const EDGE = 16;

const usable = (shape: Shape) => (shape.kind === "wedge"
  ? shape.r > 0
  : shape.box.right > shape.box.left && shape.box.bottom > shape.box.top);

const svgUrl = (width: number, height: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}" preserveAspectRatio="none">${body}</svg>`)}")`;

/**
 * The two mask images for a window of this size: `cut` keeps the solid share (`--cm-see-through-solid`, 1 = opaque)
 * everywhere but in the shapes (an even-odd path), `fill` paints each shape at its own alpha. Null without a shape or
 * a size, so the mask keeps its fallbacks.
 */
export function shapeLayers(width: number, height: number, shapes: readonly Shape[], solid = 1): { fill: string; cut: string } | null {
  const list = shapes.filter(usable);
  if (list.length === 0 || width <= 0 || height <= 0) return null;
  const holes = list.map(shapePath).join("");
  const share = solid < 1 ? ` fill-opacity="${n(Math.max(0, solid))}"` : "";
  return {
    // The opaque part runs past every edge and the image is stretched, never letterboxed: a layer a fraction of a
    // pixel off the measured size must not get a see-through line along its edge (seen in the Mac app, 2026-12-12).
    cut: svgUrl(width, height, `<path fill-rule="evenodd"${share} d="M-${EDGE} -${EDGE}H${n(width + EDGE)}V${n(height + EDGE)}H-${EDGE}Z${holes}"/>`),
    fill: svgUrl(width, height, list.filter(shape => shape.alpha > 0).map(shape => `<path fill-opacity="${n(shape.alpha)}" d="${shapePath(shape)}"/>`).join("")),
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
  /** The mix strip, including its top inset (`[data-mix-strip]`). */
  mix?: Box | null;
  /** The Library's content (strip, table or view, split), its strip, and whether a side column stands right of it. */
  column: Box | null;
  /** Where the table (or view) ends and the split's part begins, when the split shows: both frames are rounded there. */
  junction: number | null;
  strip: Box | null;
  sideColumn: boolean;
  /** The dock, and whether the page's ground fills the bits outside its top corners (`--cm-dock-wedge-l` / `-r`). */
  dock: Box | null;
  dockWedge: boolean;
  dockWedgeRight: boolean;
  /** The lanes' screen when it paints its own ground (`[data-deck-screen][data-screen-solid]`), rounded at `radius`. */
  screen?: Box | null;
  /** «Ολόκληρα tracks»: the separate lanes box (`[data-deck-lanes-row]`), rounded at `radius`, and whether it
   *  paints its own ground (`data-screen-solid`). */
  lanes?: Box | null;
  lanesSolid?: boolean;
}

const near = (a: number, b: number) => Math.abs(a - b) <= 2;
const inside = (inner: Box, outer: Box) =>
  inner.left >= outer.left - 1 && inner.right <= outer.right + 1 && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;

/**
 * The mix strip, phrase meter and next-up bars let the desktop through as the Library's strip does, along with the
 * bits outside the facts row's bottom corners when a bar is directly below it. The bit outside the Library
 * content's rounded top right corner takes the side column's strength (at the window's edge, the bar's above it);
 * the bit outside the dock's top left corner continues the strip when the strip stands right over it; and the bit
 * outside the dock's top right corner is see-through like the dock and the column beside it, never the page's
 * ground (a dark notch against both, the owner's screenshots of 2026-12-12).
 * «Ολόκληρα tracks» (2026-12-14): the lanes box under the facts row is cut out like the screen when it paints its own
 * ground, and the bits outside its four corners keep the columns' strength; a meter standing in that box is no bar.
 */
export function chromeShapes(f: ShapeFacts): { shapes: Shape[]; stripOverDock: boolean; dockRightBare: boolean } {
  const shapes: Shape[] = [];
  const lanes = f.lanes ?? null;
  const mix = f.mix ?? null;
  const meter = f.meter && !(lanes && inside(f.meter, lanes)) ? f.meter : null;
  for (const box of [mix, meter, f.nextUp]) if (box) shapes.push({ kind: "rect", box, alpha: f.ultra });
  const band = mix ?? meter ?? f.nextUp;
  if (band && f.facts && near(band.top, f.facts.bottom)) {
    const r = f.factsRadius;
    shapes.push({ kind: "wedge", corner: "bl", x: f.facts.left, y: f.facts.bottom - r, r, alpha: f.ultra });
    shapes.push({ kind: "wedge", corner: "br", x: f.facts.right - r, y: f.facts.bottom - r, r, alpha: f.ultra });
  }
  if (f.column) {
    const lower = f.nextUp ?? meter ?? mix;
    const underBar = !f.sideColumn && lower !== null && near(lower.bottom, f.column.top);
    shapes.push({ kind: "wedge", corner: "tr", x: f.column.right - f.radius, y: f.column.top, r: f.radius, alpha: underBar ? f.ultra : f.keep });
    // The notch between the table's and the split's rounded corners shows what stands right over it: a bar, else
    // the columns' strength.
    if (f.junction !== null) {
      const alpha = lower !== null && near(lower.bottom, f.column.top) ? f.ultra : f.keep;
      shapes.push({ kind: "wedge", corner: "tr", x: f.junction - f.radius, y: f.column.top, r: f.radius, alpha });
      shapes.push({ kind: "wedge", corner: "tl", x: f.junction, y: f.column.top, r: f.radius, alpha });
    }
  }
  const stripOverDock = Boolean(f.strip && f.dock && f.dockWedge && near(f.strip.bottom, f.dock.top)
    && f.strip.left <= f.dock.left + 1 && f.strip.right > f.dock.left);
  if (stripOverDock && f.dock) shapes.push({ kind: "wedge", corner: "tl", x: f.dock.left, y: f.dock.top, r: f.radius, alpha: f.ultra });
  const dockRightBare = Boolean(f.dock && f.dockWedgeRight);
  if (dockRightBare && f.dock) shapes.push({ kind: "wedge", corner: "tr", x: f.dock.right - f.radius, y: f.dock.top, r: f.radius, alpha: f.keep });
  // The lanes' screen paints its own ground at the solid share (index.css `--cm-wave-bg`), so no background lies under
  // it: over the background its fill alone would let almost nothing through (the owner, 2026-12-13).
  if (f.screen) shapes.push({ kind: "round", box: f.screen, r: f.radius, alpha: 0 });
  // The lanes box stands below the panel's solid shape. Its own ground is cut out when solid, and the bits outside
  // its corners keep the columns' strength in both solid and clear modes.
  if (lanes) {
    const r = f.radius;
    if (f.lanesSolid) shapes.push({ kind: "round", box: lanes, r, alpha: 0 });
    shapes.push({ kind: "wedge", corner: "tl", x: lanes.left, y: lanes.top, r, alpha: f.keep });
    shapes.push({ kind: "wedge", corner: "tr", x: lanes.right - r, y: lanes.top, r, alpha: f.keep });
    shapes.push({ kind: "wedge", corner: "bl", x: lanes.left, y: lanes.bottom - r, r, alpha: f.keep });
    shapes.push({ kind: "wedge", corner: "br", x: lanes.right - r, y: lanes.bottom - r, r, alpha: f.keep });
  }
  return { shapes, stripOverDock, dockRightBare };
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
  // The Library's content from the strip to its right end: the split's part stands right of the column when it shows.
  const content = (column: Box | null, split: Box | null): Box | null =>
    (column && split ? { ...column, right: Math.max(column.right, split.right) } : column);
  let watched: Element[] = [];
  let last = "";
  const sizes = new ResizeObserver(() => note());
  const clear = () => {
    last = "";
    root.style.removeProperty(FILL);
    root.style.removeProperty(CUT);
    delete root.dataset.stripOverDock;
    delete root.dataset.dockRightBare;
  };
  function note() {
    const panel = document.querySelector("[data-deck-view-panel]");
    const column = main.querySelector("[data-library-column]");
    const strip = main.querySelector("[data-library-views]");
    // The watched boxes change with the page shown; re-observing an unchanged set would fire this again for ever.
    const split = main.querySelector("[data-library-split]:not([hidden])");
    const screen = document.querySelector("[data-deck-screen][data-screen-solid]");
    const lanes = document.querySelector("[data-deck-lanes-row]");
    const mix = document.querySelector("[data-mix-strip]");
    const next = [main, dock, panel, column, strip, split, screen, lanes, mix].filter((el): el is Element => el !== null);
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
    const columnBox = content(box(column), box(split));
    const rail = box(document.querySelector("[data-page-rail]"));
    const { shapes, stripOverDock, dockRightBare } = chromeShapes({
      radius,
      factsRadius: num(style.getPropertyValue("--cm-deck-r"), radius),
      ultra: num(style.getPropertyValue("--cm-see-through-views"), 0.04),
      keep: num((layer ? getComputedStyle(layer) : style).getPropertyValue("--cm-see-through-keep"), 0.6),
      mix: box(mix),
      meter: box(document.querySelector("[data-phrase-meter]")),
      nextUp: box(document.querySelector("[data-next-up]")),
      facts: facts.length === 0 ? null : {
        left: Math.min(...facts.map(b => b.left)), top: Math.min(...facts.map(b => b.top)),
        right: Math.max(...facts.map(b => b.right)), bottom: Math.max(...facts.map(b => b.bottom)),
      },
      column: columnBox,
      junction: box(split)?.left ?? null,
      sideColumn: Boolean(rail && columnBox && near(rail.left, columnBox.right)),
      strip: box(strip),
      dock: box(dock),
      dockWedge: num(style.getPropertyValue("--cm-dock-wedge-l"), 0) > 0,
      dockWedgeRight: num(style.getPropertyValue("--cm-dock-wedge-r"), 0) > 0,
      screen: box(screen),
      lanes: box(lanes),
      lanesSolid: lanes?.hasAttribute("data-screen-solid") ?? false,
    });
    // The mask is the background layer's, so the images take its size.
    const frame = layer?.getBoundingClientRect();
    const solid = Math.min(1, num(style.getPropertyValue("--cm-see-through-solid"), 1));
    const layers = shapeLayers(frame?.width || window.innerWidth, frame?.height || window.innerHeight, shapes, solid);
    if (!layers) { clear(); return; }
    if (stripOverDock) root.dataset.stripOverDock = ""; else delete root.dataset.stripOverDock;
    if (dockRightBare) root.dataset.dockRightBare = ""; else delete root.dataset.dockRightBare;
    if (layers.fill + layers.cut === last) return;
    last = layers.fill + layers.cut;
    root.style.setProperty(FILL, layers.fill);
    root.style.setProperty(CUT, layers.cut);
  }
  note();
  // The strips coming and going, the see-through turning on, the deck panel moving above or below the page,
  // and «Διαφανές πάνελ κυματομορφών» turning the lanes' screen clear or solid (no size changes then).
  const marks = new MutationObserver(() => note());
  marks.observe(root, { attributes: true, attributeFilter: ["data-see-through", "style"] });
  marks.observe(page, { attributes: true, attributeFilter: ["data-library-views-shape"] });
  if (page.parentElement) marks.observe(page.parentElement, { childList: true });
  marks.observe(document.body, { attributes: true, subtree: true, attributeFilter: ["data-screen-solid", "data-deck-view-mix"] });
  window.addEventListener("resize", note);
  window.addEventListener(LAYOUT_MOVED, note);
  return () => {
    sizes.disconnect();
    marks.disconnect();
    window.removeEventListener("resize", note);
    window.removeEventListener(LAYOUT_MOVED, note);
    clear();
  };
}
