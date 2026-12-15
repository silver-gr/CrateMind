import { expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PalettePicker } from "../src/components/settings/PalettePicker";
import {
  COLOR_PALETTE_KEY, COLOR_PALETTES, currentColorPalette, restoreColorPalette, setColorPalette,
} from "../src/lib/colorPalette";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { matchSettingsSections, SETTINGS_SECTIONS } from "../src/lib/settingsSections";

test("the palette is independent of appearance, with a safe default for missing and obsolete colours", () => {
  const saved = new Map([["cratemind-theme", "system"]]);
  const get = spyOn(preferenceStorage, "getItem").mockImplementation(key => saved.get(key) ?? null);
  const set = spyOn(preferenceStorage, "setItem").mockImplementation((key, value) => { saved.set(key, value); });
  const host = globalThis as { document?: unknown };
  const original = host.document;
  const dataset: Record<string, string> = {};
  host.document = { documentElement: { dataset } };
  try {
    restoreColorPalette();
    expect(dataset.palette).toBe("quiet");
    saved.set(COLOR_PALETTE_KEY, "obsolete");
    restoreColorPalette();
    expect(currentColorPalette()).toBe("quiet");
    expect(set).not.toHaveBeenCalled();
    for (const { id } of COLOR_PALETTES) {
      setColorPalette(id);
      expect(currentColorPalette()).toBe(id);
      expect(dataset.palette).toBe(id);
      expect(saved.get(COLOR_PALETTE_KEY)).toBe(id);
      expect(saved.get("cratemind-theme")).toBe("system");
    }
    saved.set(COLOR_PALETTE_KEY, "forest");
    restoreColorPalette();
    expect(dataset.palette).toBe("forest");
    expect(currentColorPalette()).toBe("forest");
  } finally {
    saved.clear();
    restoreColorPalette();
    if (original === undefined) delete host.document;
    else host.document = original;
    get.mockRestore();
    set.mockRestore();
  }
});

test("Settings exposes a single keyboard-selectable group and finds every palette by name", () => {
  const html = renderToStaticMarkup(<PalettePicker />);
  expect(html).toContain('role="radiogroup"');
  expect(html.match(/type="radio"/g)).toHaveLength(4);
  expect(html.match(/checked=""/g)).toHaveLength(1);
  for (const { id, label } of COLOR_PALETTES) {
    expect(html).toContain(`data-palette="${id}"`);
    expect(html).toContain(label);
    expect(matchSettingsSections(SETTINGS_SECTIONS, label).map(s => s.id)).toContain("appearance");
  }
  expect(matchSettingsSections(SETTINGS_SECTIONS, "χρωματικη παλετα").map(s => s.id)).toContain("appearance");
});
