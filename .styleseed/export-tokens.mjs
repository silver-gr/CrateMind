#!/usr/bin/env node
// Export the Night Void tokens from frontend/src/index.css as a DTCG file for StyleSeed.
// index.css stays the canon; this file is a read-only copy StyleSeed can measure.
// Run from the repo root: node .styleseed/export-tokens.mjs [--check]
import { readFileSync, writeFileSync } from "node:fs";

const CSS = "frontend/src/index.css";
const OUT = ".styleseed/tokens/night-void.json";

const css = readFileSync(CSS, "utf8");
// First block that declares Night Void (`:root, [data-theme="dark"], .dark { … }`).
const start = css.indexOf('[data-theme="dark"],');
const block = css.slice(start, css.indexOf("\n}", start));
const decl = (name) => {
  const m = block.match(new RegExp(`--${name}:\\s*(oklch\\([^)]*\\))`));
  if (!m) throw new Error(`--${name} not found in the Night Void block of ${CSS}`);
  return m[1];
};

function oklchToRgb(str) {
  const [l, c, h, a = 1] = str.replace(/oklch\(|\)/g, "").split(/[\s/]+/).filter(Boolean).map(Number);
  const hr = (h || 0) * Math.PI / 180, A = c * Math.cos(hr), B = c * Math.sin(hr);
  const l_ = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m_ = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s_ = (l - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  const rgb = lin.map((v) => {
    const x = Math.min(1, Math.max(0, v));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  });
  return { rgb, a };
}
const hex = (rgb) => "#" + rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
const solid = (name) => {
  const { rgb, a } = oklchToRgb(decl(name));
  if (a !== 1) throw new Error(`--${name} is translucent; use over()`);
  return hex(rgb);
};
// A translucent token as it renders over a solid one (sRGB alpha blend, as the browser draws it).
const over = (name, groundName) => {
  const top = oklchToRgb(decl(name)), ground = oklchToRgb(decl(groundName));
  return hex(top.rgb.map((v, i) => v * top.a + ground.rgb[i] * (1 - top.a)));
};

const color = (value, from) => ({
  $type: "color",
  $value: { colorSpace: "srgb", components: [1, 3, 5].map((i) => +(parseInt(value.slice(i, i + 2), 16) / 255).toFixed(4)), hex: value },
  $description: from,
});
const ref = (name) => ({ $type: "color", $value: `{primitive.cm.${name}}` });
const primitives = {
  bg: color(solid("cm-bg"), "--cm-bg"),
  "bg-2": color(solid("cm-bg-2"), "--cm-bg-2"),
  panel: color(solid("cm-panel"), "--cm-panel"),
  "panel-2": color(solid("cm-panel-2"), "--cm-panel-2"),
  text: color(solid("cm-text"), "--cm-text"),
  muted: color(solid("cm-muted"), "--cm-muted"),
  faint: color(solid("cm-faint"), "--cm-faint"),
  cyan: color(solid("cm-cyan"), "--cm-cyan"),
  violet: color(solid("cm-violet"), "--cm-violet"),
  chartreuse: color(solid("cm-chartreuse"), "--cm-chartreuse"),
  amber: color(solid("cm-amber"), "--cm-amber"),
  rose: color(solid("cm-rose"), "--cm-rose"),
  "accent-foreground": color(solid("accent-foreground"), "--accent-foreground (ink on accent fills)"),
  "border-on-panel": color(over("cm-border", "cm-panel"), "--cm-border (white 9%) as drawn over --cm-panel; derived, not a token"),
  "focus-on-panel": color(over("cm-focus", "cm-panel"), "--cm-focus (cyan 65%) as drawn over --cm-panel; derived, not a token"),
};
const tokens = {
  $description: `Generated from ${CSS} (Night Void, Quiet Void palette) by .styleseed/export-tokens.mjs. Do not edit by hand.`,
  primitive: { cm: primitives },
  semantic: {
    bg: {
      base: ref("bg"),
      subtle: ref("panel"),
      muted: ref("bg-2"),
      brand: { base: ref("cyan") },
      accent: { base: ref("violet") },
      success: { emphasis: ref("chartreuse") },
      warning: { emphasis: ref("amber") },
      danger: { emphasis: ref("rose") },
    },
    fg: { base: ref("text"), muted: ref("muted"), inverse: ref("accent-foreground") },
    bd: { base: ref("border-on-panel"), brand: { base: ref("focus-on-panel") } },
  },
};

const text = JSON.stringify(tokens, null, 2) + "\n";
if (process.argv.includes("--check")) {
  let current = "";
  try { current = readFileSync(OUT, "utf8"); } catch {}
  if (current !== text) { console.error(`${OUT} is out of date; run node .styleseed/export-tokens.mjs`); process.exit(1); }
  console.log(`${OUT} matches ${CSS}`);
} else {
  writeFileSync(OUT, text);
  console.log(`wrote ${OUT}`);
}
