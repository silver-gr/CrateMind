// The page mark at rest: the plain mark stands in the canvas's place whenever nothing lights the logo (2026-12-17).
import { afterEach, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import NeonLogo from "../src/components/ui/NeonLogo";

const g = globalThis as Record<string, any>;
const saved = new Map<string, PropertyDescriptor | undefined>();
let frames: FrameRequestCallback[] = [];
let tour: (() => void) | null = null;
let now = 0;

/** As little of a page as react-dom and the logo's effect touch: boxes in a tree, a 2D context and a WebGL one. */
class Box extends EventTarget {
  nodeType = 1; namespaceURI = "http://www.w3.org/1999/xhtml"; style: Record<string, string> = {}; kids: Box[] = [];
  clientWidth = 488; clientHeight = 488; width = 0; height = 0; isConnected = true; parentNode: Box | null = null;
  constructor(public tagName: string, public ownerDocument: unknown) { super(); }
  get nodeName() { return this.tagName; }
  setAttribute() {} removeAttribute() {} hasAttribute() { return false; }
  appendChild(kid: Box) { this.kids.push(kid); kid.parentNode = this; return kid; }
  insertBefore(kid: Box) { return this.appendChild(kid); }
  removeChild(kid: Box) { this.kids = this.kids.filter(k => k !== kid); return kid; }
  getBoundingClientRect() { return { left: 1800, top: 800, width: 488, height: 488 }; }
  getContext(kind: string) { return kind === "webgl2" ? gl : context; }
  find(tag: string): Box[] { return this.kids.flatMap(k => [...(k.tagName === tag ? [k] : []), ...k.find(tag)]); }
}
let draws = 0;
const gl: any = new Proxy({}, { get: (_, name) => {
  if (name === "drawArrays") return () => { draws++; };
  if (name === "getExtension") return () => null;
  if (name === "isContextLost") return () => false;
  return typeof name === "string" && /^[A-Z0-9_]+$/.test(name) ? 1 : () => ({});
} });
const context: any = new Proxy({}, { set: () => true, get: (_, name) =>
  name === "getImageData" ? (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : () => {} });

const globals = () => {
  const document: any = Object.assign(new EventTarget(), { nodeType: 9, hidden: false, activeElement: null });
  document.createElement = (tag: string) => new Box(tag.toUpperCase(), document);
  document.documentElement = new Box("HTML", document);
  const media = Object.assign(new EventTarget(), { matches: false });
  const window: any = Object.assign(new EventTarget(), {
    document, devicePixelRatio: 1, HTMLIFrameElement: class {}, matchMedia: () => media, clearInterval: () => { tour = null; },
    setInterval: (fn: () => void) => { tour = fn; return 1; },
  });
  return {
    document, window, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: (fn: FrameRequestCallback) => frames.push(fn), cancelAnimationFrame: () => { frames = []; },
    ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} },
    Image: class { naturalWidth = 1000; naturalHeight = 1000; onload: (() => void) | null = null; set src(_: string) { queueMicrotask(() => this.onload?.()); } },
  };
};
beforeEach(() => {
  frames = []; tour = null; now = 0; draws = 0;
  for (const [key, value] of Object.entries(globals())) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
});
afterEach(() => {
  for (const [key, old] of saved) { if (old) Object.defineProperty(globalThis, key, old); else Reflect.deleteProperty(globalThis, key); }
  saved.clear();
});

/** Runs `seconds` of frames at 60 a second, or until the loop stops by itself; says how many ran. */
const run = (seconds: number) => {
  let ran = 0;
  for (; ran < seconds * 60 && frames.length; ran++) { const due = frames; frames = []; now += 1000 / 60; for (const fn of due) fn(now); }
  return ran;
};
const pointer = (x: number, y: number) => g.window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: x, clientY: y }));

async function mount(still: boolean) {
  const host = new Box("DIV", g.document);
  const root = createRoot(host as unknown as Element);
  const render = (calm: boolean) => act(async () => {
    root.render(<NeonLogo src="/logo-mark.svg" idle="none" igniteOnShow intro={false} tourEvery={20} tourSeconds={7} still={calm} plain={<span />} />);
  });
  await render(still);
  const canvas = host.find("CANVAS")[0], plain = host.find("SPAN")[0].parentNode!;
  const shown = () => `${canvas.style.display === "none" ? "" : "canvas"}${plain.style.display === "none" ? "" : "plain"}`;
  return { shown, render, canvas, end: () => act(async () => root.unmount()) };
}

test("the flare and a tour show the canvas, and the plain mark is back when they end", async () => {
  const mark = await mount(false);
  expect(mark.shown()).toBe("plain");
  run(1);
  expect(mark.shown()).toBe("canvas");
  expect(run(10)).toBeLessThan(600);
  expect(mark.shown()).toBe("plain");
  tour!();
  run(3);
  expect(mark.shown()).toBe("canvas");
  expect(run(20)).toBeLessThan(1200);
  expect(mark.shown()).toBe("plain");
  await mark.end();
  expect(tour).toBeNull();
});

test("a pointer elsewhere in the window wakes nothing; over the mark it lights it, with reduced motion on too", async () => {
  for (const still of [false, true]) {
    const mark = await mount(still);
    run(20);
    draws = 0;
    pointer(400, 300);
    expect(frames).toHaveLength(0);
    pointer(2000, 1000);
    run(5);
    expect(mark.shown()).toBe("canvas");
    expect(draws).toBeGreaterThan(0);
    // Gone again: the light fades, then the plain mark stands and the loop has stopped.
    pointer(400, 300);
    run(20);
    expect(mark.shown()).toBe("plain");
    expect(frames).toHaveLength(0);
    await mark.end();
  }
});

test("«Μειωμένη κίνηση» switched on ends a tour at once, and switched off lets the next one start", async () => {
  const mark = await mount(false);
  run(20);
  tour!();
  run(3);
  expect(mark.shown()).toBe("canvas");
  await mark.render(true);
  expect(run(20)).toBeLessThan(3);
  expect(mark.shown()).toBe("plain");
  tour!();
  expect(frames).toHaveLength(0);
  await mark.render(false);
  run(1);
  tour!();
  run(1);
  expect(mark.shown()).toBe("canvas");
  await mark.end();
});

test("the system's own switch does the same", async () => {
  const mark = await mount(false);
  run(1);
  const media = g.window.matchMedia();
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  run(1);
  expect(mark.shown()).toBe("plain");
  expect(frames).toHaveLength(0);
  await mark.end();
});

test("a lost WebGL context leaves the plain mark", async () => {
  const mark = await mount(false);
  run(1);
  expect(mark.shown()).toBe("canvas");
  mark.canvas.dispatchEvent(new Event("webglcontextlost"));
  expect(mark.shown()).toBe("plain");
  await mark.end();
});
