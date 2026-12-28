import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { Glob } from "bun";
import { matchSettingsSections, resolveSettingsTarget, SETTINGS_SECTIONS } from "../src/lib/settingsSections";
import { NAMES_SETTINGS_HREF } from "../src/lib/names";
import { SCAN_SECTION_HREF } from "../src/lib/namesSettings";
import {
  isSettingsShortcut,
  menuNavigationPath,
  nativeMenuOwnsShortcut,
  onNavigateRequest,
  onSettingsRequest,
  openSettings,
  openSettingsFromClick,
  openSettingsHref,
  parseSettingsRequest,
  settingsTargetOf,
  toggleSettings,
  type SettingsRequest,
} from "../src/lib/settingsWindow";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const savedWindow = globalThis.window;
beforeEach(() => { globalThis.window = new EventTarget() as unknown as Window & typeof globalThis; });
afterEach(() => { globalThis.window = savedWindow; });

function requests(): SettingsRequest[] {
  const seen: SettingsRequest[] = [];
  onSettingsRequest(request => seen.push(request));
  return seen;
}

const click = (over: Partial<{ button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }> = {}) => {
  const event = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, prevented: false, ...over,
    preventDefault() { this.prevented = true; } };
  return event;
};

const key = (over: Partial<{ key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean }>) =>
  ({ key: ",", code: "Comma", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, ...over });

describe("the Settings opener", () => {
  test("a link's ?section= is the window's target, and the old ids still land on their section and group", () => {
    expect(settingsTargetOf("/settings")).toBeNull();
    expect(settingsTargetOf("/settings/")).toBeNull();
    expect(settingsTargetOf("/settings?section=appearance")).toBe("appearance");
    expect(settingsTargetOf(NAMES_SETTINGS_HREF)).toBe("names");
    expect(resolveSettingsTarget(settingsTargetOf(SCAN_SECTION_HREF) ?? null)).toEqual({ section: "library", anchor: "scan" });
    expect(resolveSettingsTarget(settingsTargetOf("/settings?section=llm") ?? null)).toEqual({ section: "library", anchor: "llm" });
    for (const other of ["/library", "/settings-old", "/library?section=scan", "https://example.com/settings", "//example.com/settings"]) {
      expect(settingsTargetOf(other), other).toBeUndefined();
    }
  });

  test("openSettings and toggleSettings send one event the window reads; a request without detail is a plain open", () => {
    const seen = requests();
    openSettings("scan");
    openSettings();
    toggleSettings();
    expect(seen).toEqual([{ target: "scan", toggle: false }, { target: null, toggle: false }, { target: null, toggle: true }]);
    expect(parseSettingsRequest(undefined)).toEqual({ target: null, toggle: false });
    expect(parseSettingsRequest({ target: 3, toggle: "yes" })).toEqual({ target: null, toggle: false });
  });

  test("openSettingsHref opens only for a Settings link", () => {
    const seen = requests();
    expect(openSettingsHref("/settings?section=appearance")).toBe(true);
    expect(openSettingsHref("/glossary")).toBe(false);
    expect(seen).toEqual([{ target: "appearance", toggle: false }]);
  });

  test("a plain click on a Settings link opens the window and keeps the page; a modified or middle click is the browser's", () => {
    const seen = requests();
    const plain = click();
    expect(openSettingsFromClick(plain, "/settings?section=analysis")).toBe(true);
    expect(plain.prevented).toBe(true);
    for (const over of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { defaultPrevented: true }]) {
      const event = click(over);
      expect(openSettingsFromClick(event, "/settings"), JSON.stringify(over)).toBe(false);
      expect(event.prevented).toBe(false);
    }
    const elsewhere = click();
    expect(openSettingsFromClick(elsewhere, "/library")).toBe(false);
    expect(elsewhere.prevented).toBe(false);
    expect(seen).toEqual([{ target: "analysis", toggle: false }]);
  });
});

describe("the shortcut", () => {
  test("Cmd+, on a Mac and Ctrl+, elsewhere, on the comma key whatever the layout types", () => {
    expect(isSettingsShortcut(key({ metaKey: true }), true)).toBe(true);
    expect(isSettingsShortcut(key({ metaKey: true, key: "ς" }), true)).toBe(true);
    expect(isSettingsShortcut(key({ ctrlKey: true }), false)).toBe(true);
    expect(isSettingsShortcut(key({ ctrlKey: true }), true)).toBe(false);
    expect(isSettingsShortcut(key({ metaKey: true }), false)).toBe(false);
    expect(isSettingsShortcut(key({}), true)).toBe(false);
    expect(isSettingsShortcut(key({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isSettingsShortcut(key({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(isSettingsShortcut(key({ metaKey: true, ctrlKey: true }), true)).toBe(false);
    expect(isSettingsShortcut(key({ metaKey: true, repeat: true }), true)).toBe(false);
    expect(isSettingsShortcut(key({ metaKey: true, key: ".", code: "Period" }), true)).toBe(false);
  });

  test("the page leaves Cmd+, to the native menu on the macOS and Linux shells, and owns it on Windows and the web", () => {
    expect(nativeMenuOwnsShortcut({ desktop: true, nativeTitlebar: "overlay" })).toBe(true);
    expect(nativeMenuOwnsShortcut({ desktop: true, nativeTitlebar: "fullscreen" })).toBe(true);
    expect(nativeMenuOwnsShortcut({ desktop: true, nativeHost: "macos aarch64" })).toBe(true);
    expect(nativeMenuOwnsShortcut({ desktop: true, nativeHost: "linux x86_64" })).toBe(true);
    expect(nativeMenuOwnsShortcut({ desktop: true, nativeTitlebar: "custom", nativeHost: "windows x86_64" })).toBe(false);
    expect(nativeMenuOwnsShortcut({ desktop: false, nativeTitlebar: "overlay", nativeHost: "macos aarch64" })).toBe(false);
    expect(nativeMenuOwnsShortcut({ desktop: false })).toBe(false);
  });
});

describe("the native menu", () => {
  test("a screen item routes inside the app, and only to a plain in-app path", () => {
    const seen: string[] = [];
    onNavigateRequest(path => seen.push(path));
    for (const detail of ["/library", "/energy-maps", "//evil.example", "https://evil.example", "/library?x=1", "javascript:alert(1)", 3, null]) {
      window.dispatchEvent(new CustomEvent("cm:navigate", { detail }));
    }
    expect(seen).toEqual(["/library", "/energy-maps"]);
    expect(menuNavigationPath("/crates")).toBe("/crates");
  });

  test("no menu item loads the page again: they all ask the page through menu_script", () => {
    const lib = read("../../native/src-tauri/src/lib.rs");
    const start = lib.indexOf("app.on_menu_event(");
    expect(start).toBeGreaterThan(0);
    const handler = lib.slice(start, lib.indexOf("});", start));
    expect(handler).not.toContain("navigate(");
    expect(handler).toContain("menu_script(event.id().as_ref())");
    const script = lib.slice(lib.indexOf("fn menu_script("), lib.indexOf("fn host_script("));
    expect(script).not.toContain("window.navigate");
    expect(script).toContain("SETTINGS_JS");
    expect(lib).toContain('MenuItem::with_id(app, "settings", "Ρυθμίσεις…", true, Some("CmdOrCtrl+,"))');
    // The menus the page fills send their picks as an event too (mac_menu.rs), and «Οθόνες» routes with the one above.
    const bar = read("../../native/src-tauri/src/mac_menu.rs");
    expect(bar).toContain("new CustomEvent('cm:menu'");
    expect(bar).not.toContain(".navigate(");
    expect(read("../src/components/layout/NativeMenu.tsx")).toContain("requestNavigation(`/${route}`)");
  });

  test("the page listens for exactly the events the shell sends", () => {
    const lib = read("../../native/src-tauri/src/lib.rs");
    const opener = read("../src/lib/settingsWindow.ts");
    expect(lib).toContain("new CustomEvent('cm:settings',{detail:{toggle:true}})");
    expect(opener).toContain('const SETTINGS_EVENT = "cm:settings";');
    expect(opener).toContain('const NAVIGATE_EVENT = "cm:navigate";');
  });
});

describe("one window, mounted once", () => {
  test("AppShell mounts the window once and unkeyed; the route only opens it", () => {
    const shell = read("../src/components/layout/AppShell.tsx");
    expect(shell.match(/<SettingsDialog \/>/g)?.length).toBe(1);
    const app = read("../src/app/App.tsx");
    expect(app).toContain('<Route path="/settings" element={<SettingsRoute />} />');
    expect(app).not.toContain('import("../pages/Settings")');
    const dialog = read("../src/components/SettingsDialog.tsx");
    expect(dialog).toContain("<Navigate to={SETTINGS_FALLBACK_PATH} replace />");
    // The section never goes into the address of the page behind.
    expect(read("../src/pages/Settings.tsx")).not.toContain("useSearchParams");
  });

  test("no in-app entry point follows a link into Settings any more", () => {
    // Every source file: a new <Link> or navigate() into /settings anywhere would leave the page behind.
    const root = fileURLToPath(new URL("../src/", import.meta.url));
    const files = [...new Glob("**/*.{ts,tsx}").scanSync(root)];
    expect(files.length).toBeGreaterThan(100);
    for (const path of files) {
      const text = readFileSync(root + path, "utf8");
      expect(text, path).not.toMatch(/navigate\(["'`]\/settings/);
      expect(text, path).not.toMatch(/<Link[^>]*to=\{?["'`]?(\/settings|NAMES_SETTINGS_HREF|SCAN_SECTION_HREF)/);
    }
    const sidebar = read("../src/components/layout/Sidebar.tsx");
    // The nav bar's link: a plain click opens the window.
    expect(sidebar).not.toContain("openSettingsFromClick");
    expect(read("../src/components/layout/NavBar.tsx")).toContain("onClick={event => { play(item.to); openSettingsFromClick(event, item.to); }}");
    // The palette asks the Settings window first; only another address navigates (a view's old one straight to the view
    // when the palette is opened from the Library, lib/libraryViews.ts viewFromLibraryHref).
    expect(read("../src/components/CommandPalette.tsx")).toContain("if (!openSettingsHref(to)) navigate(viewFromLibraryHref(to, here.pathname, here.search));");
  });

  test("a toast over the window stays clickable and a click on it does not close the window", () => {
    // A modal Radix dialog sets pointer-events: none on <body>; sonner's toaster would inherit it.
    expect(read("../src/components/layout/AppShell.tsx")).toMatch(/<Toaster[\s\S]*?style=\{\{[^}]*pointerEvents: "auto"/);
    const dialog = read("../src/components/SettingsDialog.tsx");
    expect(dialog).toMatch(/onInteractOutside=\{event => \{[\s\S]*?closest\("\[data-sonner-toaster\]"\)\) event\.preventDefault\(\)/);
  });
});


describe("Settings scroll boundaries", () => {
  test("the toolbar only reveals its selected tab sideways, and the fixed window cannot scroll", () => {
    const toolbar = read("../src/components/settings/SettingsToolbar.tsx");
    expect(toolbar).toContain('ref={viewportRef}');
    expect(toolbar).toContain("viewport.scrollLeft += tab.left - bounds.left");
    expect(toolbar).toContain("viewport.scrollLeft += tab.right - bounds.right");
    expect(toolbar).not.toMatch(/\.scrollIntoView\(/);
    expect(toolbar).not.toMatch(/\.scrollTop\s*=/);
    expect(read("../src/components/SettingsDialog.tsx")).toContain("bottom-0 z-50 overflow-clip");
    const settings = read("../src/pages/Settings.tsx");
    expect(settings).toContain("flex-col overflow-clip rounded-2xl");
    expect(settings).not.toMatch(/\.scrollIntoView\(/);
    expect(settings).toContain("panel.scrollTop +=");
    expect(settings).toContain("data-settings-scroll");
    const coach = read("../src/components/TourCoach.tsx");
    expect(coach).toContain('closest<HTMLElement>("[data-settings-scroll]")');
    expect(coach).not.toContain("scrollIntoView");
  });
});


describe("Help and About", () => {
  const settings = read("../src/pages/Settings.tsx");
  const cardOf = (title: string) => {
    const from = settings.indexOf(`<SettingsCard title="${title}">`);
    return settings.slice(from, settings.indexOf("</SettingsCard>", from));
  };

  test("the guides open «Γενικά», each a findable cell, with the tips' switch under them (2026-12-17)", () => {
    expect(settings).toMatch(/case "general":\s+return \(\s+<>\s+<SettingsCard title="Βοήθεια">/);
    const card = cardOf("Βοήθεια");
    const cells = [...card.matchAll(/<HelpCell [^\n]*title=("[^"]+")[^\n]*onClick=\{(.+?)\} \/>/g)];
    expect(cells.map(cell => [cell[1], cell[2]])).toEqual([
      ['"Πρώτα βήματα"', "openFirstSteps"], ['"Automix και μεταβάσεις"', "openTransitionsGuide"], ['"Λεξικό όρων"', "() => openGlossary()"],
    ]);
    expect(card.indexOf("label={HINTS_LABEL}")).toBeGreaterThan(card.indexOf("openGlossary()"));
    expect(settings).toMatch(/function HelpCell[\s\S]{0,300}<button type="button" data-setting-row onClick=\{onClick\}/);
    for (const query of ["λεξικό", "πρώτα βήματα", "automix", "διαδραστικός οδηγός"]) {
      expect(matchSettingsSections(SETTINGS_SECTIONS, query).map(section => section.id)).toEqual(["general"]);
    }
  });

  test("«Σχετικά» keeps two regular buttons on the version's row", () => {
    const card = cardOf("Σχετικά");
    expect([...card.matchAll(/<Button variant="outline" size="sm" onClick=\{(.+?)\}>\n/g)].map(button => button[1]).slice(0, 2)).toEqual(["openAbout", "() => openReleaseHistory()"]);
    expect(card).toContain("APP_VERSION");
    for (const gone of ["openWhatsNew", "openFirstSteps", "openGlossary", "HINTS_LABEL", "<Link"]) expect(card).not.toContain(gone);
  });
});
