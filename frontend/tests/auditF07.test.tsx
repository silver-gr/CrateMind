import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { Link, MemoryRouter } from "react-router-dom";
import { Badge } from "../src/components/ui/badge";
import { buttonVariants } from "../src/components/ui/button";
import { suppressPlaybackShortcut } from "../src/lib/keyboardGuard";
import { fitChroma, oklchToSrgb } from "../src/lib/wavePalette";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the heat map is a named group of native buttons with both axes in each name", async () => {
  const { MapGrid } = await import("../src/pages/EnergyMaps");
  const { energyMapAxes } = await import("../src/lib/energyMapAxes");
  for (const profile of ["dj", "therapy"] as const) {
    const axes = energyMapAxes(profile);
    const html = renderToStaticMarkup(<MapGrid axes={axes} grid={[[2]]} gridMax={2} label="Χάρτης" onSelect={() => {}} />);
    expect(html).toContain('role="group" aria-label="Χάρτης"');
    expect(html).not.toContain('role="grid"');
    expect(html.match(/<button/g)).toHaveLength(25);
    expect(html).toContain(`aria-label="${axes.cols.label} ${axes.cols.names?.[0] ?? "1 έως 2"}, ${axes.rows.label.toLocaleLowerCase("el")} ${axes.rows.names?.[0] ?? "9 έως 10"}: 2 κομμάτια"`);
  }
});

test("focused map and rating buttons keep native Space activation when the deck owns transport", () => {
  const control = {
    tagName: "BUTTON",
    closest: (selectors: string) => selectors.includes("[data-local-space]") ? {} : null,
  } as unknown as EventTarget;
  expect(suppressPlaybackShortcut(control, "Space")).toBe(true);
  expect(suppressPlaybackShortcut(control, "Digit1")).toBe(false);
});

test("accent links switch their foreground and background together", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter><Badge asChild variant="outline"><Link to="/library">Αρχεία</Link></Badge></MemoryRouter>,
  );
  expect(html).toContain("[a&amp;]:hover:bg-accent");
  expect(html).toContain("[a&amp;]:hover:text-accent-foreground");
  expect(html).toContain("[a&amp;]:transition-shadow");
});

type RGB = [number, number, number];
const over = (ink: RGB, base: RGB, alpha: number) => ink.map((channel, i) => channel * alpha + base[i] * (1 - alpha)) as RGB;
function luminance(rgb: RGB) {
  const [r, g, b] = rgb.map(byte => {
    const channel = byte / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: RGB, b: RGB) {
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

test("Night and Solar pair accent and destructive foregrounds with the actual solid fills", () => {
  const css = source("../src/index.css");
  const design = source("../../DESIGN.md");
  for (const [i, theme] of [css.split("/* ── Night Void")[1].split("/* ── Solar Void")[0], css.split("/* ── Solar Void")[1]].entries()) {
    const raw = (token: string) => theme.match(new RegExp(`^  --${token}: ([^;]+);`, "m"))![1];
    const color = (token: string): RGB => {
      const value = raw(token);
      if (value.startsWith("var(--")) return color(value.slice(6, -1));
      const [l, c, h] = value.match(/[\d.]+/g)!.map(Number);
      return oklchToSrgb(l, fitChroma(l, c, h), h);
    };
    for (const token of ["accent", "destructive"]) {
      const foreground = `${token}-foreground`;
      expect(contrast(color(foreground), color(token))).toBeGreaterThanOrEqual(4.5);
      expect(design.split("\n").find(line => line.startsWith(`| \`${foreground}\` |`))?.split("|")[i + 2].trim()).toBe(`\`${raw(foreground)}\``);
    }
    // The destructive button uses the same foreground on the hover fill over each quiet surface.
    for (const surface of ["cm-bg", "cm-bg-2", "cm-panel", "cm-panel-2"]) {
      expect(contrast(color("destructive-foreground"), over(color("destructive"), color(surface), 0.95))).toBeGreaterThanOrEqual(4.5);
      // The order badge retains the 10% tint, including on selected and hovered cards.
      for (const row of [color(surface), over(color("cm-cyan"), color(surface), 0.12), over(i ? [0, 0, 0] : [255, 255, 255], color(surface), 0.03)]) {
        expect(contrast(color("cm-text"), over(color("cm-cyan"), row, 0.1))).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
  const destructive = buttonVariants({ variant: "destructive" });
  expect(destructive).toContain("bg-destructive text-destructive-foreground hover:bg-destructive/95");
  expect(destructive).not.toContain("dark:bg-destructive/");
  expect(source("../src/components/SetTimeline.tsx")).toMatch(/bg-cm-cyan\/10 font-mono text-2xs tabular-nums text-cm-text/);
});
