// The folded sidebar's bar of icons with captions: where it stands, when an auto-hiding one comes, and what it draws.
import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ContextMenu as RadixContextMenu, DropdownMenu as RadixDropdownMenu, Popover as RadixPopover, Select as RadixSelect } from "radix-ui";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import NavBar, { NavBarEntries, type NavBarGroup } from "../src/components/layout/NavBar";
import {
  ContextMenu, ContextMenuContent, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger,
} from "../src/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuEntries, DropdownMenuTrigger } from "../src/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "../src/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger } from "../src/components/ui/select";
import { Search } from "../src/lib/icons";
import { NAV_BAR_BOTTOM_LIFT, NAV_BAR_WIDTH, NAV_EDGE_ZONE, NAV_NONE, navPlacement, nearEdge } from "../src/lib/navBar";
import { SEE_THROUGH_DEFAULTS, seeThroughVars } from "../src/lib/seeThroughLevels";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

describe("where the nav bar stands", () => {
  test("hidden there is no bar, the shell leaves nothing for one, and a page's left panel may take the left column", () => {
    for (const position of ["right", "left", "bottom"] as const) for (const auto of [false, true]) expect(navPlacement(true, position, auto)).toBe(NAV_NONE);
    expect(NAV_NONE).toEqual({ kind: "none", floating: true, right: 0, lift: 0 });
  });
  test("pinned: a column on the left, a padded strip on the right, the floating bar over the dock at the bottom", () => {
    expect(navPlacement(false, "left", false)).toEqual({ kind: "strip-left", floating: false, right: 0, lift: 0 });
    expect(navPlacement(false, "right", false)).toEqual({ kind: "strip-right", floating: true, right: NAV_BAR_WIDTH, lift: 0 });
    expect(navPlacement(false, "bottom", false)).toEqual({ kind: "island", floating: true, right: 0, lift: NAV_BAR_BOTTOM_LIFT });
  });
  test("auto-hiding it takes no room on any edge, and a page's left panel may take the left column", () => {
    for (const position of ["right", "left", "bottom"] as const) expect(navPlacement(false, position, true)).toEqual({ kind: "overlay", floating: true, right: 0, lift: 0 });
  });
  test("the shell pads its grid and moves its toasts by the placement", () => {
    const shell = read("../src/components/layout/AppShell.tsx");
    expect(shell).toContain("const [nav, setNav] = useState<NavPlacement>(NAV_NONE);");
    expect(shell).toContain("const toastBottom = rightDown || windowOpen ? 16 : totalHeight + 16 + nav.lift;");
    expect(shell).toContain("style={nav.right ? { paddingRight: nav.right } : undefined}");
  });
});

describe("auto-hide's trigger edge", () => {
  const box = { left: 0, right: 1440, top: 40, bottom: 692 };
  test("only the bar's own edge calls it, within a few px, inside the bar's area", () => {
    expect(nearEdge("left", box, NAV_EDGE_ZONE, 300)).toBe(true);
    expect(nearEdge("left", box, NAV_EDGE_ZONE + 1, 300)).toBe(false);
    expect(nearEdge("right", box, 1440 - NAV_EDGE_ZONE, 300)).toBe(true);
    expect(nearEdge("right", box, 1440 - NAV_EDGE_ZONE - 1, 300)).toBe(false);
    expect(nearEdge("bottom", box, 700, 692 - NAV_EDGE_ZONE)).toBe(true);
    expect(nearEdge("bottom", box, 700, 692 - NAV_EDGE_ZONE - 1)).toBe(false);
    // The other edges, the top bar above the area and the dock under it call nothing.
    expect(nearEdge("right", box, 2, 300)).toBe(false);
    expect(nearEdge("left", box, 2, 20)).toBe(false);
    expect(nearEdge("left", box, 2, 800)).toBe(false);
    expect(nearEdge("bottom", box, 700, 800)).toBe(false);
  });
  test("it waits for a still pointer, ignores a drag and a dialog, and never runs per frame", () => {
    const hook = read("../src/lib/useNavAutoHide.ts");
    expect(hook).toContain("event.buttons === 0 && !hasOpenSurface() && nearEdge(position, box!, event.clientX, event.clientY)");
    expect(hook).toContain("showTimer = window.setTimeout(() => { showTimer = 0; show(); }, NAV_SHOW_DWELL_MS);");
    expect(hook).toContain("if (!enabled) { setHidden(false); return; }");
    expect(hook).not.toMatch(/requestAnimationFrame|setInterval/);
    // The pointer usually leaves the window from an edge bar: that hides it too.
    expect(hook).toContain('document.documentElement.addEventListener("pointerleave", onLeave);');
  });
});

const groups: NavBarGroup[] = [
    { items: [{ to: "/dashboard", label: "Πίνακας", short: "Πίνακας", icon: Search }] },
    { items: [{ to: "/tag", label: "Χαρακτηρισμός tracks", short: "Αξιολόγηση", icon: Search }, { to: "/names", label: "Καθαρισμός ονομάτων", short: "Ονόματα", icon: Search }] },
  ];
const html = renderToString(<MemoryRouter initialEntries={["/tag"]}><NavBar groups={groups} position="left" autoHide={false} onSearch={() => {}} /></MemoryRouter>);

describe("what the bar draws", () => {
  test("pinned on the left it is a column as wide as the strip, with every page's short caption and full name", () => {
    expect(html).toContain('data-nav-bar="left"');
    expect(html).toContain(`width:${NAV_BAR_WIDTH}px`);
    for (const short of ["Πίνακας", "Αξιολόγηση", "Ονόματα", "Αναζήτηση"]) expect(html).toContain(`>${short}</span>`);
    expect(html).not.toContain("Μενού");
    expect(html).toContain('aria-label="Χαρακτηρισμός tracks"');
    // No tooltip on an item, not even the native one: the caption names the page (the owner, 2026-12-03).
    expect(html).not.toContain('title="Καθαρισμός ονομάτων"');
    expect(html).not.toMatch(/<a [^>]*title=/);
    // Three hairlines: one between the two groups, one before search.
    expect(html.match(/aria-hidden="true" class="my-1 h-px w-8/g)).toHaveLength(2);
  });
  test("at the bottom it is icons only: no caption, each page's full name in a tooltip", () => {
    // The bottom bar is a portal (nothing on the server), so its items are rendered as the bar renders them there.
    const bottom = renderToString(<MemoryRouter initialEntries={["/tag"]}><NavBarEntries groups={groups} vertical={false} onSearch={() => {}} /></MemoryRouter>);
    expect(readFileSync(new URL("../src/components/layout/NavBar.tsx", import.meta.url), "utf8")).toContain('const vertical = position !== "bottom";');
    for (const short of ["Πίνακας", "Αξιολόγηση", "Ονόματα", "Αναζήτηση"]) expect(bottom).not.toContain(`>${short}</span>`);
    for (const name of ["Πίνακας", "Χαρακτηρισμός tracks", "Καθαρισμός ονομάτων"]) {
      expect(bottom).toContain(`aria-label="${name}"`);
      expect(bottom).toContain(`data-tip="${name}"`);
    }
    // The search item's tooltip is its name with the shortcut as key caps (a node, so no data-tip).
    expect(bottom).toContain('aria-label="Αναζήτηση (⌘K)"');
    expect(readFileSync(new URL("../src/components/layout/NavBar.tsx", import.meta.url), "utf8")).toContain('<TipWithKey shortcut={isMacPlatform() ? "⌘K" : "Ctrl+K"}>Αναζήτηση</TipWithKey>');
    // A side bar keeps its captions and has no tooltip.
    expect(html).not.toContain("data-tip=");
    // The toast lift and the lists' clearance follow the lower bar: 50 px, 5 under, 17 over.
    expect(readFileSync(new URL("../src/components/layout/NavBar.tsx", import.meta.url), "utf8")).toContain('bottom: "items-end justify-center pb-[5px]"');
    expect(NAV_BAR_BOTTOM_LIFT).toBe(72);
    expect(readFileSync(new URL("../src/lib/navBar.ts", import.meta.url), "utf8")).toContain('export const NAV_BAR_BOTTOM_CLEARANCE = "4.5rem";');
    // The horizontal bar alone starts with the small logo, a link to the Library that is no tab stop.
    const barSource = readFileSync(new URL("../src/components/layout/NavBar.tsx", import.meta.url), "utf8");
    expect(barSource).toContain('{!vertical && logo && (');
    expect(barSource).toContain('<NavLink to="/library" tabIndex={-1} aria-hidden="true" data-nav-logo className="block h-8 w-9 shrink-0">{logo}</NavLink>');
    expect(readFileSync(new URL("../src/components/layout/Sidebar.tsx", import.meta.url), "utf8")).toContain("logo={<BrandMark />}");
  });
  test("the page you are on is the only current item", () => {
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*aria-label="Χαρακτηρισμός tracks"|aria-label="Χαρακτηρισμός tracks"[^>]*aria-current="page"/);
  });
  test("the page you are on has its caption in cyan, as its icon; search and settings light while their window is open", () => {
    expect(html).toMatch(/class="max-w-full truncate[^"]*group-aria-\[current=page\]\/nav:text-cm-cyan/);
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    const bar = read("../src/components/layout/NavBar.tsx");
    expect(bar).toContain('data-open={paletteOpen ? "" : undefined}');
    expect(bar).toContain('data-open={item.to === SETTINGS_PATH && settingsOpen ? "" : undefined}');
    expect(bar).toContain("group-data-open/nav:text-cm-cyan");
    expect(read("../src/components/CommandPalette.tsx")).toContain('noteWindowOpen("palette", open)');
    expect(read("../src/components/SettingsDialog.tsx")).toContain('noteWindowOpen("settings", open)');
  });
  test("every page of the sidebar has a caption, one word, short enough for its 72 px", () => {
    const sidebar = read("../src/components/layout/Sidebar.tsx");
    const groupsSource = sidebar.slice(sidebar.indexOf("const GROUPS: Group[] = ["), sidebar.indexOf("export const SIDEBAR_WIDTH"));
    const shorts = [...groupsSource.matchAll(/short: "([^"]+)"/g)].map(m => m[1]);
    // Six top-level pages, and the six «Πηγές» pages that join the bar while one of them is open.
    expect(shorts).toEqual(["Πίνακας", "Αρχεία", "Πηγές", "Πού", "Ζωντανές", "Προέλευση", "Ανάκτηση", "Metadata", "Ενοποίηση", "Αξιολόγηση", "Sets", "Ρυθμίσεις"]);
    for (const short of [...shorts, "Αναζήτηση"]) { expect(short).not.toContain(" "); expect(short.length).toBeLessThanOrEqual(10); }
  });
  test("the bar holds exactly the pages the owner kept; the six screens moved into «Αρχεία» are views there", () => {
    const sidebar = read("../src/components/layout/Sidebar.tsx");
    const groupsSource = sidebar.slice(sidebar.indexOf("const GROUPS: Group[] = ["), sidebar.indexOf("const openPalette"));
    // Top-level items only: a sub-item's line is indented deeper than a group's items.
    const topLevel = [...groupsSource.matchAll(/^ {6}\{ to: "([^"]+)", label: "([^"]+)"|^ {8}to: "([^"]+)",\n {8}label: "([^"]+)"/gm)]
      .map(m => m[2] ?? m[4]);
    expect(topLevel).toEqual(["Αρχεία", "Πηγές", "Χαρακτηρισμός tracks", "Χτίσιμο set", "Ρυθμίσεις"]);
    expect(groupsSource).toContain('{ items: [{ to: "/dashboard", label: "Πίνακας"');
    for (const route of ["/energy-maps", "/key-harmony", "/tag-cloud", "/phrase-finder", "/duplicates", "/names"]) expect(sidebar).not.toContain(`to: "${route}"`);
    // «Αναζήτηση» is the bar's own last item.
    expect(html).toContain(">Αναζήτηση</span>");
  });
});

describe("floating menu panels", () => {
  test("marks content and submenus, leaving their triggers unmarked", () => {
    // Render portals in place for SSR, keeping the real Radix content and roles.
    const inline = ({ children }: { children?: ReactNode }) => <>{children}</>;
    const DropdownSub = RadixDropdownMenu.Sub;
    const spies = [
      spyOn(RadixContextMenu, "Portal").mockImplementation(inline),
      spyOn(RadixDropdownMenu, "Portal").mockImplementation(inline),
      spyOn(RadixDropdownMenu, "Sub").mockImplementation(props => <DropdownSub {...props} defaultOpen />),
      spyOn(RadixPopover, "Portal").mockImplementation(inline),
      spyOn(RadixSelect, "Portal").mockImplementation(inline),
    ];
    try {
      const panels = [
        ["menu", 2, <ContextMenu open>
          <ContextMenuTrigger>Επιλογές</ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuSub open>
              <ContextMenuSubTrigger>Αντιγραφή</ContextMenuSubTrigger>
              <ContextMenuSubContent>Τίτλος</ContextMenuSubContent>
            </ContextMenuSub>
          </ContextMenuContent>
        </ContextMenu>],
        ["menu", 2, <DropdownMenu open>
          <DropdownMenuTrigger>Επιλογές</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuEntries entries={[{
              type: "sub", label: "Αντιγραφή", entries: [{ type: "item", label: "Τίτλος", onSelect: () => {} }],
            }]} />
          </DropdownMenuContent>
        </DropdownMenu>],
        ["listbox", 1, <Select open>
          <SelectTrigger>Επιλογές</SelectTrigger>
          <SelectContent><SelectItem value="title">Τίτλος</SelectItem></SelectContent>
        </Select>],
        ["dialog", 1, <Popover open>
          <PopoverTrigger>Επιλογές</PopoverTrigger>
          <PopoverContent className="cm-dense">Τίτλος</PopoverContent>
        </Popover>],
      ] as const;
      for (const [role, count, view] of panels) {
        const html = renderToString(view);
        const marked = html.match(/<[^<>]+\bcm-menu-panel\b[^<>]*>/g) ?? [];
        expect(marked).toHaveLength(count);
        for (const panel of marked) {
          expect(panel).toContain(`role="${role}"`);
          expect(panel).toContain('data-state="open"');
          expect(panel).toContain("surface-menu");
        }
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  const css = read("../src/index.css");
  const selector = ":root[data-see-through] .cm-menu-panel";
  test("uses the theme's raised surface, exact slider transparency and increasing blur", () => {
    const rule = css.slice(css.indexOf(`${selector} {`)).split("\n}")[0];
    expect(rule).toContain("background: oklch(from var(--cm-panel-2) l c h / var(--cm-see-through-cards));");
    expect(css).toContain("--cm-panel-2: oklch(0.275 0.009 274);");
    expect(css).toContain("--cm-panel-2: oklch(1 0 0);");
    expect(rule).toContain("--cm-menu-blur: clamp(0px, calc((0.85 - var(--cm-see-through-cards)) * 40px), 28px);");
    expect(rule).toContain("\n  -webkit-backdrop-filter: blur(var(--cm-menu-blur));\n  backdrop-filter: blur(var(--cm-menu-blur));");
    for (const [cards, opacity, blur] of [[0, "1", 0], [15, "0.85", 0], [40, "0.6", 10], [65, "0.35", 20], [85, "0.15", 28], [100, "0", 28]] as const) {
      const kept = seeThroughVars({ ...SEE_THROUGH_DEFAULTS, cards })["--cm-see-through-cards"];
      expect(kept).toBe(opacity);
      expect(Math.min(28, Math.max(0, (0.85 - Number(kept)) * 40))).toBeCloseTo(blur);
    }
    expect(css.indexOf(`${selector} {`)).toBeGreaterThan(css.indexOf(":root[data-see-through] .cm-dense {"));
    expect(css).not.toContain("--cm-overlay-menu");
    expect(read("../src/components/FxRackPicker.tsx")).toContain('className="cm-fx-picker w-80 overflow-hidden p-0"');
  });

  test("limits the new fill to see-through and paints it solid under reduced transparency", () => {
    const selectors = Array.from(css.matchAll(/^\s*([^\n{}]*\.cm-menu-panel[^\n{}]*) \{/gm), match => match[1]);
    expect(selectors).toEqual([selector, selector]);
    expect(css).toContain(`@media (prefers-reduced-transparency: reduce) {\n  ${selector} {\n    background: var(--cm-panel-2);\n    -webkit-backdrop-filter: none;\n    backdrop-filter: none;`);
  });
});

describe("see-through (the Mac app, wherever the nav bar stands)", () => {
  const bar = read("../src/components/layout/NavBar.tsx");
  const hook = read("../src/lib/seeThrough.ts");
  const css = read("../src/index.css");
  const shell = read("../src/components/layout/AppShell.tsx");
  test("the shell asks for it once, whatever the bar's place, and only the Mac app has it", () => {
    expect(shell).toContain("  useSeeThroughChrome();\n");
    expect(hook).toContain("export const seeThroughSupported = (): boolean => isDesktopRuntime() && isMacPlatform();");
    expect(hook).toContain("if (!seeThroughSupported()) return;");
    // A strip pinned on a side continues the title bar; outside the Mac app it is drawn exactly as before.
    expect(bar).toContain("const seeThrough = useSeeThroughOn() && !autoHide && vertical;");
    expect(html).not.toContain("bg-transparent");
  });
  test("the page thins its background only after the shell said yes, and puts it back when the shell goes", () => {
    const asked = hook.indexOf('nativeAction("set_window_material", { sidebar: true }).then(');
    expect(asked).toBeGreaterThan(-1);
    expect(hook.indexOf('root.dataset.seeThrough = "";')).toBeGreaterThan(asked);
    expect(hook).toContain("}).catch(() => {});");
    expect(hook).toMatch(/delete root\.dataset\.seeThrough;[\s\S]*nativeAction\("set_window_material", \{ sidebar: false \}\)/);
    // The material: FullScreenUI, which lets more of the desktop through than the sidebar material did.
    expect(read("../../native/src-tauri/src/lib.rs")).toContain("EffectsBuilder::new().effect(Effect::FullScreenUI).state(EffectState::Active).build()");
  });
  test("everything around the page is one surface: the background stays there at part strength, whole under the page", () => {
    expect(css).toContain(":root { --cm-see-through-keep: 0.6; --cm-see-through-top: 0.12; --cm-see-through-views: 0.04; }");
    expect(css).toContain(":root[data-see-through] body { background: transparent; }");
    // The mask's layers: the title bar and everything under it at part strength, then the page (the shell's column
    // from under the title bar, less a left panel standing in it) and the top deck panel at full.
    expect(css).toContain("    var(--cm-see-through-title),\n");
    expect(css).toContain("mask-image: var(--cm-mask-images);");
    expect(css).toContain("mask-size: var(--cm-mask-sizes);");
    expect(css).toContain("mask-position: var(--cm-mask-places);");
    expect(css).toContain("var(--cm-deck-l) var(--cm-deck-t), var(--cm-solid-x) var(--cm-solid-top, var(--cm-titlebar-height));");
    expect(css).toContain("--cm-solid-x: calc(var(--cm-solid-left, 0px) + var(--cm-page-left-inline, 0px));");
    for (const name of ["--cm-solid-left", "--cm-solid-width", "--cm-solid-bottom"]) expect(shell).toContain(`root.setProperty("${name}"`);
    const rail = read("../src/lib/pageRail.tsx");
    expect(rail).toContain('el.dataset.pageLeftPanel = "";');
    expect(rail).toContain('root.setProperty("--cm-page-left-inline"');
    expect(rail).toContain('root.removeProperty("--cm-page-left-inline")');
  });
  test("the whole background stops at the top deck panel's rounded corners", () => {
    // Eight corner bits (the screen's four corners and the facts row's four: both decks' sides are rounded) are cut
    // back out of the solid area, so they show what stands beside the panel, not a dark square of background.
    expect(css).toContain("\n    add, add, add, exclude, exclude, add, exclude, exclude, exclude, exclude, exclude, exclude, add, add, add, add, add, add, add;");
    expect(css).toContain("\n    source-over, source-over, source-over, xor, xor, source-over, xor, xor, xor, xor, xor, xor, source-over, source-over, source-over, source-over, source-over, source-over, source-over;");
    // The mixer between the decks keeps the whole background, with the bits outside the decks' inner top corners.
    expect(css).toContain("var(--cm-mixer-left, 0px) var(--cm-mixer-top, 0px), var(--cm-mixer-lx) var(--cm-mixer-top, 0px), var(--cm-mixer-rx) var(--cm-mixer-top, 0px),");
    expect(css).toContain(".cm-mixer-ground, .cm-mixer-wedge { display: none; }");
    expect(hook).toContain('root.setProperty("--cm-mixer-round", box.width > 0 ? "var(--radius-2xl)" : "0px");');
    const dockSource = read("../src/components/DeckDock.tsx");
    expect(dockSource).toContain("useLayoutEffect(() => watchMixerShape(box.current), []);");
    expect(dockSource).toContain('<span aria-hidden data-mixer-wedge="left" className="cm-mixer-wedge pointer-events-none absolute right-full top-0 -z-10 bg-cm-bg/30 light:bg-transparent" />');
    // The original nineteen layers: the screen's two top bits are filled (the title bar's strength at the window's edge) above
    // their cut and the part layer; the two bits outside the dock's rounded top corners are filled where the page
    // stands over them (the dock is a rounded sheet over the page, the owner's pick after seeing deck A's corner),
    // with the page's own tint laid over each. The page's own bottom corners are square.
    expect(css).toContain("\n    var(--cm-see-through-title),\n    var(--cm-wedge-tl), var(--cm-wedge-tr), var(--cm-corner-tl), var(--cm-corner-tr),\n    var(--cm-see-through-part),\n    var(--cm-corner-bl), var(--cm-corner-br),\n    var(--cm-corner-tl), var(--cm-corner-tr), var(--cm-corner-bl), var(--cm-corner-br),\n    var(--cm-corner-tl), var(--cm-corner-tr),\n    var(--cm-solid-ink), var(--cm-corner-tr), var(--cm-corner-tl),\n    var(--cm-solid-ink), var(--cm-solid-ink);");
    expect(css).toContain("--cm-wedge-r: calc((var(--cm-see-through-keep) + (var(--cm-see-through-top) - var(--cm-see-through-keep)) * var(--cm-deck-edge-r, 0)) / var(--cm-see-through-solid));");
    expect(css).toContain("var(--cm-dock-left, 0px) var(--cm-dock-top, 0px), var(--cm-dock-rx) var(--cm-dock-top, 0px),");
    expect(css).not.toContain("data-page-main");
    expect(shell).not.toContain("--cm-solid-r");
    expect(css).toContain("--cm-dock-wl: calc(var(--cm-dock-wedge-l, 0px) * (1 - var(--cm-page-left-inline-on, 0)));");
    expect(css).toContain(".cm-dock-wedge { display: none; }");
    expect(shell).toContain("useLayoutEffect(() => watchDockCorners(dockRef.current, mainRef.current, twoDeck && !dockCollapsed), [twoDeck, dockCollapsed]);");
    expect(shell).toContain('<span aria-hidden data-dock-wedge="right" className="cm-dock-wedge pointer-events-none absolute right-0 top-0 bg-cm-bg/30 light:bg-transparent" />');
    expect(hook).toContain('root.setProperty("--cm-dock-wedge-r", over && d.right <= p.right + 1 && d.right > p.left ? "var(--radius-2xl)" : "0px");');
    expect(shell).toContain('<span aria-hidden data-dock-wedge="left" className="cm-dock-wedge pointer-events-none absolute left-0 top-0 bg-cm-bg/30 light:bg-transparent" />');
    expect(hook).toContain('root.setProperty("--cm-dock-wedge-l", over && d.left >= p.left - 1 && d.left < p.right ? "var(--radius-2xl)" : "0px");');
    expect(hook).toContain("const over = rounded && Math.abs(p.bottom - d.top) <= 1;");
    expect(read("../src/lib/pageRail.tsx")).toContain('root.setProperty("--cm-page-left-inline-on", "1");');
    expect(hook).toContain('root.setProperty("--cm-deck-edge-r", box.right >= window.innerWidth - 1 ? "1" : "0");');
    expect(css).toContain("--cm-corner-br: radial-gradient(circle at 0 0, transparent calc(var(--radius-2xl) - 0.5px), #000 var(--radius-2xl));");
    // The right corners' bits start one radius in from the panel's right edge.
    expect(css).toContain("--cm-deck-sx: calc(var(--cm-deck-l) + var(--cm-deck-w, 0px) - var(--cm-deck-s));");
    expect(css).toContain("--cm-deck-cx: calc(var(--cm-deck-l) + var(--cm-deck-w, 0px) - var(--cm-deck-c));");
    expect(css).toContain("--cm-corner-tl: radial-gradient(circle at 100% 100%, transparent calc(var(--radius-2xl) - 0.5px), #000 var(--radius-2xl));");
    // Without the panel every one of them has no size.
    expect(css).toContain("--cm-deck-s: var(--cm-deck-screen-r, 0px);");
    expect(css).toContain("--cm-deck-c: var(--cm-deck-r, 0px);");
    // The panel reports its shape only on top (at the bottom it stands on see-through ground), and takes it back.
    const panel = read("../src/components/DeckViewSlot.tsx");
    expect(panel).toContain('useLayoutEffect(() => (position === "top" ? watchDeckPanelShape(panelRef.current) : undefined), [position, mode, layout]);');
    expect(panel).toContain('"relative shrink-0 overflow-hidden rounded-2xl"');
    expect(panel).toContain('"overflow-hidden", deck === "A" ? "rounded-l-2xl" : "rounded-r-2xl"');
    expect(hook).toContain('root.setProperty("--cm-deck-mid", px(screen ? screen.getBoundingClientRect().bottom : box.top));');
    expect(hook).toContain("for (const name of DECK_SHAPE) root.removeProperty(name);");
  });
  test("the Library strip and frame corner cut through the background, page tint and mark", () => {
    expect(css).toContain("--cm-views-ink: rgb(0 0 0 / calc(var(--cm-see-through-views) / var(--cm-see-through-solid)));");
    // Since 2026-12-12 two generated images stand above these (tests/seeThroughShapes.test.ts), so each list starts a line later.
    expect(css).toContain("\n    var(--cm-views-strip), var(--cm-views-wedge), var(--cm-solid-ink), var(--cm-views-wedge-cut),");
    expect(css).toContain("\n    var(--cm-views-size), var(--cm-views-corner-size), var(--cm-views-size), var(--cm-views-corner-size),");
    expect(css).toContain("\n    var(--cm-views-place), var(--cm-views-corner-place), var(--cm-views-place), var(--cm-views-corner-place),");
    expect(css).toContain("--cm-views-size: var(--cm-views-w, 0px) var(--cm-views-h, 0px);");
    expect(css).toContain("--cm-views-corner-size: var(--radius-2xl) var(--cm-views-corner-h);");
    expect(css).toContain("mask-composite: add, intersect,\n    add, add, exclude, exclude,");
    expect(css).toContain("-webkit-mask-composite: source-over, source-in,\n    source-over, source-over, xor, xor,");
    // Since 2026-12-12 the Library's tint stands on its boxes (tests/seeThroughShapes.test.ts), so <main> paints none.
    expect(css).toContain(":root[data-see-through] main[data-library-views-shape] { background: none; }");
    expect(css).toMatch(/:root\[data-see-through\] \[data-page-mark\]:has\(\+ main\[data-library-views-shape\]\) \{[^}]*mask: var\(--cm-views-ground\);/);
    const watch = hook.slice(hook.indexOf("export function watchLibraryViewsShape"), hook.indexOf("const MIXER_SHAPE"));
    expect(watch).toContain('const page = strip?.closest("main");');
    expect(watch).toContain("const box = strip.getBoundingClientRect();");
    expect(watch).toContain("if (width <= 0 || height <= 0) { clear(); return; }");
    expect(watch).toContain('page.dataset.libraryViewsShape = "";');
    expect(watch).toContain("delete page.dataset.libraryViewsShape;");
    expect(watch).toContain("for (const name of LIBRARY_VIEWS_SHAPE) root.removeProperty(name);");
    expect(watch).toContain("for (const box of [strip, strip.parentElement, part, page]) if (box) sizes.observe(box);");
    expect(watch).toContain("layout?.observe(page.parentElement, { childList: true });");
    expect(watch).toMatch(/return \(\) => \{\s*sizes.disconnect\(\);\s*layout\?\.disconnect\(\);[\s\S]*?clear\(\);\s*\}/);
    expect(read("../src/pages/Library.tsx")).toContain("useLayoutEffect(() => watchLibraryViewsShape(viewsBar.current), []);");
  });
  test("two groups of backgrounds keep their own title and surrounding strengths", () => {
    expect(css).toContain(":root[data-see-through] .cm-background[data-vivid] { --cm-see-through-keep: var(--cm-see-through-keep-vivid, 0.3); }");
    // The two whose layer already lets the desktop through keep more over the title bar.
    expect(css).toContain(":root[data-see-through] .cm-background[data-airy] { --cm-see-through-top: var(--cm-see-through-top-airy, 0.6); }");
    expect(read("../src/components/layout/SoftAuroraBackground.tsx")).toContain('data-airy={(AIRY_BACKGROUNDS as readonly string[]).includes(background) ? "" : undefined}');
    expect(read("../src/components/backgrounds/backgrounds.ts")).toContain('export const AIRY_BACKGROUNDS = ["line-spiral", "prismatic-burst-prism"] as const;');
    expect(read("../src/components/layout/SoftAuroraBackground.tsx")).toContain('data-vivid={(VIVID_BACKGROUNDS as readonly string[]).includes(background) ? "" : undefined}');
    const groups = read("../src/components/backgrounds/backgrounds.ts");
    const vivid = [...groups.slice(groups.indexOf("export const VIVID_BACKGROUNDS")).split("] as const")[0].matchAll(/"([a-z-]+)"/g)].map(m => m[1]);
    expect(vivid).toContain("heatwave");
    for (const id of vivid) expect(groups).toContain(`value: "${id}"`);
    expect(vivid).not.toContain("quiet");
    expect(vivid).not.toContain("quiet-drift");
  });
  test("fills in steps: cards and fields follow their setting, floating layers keep their usual fills, and the dock stays clear", () => {
    // Both themes apply the cards and fields setting to each of their three fills.
    const fillRules = [...css.matchAll(/^(:root\[data-see-through\][^\n{]*) \{([^}]*--cm-glass:[^}]+)\}/gm)];
    expect(fillRules.map(([, selector]) => selector)).toEqual([
      ":root[data-see-through]", ':root[data-see-through]:is([data-theme="light"], .light)',
    ]);
    for (const [, , rule] of fillRules) {
      for (const token of ["glass", "glass-strong", "well"]) {
        expect(rule).toMatch(new RegExp(`--cm-${token}: oklch\\([^)]* / var\\(--cm-see-through-cards\\)\\);`));
      }
      expect(rule).toMatch(/--cm-overlay: oklch\([^)]*\/ 0\.64\);/);
    }
    // Tooltips keep their 90% fill even while the other floating layers become more transparent.
    expect(css).toContain("--cm-tip-overlay: var(--cm-overlay);");
    expect(css).toMatch(/\[data-theme="light"\],[\s\S]*?--cm-tip-overlay: oklch\(0\.145 [^)]*\);/);
    expect(css).toMatch(/\.cm-tip \{[^}]*background-color: oklch\(from var\(--cm-tip-overlay\) l c h \/ 0\.9\);/);
    expect(css).not.toMatch(/:root\[data-see-through\][^{]* \.cm-tip\b/);
    expect(css).toContain(':root[data-see-through]:is([data-theme="light"], .light) {');
    // The shared floating layer blur is 5 px.
    expect(css).toContain(":root[data-see-through] .surface-menu { -webkit-backdrop-filter: blur(5px); backdrop-filter: blur(5px); }");
    expect(css).toContain(":root[data-see-through] :is(.cm-settings-panel, .cm-toast) { background: var(--cm-overlay); }");
    // The top deck panel's top edge and top right corner carry the side panels' frame hairline.
    expect(read("../src/components/DeckViewSlot.tsx")).toContain('data-deck-screen-top className="pointer-events-none absolute inset-x-0 top-0 z-20 h-4 rounded-t-2xl border-x border-t border-cm-border-hi"');
    // The lanes' rails are slim straight bars (with their glow, on trial); no bracket runs round the screen's left corners.
    const lanes = read("../src/components/DeckViewSlot.tsx");
    expect(lanes).toContain('data-deck-lane-rail className={cn("pointer-events-none absolute left-0 z-10 w-[2px] bg-[var(--deck)] shadow-[0_0_10px_var(--deck)]", deck === "A" ? "bottom-0 top-4 rounded-t-full" : "bottom-4 top-0 rounded-b-full")}');
    expect(lanes).toContain('data-deck-screen-corner className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-4 rounded-b-2xl border-x border-cm-border-hi"');
    expect(lanes).not.toContain("data-deck-lane-rail-corner");
    expect(lanes).not.toContain("data-deck-lane-rail-tail");
    // Its opaque layer is a plain rule outside Tailwind's layers, which the see-through rule can replace.
    expect(css).toContain(".cm-context-menu { background: linear-gradient(var(--cm-overlay), var(--cm-overlay)), var(--cm-bg); }");
    expect(css).toContain(":root[data-see-through] .cm-nav-panel { background: var(--cm-overlay);");
    // The auto-hiding bar slides in over the lanes and the page's text: a more solid fill (the owner, 2026-12-04).
    expect(css).toContain(":root[data-see-through] .cm-nav-panel[data-auto-hide] { background: var(--cm-overlay-solid); }");
    expect(bar).toContain("data-auto-hide={autoHide || undefined}");
    // A floating bar taller than its place scrolls inside the panel: the fade is on the list, never on the bordered panel.
    expect(bar).toContain('className={cn(PANEL, vertical ? PANEL_PAD.side : PANEL_PAD.bottom, vertical ? "flex flex-col overflow-hidden" : "overflow-x-auto overflow-y-hidden", hidden && HIDDEN[position])}');
    expect(bar).toContain('"scroll-fade-y flex min-h-0 flex-col items-center gap-0.5 overflow-y-auto overflow-x-hidden [scrollbar-width:none]"');
    expect(read("../src/components/ui/context-menu.tsx")).toContain('const OPAQUE_CLASS = "cm-context-menu"\n');
    expect(bar).toContain('const PANEL = "cm-nav-panel ');
    expect(css).toContain("background-color: color-mix(in oklab, var(--cm-bg) 40%, transparent);");
    expect(read("../src/components/ui/PageHeader.tsx")).toContain('"cm-page-header z-40');
    // The side panels' cards take the page's 60% (35% read too clear).
    expect(css).not.toContain("274 / 0.35)");
    expect(css).toContain(":root[data-see-through] .cm-dock-fill { background: transparent;");
    expect(read("../src/components/MiniPlayer.tsx")).toContain('"cm-dock-fill @container/player');
    expect(shell).toContain('dockCollapsed && "cm-dock-fill ');
    // Toasts blur 4 px and the Settings window 5 px, always.
    expect(shell).toContain('"cm-toast glass-strong backdrop-blur-[4px] ml-auto');
    expect(read("../src/pages/Settings.tsx")).toContain('className="cm-settings-panel glass-strong backdrop-blur-[5px] pointer-events-auto flex');
    // A pinned strip is framed like the boxes beside it: the lanes' hairline on its top and inner edge, its inner top
    // corner rounded (the mirror of the lanes' screen's corner).
    const navSource = read("../src/components/layout/NavBar.tsx");
    // The frame is a layer of its own (`StripFrame`), whose top line fades out towards the window's edge: nothing for
    // the first 20 px, whole from 40 px (the owner, 2026-12-04); a mask on the strip would fade its items too.
    expect(navSource).toContain('const STRIP_FRAME = { left: "rounded-tr-2xl border-t border-r", right: "rounded-tl-2xl border-t border-l" } as const;');
    expect(navSource).toContain('left: "linear-gradient(to right, transparent 10px, #000 60px)", right: "linear-gradient(to left, transparent 10px, #000 60px)"');
    expect(navSource).toContain('className={cn("pointer-events-none absolute inset-0 border-cm-border-hi", STRIP_FRAME[side])}');
    expect(navSource.split("<StripFrame side=").length - 1).toBe(2);
    // The pinned strip is 80 px; only the floating bar on a side is 65 (his measure): 62 px items, one pixel, the border.
    expect(NAV_BAR_WIDTH).toBe(80);
    expect(navSource).toContain('const STRIP_EDGE = { left: "rounded-tr-2xl", right: "rounded-tl-2xl" } as const;');
    expect(navSource).toContain('const ITEM = "group/nav flex w-[62px] shrink-0');
    expect(navSource).toContain('const PANEL_PAD = { side: "pt-3 pr-0 pb-2.5 pl-px", bottom: "p-1.5" } as const;');
    // The strip has no fill of its own then, as the title bar it continues; both sides' strips take it.
    expect(bar).toContain('const SEE_THROUGH = "bg-transparent backdrop-blur-none";');
    expect(bar.match(/seeThrough && SEE_THROUGH/g)).toHaveLength(2);
    // Without the attribute nothing of this applies: every rule is under it.
    for (const line of css.split("\n").filter(l => (l.includes("see-through") || l.includes("cm-dock-fill") || l.includes("cm-page-header")) && l.includes("{") && !l.startsWith(":root {") && !l.startsWith("  "))) expect(line.startsWith(":root[data-see-through")).toBe(true);
  });
  test("a floating bar on a side centres in its side's real height: to the window's bottom beside a panel that runs down", () => {
    expect(bar).toContain("<div ref={zone} data-nav-bar-zone style={{ bottom: ZONE_BOTTOM[position], ...(vertical ? null : PAGE_COLUMN) }}");
    expect(bar).toContain("left: `var(--cm-nav-bottom-left, ${DOCK_TOP})`,");
    expect(bar).toContain("right: `var(--cm-nav-bottom-right, ${DOCK_TOP})`,");
    expect(bar).toContain("bottom: DOCK_TOP,");
    // The bottom bar centres on the page column (between the side panels), not on the window; a side bar keeps the window.
    expect(bar).toContain('const PAGE_COLUMN = { left: "var(--cm-solid-left, 0px)", right: "auto", width: "var(--cm-solid-width, 100%)" };');
    expect(bar).toContain("style={{ bottom: ZONE_BOTTOM[position], ...(vertical ? null : PAGE_COLUMN) }}");
    expect(shell).toContain('root.setProperty("--cm-solid-left", `${Math.round(page.left)}px`);');
    expect(shell).toContain('root.setProperty("--cm-solid-width", `${Math.round(page.width)}px`);');
    // The shell says where each side ends: 0 only where a column with something in it runs on beside the dock.
    expect(shell).toContain('root.setProperty("--cm-nav-bottom-left", end((sides === "both" || sides === "left") && widths.left > 0));');
    expect(shell).toContain('const rightDown = (sides === "both" || sides === "right") && widths.right > 0;');
    expect(shell).toContain('root.setProperty("--cm-nav-bottom-right", end(rightDown));');
  });
  test("a floating bar stands under dialogs and the Settings window, and a horizontal one keeps 18 px icons", () => {
    expect(bar).toContain('"pointer-events-none fixed inset-x-0 top-(--cm-titlebar-height) z-40 flex p-2"');
    expect(bar).toContain('const size = small ? "size-4.5" : "size-6.75";');
    expect(bar.match(/small=\{!vertical\}/g)).toHaveLength(2);
  });
  test("the shell and the bridge know the action by the same name and one switch", () => {
    expect(read("../../native/src-tauri/src/lib.rs")).toContain('if action == "set_window_material" {');
    expect(read("../../native/src-tauri/src/lib.rs")).toContain('native_actions::strict_keys(arguments, &["sidebar"])?;');
    expect(read("../../backend/app/desktop_runtime/native_actions.py")).toContain('elif req.action == "set_window_material":');
  });
  test("the window takes the stored theme choice, so its material matches the app («Σύστημα» lets it go)", () => {
    const hook = read("../src/lib/seeThrough.ts");
    expect(hook).toContain("const [choice] = useThemeChoice();");
    expect(hook).toContain('nativeAction("set_window_theme", { theme: choice })');
    expect(read("../src/components/layout/AppShell.tsx")).toContain("  useNativeWindowTheme();");
    expect(read("../../native/src-tauri/src/lib.rs")).toContain('if action == "set_window_theme" {');
    expect(read("../../backend/app/desktop_runtime/native_actions.py")).toContain('elif req.action == "set_window_theme":');
  });
});
