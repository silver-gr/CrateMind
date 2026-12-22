// The app's navigation is one bar of icons with captions (NavBar). The full sidebar it once folded into, the icons-only
// floating bar and the icon rail are gone (the owner, 2026-12-03); this file keeps its name from them.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const sidebar = read("../src/components/layout/Sidebar.tsx");
const bar = read("../src/components/layout/NavBar.tsx");
const state = read("../src/lib/navBarState.ts");
const settings = read("../src/pages/Settings.tsx");
const prefs = read("../src/lib/prefs.ts");
const css = read("../src/index.css");

describe("the navigation bar is the only navigation", () => {
  test("on the right and pinned by default", () => {
    expect(prefs).toMatch(/navBarPosition: "right" \| "left" \| "bottom";/);
    expect(prefs).toMatch(/navBarPosition: "left",/);
    expect(prefs).toMatch(/navBarAutoHide: false,/);
    expect(prefs).not.toContain("sidebarCollapseStyle");
  });

  test("the full sidebar is gone: no wide column, no resize, no logo block, no sub-list", () => {
    expect(sidebar).not.toMatch(/SIDEBAR_WIDTH|useResizable|ResizeHandle|BrandWordmark|NavItem|collectionsExpanded|motion\/react/);
    expect(sidebar).not.toMatch(/IslandItem|IslandButton|RAIL_WIDTH|ISLAND_ENTER|collapseStyle/);
    // The mark itself stays for the start of the horizontal bar; the About window shows its own picture since 2026-12-20.
    expect(sidebar).toContain("export function BrandMark(");
    expect(read("../src/components/AboutDialog.tsx")).toContain('src="/about-emblem.webp"');
  });

  test("Settings offers the bar's position and auto-hide in Greek", () => {
    expect(settings).toContain('usePref("navBarPosition")');
    expect(settings).toContain('usePref("navBarAutoHide")');
    expect(settings).toContain('options={[{ value: "right", label: "Δεξιά" }, { value: "left", label: "Αριστερά" }, { value: "bottom", label: "Κάτω" }]}');
    expect(settings).toContain('label="Αυτόματη απόκρυψη της μπάρας πλοήγησης"');
    expect(settings).not.toContain("Σύμπτυξη πλαϊνής μπάρας");
    expect(settings).not.toContain("πλαϊνή μπάρα συμπτυγμένη");
  });

  test("the host hands its pages to the bar and tells the shell where the bar stands", () => {
    expect(sidebar).toContain("const placement = useMemo(() => navPlacement(hidden, navPosition, navAutoHide), [hidden, navPosition, navAutoHide]);");
    expect(sidebar).toContain("useLayoutEffect(() => { onPlacement?.(placement); }, [placement, onPlacement]);");
    expect(sidebar).toContain("if (hidden) return null;");
    expect(sidebar).toContain("return <NavBar groups={barGroups} position={navPosition} autoHide={navAutoHide} onSearch={openPalette} logo={<BrandMark />} />;");
    // Only the pinned bottom bar covers the page's bottom, so only it sets the lists' clearance.
    expect(sidebar).toMatch(/if \(!island\) return;\s*const root = document\.documentElement\.style;\s*root\.setProperty\("--cm-dock-clearance", NAV_BAR_BOTTOM_CLEARANCE\);/);
  });

  test("«Πηγές» shows its six pages after it while one of them is open, «Πού το έχω» and «Ζωντανές λίστες» first", () => {
    expect(sidebar).toContain('const COLLECTION_ROUTES = ["/collections", "/where", "/live", "/provenance", "/recovery", "/canonical", "/unified"];');
    expect(sidebar).toContain("items: group.items.flatMap(item => (inCollections && item.subItems ? [item, ...item.subItems] : [item]))");
    expect(sidebar).toContain('subItems: [\n          { to: "/where", label: "Πού το έχω", short: "Πού", icon: MapPin },\n          { to: "/live", label: "Ζωντανές λίστες", short: "Ζωντανές", icon: LiveSignal },');
    for (const short of ["Πού", "Ζωντανές", "Προέλευση", "Ανάκτηση", "Metadata", "Ενοποίηση"]) expect(sidebar).toContain(`short: "${short}"`);
  });

  test("the bar ends with search: no «Μενού», no logo", () => {
    const entries = bar.slice(bar.indexOf("export function NavBarEntries"), bar.indexOf("/* A pinned side strip"));
    expect(entries.indexOf('short="Αναζήτηση"')).toBeGreaterThan(entries.indexOf("group.items.map"));
    expect(bar).not.toContain("Μενού");
    expect(bar).not.toMatch(/onExpand|PanelLeft|BrandMark|logo-mark|MetallicPaint/);
  });

  test("one flag hides the bar, and only Set Builder's focus sets it (the top bar's button and Cmd+B went on 2026-12-14)", () => {
    expect(state).toContain("let hidden = false;");
    expect(state).not.toContain('"cm:sidebar-collapsed"');
    expect(sidebar).toContain("const hidden = useNavBarHidden();");
    expect(sidebar).not.toContain("toggleNavBar");
    expect(read("../src/components/layout/TopBar.tsx")).not.toContain("toggleNavBar");
    expect(read("../src/pages/SetBuilder.tsx")).toContain("setNavBarHidden(on);");
  });

  test("showing the bar changes the column in one step: no width morph, no cascade", () => {
    expect(sidebar + bar).not.toMatch(/morph|RAIL_MORPH_MS|cascade|animationDelay|requestAnimationFrame/);
    expect(sidebar + bar).not.toMatch(/transition: [^\n]*width/);
    expect(bar).toContain("style={{ width: NAV_BAR_WIDTH }}");
  });

  test("the pinned strip's items fade in together, with no transform or blur, and reduced motion skips the fade", () => {
    expect(bar).toContain('const STRIP_LIST = "cm-rail-in flex ');
    expect(css).toMatch(/@keyframes cm-rail-in \{\s*from \{ opacity: 0; \}\s*\}/);
    expect(css).toMatch(/\.cm-rail-in \{ animation: cm-rail-in var\(--cm-dur-fast\) var\(--ease-out\) both; \}/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.cm-rail-in \{ animation: none; \}/);
    expect(read("../src/styles/shell.css")).toContain(":root[data-reduce-motion] .cm-rail-in { animation: none; }");
  });

  test("on a side the items stand in the middle of the strip's height, and a short window can still scroll to the first", () => {
    // Auto margins on the inner box, not justify-center on the scroller (which would put the top out of reach).
    expect(bar).toContain('const STRIP_ITEMS = "my-auto flex flex-col items-center gap-0.5 py-2";');
    expect(bar).not.toMatch(/STRIP_LIST = "[^"]*justify-center/);
    expect(bar.match(/<nav aria-label="Πλοήγηση" className=\{STRIP_LIST\}><div className=\{STRIP_ITEMS\}>\{entries\}<\/div><\/nav>/g)).toHaveLength(2);
  });

  test("the icons are half as large again as the first bar's: 27 px in a 36 px tile", () => {
    expect(bar).toContain('const TILE = "flex size-9 items-center');
    expect(bar).toContain('const size = small ? "size-4.5" : "size-6.75";');
    expect(bar).toContain('<AnimatedNavIcon ref={iconRef} shape={shape} className={size} /> : <Icon className={size} aria-hidden="true" />');
  });

  test("the floating bar fades in, and an auto-hiding one slides off its own edge, never under reduced motion", () => {
    expect(bar).toContain("motion-safe:transition-[opacity,translate] motion-safe:duration-(--cm-dur-fast) ease-out motion-safe:starting:opacity-0");
    expect(bar).toContain('left: "pointer-events-none -translate-x-[calc(100%+0.5rem)] opacity-0"');
    expect(bar).toContain('right: "pointer-events-none translate-x-[calc(100%+0.5rem)] opacity-0"');
    expect(bar).toContain('bottom: "pointer-events-none translate-y-[calc(100%+0.5rem)] opacity-0"');
  });

  test("«Ένταση ακρόασης», the theme toggle and the background chooser live in the top bar, not here", () => {
    for (const source of [sidebar, bar]) expect(source).not.toMatch(/AudioSettingsButton|ThemeToggle|BackgroundSettingsButton/);
    expect(read("../src/components/layout/TopBar.tsx")).toContain("<LoudnessBarButton outside={outside} />");
    expect(read("../src/components/layout/TopBar.tsx")).toContain("<BackgroundSettingsButton ");
  });
});
