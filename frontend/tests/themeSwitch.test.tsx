// «Θέμα εμφάνισης» with «Σύστημα» (the owner, 2026-12-10; icon buttons since 2026-12-12), and a choice that follows the system.
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { ThemeSwitch, THEME_CHOICES } from "../src/components/ThemeSwitch";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { getTheme, getThemeChoice, THEME_STORAGE_KEY } from "../src/lib/theme";

describe("the theme choice", () => {
  let spies: ReturnType<typeof spyOn>[] = [];
  afterEach(() => { spies.forEach(spy => spy.mockRestore()); spies = []; });
  const stored = (value: string | null) => spies.push(spyOn(preferenceStorage, "getItem").mockImplementation((key: string) => (key === THEME_STORAGE_KEY ? value : null)));
  const inWindow = (fn: () => void) => {
    const original = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { matchMedia: (q: string) => ({ matches: q.includes("light") }) };
    try { fn(); } finally { (globalThis as { window?: unknown }).window = original; }
  };
  test("a stored theme is the theme; anything unknown is dark", () => inWindow(() => {
    stored("light"); expect([getThemeChoice(), getTheme()]).toEqual(["light", "light"]);
    spies.forEach(spy => spy.mockRestore()); spies = [];
    stored("sepia"); expect([getThemeChoice(), getTheme()]).toEqual(["dark", "dark"]);
  }));
  test("«Σύστημα» resolves through the system's appearance", () => {
    stored("system");
    const original = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { matchMedia: (q: string) => ({ matches: q.includes("light") }) };
    try {
      expect([getThemeChoice(), getTheme()]).toEqual(["system", "light"]);
    } finally {
      (globalThis as { window?: unknown }).window = original;
    }
  });
});

describe("the switch", () => {
  test("a segmented control of three icons in order (system, light, dark), the chosen one pressed, each named", () => {
    expect(THEME_CHOICES.map(c => c.label)).toEqual(["Σύστημα", "Ηλιακό Φως", "Νυχτερινό Κενό"]);
    const html = renderToString(<ThemeSwitch />);   // no window: the default, dark
    expect(html).toMatch(/role="group" aria-label="Θέμα εμφάνισης" data-slot="choice-switch"/);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-pressed="true"[^>]*data-theme-choice="dark"/);
    expect([...html.matchAll(/aria-label="([^"]+)" data-theme-choice="(\w+)"/g)].map(m => [m[2], m[1]])).toEqual(THEME_CHOICES.map(c => [c.value, c.label]));
    for (const glyph of ["tabler-icon-device-desktop", "tabler-icon-sun", "tabler-icon-moon"]) expect(html).toContain(glyph);
    expect(html).not.toContain(">Σύστημα<");
  });
  test("three looks: muted at rest, a faint fill under the pointer, a raised key for the chosen one, never an accent", () => {
    const html = renderToString(<ThemeSwitch />);
    for (const look of ["text-cm-muted", "not-aria-pressed:hover:bg-cm-contrast/7", "aria-pressed:bg-cm-contrast/14", "light:aria-pressed:bg-cm-panel-2"]) expect(html).toContain(look);
    expect(html).not.toContain("bg-cm-cyan");
  });
  test("the same control in Settings and last in the «Επιλογή φόντου» popup, with the circular reveal", () => {
    const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
    expect(read("../src/pages/Settings.tsx")).toContain("<ThemeSwitch />");
    const popup = read("../src/components/layout/AppearanceControls.tsx");
    const row = popup.indexOf("data-popup-theme");
    expect(row).toBeGreaterThan(popup.indexOf("VISUALS_WINDOW_LABEL}"));
    expect(popup.slice(row, row + 120)).toContain("border-t border-cm-border");
    expect(popup.slice(row, row + 300)).toContain("<ThemeSwitch />");
    expect(read("../src/components/ThemeSwitch.tsx")).toContain("setThemeAnimated(choice,");
    expect(read("../src/main.tsx")).toContain("followSystemTheme();");
  });
});
