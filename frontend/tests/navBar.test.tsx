// The folded sidebar's bar of icons with captions: where it stands, when an auto-hiding one comes, and what it draws.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import NavBar, { type NavBarGroup } from "../src/components/layout/NavBar";
import { Search } from "../src/lib/icons";
import { NAV_BAR_BOTTOM_LIFT, NAV_BAR_WIDTH, NAV_EDGE_ZONE, NAV_NONE, navPlacement, nearEdge } from "../src/lib/navBar";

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
    expect(shell).toContain("const toastLift = 16 + nav.lift;");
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
    { items: [{ to: "/tag", label: "Χαρακτηρισμός tracks", short: "Tagging", icon: Search }, { to: "/names", label: "Καθαρισμός ονομάτων", short: "Ονόματα", icon: Search }] },
  ];
const html = renderToString(<MemoryRouter initialEntries={["/tag"]}><NavBar groups={groups} position="left" autoHide={false} onSearch={() => {}} /></MemoryRouter>);

describe("what the bar draws", () => {
  test("pinned on the left it is a column as wide as the strip, with every page's short caption and full name", () => {
    expect(html).toContain('data-nav-bar="left"');
    expect(html).toContain(`width:${NAV_BAR_WIDTH}px`);
    for (const short of ["Πίνακας", "Tagging", "Ονόματα", "Αναζήτηση"]) expect(html).toContain(`>${short}</span>`);
    expect(html).not.toContain("Μενού");
    expect(html).toContain('aria-label="Χαρακτηρισμός tracks"');
    expect(html).toContain('title="Καθαρισμός ονομάτων"');
    // Three hairlines: one between the two groups, one before search.
    expect(html.match(/aria-hidden="true" class="my-1 h-px w-8/g)).toHaveLength(2);
  });
  test("the page you are on is the only current item", () => {
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*aria-label="Χαρακτηρισμός tracks"|aria-label="Χαρακτηρισμός tracks"[^>]*aria-current="page"/);
  });
  test("every page of the sidebar has a caption, one word, short enough for its 72 px", () => {
    const sidebar = read("../src/components/layout/Sidebar.tsx");
    const groupsSource = sidebar.slice(sidebar.indexOf("const GROUPS: Group[] = ["), sidebar.indexOf("export const SIDEBAR_WIDTH"));
    const shorts = [...groupsSource.matchAll(/short: "([^"]+)"/g)].map(m => m[1]);
    // Twelve top-level pages, and the four «Συλλογές» pages that join the bar while one of them is open.
    expect(shorts).toEqual(["Πίνακας", "Βιβλιοθήκη", "Συλλογές", "Προέλευση", "Ανάκτηση", "Metadata", "Ενοποίηση", "Tagging", "Sets", "Energy", "Key", "Tags", "Phrases", "Διπλότυπα", "Ονόματα", "Ρυθμίσεις"]);
    for (const short of [...shorts, "Συναίσθημα", "Αναζήτηση"]) { expect(short).not.toContain(" "); expect(short.length).toBeLessThanOrEqual(10); }
    expect(sidebar).toContain('short: profile === "therapy" ? "Συναίσθημα" : item.short');
  });
});

describe("see-through chrome (the Mac app, the bar pinned on a side)", () => {
  const bar = read("../src/components/layout/NavBar.tsx");
  const hook = read("../src/lib/seeThrough.ts");
  const css = read("../src/index.css");
  test("a bar pinned on the left or the right asks for it, and only the Mac app has it", () => {
    expect(bar).toContain("const seeThrough = useSeeThroughChrome(!autoHide && vertical ? position : null);");
    expect(hook).toContain("export const seeThroughSupported = (): boolean => isDesktopRuntime() && isMacPlatform();");
    expect(hook).toContain("if (!side || !seeThroughSupported()) return;");
    // Outside the Mac app the strip is drawn exactly as before.
    expect(html).not.toContain("bg-transparent");
  });
  test("the page thins its background only after the shell said yes, and stops when the placement ends", () => {
    const asked = hook.indexOf('nativeAction("set_window_material", { sidebar: true }).then(');
    expect(asked).toBeGreaterThan(-1);
    expect(hook.indexOf("root.dataset.seeThrough = side;")).toBeGreaterThan(asked);
    expect(hook).toContain("}).catch(() => {});");
    expect(hook).toMatch(/delete root\.dataset\.seeThrough;[\s\S]*nativeAction\("set_window_material", \{ sidebar: false \}\)/);
  });
  test("the title bar and the strip are one surface: the background stays on both at part strength, whole under the page", () => {
    expect(css).toContain(":root { --cm-see-through-keep: 0.6; }");
    expect(css).toContain(":root[data-see-through] body { background: transparent; }");
    // Two mask layers: everything at part strength, and the page's box (all but the title bar and the strip) at full.
    expect(css).toContain("mask-image: var(--cm-see-through-part), linear-gradient(#000, #000);");
    expect(css).toContain("mask-size: 100% 100%, calc(100% - var(--cm-see-through-width, 0px)) calc(100% - var(--cm-titlebar-height));");
    // The page's box hugs the corner away from the strip.
    expect(css).toContain(':root[data-see-through="left"] .cm-background { -webkit-mask-position: 0 0, 100% 100%; mask-position: 0 0, 100% 100%; }');
    expect(css).toContain(':root[data-see-through="right"] .cm-background { -webkit-mask-position: 0 0, 0 100%; mask-position: 0 0, 0 100%; }');
    // The strip has no fill of its own then, as the title bar it continues; both sides' strips take it.
    expect(bar).toContain('const SEE_THROUGH = "bg-transparent backdrop-blur-none";');
    expect(bar.match(/seeThrough && SEE_THROUGH/g)).toHaveLength(2);
    // Without the attribute nothing of this applies: every rule is under it.
    for (const line of css.split("\n").filter(l => l.includes("see-through") && l.includes("{") && !l.startsWith(":root {"))) expect(line.startsWith(":root[data-see-through")).toBe(true);
  });
  test("the shell and the bridge know the action by the same name and one switch", () => {
    expect(read("../../native/src-tauri/src/lib.rs")).toContain('if action == "set_window_material" {');
    expect(read("../../native/src-tauri/src/lib.rs")).toContain('native_actions::strict_keys(arguments, &["sidebar"])?;');
    expect(read("../../backend/app/desktop_runtime/native_actions.py")).toContain('elif req.action == "set_window_material":');
  });
});
