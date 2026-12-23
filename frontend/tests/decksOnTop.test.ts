// «Decks στην κορυφή» (deck views plan C stage 4, decks-on-top plan D stage 4): the stored switch, the shell's class-only
// move, the dock's handle and lower edge, the page mark's cell, the see-through re-measure on a flip, and the decks'
// continuity across flips (Decision 12: no player, deck root or mixer remounts).
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement, useEffect } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { PageMark } from "../src/components/layout/PageMark";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import { LAYOUT_MOVED } from "../src/lib/seeThroughShapes";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const shell = read("../src/components/layout/AppShell.tsx");

describe("the stored switch", () => {
  test("off by default; only a stored true turns it on, anything else reads as off", async () => {
    expect(DEFAULT_PREFS.decksOnTop).toBe(false);
    const blob = (extra: Record<string, unknown>) => JSON.stringify({ libraryProfile: "dj", profileChosen: true, ...extra });
    const storage = spyOn(preferenceStorage, "getItem").mockImplementation(key => (key === "cratemind:prefs:v1" ? blob({}) : null));
    try {
      const old = await import("../src/lib/prefs.ts?decks-on-top-old-blob");
      expect(old.getPref("decksOnTop")).toBe(false);
      expect(old.getPref("profileChosen")).toBe(true);
      for (const [i, junk] of (["true", 1, "yes", {}, null] as unknown[]).entries()) {
        storage.mockImplementation(key => (key === "cratemind:prefs:v1" ? blob({ decksOnTop: junk }) : null));
        const mod = await import(`../src/lib/prefs.ts?decks-on-top-junk-${i}`);
        expect(mod.getPref("decksOnTop")).toBe(false);
        expect(mod.getPref("profileChosen")).toBe(true);
      }
      storage.mockImplementation(key => (key === "cratemind:prefs:v1" ? blob({ decksOnTop: true, deckViewPosition: "bottom" }) : null));
      const on = await import("../src/lib/prefs.ts?decks-on-top-saved");
      expect(on.getPref("decksOnTop")).toBe(true);
      // The stored position is kept, untouched, for when the switch goes off again.
      expect(on.getPref("deckViewPosition")).toBe("bottom");
    } finally {
      storage.mockRestore();
    }
  });
});

describe("the shell moves by class strings only", () => {
  test("two decks only; the single player stays at the bottom", () => {
    expect(shell).toContain('const [decksOnTop] = usePref("decksOnTop");\n  const decksTop = twoDeck && decksOnTop;');
  });

  test("one <DeckDock>, unconditional, inside the dock box; no key anywhere in the shell", () => {
    expect(shell.match(/<DeckDock\b/g)).toHaveLength(1);
    const box = shell.slice(shell.indexOf("<div ref={dockRef}"), shell.indexOf("<DeckDock"));
    expect(box.length).toBeGreaterThan(0);
    // Between the dock box's opening tag and the dock nothing is conditional (only the two wedge spans).
    expect(box.slice(box.indexOf(">") + 1)).not.toMatch(/\{[^}]*(&&|\?)/);
    expect(shell).toContain("              top={decksTop}\n            />");
    expect(shell).not.toMatch(/\bkey=\{(?!profile\})/);
    // The grid's children keep their order whatever the switch: the top panel, the page mark, <main>, the rail, the
    // bottom panel, the strip and the dock.
    const order = ["<div ref={leftRef}", 'deckViewPosition === "top" || decksTop', "<PageMark decksTop={decksTop} />", "<main ref={mainRef}", "<div ref={railHost}", 'deckViewPosition === "bottom" && !decksTop', "{mixActive && <div", "<div ref={dockRef}"]
      .map(part => shell.indexOf(part));
    expect(order.every(index => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  test("on top: rows panel, strip, dock, then the page row; side columns and the page in row 4; nothing at the window's bottom", () => {
    expect(shell).toContain('grid-rows-[auto_auto_auto_minmax(0,1fr)]');
    expect(shell).toContain('{mixActive && <div className={cn(decksTop ? "min-w-0 [grid-row:2]" : "min-w-0 [grid-row:4]", under)}><MixStatusStrip /></div>}');
    expect(shell).toContain('decksTop ? "relative z-30 min-w-0 [grid-row:3] shadow-[0_10px_24px_-12px_oklch(0_0_0/0.45)]" : "relative z-20 min-w-0 [grid-row:5]"');
    // The shadow is the top panel's own (DeckViewSlot), now under the dock.
    expect(read("../src/components/DeckViewSlot.tsx")).toContain('position === "top" ? "shadow-[0_10px_24px_-12px_oklch(0_0_0/0.45)]"');
    // The dock box comes after the left column in the document, so at the same z-30 its bottom handle stays whole over it.
    expect(shell.indexOf("<div ref={dockRef}")).toBeGreaterThan(shell.indexOf('<div ref={leftRef} className={cn("relative z-30'));
    expect(shell).toContain('{decksTop && <span aria-hidden data-dock-lower-edge className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-cm-border-hi" />}');
    expect(shell).toContain("const totalHeight = decksTop ? 0 : combinedPlayerHeight(");
    expect(shell).toContain('const sides = decksTop ? "none" : dockSides(');
    expect(shell).toContain('decksTop ? "relative z-40 [grid-column:1/4]" : railTop ? "[grid-column:2]" : "[grid-column:2/4]"');
  });

  test("the handle moves to the dock's bottom edge and resizes the other way; the folded dock's chevron flips", () => {
    expect(shell.match(/reverse: !decksTop,/g)).toHaveLength(2);
    // The single player's height never stands on top.
    expect(shell).toContain('storageKey: "cm:player-height",\n    reverse: true,');
    expect(read("../src/components/DeckDock.tsx")).toContain('className={top ? "absolute -bottom-1.5 inset-x-0 z-40" : "absolute -top-1.5 inset-x-0 z-40"}');
    expect(shell).toContain('{dockCollapsed !== decksTop ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}');
  });

  test("the playing deck's glow is cut at the top when the panel stands right above the dock", () => {
    expect(read("../src/components/DeckElectricEdge.tsx")).toContain('deckEdgeClip(deck, deckViewPosition === "bottom" || decksOnTop)');
    // No value import of lib/player (deckElectricEdge.test.ts would load it); its type import is erased.
    expect(read("../src/components/DeckElectricEdge.tsx")).not.toMatch(/^import \{[^}]*\} from "\.\.\/lib\/player";$/m);
  });

  test("the see-through: the page's solid area starts at <main>'s top only while on top, and the event follows a change only", () => {
    expect(shell).toContain('if (decksTop) root.setProperty("--cm-solid-top", `${Math.round(page.top)}px`);\n      else root.removeProperty("--cm-solid-top");');
    expect(shell).toContain('return () => { observer.disconnect(); root.removeProperty("--cm-solid-top"); };\n  }, [decksTop, one]);');
    expect(shell).toContain("const placedTop = useRef(decksTop);\n  useLayoutEffect(() => {\n    if (placedTop.current === decksTop) return;\n    placedTop.current = decksTop;\n    window.dispatchEvent(new Event(LAYOUT_MOVED));\n  }, [decksTop]);");
    expect(LAYOUT_MOVED).toBe("cm:layout-moved");
    const css = read("../src/index.css");
    expect(css).toContain("--cm-solid-size: var(--cm-solid-w) calc(var(--cm-solid-bottom, 100vh) - var(--cm-solid-top, var(--cm-titlebar-height)));");
    expect(css).toContain("--cm-deck-l: var(--cm-deck-left, var(--cm-solid-left, 0px));");
    expect(css).toContain("var(--cm-deck-l) var(--cm-deck-t), var(--cm-solid-x) var(--cm-solid-top, var(--cm-titlebar-height));");
    // Only the named fallbacks: still one cut, one fill and the same count of mask layers.
    expect(css.match(/--cm-solid-top/g)).toHaveLength(2);
  });
});

describe("the page mark", () => {
  const at = (decksTop?: boolean) => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ["/library"] }, createElement(PageMark, { decksTop })));
  test("it takes the page's cell: row 2 as before, row 4 with the decks on top", () => {
    expect(at()).toContain("[grid-area:2/2]");
    expect(at(false)).toContain("[grid-area:2/2]");
    expect(at(true)).toContain("[grid-area:4/2]");
    expect(at(true)).not.toContain("[grid-area:2/2]");
  });
});

// Fake globals for the see-through watchers: no DOM in bun's tests.
type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number };
const rect = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom, width: right - left, height: bottom - top });
const restore: (() => void)[] = [];
afterEach(() => { while (restore.length) restore.pop()!(); });
function fakeDom(extra: Record<string, unknown> = {}) {
  const vars = new Map<string, string>();
  const observed: unknown[] = [];
  const queries: string[] = [];
  const win = Object.assign(new EventTarget(), { innerWidth: 2300, innerHeight: 1300 });
  const g = globalThis as Record<string, unknown>;
  const globals: Record<string, unknown> = {
    window: win,
    document: {
      documentElement: {
        style: { setProperty: (k: string, v: string) => vars.set(k, v), removeProperty: (k: string) => vars.delete(k) },
        hasAttribute: () => false,
        dataset: {},
      },
      body: {},
      querySelector: (selector: string) => { queries.push(selector); return (extra.query as ((s: string) => unknown) | undefined)?.(selector) ?? null; },
      querySelectorAll: () => [],
    },
    ResizeObserver: class { observe(target: unknown) { observed.push(target); } disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
  };
  for (const [key, value] of Object.entries(globals)) {
    const had = key in g, old = g[key];
    g[key] = value;
    restore.push(() => { if (had) g[key] = old; else delete g[key]; });
  }
  return { vars, observed, queries, moved: () => win.dispatchEvent(new Event(LAYOUT_MOVED)) };
}
const el = (box: { r: Rect }, more: Record<string, unknown> = {}) => ({ getBoundingClientRect: () => box.r, ...more });

describe("each see-through watcher re-measures on a flip", () => {
  test("the dock's corners: a dock above the page has no corner bits; under the page it gets them back; its rectangle is written apart", async () => {
    const { watchDockCorners } = await import("../src/lib/seeThrough");
    const { vars, moved } = fakeDom();
    // On top: the dock under the title bar and the panel, the page below it.
    const dock = { r: rect(0, 400, 2300, 614) }, page = { r: rect(80, 614, 2300, 1300) };
    const stop = watchDockCorners(el(dock) as unknown as HTMLElement, el(page) as unknown as HTMLElement, true)!;
    expect([vars.get("--cm-dock-wedge-l"), vars.get("--cm-dock-wedge-r")]).toEqual(["0px", "0px"]);
    expect([vars.get("--cm-dock-left"), vars.get("--cm-dock-right"), vars.get("--cm-dock-top")]).toEqual(["0px", "2300px", "400px"]);
    // Flipped off: the dock is at the window's bottom right under the page; no size changed, the event re-notes.
    dock.r = rect(0, 1086, 2300, 1300);
    page.r = rect(80, 40, 2300, 1086);
    moved();
    expect([vars.get("--cm-dock-wedge-l"), vars.get("--cm-dock-wedge-r")]).toEqual(["0px", "var(--radius-2xl)"]);
    expect(vars.get("--cm-dock-top")).toBe("1086px");
    dock.r = rect(80, 1086, 2300, 1300);
    moved();
    expect([vars.get("--cm-dock-wedge-l"), vars.get("--cm-dock-wedge-r")]).toEqual(["var(--radius-2xl)", "var(--radius-2xl)"]);
    stop();
    expect(vars.size).toBe(0);
    // Stopped: the event no longer writes anything.
    moved();
    expect(vars.size).toBe(0);
  });

  test("the mixer: <main> is observed too, and the flip moves its box", async () => {
    const { watchMixerShape } = await import("../src/lib/seeThrough");
    const main = { tag: "main" };
    const { vars, observed, moved } = fakeDom({ query: (s: string) => (s === "main" ? main : null) });
    const parent = {};
    const mixer = { r: rect(1025, 400, 1275, 614) };
    const stop = watchMixerShape(el(mixer, { parentElement: parent }) as unknown as HTMLElement)!;
    expect(observed).toContain(main);
    expect(observed).toContain(parent);
    expect(vars.get("--cm-mixer-top")).toBe("400px");
    expect(vars.get("--cm-mixer-round")).toBe("var(--radius-2xl)");
    mixer.r = rect(1025, 1086, 1275, 1300);
    moved();
    expect(vars.get("--cm-mixer-top")).toBe("1086px");
    stop();
    expect(vars.size).toBe(0);
  });

  test("the Library's strip", async () => {
    const { watchLibraryViewsShape } = await import("../src/lib/seeThrough");
    const { vars, moved } = fakeDom();
    const page = { r: rect(80, 614, 2300, 1300) };
    const pageEl = el(page, { dataset: {} as Record<string, string>, parentElement: null, addEventListener() {}, removeEventListener() {} });
    const strip = { r: rect(80, 614, 400, 650) };
    const stop = watchLibraryViewsShape(el(strip, { closest: (s: string) => (s === "main" ? pageEl : null), parentElement: null }) as unknown as HTMLElement)!;
    expect(vars.get("--cm-views-y")).toBe("614px");
    page.r = rect(80, 40, 2300, 1086);
    strip.r = rect(80, 40, 400, 76);
    moved();
    expect(vars.get("--cm-views-y")).toBe("40px");
    stop();
    expect(vars.size).toBe(0);
  });

  test("the generated shapes", async () => {
    const { watchSeeThroughShapes } = await import("../src/lib/seeThroughShapes");
    const { queries, moved } = fakeDom();
    const main = { querySelector: () => null, parentElement: null };
    const notes = () => queries.filter(q => q === "[data-deck-view-panel]").length;
    const stop = watchSeeThroughShapes(main as unknown as HTMLElement, null)!;
    expect(notes()).toBe(1);
    moved();
    expect(notes()).toBe(2);
    stop();
    moved();
    expect(notes()).toBe(2);
  });

  test("the top panel writes its own left edge (the window's left with the decks on top) and takes it back", async () => {
    const { watchDeckPanelShape } = await import("../src/lib/seeThrough");
    const { vars } = fakeDom();
    const panel = el({ r: rect(0, 40, 2300, 400) }, { querySelector: () => null });
    const stop = watchDeckPanelShape(panel as unknown as HTMLElement)!;
    expect(vars.get("--cm-deck-left")).toBe("0px");
    expect(vars.get("--cm-deck-w")).toBe("2300px");
    expect(vars.get("--cm-deck-edge-l")).toBe("1");
    stop();
    expect(vars.size).toBe(0);
  });
});

// A small in-memory host for React's commits (as tests/deckDisplay.test.tsx): no layout, CSS, playback or network.
class ElementHost extends EventTarget {
  readonly nodeType = 1;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly children: (ElementHost | object)[] = [];
  readonly style = { setProperty() {} };
  textContent = "";
  constructor(readonly ownerDocument: EventTarget, name = "div") {
    super();
    this.tagName = name.toUpperCase();
  }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  appendChild(node: object) { this.children.push(node); }
  insertBefore(node: object, before: object) { const i = this.children.indexOf(before); this.children.splice(i < 0 ? this.children.length : i, 0, node); }
  removeChild(node: object) { this.children.splice(this.children.indexOf(node), 1); }
}

describe("continuity across flips (Decision 12)", () => {
  test("flipping, folding, «Μία οθόνη» (`bare`) and back keep both decks and the dock's root mounted; only the handle's class and the mixer change", async () => {
    const MiniPlayerModule = await import("../src/components/MiniPlayer");
    const player = await import("../src/lib/player");
    const handleModule = await import("../src/components/ui/ResizeHandle");
    const knob = await import("../src/components/ui/Knob");
    const slider = await import("../src/components/ui/slider");
    const vu = await import("../src/components/ui/VuMeter");
    const tooltip = await import("../src/components/ui/tooltip");
    const mounts: string[] = [];
    const unmounts: string[] = [];
    const handles: string[] = [];
    function Deck({ deck }: { deck: string }) {
      useEffect(() => { mounts.push(deck); return () => { unmounts.push(deck); }; }, [deck]);
      return null;
    }
    const spies = [
      spyOn(MiniPlayerModule, "default").mockImplementation(((props: { deck: string }) => createElement(Deck, { deck: props.deck })) as never),
      spyOn(player, "useTwoDeck").mockReturnValue(true),
      spyOn(handleModule, "ResizeHandle").mockImplementation(((props: { className?: string }) => { handles.push(props.className ?? ""); return null; }) as never),
      spyOn(knob, "Knob").mockImplementation((() => null) as never),
      spyOn(slider, "Slider").mockImplementation((() => null) as never),
      spyOn(vu, "VuMeter").mockImplementation((() => null) as never),
      spyOn(tooltip, "Tip").mockImplementation((() => null) as never),
      spyOn(tooltip, "Hint").mockImplementation((() => null) as never),
    ];
    const { default: DeckDock } = await import("../src/components/DeckDock");
    const document = Object.assign(new EventTarget(), {
      nodeType: 9, activeElement: null,
      createElement(name: string) { return new ElementHost(document, name); },
      createElementNS(_ns: string, name: string) { return new ElementHost(document, name); },
      createTextNode(value: string) { return { nodeType: 3, nodeValue: value }; },
    });
    const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {}, setTimeout, clearTimeout });
    const globals = { document, window, IS_REACT_ACT_ENVIRONMENT: true };
    const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
    for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    const host = new ElementHost(document);
    const root = createRoot(host as unknown as Element);
    try {
      const render = (top: boolean, collapsed = false, bare = false) => act(async () => {
        root.render(createElement(DeckDock, { height: 214, isDragging: false, handleProps: undefined, collapsed, bare, top }));
      });
      const mixers = () => (host.children[0] as ElementHost).children.filter(node => node instanceof ElementHost && node.attributes.get("class")?.includes("cm-mixer-enter")).length;
      await render(false);
      const dockRoot = host.children[0];
      const decks = (dockRoot as ElementHost).children.filter(node => node instanceof ElementHost && node.attributes.get("class")?.includes("flex-1"));
      expect(decks).toHaveLength(2);
      expect(handles.at(-1)).toBe("absolute -top-1.5 inset-x-0 z-40");
      for (const [top, collapsed, bare] of [[true, false], [true, true], [false, true], [false, false], [true, false], [false, false], [false, false, true], [true, true, true], [false, false]] as const) {
        await render(top, collapsed, bare);
        expect(mixers()).toBe(bare ? 0 : 1);
        // The same root and the same two deck wrappers, never a new element.
        expect(host.children[0]).toBe(dockRoot);
        expect((dockRoot as ElementHost).children.filter(node => decks.includes(node as ElementHost))).toHaveLength(2);
        if (!collapsed) expect(handles.at(-1)).toBe(top ? "absolute -bottom-1.5 inset-x-0 z-40" : "absolute -top-1.5 inset-x-0 z-40");
      }
      expect(mounts).toEqual(["A", "B"]);
      expect(unmounts).toEqual([]);
    } finally {
      try { await act(async () => root.unmount()); }
      finally {
        for (const [key, descriptor] of saved) {
          if (descriptor) Object.defineProperty(globalThis, key, descriptor);
          else Reflect.deleteProperty(globalThis, key);
        }
        for (const spy of spies) spy.mockRestore();
      }
    }
    expect(unmounts.sort()).toEqual(["A", "B"]);
  });
});
