import { expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PalettePicker } from "../src/components/settings/PalettePicker";
import {
  COLOR_PALETTE_KEY, COLOR_PALETTES, currentColorPalette, currentAccents, CUSTOM_ACCENTS_KEY,
  restoreColorPalette, secondAccent, setColorPalette, setCustomAccents,
} from "../src/lib/colorPalette";
import { DEFAULT_ACCENTS, accentLch, normalizeHex, parseAccents } from "../src/lib/customPalette";
import { oklchToSrgb } from "../src/lib/wavePalette";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import { matchSettingsSections, SETTINGS_SECTIONS } from "../src/lib/settingsSections";

test("the palette is independent of appearance, with a safe default for missing and obsolete colours", () => {
  const saved = new Map([["cratemind-theme", "system"]]);
  const get = spyOn(preferenceStorage, "getItem").mockImplementation(key => saved.get(key) ?? null);
  const set = spyOn(preferenceStorage, "setItem").mockImplementation((key, value) => { saved.set(key, value); });
  const host = globalThis as { document?: unknown };
  const original = host.document;
  const dataset: Record<string, string> = {};
  const vars = new Map<string, string>();
  host.document = { documentElement: { dataset, style: { setProperty: vars.set.bind(vars) } } };
  try {
    restoreColorPalette();
    expect(dataset.palette).toBe("quiet");
    saved.set(COLOR_PALETTE_KEY, "obsolete");
    restoreColorPalette();
    expect(currentColorPalette()).toBe("quiet");
    expect(set).not.toHaveBeenCalled();
    for (const { id } of COLOR_PALETTES) {
      setColorPalette(id);
      if (id === "custom") expect(currentColorPalette()).toStartWith("custom-");
      else expect(currentColorPalette()).toBe(id);
      expect(dataset.palette).toBe(id);
      expect(saved.get(COLOR_PALETTE_KEY)).toBe(id);
      expect(saved.get("cratemind-theme")).toBe("system");
    }
    const pair = { primary: "#CC3399", secondary: "#88FF00", automatic: false };
    const previous = currentColorPalette();
    setCustomAccents(pair);
    expect(currentColorPalette()).not.toBe(previous);
    expect(vars.get("--cm-custom-a-h")).toBe(accentLch(pair.primary).h.toFixed(3));
    expect(vars.get("--cm-custom-b-h")).toBe(accentLch(pair.secondary).h.toFixed(3));
    const chosen = renderToStaticMarkup(<PalettePicker />);
    expect(chosen.match(/type="color"/g)).toHaveLength(2);
    expect(chosen).toContain(pair.secondary);
    setColorPalette("cobalt");
    expect(JSON.parse(saved.get(CUSTOM_ACCENTS_KEY)!)).toEqual(pair);
    setCustomAccents({ ...pair, primary: "#12" });
    expect(currentColorPalette()).toBe("cobalt");
    expect(JSON.parse(saved.get(CUSTOM_ACCENTS_KEY)!)).toEqual(pair);
    setColorPalette("custom");
    restoreColorPalette();
    expect(currentAccents()).toEqual(pair);
    expect(dataset.palette).toBe("custom");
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
  expect(html.match(/type="radio"/g)).toHaveLength(5);
  expect(html.match(/checked=""/g)).toHaveLength(1);
  for (const { id, label } of COLOR_PALETTES) {
    expect(html).toContain(`data-palette="${id}"`);
    expect(html).toContain(label);
    expect(matchSettingsSections(SETTINGS_SECTIONS, label).map(s => s.id)).toContain("appearance");
  }
  expect(matchSettingsSections(SETTINGS_SECTIONS, "χρωματικη παλετα").map(s => s.id)).toContain("appearance");
});

test("custom colours accept RGB shorthand and reject incomplete or malformed values", () => {
  expect(normalizeHex("  #aC0 ")).toBe("#AACC00");
  expect(normalizeHex("001fdd")).toBe("#001FDD");
  for (const bad of [null, 123, "#", "#aa", "#ABCD", "#fff000aa", "var(--cm-cyan)", "##bbb"]) {
    expect(normalizeHex(bad)).toBeNull();
    expect(parseAccents(JSON.stringify({ ...DEFAULT_ACCENTS, secondary: bad }))).toEqual(DEFAULT_ACCENTS);
  }
  for (const raw of [null, "{", "null", "[]", '{"primary":"#fff"}']) expect(parseAccents(raw)).toEqual(DEFAULT_ACCENTS);
});

test("accent conversion preserves neutral colours and the automatic partner follows the first colour", () => {
  for (const hex of ["#000000", "#FFFFFF", "#808080", "#FF0055", "#2878B4", "#BBDD33"]) {
    const { l, c, h } = accentLch(hex);
    const rgb = oklchToSrgb(l, c, h).map(n => Math.round(n));
    expect(rgb).toEqual([1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
  }
  expect(accentLch("#808080").c).toBe(0);
  expect(secondAccent(DEFAULT_ACCENTS)).not.toBe(secondAccent({ ...DEFAULT_ACCENTS, primary: "#33CC55" }));
  expect(secondAccent({ ...DEFAULT_ACCENTS, automatic: false })).toBe(DEFAULT_ACCENTS.secondary);
});
