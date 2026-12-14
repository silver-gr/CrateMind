import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { PageLeftRail, PageLeftRailContext } from "../src/lib/pageRail";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const rail = read("../src/lib/pageRail.tsx");
const shell = read("../src/components/layout/AppShell.tsx");
const sidebar = read("../src/components/layout/Sidebar.tsx");
const library = read("../src/pages/Library.tsx");
const setBuilder = read("../src/pages/SetBuilder.tsx");
const panel = read("../src/components/library/LibrarySidePanel.tsx");

describe("a page's left panel as the main sidebar", () => {
  test("outside the shell it renders in place", () => {
    const html = renderToString(createElement(PageLeftRail, null, createElement("aside", null, "panel")));
    expect(html).toBe("<aside>panel</aside>");
    // Without a document (no box to move) it stays in place even with the shell's value.
    const host = {} as HTMLElement;
    const inside = createElement(PageLeftRailContext.Provider, { value: { host, shown: true } }, createElement(PageLeftRail, null, createElement("aside", null, "panel")));
    expect(renderToString(inside)).toBe("<aside>panel</aside>");
  });

  test("it always takes the left column (beside a nav strip pinned there), from under the top bar, and never when inline", () => {
    expect(rail).toContain("const toRail = Boolean(rail?.shown) && !inline;");
    expect(rail).toContain("const target = toRail ? host : slot.current;");
    // Since 2026-12-03 (the owner): wherever the nav bar stands, a page's left panel stands in the left column. How far down
    // the column runs is the dock's call since 2026-12-05 (dockSides: beside the dock only while the dock keeps its width).
    expect(shell).toContain("const leftRail = useMemo(() => (leftHost ? { host: leftHost, shown: true, occupy: setLeftOccupied } : null), [leftHost]);");
    expect(shell).toContain('const sides = decksTop ? "none" : dockSides(widths.column, widths.left, widths.right, twoDeck, leftOccupied, tracksDock ? DOCK_DISPLAY_COLUMN_MIN_WIDTH : DOCK_COLUMN_MIN_WIDTH);');
    expect(sidebar).toContain("useLayoutEffect(() => { onPlacement?.(placement); }, [placement, onPlacement]);");
  });

  test("the panel is moved, never remounted: one box made once, portalled into, and placed in the page or the left column", () => {
    expect(rail).toContain('el.className = "contents";');
    expect(rail).toContain("if (target && box.parentElement !== target) target.appendChild(box);");
    expect(rail).toContain('return <><div ref={slot} className="contents" />{createPortal(children, box)}</>;');
    // The shell's left host is made once and sits in the sidebar's column, after the sidebar.
    expect(shell).toContain('<Sidebar key={profile} onPlacement={setNav} />');
    expect(shell.indexOf("<Sidebar key={profile}")).toBeLessThan(shell.indexOf("data-page-left-rail"));
  });

  test("the left column is display: none unless a page's panel stands in it (WebKit kept a left panel's width on the empty host)", () => {
    // Measured in a WKWebView on 2026-11-29: after Set Builder's folded 24 px candidates strip left the column, the empty host
    // stayed 24 px wide on every page (Chromium laid it out again); `display: none` and back gives 0. So the shell never
    // relies on the empty host collapsing: a panel says it is there, and takes that back when it hides or unmounts.
    expect(shell).toContain("const [leftOccupied, setLeftOccupied] = useState(false);");
    expect(shell).toContain('<div ref={leftRailHost} data-page-left-rail className={cn("min-h-0 rounded-t-2xl border border-b-0 border-cm-border-hi bg-cm-bg/30 light:bg-transparent [&>*>*>*]:rounded-t-2xl [&>*>*>*]:border-r-0!", leftOccupied ? "flex" : "hidden")} />');
    expect(rail).toContain("const occupied = toRail && !empty;");
    expect(rail).toMatch(/if \(!occupy \|\| !occupied\) return;\s+occupy\(true\);\s+return \(\) => occupy\(false\);/);
  });

  test("only the Library has a left panel; other pages show no left column in the floating state", () => {
    expect(library.match(/<PageLeftRail\b/g)).toHaveLength(1);
    for (const page of ["../src/pages/SetBuilder.tsx", "../src/pages/TaggingQueue.tsx", "../src/pages/Glossary.tsx", "../src/pages/Settings.tsx"]) {
      expect(read(page)).not.toContain("PageLeftRail");
    }
  });

  test("the Library rails its side panel only side by side and where the panel is static (lg); narrower it stays in the page", () => {
    expect(library).toContain("const leftRailed = leftRailShown && wide && panelStatic;");
    expect(library).toContain("<PageLeftRail inline={!leftRailed} empty={!leftShown}>");
    expect(library).toContain("railed={leftRailed}");
    expect(library).toMatch(/<LibrarySidePanel\s+railed=\{leftRailed\}\s+open=\{leftShown\}\s+onWidth=\{setLeftWidth\}/);
    expect(panel).toContain("useLayoutEffect(() => onWidth(size), [onWidth, size]);");
    // The 896 px switch counts a railed left panel back into the page, so the panel's move never flips the layout.
    expect(library).toContain('const leftRail = document.getElementById("library-facet-panel")?.closest<HTMLElement>("[data-page-left-rail]");');
    expect(library).toContain("const leftOut = leftRail?.getBoundingClientRect().width ?? 0;");
    expect(library).toContain("setWide(librarySideBySide(pageAndLeft, rightOut, Boolean(track)));");
    // In the column the panel is static at its own width, keeps its handle, and Escape (an overlay's close) leaves it alone.
    expect(panel).toContain('? "relative w-[var(--library-panel-width)] bg-cm-bg-2/40"');
    expect(panel).toContain('railed ? "flex" : "hidden lg:flex"');
    expect(panel).toContain("event.defaultPrevented || railed ||");
  });
});
