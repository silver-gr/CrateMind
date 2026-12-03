import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const sidebar = read("../src/components/layout/Sidebar.tsx");
const bar = read("../src/components/layout/NavBar.tsx");
const settings = read("../src/pages/Settings.tsx");
const prefs = read("../src/lib/prefs.ts");
const css = read("../src/index.css");

describe("collapsed sidebar style", () => {
  test("folded, the sidebar is one bar of icons with captions: on the right and pinned by default", () => {
    expect(prefs).toMatch(/navBarPosition: "right" \| "left" \| "bottom";/);
    expect(prefs).toMatch(/navBarPosition: "right",/);
    expect(prefs).toMatch(/navBarAutoHide: false,/);
    // The two older folded looks (the icons-only floating bar and the icon rail) are gone, and so is their setting.
    expect(prefs).not.toContain("sidebarCollapseStyle");
    expect(sidebar).not.toMatch(/IslandItem|IslandButton|RAIL_WIDTH|ISLAND_ENTER|collapseStyle/);
  });

  test("Settings offers the bar's position and auto-hide in Greek", () => {
    expect(settings).toContain('usePref("navBarPosition")');
    expect(settings).toContain('usePref("navBarAutoHide")');
    expect(settings).toContain('options={[{ value: "right", label: "Δεξιά" }, { value: "left", label: "Αριστερά" }, { value: "bottom", label: "Κάτω" }]}');
    expect(settings).toContain('label="Αυτόματη απόκρυψη της μπάρας πλοήγησης"');
    expect(settings).not.toContain("Σύμπτυξη πλαϊνής μπάρας");
  });

  test("the sidebar hands its pages to the bar and tells the shell where the bar stands", () => {
    expect(sidebar).toContain("const placement = useMemo(() => navPlacement(collapsed, navPosition, navAutoHide), [collapsed, navPosition, navAutoHide]);");
    expect(sidebar).toContain("useLayoutEffect(() => { onPlacement?.(placement); }, [placement, onPlacement]);");
    expect(sidebar).toContain("return <NavBar groups={groups} position={navPosition} autoHide={navAutoHide} shortcut={shortcut} onSearch={openPalette} onExpand={() => setCollapsed(false)} />;");
    // Only the pinned bottom bar covers the page's bottom, so only it sets the lists' clearance.
    expect(sidebar).toMatch(/if \(!island\) return;\s*const root = document\.documentElement\.style;\s*root\.setProperty\("--cm-dock-clearance", NAV_BAR_BOTTOM_CLEARANCE\);/);
  });

  test("the full sidebar has no hide button of its own: the top bar's button, the handle's click and Cmd+B fold it", () => {
    const expanded = sidebar.slice(sidebar.indexOf("// Expanded → full sidebar"));
    expect(expanded).not.toContain(">Σύμπτυξη</span>");
    expect(expanded).not.toContain("<PanelToggle");
    expect(sidebar).toContain("onClick: () => setCollapsed(true),");
    expect(read("../src/components/layout/TopBar.tsx")).toContain("onToggle={toggleSidebar}");
    // Nothing is left under the nav list, and the small chevron of 2026-11-27 is gone.
    expect(expanded).toContain("</motion.nav>\n    </aside>");
    expect(sidebar).not.toContain("EdgeChevron");
    // Same words as the Settings option; the rail's twin and the floating bar's button open it again.
    expect(read("../src/lib/sidebarState.ts")).toContain('(isCollapsed ? "Ανάπτυξη πλαϊνής μπάρας" : "Σύμπτυξη πλαϊνής μπάρας")');
  });

  test("the bar ends with search and «Μενού», which opens the full sidebar again; it carries no logo", () => {
    const entries = bar.slice(bar.indexOf("export function NavBarEntries"), bar.indexOf("/* A pinned side strip"));
    expect(entries.indexOf('short="Αναζήτηση"')).toBeGreaterThan(entries.indexOf("group.items.map"));
    expect(entries.indexOf('short="Μενού"')).toBeGreaterThan(entries.indexOf('short="Αναζήτηση"'));
    expect(entries).toContain('onClick={onExpand} aria-label="Ανάπτυξη πλαϊνής μπάρας" title={`Ανάπτυξη πλαϊνής μπάρας · ${shortcut}`}');
    expect(bar).not.toMatch(/BrandMark|logo-mark|MetallicPaint/);
  });

  test("one flag folds the sidebar for every control: the header button, the handle's click, the top bar, Cmd+B and Set Builder's focus", () => {
    expect(sidebar).toContain("const collapsed = useSidebarCollapsed();");
    expect(sidebar).not.toContain("cratemind:sidebar-collapse");
    expect(sidebar).toMatch(/storageKey: "cm:sidebar-width",\s+\/\/ A click on the handle folds the sidebar; a drag resizes it\.\s+onClick: \(\) => setCollapsed\(true\),/);
    expect(sidebar).toContain('collapse={{ side: "right", shortcut }}');
    expect(sidebar).toMatch(/if \(event\.defaultPrevented \|\| !isSidebarShortcut\(event, mac\) \|\| hasOpenSurface\(\)\) return;\s+event\.preventDefault\(\);\s+toggleSidebar\(\);/);
    expect(read("../src/pages/SetBuilder.tsx")).toContain("setSidebarCollapsed(on);");
    expect(read("../src/components/layout/TopBar.tsx")).toContain("onToggle={toggleSidebar}");
    // Folded, it is still the owner's choice in Settings: the floating bar or the icon rail.
    expect(sidebar).toContain("navPlacement(collapsed, navPosition, navAutoHide)");
    expect(sidebar).toContain("if (collapsed) {\n    return <NavBar ");
    // No native menu item owns the key, so the page handles it in every host.
    expect(read("../../native/src-tauri/src/lib.rs")).not.toMatch(/CmdOrCtrl\+B"/);
  });

  // The sidebar's column sits beside the top deck panel: a width animated there resizes both scrolling lanes
  // on every frame, and each resize clears their tiles. So the column changes in one step.
  test("folding changes the column in one step: no width morph, no cascade", () => {
    expect(sidebar + bar).not.toMatch(/morph|RAIL_MORPH_MS|cascade|animationDelay|requestAnimationFrame/);
    expect(sidebar + bar).not.toMatch(/transition: [^\n]*width/);
    expect(bar).toContain("style={{ width: NAV_BAR_WIDTH }}");
    expect(sidebar).toContain("style={{ width }}");
  });

  test("the pinned strip's items fade in together, with no transform or blur, and reduced motion skips the fade", () => {
    expect(bar).toContain('const STRIP_LIST = "cm-rail-in flex ');
    expect(css).toMatch(/@keyframes cm-rail-in \{\s*from \{ opacity: 0; \}\s*\}/);
    expect(css).toMatch(/\.cm-rail-in \{ animation: cm-rail-in var\(--cm-dur-fast\) var\(--ease-out\) both; \}/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.cm-rail-in \{ animation: none; \}/);
    const shellCss = read("../src/styles/shell.css");
    expect(shellCss).toContain(":root[data-reduce-motion] .cm-rail-in { animation: none; }");
  });

  test("the floating bar fades in, and an auto-hiding one slides off its own edge, never under reduced motion", () => {
    expect(bar).toContain("motion-safe:transition-[opacity,translate] motion-safe:duration-(--cm-dur-fast) ease-out motion-safe:starting:opacity-0");
    expect(bar).toContain('left: "pointer-events-none -translate-x-[calc(100%+0.5rem)] opacity-0"');
    expect(bar).toContain('right: "pointer-events-none translate-x-[calc(100%+0.5rem)] opacity-0"');
    expect(bar).toContain('bottom: "pointer-events-none translate-y-[calc(100%+0.5rem)] opacity-0"');
  });

  test("«Ένταση ακρόασης» left the sidebar's three places for the top bar", () => {
    expect(sidebar).not.toContain("AudioSettingsButton");
    expect(read("../src/components/layout/AppearanceControls.tsx")).not.toContain("AudioSettingsButton");
    expect(read("../src/components/layout/TopBar.tsx")).toContain("<LoudnessBarButton outside={outside} />");
  });

  test("the theme toggle and the background chooser left the footer, the rail and the island for the top bar", () => {
    expect(sidebar).not.toContain("ThemeToggle");
    expect(sidebar).not.toContain("BackgroundSettingsButton");
    expect(read("../src/components/layout/TopBar.tsx")).toContain("<BackgroundSettingsButton ");
  });

  test("the logo's glow fades out inside its own larger box: no straight edge at the mark's box or at the sidebar's edge", () => {
    // The 160 px mark's box used to clip its blurred copy (overflow-hidden), a square line around the logo.
    expect(sidebar).toContain('<div aria-hidden="true" className="pointer-events-none absolute -inset-[15%] [mask-image:radial-gradient(closest-side,black_62%,transparent)]">');
    // The copy keeps the mark's size: 71% of a box 130% wide is the 92% the other layers use.
    expect(sidebar).toContain("aspect-square h-[71%] max-w-none -translate-x-1/2 -translate-y-1/2 select-none opacity-40 blur-md");
    // 15% of 160 px is 24 px past the mark's box, which sits 36 px inside the 232 px sidebar's edges: the glow ends 12 px inside.
    expect(Number(sidebar.match(/export const SIDEBAR_WIDTH = (\d+);/)?.[1])).toBeGreaterThanOrEqual(160 * 1.3);
  });

  test("the brand mark keeps one size in every mode: it scales with the window height, never with the deck mode", () => {
    expect(sidebar).toContain('className="block size-[clamp(72px,14dvh,160px)] max-w-full shrink-0"');
    expect(sidebar).not.toContain("size-[72px]");
    expect(sidebar).not.toContain("useTwoDeck");
  });

  test("the sidebar is 232 px, the narrowest at which every top-level label fits on one line", () => {
    // 150 px under the old 330 would cut «Χαρακτηρισμός tracks» (225 px) and «Χάρτης συναισθήματος» (234, its row 1 px into the padding).
    expect(sidebar).toContain("export const SIDEBAR_WIDTH = 232;");
    expect(sidebar).toMatch(/initial: SIDEBAR_WIDTH,\s+min: SIDEBAR_WIDTH,\s+max: SIDEBAR_MAX_WIDTH,\s+storageKey: "cm:sidebar-width",/);
    // The drag stops under the old 330–350 px range, so a stored old width is out of range and the new default applies.
    const max = Number(sidebar.match(/export const SIDEBAR_MAX_WIDTH = (\d+);/)?.[1]);
    expect(max).toBe(300);
    expect(max).toBeLessThan(330);
    expect(read("../src/lib/useResizable.ts")).toContain("if (!Number.isNaN(parsed) && parsed >= min && parsed <= max) {");
    // Top-level rows stay one line; a sub-item wraps rather than cuts.
    expect(sidebar).toContain('<span className="truncate">{item.label}</span>');
    expect(sidebar).toContain('<span className="leading-snug">{sub.label}</span>');
  });

  test("the mark and the wordmark are 0.64 of their old sizes, so the wordmark keeps its 30 px from the edges", () => {
    // Old: mark clamp(112px,22dvh,250px); wordmark h clamp(44px,6.5dvh,70px), w clamp(170px,25dvh,270px), lift clamp(8px,2dvh,20px).
    expect(sidebar).toContain("-mt-[clamp(5px,1.3dvh,13px)] block h-[clamp(28px,4.15dvh,45px)] w-[clamp(109px,16dvh,173px)] max-w-full");
    expect(Math.round((232 - 173) / 2)).toBe((330 - 270) / 2);
  });
});
