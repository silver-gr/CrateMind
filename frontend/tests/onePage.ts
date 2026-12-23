/**
 * One made-up page for all tests of «Μία οθόνη»: what React commits stands in a tree with attributes, classes, focus and boxes, and
 * events travel through it as in a browser (down, then up, to the document and the window). There is no layout: every box is
 * 0 × 0 until a test sets its `rect`, and nothing is painted. Radix menus and pop-ups need more than this; their parts are
 * replaced in the tests that open them.
 *
 *   const at = onePage();
 *   await at.render(<Thing />);
 *   await at.press(at.get('[aria-label="Παύση"]'));
 *   await at.key("KeyJ", "j");
 */
import { afterEach, beforeEach } from "bun:test";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

type Hear = ((event: Event) => void) | { handleEvent(event: Event): void };
type How = boolean | { capture?: boolean; once?: boolean } | undefined;
const captures = (how: How) => (typeof how === "object" ? !!how.capture : !!how);

/** What hears events: a box, the document, the window. `up` is where an event goes next. */
class Place {
  private heard: { type: string; hear: Hear; capture: boolean; once: boolean }[] = [];
  up(): Place | null { return null; }
  addEventListener(type: string, hear: Hear | null, how?: How) {
    const capture = captures(how);
    if (!hear || this.heard.some(one => one.type === type && one.hear === hear && one.capture === capture)) return;
    this.heard.push({ type, hear, capture, once: typeof how === "object" && !!how.once });
  }
  removeEventListener(type: string, hear: Hear | null, how?: How) {
    this.heard = this.heard.filter(one => one.type !== type || one.hear !== hear || one.capture !== captures(how));
  }
  /** How many listeners of a type stand here: a component that left has taken its own along. */
  listeners(type: string) { return this.heard.filter(one => one.type === type).length; }
  dispatchEvent(event: Event): boolean {
    const path: Place[] = [];
    for (let place: Place | null = this; place; place = place.up()) path.push(place);
    let stopped = false, atOnce = false;
    const put = (name: string, value: unknown) => Object.defineProperty(event, name, { configurable: true, value });
    put("target", this);
    put("stopPropagation", () => { stopped = true; });
    put("stopImmediatePropagation", () => { stopped = atOnce = true; });
    const tell = (place: Place, capture: boolean) => {
      if (stopped) return;
      put("currentTarget", place);
      for (const one of [...place.heard]) {
        if (atOnce || one.type !== event.type || one.capture !== capture || !place.heard.includes(one)) continue;
        if (one.once) place.heard = place.heard.filter(other => other !== one);
        if (typeof one.hear === "function") one.hear.call(place, event); else one.hear.handleEvent(event);
      }
    };
    for (const place of [...path].reverse()) tell(place, true);
    for (const place of event.bubbles ? path : [this]) tell(place, false);
    return !event.defaultPrevented;
  }
}

// ---- Selectors: tag, #id, .class, [name], [name="v"] with ^= $= *=, :not() :is() :has() :focus :disabled, a space and > ----

const split = (text: string, by: string) => {
  const parts: string[] = [""];
  let depth = 0, quoted = false;
  for (const sign of text) {
    if (sign === '"') quoted = !quoted;
    if (!quoted && "([".includes(sign)) depth++;
    if (!quoted && ")]".includes(sign)) depth--;
    if (sign === by && depth === 0 && !quoted) parts.push(""); else parts[parts.length - 1] += sign;
  }
  return parts.map(part => part.trim()).filter(Boolean);
};
const SIMPLE = /^(?:([a-z][\w-]*|\*)|#([\w-]+)|\.((?:\\.|[\w-])+)|\[([\w-]+)(?:([\^$*~]?)="?([^"\]]*)"?)?\]|::?([\w-]+))/i;

function isOne(box: Box, compound: string): boolean {
  let rest = compound;
  while (rest) {
    const hit = rest.match(SIMPLE);
    if (!hit) throw new Error(`onePage: cannot read the selector «${compound}»`);
    rest = rest.slice(hit[0].length);
    const [, tag, id, name, attribute, how, value, pseudo] = hit;
    if (tag && tag !== "*" && box.localName !== tag.toLowerCase()) return false;
    if (id && box.id !== id) return false;
    if (name && !box.classes().includes(name.replace(/\\/g, ""))) return false;
    if (attribute) {
      const own = box.getAttribute(attribute);
      if (own === null) return false;
      if (value !== undefined && !(how === "^" ? own.startsWith(value) : how === "$" ? own.endsWith(value) : how === "*" ? own.includes(value)
        : how === "~" ? own.split(/\s+/).includes(value) : own === value)) return false;
    }
    if (pseudo) {
      let inside = "";
      if (rest.startsWith("(")) {
        let depth = 0, end = 0;
        do { depth += rest[end] === "(" ? 1 : rest[end] === ")" ? -1 : 0; end++; } while (depth > 0);
        inside = rest.slice(1, end - 1);
        rest = rest.slice(end);
      }
      if (pseudo === "not" ? box.matches(inside) : pseudo === "is" || pseudo === "where" ? !box.matches(inside)
        : pseudo === "has" ? !split(inside, ",").some(one => (one.startsWith(">") ? box.children.some(kid => kid.matches(one.slice(1).trim())) : box.querySelector(one)))
        : pseudo === "focus" || pseudo === "focus-visible" ? box.ownerDocument.activeElement !== box
        : pseudo === "disabled" ? !box.hasAttribute("disabled") : pseudo === "enabled" ? box.hasAttribute("disabled")
        : pseudo === "scope" ? false : true) return false;
    }
  }
  return true;
}
/** The whole selector, read from its right end. */
function isChain(box: Box, chain: string): boolean {
  const steps = split(chain.replace(/\s*>\s*/g, " > "), " ");
  const from = (at: Box | null, last: number): boolean => {
    if (!at || !isOne(at, steps[last])) return false;
    if (last === 0) return true;
    if (steps[last - 1] === ">") return from(at.parentElement, last - 2);
    for (let above = at.parentElement; above; above = above.parentElement) if (from(above, last - 1)) return true;
    return false;
  };
  return from(box, steps.length - 1);
}

// ---- The tree --------------------------------------------------------------------------------------------------------------

/** React reads which kind of node this is from these numbers. */
class Leaf extends Place {
  parentNode: Box | null = null;
  constructor(readonly ownerDocument: Page, readonly nodeType: number, public nodeName: string, public nodeValue: string | null = null) { super(); }
  override up(): Place | null { return this.parentNode ?? null; }
  get parentElement(): Box | null { return this.parentNode; }
  get textContent(): string { return this.nodeValue ?? ""; }
  set textContent(text: string) { this.nodeValue = text; }
  get data() { return this.nodeValue; }
  get isConnected(): boolean { return this.parentNode?.isConnected ?? false; }
  get nextSibling(): Leaf | null { const kids = this.parentNode?.childNodes ?? []; return kids[kids.indexOf(this) + 1] ?? null; }
  get previousSibling(): Leaf | null { const kids = this.parentNode?.childNodes ?? []; return kids[kids.indexOf(this) - 1] ?? null; }
  getRootNode(): Leaf | Page { return this.isConnected ? this.ownerDocument : this; }
  remove() { this.parentNode?.removeChild(this); }
}

class Style {
  setProperty(name: string, value: string) { (this as Record<string, unknown>)[name] = value; }
  getPropertyValue(name: string) { return String((this as Record<string, unknown>)[name] ?? ""); }
  removeProperty(name: string) { delete (this as Record<string, unknown>)[name]; }
}

/** One element. `rect` is its place on the page, `scrolled` every place it was asked to scroll to. */
export class Box extends Leaf {
  readonly childNodes: Leaf[] = [];
  readonly style = new Style() as Style & Record<string, string>;
  readonly dataset: Record<string, string | undefined>;
  private readonly marks = new Map<string, string>();
  rect = { x: 0, y: 0, width: 0, height: 0 };
  scrollTop = 0; scrollLeft = 0; scrollHeight = 0; scrollWidth = 0;
  scrolled: unknown[] = [];
  readonly localName: string;
  constructor(page: Page, tag: string, readonly namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(page, 1, tag.toUpperCase());
    this.localName = tag.toLowerCase();
    const name = (key: string) => `data-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
    this.dataset = new Proxy({}, {
      get: (_, key) => this.marks.get(name(String(key))),
      set: (_, key, value) => { this.marks.set(name(String(key)), String(value)); return true; },
      deleteProperty: (_, key) => { this.marks.delete(name(String(key))); return true; },
      has: (_, key) => this.marks.has(name(String(key))),
    });
  }
  get tagName() { return this.nodeName; }
  get id() { return this.marks.get("id") ?? ""; }
  get className() { return this.marks.get("class") ?? ""; }
  set className(value: string) { this.marks.set("class", value); }
  classes() { return this.className.split(/\s+/).filter(Boolean); }
  get classList() {
    const put = (names: string[]) => { this.className = names.join(" "); };
    return { contains: (name: string) => this.classes().includes(name), add: (name: string) => put([...new Set([...this.classes(), name])]), remove: (name: string) => put(this.classes().filter(one => one !== name)) };
  }
  // A field: React asks for its kind, and wraps `value` to see what changed it.
  private typed = "";
  get value() { return this.typed; }
  set value(value: string) { this.typed = String(value); }
  attachEvent() {} detachEvent() {}
  selectionStart = 0; selectionEnd = 0;
  setSelectionRange(from: number, to: number) { this.selectionStart = from; this.selectionEnd = to; }
  select() { this.setSelectionRange(0, this.typed.length); }
  get type() { return this.marks.get("type") ?? (this.localName === "input" ? "text" : ""); }
  set type(value: string) { this.marks.set("type", value); }
  get isContentEditable() { return this.marks.get("contenteditable") === "true"; }
  setAttribute(name: string, value: unknown) { this.marks.set(name, String(value)); }
  getAttribute(name: string) { return this.marks.get(name) ?? null; }
  hasAttribute(name: string) { return this.marks.has(name); }
  removeAttribute(name: string) { this.marks.delete(name); }
  getAttributeNames() { return [...this.marks.keys()]; }

  get children(): Box[] { return this.childNodes.filter((kid): kid is Box => kid instanceof Box); }
  get childElementCount() { return this.children.length; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get firstElementChild() { return this.children[0] ?? null; }
  override get isConnected(): boolean { return this === this.ownerDocument.documentElement || super.isConnected; }
  override get textContent(): string { return this.childNodes.map(kid => (kid.nodeType === 8 ? "" : kid.textContent)).join(""); }
  override set textContent(text: string) {
    for (const kid of [...this.childNodes]) this.removeChild(kid);
    if (text) this.appendChild(new Leaf(this.ownerDocument, 3, "#text", text));
  }
  insertBefore<T extends Leaf>(kid: T, before: Leaf | null): T {
    kid.remove();
    const at = before ? this.childNodes.indexOf(before) : -1;
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, kid);
    kid.parentNode = this;
    return kid;
  }
  appendChild<T extends Leaf>(kid: T): T { return this.insertBefore(kid, null); }
  append(...kids: Leaf[]) { kids.forEach(kid => this.appendChild(kid)); }
  removeChild<T extends Leaf>(kid: T): T {
    const at = this.childNodes.indexOf(kid);
    if (at < 0) throw new Error("onePage: removeChild of a node that is not here");
    // As in a browser the focus falls back to the body, without a word.
    const { activeElement, body } = this.ownerDocument;
    if (kid instanceof Box && kid.contains(activeElement)) this.ownerDocument.activeElement = body;
    this.childNodes.splice(at, 1);
    kid.parentNode = null;
    return kid;
  }
  contains(other: unknown): boolean {
    for (let at = other instanceof Leaf ? other : null; at; at = at.parentNode) if (at === this) return true;
    return false;
  }
  matches(selector: string): boolean { return split(selector, ",").some(one => isChain(this, one)); }
  closest(selector: string): Box | null { return this.matches(selector) ? this : this.parentNode?.closest(selector) ?? null; }
  querySelectorAll(selector: string): Box[] { return this.children.flatMap(kid => [...(kid.matches(selector) ? [kid] : []), ...kid.querySelectorAll(selector)]); }
  querySelector(selector: string): Box | null { return this.querySelectorAll(selector)[0] ?? null; }

  getBoundingClientRect() {
    const { x, y, width, height } = this.rect;
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON: () => this.rect };
  }
  get offsetWidth() { return this.rect.width; }
  get offsetHeight() { return this.rect.height; }
  get clientWidth() { return this.rect.width; }
  get clientHeight() { return this.rect.height; }
  scrollTo(place: unknown, top?: number) {
    this.scrolled.push(place);
    const before = this.scrollTop;
    this.scrollTop = typeof place === "object" ? (place as { top?: number }).top ?? this.scrollTop : top ?? this.scrollTop;
    if (this.scrollTop !== before) this.dispatchEvent(new Event("scroll"));
  }
  scrollIntoView(how?: unknown) { this.scrolled.push(how ?? true); }
  focus() {
    const page = this.ownerDocument, before = page.activeElement;
    if (before === this || !this.isConnected || this.hasAttribute("disabled") || this.closest("[inert], [hidden]")) return;
    page.activeElement = this;
    for (const [box, types] of [[before, ["blur", "focusout"]], [this, ["focus", "focusin"]]] as const)
      for (const type of types) box.dispatchEvent(Object.assign(new Event(type, { bubbles: type.length > 5 }), { relatedTarget: box === this ? before : this }));
  }
  blur() { if (this.ownerDocument.activeElement === this) { this.ownerDocument.activeElement = this.ownerDocument.body; this.dispatchEvent(new Event("blur")); this.dispatchEvent(new Event("focusout", { bubbles: true })); } }
  click() { this.dispatchEvent(Object.assign(new Event("click", { bubbles: true, cancelable: true }), { button: 0, detail: 0 })); }
  private captured: number | null = null;
  setPointerCapture(id: number) { this.captured = id; }
  hasPointerCapture(id: number) { return this.captured === id; }
  releasePointerCapture() { this.captured = null; }
  /** Nothing is painted: a component that asks for a canvas's context gets none, as with an old browser. */
  getContext() { return null; }
}

class Page extends Place {
  readonly nodeType = 9; readonly nodeName = "#document"; readonly ownerDocument = null; readonly readyState = "complete";
  hidden = false; visibilityState = "visible";
  readonly documentElement: Box; readonly head: Box; readonly body: Box;
  activeElement: Box;
  defaultView: Window_ | null = null;
  constructor() {
    super();
    this.documentElement = new Box(this, "html");
    this.head = this.documentElement.appendChild(new Box(this, "head"));
    this.body = this.documentElement.appendChild(new Box(this, "body"));
    this.activeElement = this.body;
  }
  override up() { return this.defaultView; }
  createElement(tag: string) { return new Box(this, tag); }
  createElementNS(space: string, tag: string) { return new Box(this, tag, space); }
  createTextNode(text: string) { return new Leaf(this, 3, "#text", text); }
  createComment(text: string) { return new Leaf(this, 8, "#comment", text); }
  querySelector(selector: string) { return this.documentElement.querySelector(selector); }
  querySelectorAll(selector: string) { return this.documentElement.querySelectorAll(selector); }
  getElementById(id: string) { return this.documentElement.querySelector(`#${id}`); }
  contains(other: unknown) { return other === this || this.documentElement.contains(other); }
  hasFocus() { return !this.hidden; }
}
// The last step of an event's way up starts at <html>.
Object.defineProperty(Box.prototype, "up", { value(this: Box) { return this.parentNode ?? (this === this.ownerDocument.documentElement ? this.ownerDocument : null); } });

class Window_ extends Place {
  devicePixelRatio = 1; scrollX = 0; scrollY = 0;
  readonly HTMLIFrameElement = class {}; readonly HTMLInputElement = Box; readonly HTMLElement = Box; readonly Element = Box; readonly Node = Leaf;
  constructor(readonly document: Page, public innerWidth: number, public innerHeight: number, readonly location: URL) { super(); }
  getComputedStyle(box: Box) { return Object.assign(new Style(), box.style); }
  matchMedia(media: string) { return { media, matches: false, addEventListener() {}, removeEventListener() {} }; }
  getSelection() { return { anchorNode: null, anchorOffset: 0, focusNode: null, focusOffset: 0, rangeCount: 0, removeAllRanges() {} }; }
  // The names of the moment, so that fake timers and a test's own frames count here too.
  get setTimeout() { return globalThis.setTimeout; } get clearTimeout() { return globalThis.clearTimeout; }
  get setInterval() { return globalThis.setInterval; } get clearInterval() { return globalThis.clearInterval; }
  get requestAnimationFrame() { return globalThis.requestAnimationFrame; } get cancelAnimationFrame() { return globalThis.cancelAnimationFrame; }
  get navigator() { return globalThis.navigator; }
  get ResizeObserver() { return globalThis.ResizeObserver; }
}

type Init = Record<string, unknown>;
const made = (type: string, init: Init, bubbles = true) => Object.assign(new Event(type, { bubbles, cancelable: true }), init);

export interface OnePage {
  readonly document: Page; readonly window: Window_;
  /** The box React renders into, a child of the body. */
  readonly root: Box;
  render(node: ReactNode): Promise<void>;
  unmount(): Promise<void>;
  /** The first box a selector finds, anywhere on the page; none is an error that names what stands there. */
  get(selector: string): Box;
  all(selector: string): Box[];
  /** Everything written on the page. */
  text(): string;
  /** Any event at a box, the document or the window. */
  send(at: Place, type: string, init?: Init): Promise<Event>;
  /** A whole press of the mouse, with the focus a browser would give; `detail` is 2 for a second press. */
  press(at: Box, init?: Init): Promise<void>;
  /** A key, at the box that has the focus: `code` as «KeyJ», `key` as typed. Answers with the event, for `defaultPrevented`. */
  key(code: string, key?: string, init?: Init): Promise<Event>;
  /** Text typed into a field of React's. */
  type(at: Box, text: string): Promise<void>;
  /** Runs the next frame, and tells how many callbacks stood in it. */
  frame(): Promise<number>;
  /** An app event on the window (`cratemind:…`). */
  tell(type: string, detail?: unknown): Promise<void>;
  /** The window's size, told as a browser tells it. */
  resize(W: number, H: number): Promise<void>;
  /** Tells whatever watches this box (`ResizeObserver`) that its `rect` changed. */
  measured(at: Box): Promise<void>;
}

/** Called once at the top of a test file: a fresh page before each test, and every global back after it. */
export function onePage({ W = 2300, H = 1300, address = "http://localhost/library" }: { W?: number; H?: number; address?: string } = {}): OnePage {
  let page: Page, win: Window_, box: Box, root: Root | null = null;
  let frames = new Map<number, FrameRequestCallback>(), watched: { watcher: ResizeObserverCallback; box: Box }[] = [], count = 0;
  let saved: (readonly [string, PropertyDescriptor | undefined])[] = [];

  beforeEach(() => {
    page = new Page();
    win = page.defaultView = new Window_(page, W, H, new URL(address));
    box = page.body.appendChild(new Box(page, "div"));
    frames = new Map(); watched = []; count = 0;
    class Watch {
      constructor(private readonly watcher: ResizeObserverCallback) {}
      observe(at: Box) { watched.push({ watcher: this.watcher, box: at }); }
      unobserve(at: Box) { watched = watched.filter(one => one.watcher !== this.watcher || one.box !== at); }
      disconnect() { watched = watched.filter(one => one.watcher !== this.watcher); }
    }
    const still = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
    const globals: Record<string, unknown> = {
      document: page, window: win, IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Watch, MutationObserver: still, IntersectionObserver: still,
      HTMLElement: Box, Element: Box, Node: Leaf, HTMLFormElement: class {}, getComputedStyle: (at: Box) => win.getComputedStyle(at),
      DOMRect: class { constructor(public x = 0, public y = 0, public width = 0, public height = 0) {} },
      requestAnimationFrame: (run: FrameRequestCallback) => { frames.set(++count, run); return count; },
      cancelAnimationFrame: (id: number) => { frames.delete(id); },
    };
    saved = Object.keys(globals).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  });
  afterEach(async () => {
    await at.unmount();
    for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
  });

  const focusable = "button, a[href], input, textarea, select, [tabindex]";
  const at: OnePage = {
    get document() { return page; }, get window() { return win; }, get root() { return box; },
    render: node => act(async () => { (root ??= createRoot(box as unknown as Element)).render(node); }),
    unmount: () => act(async () => { root?.unmount(); root = null; }),
    get(selector) {
      const found = page.querySelector(selector);
      if (!found) throw new Error(`onePage: nothing matches «${selector}». On the page: ${page.body.textContent.slice(0, 400)}`);
      return found;
    },
    all: selector => page.querySelectorAll(selector),
    text: () => page.body.textContent,
    async send(place, type, init = {}) {
      const event = made(type, init);
      await act(async () => { place.dispatchEvent(event); });
      return event;
    },
    async press(target, init = {}) {
      const mouse = { button: 0, buttons: 1, detail: 1, pointerId: 1, pointerType: "mouse", isPrimary: true, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, clientX: 0, clientY: 0, ...init };
      // A disabled button hears nothing of a press.
      const off = target.closest("button")?.hasAttribute("disabled");
      await at.send(target, "pointerdown", mouse);
      if (!off && !(await at.send(target, "mousedown", mouse)).defaultPrevented)
        await act(async () => { (target.closest(focusable) ?? page.body).focus(); if (!target.closest(focusable)) page.activeElement = page.body; });
      await at.send(target, "pointerup", { ...mouse, buttons: 0 });
      if (off) return;
      await at.send(target, "mouseup", { ...mouse, buttons: 0 });
      if (mouse.button === 0) await at.send(target, "click", { ...mouse, buttons: 0 });
      if (mouse.button === 0 && mouse.detail === 2) await at.send(target, "dblclick", { ...mouse, buttons: 0 });
      if (mouse.button === 2) await at.send(target, "contextmenu", { ...mouse, buttons: 0 });
    },
    key: (code, key = code, init = {}) => at.send(page.activeElement, "keydown", { code, key, keyCode: 0, repeat: false, isComposing: false, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...init }),
    async type(target, text) {
      await act(async () => target.focus());
      Object.getOwnPropertyDescriptor(Box.prototype, "value")!.set!.call(target, text);
      target.setSelectionRange(text.length, text.length);
      // React was loaded before there was a page, so it reads a field when a key comes up in it, not on «input».
      await at.send(target, "input", { data: text });
      await at.send(target, "keyup", { key: text.slice(-1) });
    },
    async frame() {
      const now = [...frames.values()];
      frames = new Map();
      await act(async () => { for (const run of now) run(performance.now()); });
      return now.length;
    },
    tell: (type, detail) => act(async () => { win.dispatchEvent(new CustomEvent(type, { detail })); }),
    resize: (w, h) => act(async () => { win.innerWidth = w; win.innerHeight = h; win.dispatchEvent(new Event("resize")); }),
    measured: target => act(async () => {
      for (const one of [...watched]) if (one.box === target) one.watcher([{ target, contentRect: target.getBoundingClientRect() }] as unknown as ResizeObserverEntry[], null as never);
    }),
  };
  return at;
}
