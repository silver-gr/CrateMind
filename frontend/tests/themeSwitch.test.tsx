// «Θέμα εμφάνισης» with «Σύστημα» (the owner, 2026-12-10): three tiles, and a choice that follows the system.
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
  test("three tiles in order, the chosen one pressed, each with its own glyph", () => {
    expect(THEME_CHOICES.map(c => c.label)).toEqual(["Σύστημα", "Νυχτερινό Κενό", "Ηλιακό Φως"]);
    const html = renderToString(<ThemeSwitch value="system" onChange={() => {}} />);
    expect(html).toContain('aria-label="Θέμα εμφάνισης"');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-pressed="true" data-theme-choice="system"/);
    expect(html).toContain("tabler-icon-moon");
    expect(html).toContain("#b6f23a");
  });
  test("Settings uses it with the stored choice, and main.tsx follows the system", () => {
    expect(readFileSync(new URL("../src/pages/Settings.tsx", import.meta.url), "utf8")).toContain("<ThemeSwitch value={themeChoice} onChange={setThemeChoice} />");
    expect(readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8")).toContain("followSystemTheme();");
  });
});
