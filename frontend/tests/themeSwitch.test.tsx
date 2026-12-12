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
  test("three icon buttons in order (system, light, dark), the chosen one pressed, each named", () => {
    expect(THEME_CHOICES.map(c => c.label)).toEqual(["Σύστημα", "Ηλιακό Φως", "Νυχτερινό Κενό"]);
    const html = renderToString(<ThemeSwitch value="system" onChange={() => {}} />);
    expect(html).toContain('aria-label="Θέμα εμφάνισης"');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-label="Σύστημα" aria-pressed="true" data-theme-choice="system"/);
    for (const glyph of ["tabler-icon-device-desktop", "tabler-icon-sun", "tabler-icon-moon"]) expect(html).toContain(glyph);
    // Icons only: no name is printed, and the chosen one is a soft square, never a ring or an outline.
    expect(html).not.toContain(">Σύστημα<");
    expect(html).not.toContain("ring-");
    expect(html).toContain('data-theme-switch="track"');
  });
  test("the bare form has no track, for the «Επιλογή φόντου» popup's last row", () => {
    const html = renderToString(<ThemeSwitch bare value="dark" onChange={() => {}} />);
    expect(html).toContain('data-theme-switch="bare"');
    expect(html).not.toContain("bg-cm-contrast/5");
    expect(html).toMatch(/aria-label="Νυχτερινό Κενό" aria-pressed="true"/);
    const popup = readFileSync(new URL("../src/components/layout/AppearanceControls.tsx", import.meta.url), "utf8");
    expect(popup).toContain("<ThemeSwitch bare value={themeChoice} onChange={setThemeChoice} />");
    // Last in the popup, under a hairline inside the popup's own padding.
    const row = popup.indexOf("data-popup-theme");
    expect(row).toBeGreaterThan(popup.indexOf("VISUALS_WINDOW_LABEL}"));
    expect(popup.slice(row, row + 120)).toContain("border-t border-cm-border");
  });
  test("Settings uses it with the stored choice, and main.tsx follows the system", () => {
    expect(readFileSync(new URL("../src/pages/Settings.tsx", import.meta.url), "utf8")).toContain("<ThemeSwitch value={themeChoice} onChange={setThemeChoice} />");
    expect(readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8")).toContain("followSystemTheme();");
  });
});
