// The rating meters' lit bands and the Energy map's grid take their lightness from the theme (v1.0 audit, should 51):
// with one lightness for both themes a lit band stood out less than an empty one on a light panel.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const css = source("index.css");
const light = css.slice(css.indexOf('[data-theme="light"],\n.light {'));
const dark = css.slice(0, css.indexOf('[data-theme="light"],\n.light {'));
const NAMES = ["--cm-meter-ramp1", "--cm-meter-ramp2", "--cm-heat-l0", "--cm-heat-l1", "--cm-heat-a0", "--cm-heat-a1", "--cm-heat-ink", "--cm-heat-line"];
const lightness = (block: string, name: string) => Number(new RegExp(`${name}: ([\\d.]+)`).exec(block)![1]);

describe("meter and grid colours per theme", () => {
  test("both themes define every value", () => {
    for (const name of NAMES) {
      expect(dark).toContain(`${name}:`);
      expect(light).toContain(`${name}:`);
    }
  });

  test("the light theme's lit bands are darker than the dark theme's", () => {
    expect(lightness(light, "--cm-meter-ramp1")).toBeLessThan(lightness(dark, "--cm-meter-ramp1"));
    expect(lightness(light, "--cm-meter-ramp2")).toBeLessThan(lightness(dark, "--cm-meter-ramp2"));
    expect(lightness(light, "--cm-meter-ramp1")).toBeLessThanOrEqual(0.62); // 3 to 1 on the light panel needs about this
  });

  test("no meter or grid cell carries a lightness of its own", () => {
    for (const file of ["components/ui/BandMeter.tsx", "components/ui/Segmented.tsx"]) {
      const text = source(file);
      expect(text).toContain("oklch(var(--cm-meter-ramp1) ");
      expect(text).toContain("oklch(var(--cm-meter-ramp2) ");
      expect(text).not.toMatch(/oklch\(0\.\d+ 0\.\d+ \$\{/);
    }
    const maps = source("pages/EnergyMaps.tsx");
    expect(maps).toContain("calc(var(--cm-heat-l0) + var(--cm-heat-l1) * ");
    expect(maps).toContain("text-[var(--cm-heat-ink)]");
    expect(maps).not.toContain("text-white/90");
  });
});
