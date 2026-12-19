// Settings › «Εμφάνιση» › «Διαφάνεια» (the owner, 2026-12-13): one slider per see-through surface, written live as CSS
// variables on <html> (lib/seeThroughLevels.ts, lib/seeThrough.ts useSeeThroughLevels).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { SEE_THROUGH_DEFAULTS, SOLID_MAX, normalizeSeeThrough, readabilityWarnings, seeThroughVars } from "../src/lib/seeThroughLevels";
import { DEFAULT_PREFS } from "../src/lib/prefs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SeeThroughSettings } from "../src/components/SeeThroughSettings";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("seeThroughVars", () => {
  test("the defaults are the values tuned by hand before the sliders, and the solid places' new 15%", () => {
    expect(DEFAULT_PREFS.seeThrough).toEqual(SEE_THROUGH_DEFAULTS);
    expect(seeThroughVars(SEE_THROUGH_DEFAULTS)).toEqual({
      "--cm-see-through-solid": "0.85",
      "--cm-see-through-top": "0.12",
      "--cm-see-through-keep": "0.6",
      "--cm-see-through-keep-vivid": "0.3",
      "--cm-see-through-top-airy": "0.6",
      "--cm-see-through-views": "0.04",
      "--cm-see-through-cards": "0.6",
      "--cm-see-through-lanes": "0.85",
      "--cm-wave-clear": "0.45",
    });
  });

  test("no part of the background is kept stronger than the solid places, which the mask divides by", () => {
    const vars = seeThroughVars({ ...SEE_THROUGH_DEFAULTS, solid: 70, title: 0, columns: 10 });
    expect(vars["--cm-see-through-solid"]).toBe("0.3");
    for (const name of ["--cm-see-through-top", "--cm-see-through-keep", "--cm-see-through-top-airy"]) expect(vars[name]).toBe("0.3");
    expect(vars["--cm-see-through-keep-vivid"]).toBe("0.3");
    // The cards and the lanes are fills of their own, not the background: never capped.
    expect(seeThroughVars({ ...SEE_THROUGH_DEFAULTS, solid: 70, cards: 0, lanes: 0 })["--cm-see-through-cards"]).toBe("1");
  });

  test("stored values come back as whole percents in range, and anything broken takes its default", () => {
    expect(normalizeSeeThrough(null)).toEqual(SEE_THROUGH_DEFAULTS);
    expect(normalizeSeeThrough({ solid: 99, title: -5, columns: 41.6, bar: "x", cards: Number.NaN })).toEqual({
      ...SEE_THROUGH_DEFAULTS, solid: SOLID_MAX, title: 0, columns: 42,
    });
    // A stored blob from before the sliders has none: every default.
    expect(normalizeSeeThrough({ lanes: 30 })).toEqual({ ...SEE_THROUGH_DEFAULTS, lanes: 30 });
  });
});

test("the stylesheet reads every variable, and Settings shows a slider for each", () => {
  const css = read("../src/index.css");
  expect(css).toContain("--cm-glass: oklch(0.245 0.008 274 / var(--cm-see-through-cards));");
  expect(css).toContain("--cm-glass-strong: oklch(0.275 0.009 274 / var(--cm-see-through-cards));");
  expect(css).toContain("--cm-well: oklch(0.165 0.006 274 / var(--cm-see-through-cards));");
  expect(css).toContain(':root[data-see-through-tuning] [data-slot="dialog-overlay"] { background: transparent;');
  const deck = read("../src/styles/deck.css");
  expect(deck).toContain("--cm-wave-bg-translucent: oklch(0.14 0.006 274 / var(--cm-wave-clear, 0.45));");
  expect(deck).toContain("--cm-wave-bg-translucent: oklch(1 0 0 / calc(var(--cm-wave-clear, 0.45) - 0.03));");
  expect(read("../src/components/layout/AppShell.tsx")).toContain("  useSeeThroughLevels();");
  expect(read("../src/pages/Settings.tsx")).toContain("<SeeThroughSettings />");
  const card = read("../src/components/SeeThroughSettings.tsx");
  for (const key of Object.keys(SEE_THROUGH_DEFAULTS)) expect(card).toContain(`key: "${key}"`);
  expect(card).toContain("onPointerDown={holdSeeThroughTuning}");
});

test("a slider warns where text gets hard to read, and the defaults never do", () => {
  const at = (solid: number, cards: number) => Object.keys(readabilityWarnings({ ...SEE_THROUGH_DEFAULTS, solid, cards }));
  expect(readabilityWarnings(SEE_THROUGH_DEFAULTS)).toEqual({});
  // The page and the cards together from 30% (the owner, 2026-12-19): under both sliders, with the same words.
  expect(at(30, 30)).toEqual(["solid", "cards"]);
  expect(at(29, 45)).toEqual([]);
  expect(at(30, 29)).toEqual([]);
  const pair = readabilityWarnings({ ...SEE_THROUGH_DEFAULTS, solid: 30, cards: 45 });
  expect(pair.solid).toBe(pair.cards!);
  // One slider alone, high enough.
  expect(at(50, 0)).toEqual(["solid"]);
  expect(at(0, 60)).toEqual(["cards"]);
  expect(at(0, 59)).toEqual([]);
  expect(read("../src/components/SeeThroughSettings.tsx")).toContain("const warnings = on ? readabilityWarnings(levels) : {};");
});

test("custom floating pickers share the menu surface", () => {
  const search = read("../src/components/SearchSuggestions.tsx");
  expect(search).toMatch(/<PopoverPrimitive\.Content[\s\S]*?"[^"\n]*\bsurface-menu cm-menu-panel\b/);
  const flow = read("../src/components/FlowFinderPanel.tsx");
  expect(flow).toMatch(/<ul className="[^"]*\bsurface-menu cm-menu-panel\b/);
  expect(flow).toMatch(/<div className="[^"]*\bsurface-menu cm-menu-panel\b[^"]*">\s*Κανένα κομμάτι\./);
  const visuals = read("../src/components/visuals/VisualsMode.tsx");
  expect(visuals).toMatch(/<MilkdropPresetList className="[^"]*\bsurface-menu cm-menu-panel\b/);
});

test("outside the Mac see-through the card holds only the clear lanes' slider, which acts in every host", () => {
  const html = renderToStaticMarkup(createElement(SeeThroughSettings));
  expect(html).toContain("Διαφάνεια");
  expect(html).toContain("Διαφανές πάνελ κυματομορφών");
  expect(html).toContain(">55%<");
  expect(html).not.toContain("Πλαϊνές στήλες και decks");
  expect(html.match(/data-setting-row="/g)?.length).toBe(1);
  // Each slider has its own reset, an icon with a tooltip (the owner, 2026-12-14), disabled while at its default.
  expect(html).toContain('aria-label="Επαναφορά: Διαφανές πάνελ κυματομορφών, 55%"');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Επαναφορά: Διαφανές πάνελ κυματομορφών, 55%"|<button[^>]*aria-label="Επαναφορά: Διαφανές πάνελ κυματομορφών, 55%"[^>]*disabled=""/);
  expect(read("../src/components/SeeThroughSettings.tsx")).toContain("<Tip text={`Επαναφορά στο ${fallback}%`} off={isDefault}>");
});
