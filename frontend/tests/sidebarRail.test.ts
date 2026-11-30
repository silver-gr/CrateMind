import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const sidebar = read("../src/components/layout/Sidebar.tsx");
const settings = read("../src/pages/Settings.tsx");
const prefs = read("../src/lib/prefs.ts");
const css = read("../src/index.css");

describe("collapsed sidebar style", () => {
  test("defaults to the floating dock", () => {
    expect(prefs).toMatch(/sidebarCollapseStyle: "dock" \| "rail";/);
    expect(prefs).toMatch(/sidebarCollapseStyle: "dock",/);
  });

  test("Settings offers both styles in Greek", () => {
    expect(settings).toContain('usePref("sidebarCollapseStyle")');
    expect(settings).toContain("Σύμπτυξη πλαϊνής μπάρας");
    expect(settings).toContain('{ value: "dock", label: "Αιωρούμενη μπάρα" }');
    expect(settings).toContain('{ value: "rail", label: "Στενή πλαϊνή μπάρα" }');
  });

  test("the rail is an attached, scrollable aside on the left with right-side tooltips", () => {
    const start = sidebar.indexOf("if (rail) {");
    const end = sidebar.indexOf("// Collapsed → floating island nav bar");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = sidebar.slice(start, end);
    expect(block).toContain("<aside");
    expect(block).not.toContain("createPortal");
    expect(block).toMatch(/overflow-y-auto/);
    expect(block).toContain('side="right"');
    expect(block).toContain('<PanelToggle side="left" label={sidebarToggleLabel(true)} shortcut={shortcut} tooltipSide="right" onToggle={() => setCollapsed(false)} />');
    // The dock stays the other branch, unchanged.
    expect(sidebar.slice(end)).toContain("createPortal(island, document.body)");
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

  test("the rail opens from the same button at its top, with search under the mark; the floating bar keeps its button", () => {
    const rail = sidebar.slice(sidebar.indexOf("if (rail) {"), sidebar.indexOf("// Collapsed → floating island nav bar"));
    const button = rail.indexOf('<PanelToggle side="left" label={sidebarToggleLabel(true)}');
    expect(button).toBeGreaterThan(-1);
    expect(button).toBeLessThan(rail.indexOf("<BrandMark />"));
    expect(rail.indexOf('label="Αναζήτηση (⌘K)"')).toBeLessThan(rail.indexOf("<nav"));
    expect(rail.slice(rail.indexOf("</nav>"))).not.toContain("IslandButton");
    const island = sidebar.slice(sidebar.indexOf("// Collapsed → floating island nav bar"), sidebar.indexOf("// Expanded → full sidebar"));
    expect(island).toMatch(/label="Ανάπτυξη πλαϊνής μπάρας"\s+tip=\{<TipWithKey shortcut=\{shortcut\}>Ανάπτυξη πλαϊνής μπάρας<\/TipWithKey>\}\s+icon=\{PanelLeft\}/);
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
    expect(sidebar).toContain('const rail = collapsed && collapseStyle === "rail";');
    expect(sidebar).toContain('const dock = collapsed && collapseStyle === "dock";');
    // No native menu item owns the key, so the page handles it in every host.
    expect(read("../../native/src-tauri/src/lib.rs")).not.toMatch(/CmdOrCtrl\+B"/);
  });

  // The sidebar's column sits beside the top deck panel: a width animated there resizes both scrolling lanes
  // on every frame, and each resize clears their tiles. So the column changes in one step.
  test("folding to the rail changes the column in one step: no width morph, no cascade", () => {
    expect(sidebar).not.toMatch(/morph|RAIL_MORPH_MS|cascade|animationDelay|requestAnimationFrame/);
    expect(sidebar).not.toMatch(/transition: [^\n]*width/);
    expect(sidebar).toContain("style={{ width: RAIL_WIDTH }}");
    expect(sidebar).toContain("style={{ width }}");
  });

  test("the rail's items fade in together, with no transform or blur, and reduced motion skips the fade", () => {
    expect(sidebar).toContain('className="cm-rail-in"');
    expect(css).toMatch(/@keyframes cm-rail-in \{\s*from \{ opacity: 0; \}\s*\}/);
    expect(css).toMatch(/\.cm-rail-in \{ animation: cm-rail-in var\(--cm-dur-fast\) var\(--ease-out\) both; \}/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.cm-rail-in \{ animation: none; \}/);
    const shellCss = read("../src/styles/shell.css");
    expect(shellCss).toContain(":root[data-reduce-motion] .cm-rail-in { animation: none; }");
  });

  test("the floating bar fades in and rises 8 px, on its own fixed pill", () => {
    expect(sidebar).toContain('const ISLAND_ENTER = "motion-safe:transition-[opacity,translate] motion-safe:duration-(--cm-dur-fast) ease-out motion-safe:starting:opacity-0 motion-safe:starting:translate-y-2";');
    expect(sidebar).toMatch(/shadow-cm-3 backdrop-blur-xl", ISLAND_ENTER\)\}>/);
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
