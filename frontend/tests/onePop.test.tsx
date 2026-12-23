// «Μία οθόνη»: its pop-ups and the words that open menus. The page here is made by hand and Radix stands aside, so the order of a
// real press is not in it; that was tried with real clicks in Chromium and in WebKit.
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { act, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { Popover as PopoverPrimitive } from "radix-ui";
import * as menu from "../src/components/ui/dropdown-menu";
import * as popover from "../src/components/ui/popover";
import { captureDialogOpener } from "../src/lib/dialogFocus";
import { hasOpenSurface } from "../src/lib/keyboardGuard";
import type { MenuEntry } from "../src/lib/menus/entries";
import { PopHost, closePop, isPopOpen, openPop, opens, useOpenPop, type PopSpec } from "../src/one/blocks/pop";
import { ColumnTitle, NameTitle } from "../src/one/blocks/titles";
import { KeyHint, Word, WordMenu } from "../src/one/blocks/word";

/** As little of a page as react-dom and the blocks touch: boxes in a tree, one of them with the focus. */
class Box extends EventTarget {
  nodeType = 1; namespaceURI = "http://www.w3.org/1999/xhtml"; style: Record<string, string> = {}; kids: Box[] = []; marks = new Map<string, string>();
  textContent = ""; parentNode: Box | null = null; isConnected = true; rect = { x: 40, y: 100, width: 60, height: 28 };
  constructor(public tagName: string, public ownerDocument: Page) { super(); }
  get nodeName() { return this.tagName; }
  setAttribute(name: string, value: string) { this.marks.set(name, value); } removeAttribute(name: string) { this.marks.delete(name); }
  appendChild(kid: Box) { this.kids.push(kid); kid.parentNode = this; return kid; }
  insertBefore(kid: Box) { return this.appendChild(kid); }
  removeChild(kid: Box) { this.kids = this.kids.filter(k => k !== kid); kid.isConnected = false; return kid; }
  getBoundingClientRect() { return this.rect; }
  /** Only `[name]` and `[name="value"]`, one after the other. */
  matches(selector: string) {
    return /^(\[[^\]]+\])+$/.test(selector) && [...selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, name, value]) =>
      value === undefined ? this.marks.has(name) : this.marks.get(name) === value);
  }
  closest(selector: string): Box | null { return this.matches(selector) ? this : this.parentNode?.closest(selector) ?? null; }
  contains(box: unknown): boolean { return box === this || this.kids.some(kid => kid.contains?.(box)); }
  focus() { this.ownerDocument.activeElement = this; }
  blur() {}
}
class Page extends EventTarget {
  nodeType = 9; body = new Box("BODY", this); activeElement: Box = this.body; main = new Box("DIV", this);
  /** The open pop-up and the open windows, as a selector finds them. */
  pop: Box | null = null; windows: Box[] = [];
  createElement(tag: string) { return new Box(tag.toUpperCase(), this); }
  createTextNode(text: string) { return Object.assign(new Box("#text", this), { nodeType: 3, nodeValue: text }); }
  querySelector(selector: string) { return selector === "[data-one-main]" ? this.main : selector === "[data-one-pop]" ? this.pop : null; }
  querySelectorAll(selector: string) { return selector.includes('[role="dialog"]') ? this.windows : []; }
}

let page: Page;
let root: ReturnType<typeof createRoot>;
let saved: (readonly [string, PropertyDescriptor | undefined])[] = [];
beforeEach(() => {
  page = new Page();
  const window = Object.assign(new EventTarget(), { document: page, HTMLIFrameElement: class {} });
  const globals = { document: page, window, IS_REACT_ACT_ENVIRONMENT: true, MutationObserver: class { observe() {} disconnect() {} },
    DOMRect: class { constructor(public x: number, public y: number, public width: number, public height: number) {} } };
  saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  root = createRoot(new Box("DIV", page) as unknown as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  mock.restore();
  for (const [key, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
  }
});

const asNode = (box: Box) => box as unknown as HTMLElement;
/** A press as React hands it over: `detail` 0 is a key. */
const press = (at: Box, detail = 1) => ({ currentTarget: at, detail }) as unknown as React.MouseEvent<HTMLElement>;
const event = (target: Box | null = null, type = "pointerdown") => {
  const e = { target, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, detail: { originalEvent: { type } } };
  return e;
};

// ---- Pop-ups -------------------------------------------------------------------------------------------------------------

type Contents = ComponentProps<typeof popover.PopoverContent>;
/** The host with Radix's parts in place: what the open pop-up was given, or null. */
async function host(ui: ReactNode = null) {
  let contents: Contents | null = null, dismiss: ((open: boolean) => void) | undefined;
  let anchor: { getBoundingClientRect(): object } | null | undefined = null;
  spyOn(popover, "Popover").mockImplementation(props => { dismiss = props.onOpenChange; return <>{props.children}</>; });
  spyOn(popover, "PopoverAnchor").mockImplementation(props => { anchor = props.virtualRef?.current; return null; });
  spyOn(popover, "PopoverContent").mockImplementation(props => { contents = props; return <div>{props.children}</div>; });
  const Reads = () => { if (useOpenPop() === null) contents = null; return null; };
  await act(async () => root.render(<><Reads /><PopHost />{ui}</>));
  return { get contents() { return contents; }, dismiss: () => act(async () => dismiss?.(false)), rect: () => anchor?.getBoundingClientRect() };
}
const spec = (over: Partial<PopSpec> = {}): Omit<PopSpec, "id" | "at"> => ({ w: 320, title: "Στήλες", Body: () => null, ...over });
const open = (id: string, at: Box, over?: Partial<PopSpec>, detail?: number) => act(async () => opens(id, () => spec(over)).onClick(press(at, detail)));

test("an open pop-up is a named group: the key guard does not see it, and its opener names no menu", async () => {
  const h = await host();
  const at = page.createElement("button");
  expect(Object.keys(opens("cols", () => spec()))).toEqual(["onClick", "data-opens"]);
  await open("cols", at);
  expect(at.marks.has("aria-haspopup")).toBe(false);
  // As Radix writes it: our role stands in the place of its own «dialog».
  const { onOpenAutoFocus: _a, onCloseAutoFocus: _b, onInteractOutside: _c, children: _d, ...props } = h.contents!;
  const html = renderToStaticMarkup(<PopoverPrimitive.Root open><PopoverPrimitive.Content {...props} /></PopoverPrimitive.Root>);
  const tag = html.match(/<div [^>]*data-one-pop="cols"[^>]*>/)![0];
  expect(tag).toContain('role="group"');
  expect(tag).toContain('aria-label="Στήλες"');
  expect(tag).toContain('data-state="open"');
  expect(tag).toMatch(/style="[^"]*width:322px[^"]*animation:none/);
  const has = (name: string, value: string) => tag.includes(`${name}="${value}"`);
  Object.assign(page, { querySelector: (selector: string) => selector.split(", ").some(one =>
    [...one.matchAll(/\[([\w-]+)="([^"]+)"\]/g)].every(([, name, value]) => has(name, value))) });
  expect(hasOpenSurface()).toBe(false);
});

test("one at a time: another opener replaces, the same one closes, and the host takes its pop-up along", async () => {
  const h = await host();
  const a = page.createElement("button"), b = page.createElement("button");
  expect(isPopOpen()).toBe(false);
  await open("a", a);
  expect(isPopOpen()).toBe(true);
  await open("b", b, { title: "Μετά" });
  expect(h.contents!["aria-label"]).toBe("Μετά");
  await open("b", b);
  expect(isPopOpen()).toBe(false);
  expect(h.contents).toBeNull();
  await open("a", a);
  await h.dismiss();
  expect(isPopOpen()).toBe(false);
  await open("a", a);
  await act(async () => root.render(null));
  expect(isPopOpen()).toBe(false);
});

test("Radix closes on the click, after the opener's own: a press on an opener is left to `openPop`", async () => {
  const h = await host();
  const a = page.createElement("button"), b = page.createElement("button"), pane = page.createElement("div");
  b.marks.set("data-opens", "b");
  const icon = b.appendChild(page.createElement("svg"));
  await open("a", a, { back: () => asNode(pane) });
  const outside = (target: Box, type?: string) => { const e = event(target, type); h.contents!.onInteractOutside!(e as never); return !e.defaultPrevented; };
  expect(outside(icon)).toBe(false);
  expect(outside(page.createElement("div"))).toBe(true);
  // The pane takes the focus back by itself: that is nobody leaving. A press on it is, and so is another field.
  expect(outside(pane, "focusin")).toBe(false);
  expect(outside(pane)).toBe(true);
  expect(outside(page.createElement("input"), "focusin")).toBe(true);
  // The menu whose entry opened it takes the focus once more while it fades out; an open one is another thing.
  const menuBox = page.createElement("div"), entry = menuBox.appendChild(page.createElement("div"));
  menuBox.marks.set("role", "menu"); menuBox.marks.set("data-state", "closed");
  expect(outside(entry, "focusin")).toBe(false);
  menuBox.marks.set("data-state", "open");
  expect(outside(entry, "focusin")).toBe(true);
});

test("the focus: after a press to the pane, after a key to the opener, and never away from what took it", async () => {
  const h = await host();
  const a = page.createElement("button"), pane = page.createElement("div"), field = page.createElement("input");
  const back = () => asNode(pane);
  /** Opens, closes, and says where the focus stands; `held` had it at the end. */
  const closed = async (over: Partial<PopSpec>, detail: number, held: Box = page.body) => {
    page.activeElement = page.body;
    await open("a", a, over, detail);
    const { onOpenAutoFocus, onCloseAutoFocus } = h.contents!;
    const opening = event(); onOpenAutoFocus!(opening as never);
    expect(opening.defaultPrevented).toBe(detail > 0);
    await act(async () => closePop());
    page.activeElement = held;
    const closing = event(); onCloseAutoFocus!(closing as never);
    expect(closing.defaultPrevented).toBe(true);
    return page.activeElement;
  };
  expect(await closed({ back }, 1)).toBe(pane);
  expect(await closed({ back }, 1, a)).toBe(pane);
  expect(await closed({}, 1)).toBe(a);
  expect(await closed({ back }, 0)).toBe(a);
  expect(await closed({ back }, 1, field)).toBe(field);
  // In the Mac's web engine a press on a button gives the focus to the main box round it.
  page.main.marks.set("data-one-main", "");
  expect(await closed({ back }, 1, page.main)).toBe(pane);
  // Another pop-up in its place keeps what it has.
  await open("a", a, { back });
  const first = h.contents!;
  await open("b", field);
  page.activeElement = page.body;
  first.onCloseAutoFocus!(event() as never);
  expect(page.activeElement).toBe(page.body);
});

test("a row that scrolls away takes its opener along, and the pop-up stays where it was", async () => {
  const h = await host();
  const a = page.createElement("button");
  await open("a", a);
  a.rect = { ...a.rect, y: 140 };
  expect(h.rect()).toMatchObject({ y: 140 });
  a.isConnected = false;
  a.rect = { x: 0, y: 0, width: 0, height: 0 };
  expect(h.rect()).toMatchObject({ x: 40, y: 140 });
  await act(async () => openPop({ id: "point", at: { x: 300, y: 200 }, ...spec() }));
  expect(h.rect()).toMatchObject({ x: 300, y: 200, width: 0, height: 0 });
});

// ---- Words that open a menu ----------------------------------------------------------------------------------------------

/** A word with its menu, Radix's parts in place. */
async function wordMenu(over: Partial<ComponentProps<typeof WordMenu>> = {}) {
  const parts = {} as { root: ComponentProps<typeof menu.DropdownMenu>; trigger: ComponentProps<typeof menu.DropdownMenuTrigger>;
    content: ComponentProps<typeof menu.DropdownMenuContent>; entries: MenuEntry[] | null };
  const trigger = page.createElement("button");
  let stands = false;   // a menu that closes stands a moment longer and fades out
  spyOn(menu, "DropdownMenu").mockImplementation(props => { parts.root = props; return <>{props.children}</>; });
  spyOn(menu, "DropdownMenuTrigger").mockImplementation(props => { parts.trigger = props; (props.ref as { current: unknown }).current = trigger; return <>{props.children}</>; });
  spyOn(menu, "DropdownMenuContent").mockImplementation(props => { parts.content = props; stands ||= !!parts.root.open; return stands ? <>{props.children}</> : null; });
  spyOn(menu, "DropdownMenuEntries").mockImplementation(props => { parts.entries = props.entries; return null; });
  await act(async () => root.render(<WordMenu entries={() => []} {...over}><button type="button">Key</button></WordMenu>));
  const by = (how: "pointer" | "key") => how === "key" ? parts.trigger.onKeyDown!({} as never) : parts.trigger.onPointerDown!({} as never);
  return { parts, by, set: (next: boolean) => act(async () => parts.root.onOpenChange!(next)) };
}

test("the entries are asked only while the menu is open, and its source hears that it opened", async () => {
  const entries = mock((): MenuEntry[] => []), heard = mock();
  const { set } = await wordMenu({ entries, onOpenChange: heard });
  expect(entries).not.toHaveBeenCalled();
  await set(true);
  expect(entries).toHaveBeenCalled();
  expect(heard.mock.calls).toEqual([[true]]);
  entries.mockClear();
  await set(false);
  expect(entries).not.toHaveBeenCalled();
  expect(heard.mock.calls).toEqual([[true], [false]]);
});

test("after a pointer the word does not keep the focus, and neither does a window an entry opened; after a key both give it back", async () => {
  const pane = page.createElement("div"), word = page.createElement("button");
  let opener: Element | null = null;
  const asks = () => { opener = captureDialogOpener(page as unknown as Document); };
  const entries = (): MenuEntry[] => [
    { type: "item", label: "Λεξικό όρων", onSelect: asks },
    { type: "sub", label: "Περισσότερα", entries: [{ type: "check", label: "Key lock", checked: true, onSelect: asks }] },
    { type: "row", buttons: [{ label: "Ακρόαση", onSelect: asks }] },
  ];
  const chosen = async (list: MenuEntry[]) => {
    const [item, sub, row] = list as [Extract<MenuEntry, { type: "item" }>, Extract<MenuEntry, { type: "sub" }>, Extract<MenuEntry, { type: "row" }>];
    const openers: unknown[] = [];
    for (const select of [item.onSelect, (sub.entries[0] as typeof item).onSelect, row.buttons[0].onSelect]) {
      opener = null; select(); openers.push(opener);
      await new Promise(done => setTimeout(done, 0));   // an opener is forgotten after its event
    }
    return openers;
  };
  const closing = (content: ComponentProps<typeof menu.DropdownMenuContent>, held: Box = page.body) => {
    page.activeElement = held;
    const e = event(); content.onCloseAutoFocus?.(e as never);
    return e.defaultPrevented;
  };
  const { parts, by, set } = await wordMenu({ entries, back: () => asNode(pane) });
  by("pointer"); await set(true);
  expect(await chosen(parts.entries!)).toEqual([pane, pane, pane]);
  await set(false);
  expect(closing(parts.content, word)).toBe(true);
  expect(page.activeElement).toBe(pane);
  by("key"); await set(true);
  page.activeElement = word;
  expect(await chosen(parts.entries!)).toEqual([word, word, word]);
  await set(false);
  expect(closing(parts.content)).toBe(false);
  // What an entry opened keeps the focus, however the menu was opened; a window or pop-up the word itself stands in is none.
  const around = page.createElement("div");
  around.appendChild((parts.trigger.ref as unknown as { current: Box }).current);
  for (const how of ["pointer", "key"] as const) for (const [pop, windows] of [[page.createElement("div"), []], [null, [page.createElement("div")]]] as const) {
    by(how);
    Object.assign(page, { pop, windows });
    expect(closing(parts.content)).toBe(true);
    expect(page.activeElement).toBe(page.body);
    Object.assign(page, { pop: pop && around, windows: windows.map(() => around) });
    expect(closing(parts.content)).toBe(how === "pointer");
    expect(page.activeElement).toBe(how === "pointer" ? pane : page.body);
  }
});

test("without a pane to go to, a window opened with the pointer gives the focus to the main box", async () => {
  let opener: Element | null = null;
  const { parts, by, set } = await wordMenu({ entries: () => [{ type: "item", label: "Ρυθμίσεις", onSelect: () => { opener = captureDialogOpener(page as unknown as Document); } }] });
  by("pointer"); await set(true);
  (parts.entries![0] as Extract<MenuEntry, { type: "item" }>).onSelect();
  expect(opener as unknown).toBe(page.main);
});

// ---- Words and titles ----------------------------------------------------------------------------------------------------

test("a word that is off says why, and a shortcut is one cap per key, in the words of its system", () => {
  expect(renderToStaticMarkup(<Word text="Sync" disabled why="το track δεν έχει beatgrid">Sync</Word>)).toContain('title="το track δεν έχει beatgrid"');
  expect(renderToStaticMarkup(<Word text="Sync" why="το track δεν έχει beatgrid">Sync</Word>)).not.toContain("title=");
  const caps = (platform: string) => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform, userAgent: platform } });
    try { return [...renderToStaticMarkup(<KeyHint combo="⌘⇧S" />).matchAll(/<kbd[^>]*>([^<]*)<\/kbd>/g)].map(cap => cap[1]); }
    finally { if (saved) Object.defineProperty(globalThis, "navigator", saved); else Reflect.deleteProperty(globalThis, "navigator"); }
  };
  expect(caps("MacIntel")).toEqual(["⌘", "⇧", "S"]);
  expect(caps("Win32")).toEqual(["Ctrl", "Shift", "S"]);
});

test("⇧ and a press on a title orders at once: neither its menu nor its pop-up opens, and the title takes no focus", () => {
  const sort = mock(), opened = mock(), clicked = mock();
  let button!: ReactElement<ComponentProps<"button">>;
  const Probe = () => { button = ColumnTitle({ slot: { x: 0, w: 64 }, h: 28, name: "BPM", onSort: sort, onPointerDown: opened, onClick: clicked }) as typeof button; return button; };
  const html = renderToStaticMarkup(<Probe />);
  expect(html).toContain("BPM");
  const down = (shiftKey: boolean) => {
    const e = { ...event(), shiftKey, button: 0, detail: 1, stopPropagation() {} }; e.preventDefault = () => { e.defaultPrevented = true; };
    button.props.onPointerDown!(e as never);
    const mouse = { ...e, defaultPrevented: false }; mouse.preventDefault = () => { mouse.defaultPrevented = true; };
    button.props.onMouseDown!(mouse as never);
    button.props.onClick!({ ...e, detail: 1 } as never);
    return mouse.defaultPrevented;
  };
  expect(down(true)).toBe(true);
  expect([sort, opened, clicked].map(fn => fn.mock.calls.length)).toEqual([1, 0, 0]);
  expect(down(false)).toBe(false);
  expect([sort, opened, clicked].map(fn => fn.mock.calls.length)).toEqual([1, 1, 1]);
});

test("a title's marks: filtered, ordered, the deck it counts from; a plain one takes no press", () => {
  const slot = { x: 384, w: 112 };
  const html = renderToStaticMarkup(<ColumnTitle slot={slot} h={28} name="Μετά το" deck="A" filtered sorted={-1} />);
  expect(html).toMatch(/^<button[^>]*style="left:384px;width:112px;height:28px"/);
  expect(html.replace(/<[^>]+>/g, "")).toBe("Μετά το A•↓");
  expect(renderToStaticMarkup(<ColumnTitle slot={slot} h={24} name="LUFS" plain />)).toMatch(/^<span/);
  expect(renderToStaticMarkup(<NameTitle name="Συλλογή" max={420} big />).replace(/<[^>]+>/g, "")).toBe("Συλλογή▾");
});
