import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Glob } from "bun";
import { cn } from "../src/lib/cn";

const root = new URL("../src/", import.meta.url).pathname;
const css = readFileSync(root + "index.css", "utf8");

// Deck hardware keeps its own small legends (pads, knobs, meters, the pixel-fitted top bar): boxes a few px tall, some
// sized by container queries. These files may write a size by hand; nothing else may.
const HARDWARE = new Set([
  "components/CuePads.tsx", "components/BankPads.tsx", "components/PlayerCues.tsx", "components/DeckDock.tsx",
  "components/PitchStrip.tsx", "components/DeckScrollWaveform.tsx", "components/DeckFacts.tsx",
  "components/MasterMeter.tsx", "components/RecordingControls.tsx", "components/layout/TopBar.tsx",
  "components/layout/AppearanceControls.tsx",
]);

test("the type scale: three added steps under Tailwind's own, and three families with one job each", () => {
  expect(css).toContain("--text-legend: 0.625rem;");
  expect(css).toContain("--text-2xs: 0.6875rem;");
  expect(css).toContain("--text-ui: 0.8125rem;");
  expect(css).toContain('--font-sans: "IBM Plex Sans Variable",');
  expect(css).toContain('--font-display: "Literata Variable",');
  expect(css).toContain('--font-mono: "JetBrains Mono Variable",');
  const main = readFileSync(root + "main.tsx", "utf8");
  for (const font of ["@fontsource-variable/ibm-plex-sans", "@fontsource-variable/literata/opsz.css", "@fontsource-variable/jetbrains-mono", "@fontsource-variable/geist"]) {
    expect(main).toContain(`import "${font}";`);
  }
});

test("a size is a scale class, never a hand-set length (px, rem, clamp), outside the deck hardware", () => {
  const hits = [...new Glob("**/*.{ts,tsx}").scanSync(root)]
    .filter(file => !HARDWARE.has(file) && /text-\[(?:clamp\(|[0-9.]+(?:px|rem)\])/.test(readFileSync(root + file, "utf8")));
  expect(hits).toEqual([]);
});

// 10 px is under the interface's 11 px floor: only instrument legends take it (deck hardware, the transition editor's
// lanes, the rings of a Gauge, the axes of the Energy map). A new file here is a decision, not a convenience.
test("text-legend stays on instrument legends", () => {
  const hits = [...new Glob("**/*.{ts,tsx}").scanSync(root)].filter(file => /\btext-legend\b/.test(readFileSync(root + file, "utf8")));
  expect(hits.sort()).toEqual([
    "components/CuePads.tsx", "components/DeckDock.tsx", "components/DeckFacts.tsx", "components/DeckRatingStrip.tsx",
    "components/DeckScrollWaveform.tsx", "components/FxRackPicker.tsx", "components/MasterMeter.tsx", "components/MiniPlayer.tsx", "components/OverviewHover.tsx",
    "components/PhraseBlockRow.tsx", "components/PlayerCues.tsx", "components/transitions/TransitionEditorDialog.tsx", "components/ui/Gauge.tsx", "pages/EnergyMaps.tsx",
  ]);
});

test("the display face is only on titles: the title-display utility, never a hand-set font family", () => {
  expect(css).toMatch(/@utility title-display \{\s*font-family: var\(--font-display\);/);
  const hits = [...new Glob("**/*.{ts,tsx}").scanSync(root)].filter(file => /font-display|Literata/.test(readFileSync(root + file, "utf8")));
  // lib/setVideo.ts: the title on the YouTube video's still picture, drawn on a canvas (no utility reaches it).
  expect(hits.sort()).toEqual(["components/AboutDialog.tsx", "lib/setVideo.ts", "main.tsx"]);
});

test("class merging knows the added steps are sizes, so a colour beside one is kept", () => {
  expect(cn("text-cm-muted", "text-ui")).toBe("text-cm-muted text-ui");
  expect(cn("text-xs", "text-ui")).toBe("text-ui");
  expect(cn("text-2xs text-cm-faint", "text-legend")).toBe("text-cm-faint text-legend");
});

test("icons come from one module, and the old pack is gone", () => {
  const hits = [...new Glob("**/*.{ts,tsx}").scanSync(root)]
    .filter(file => file !== "lib/icons.ts" && file !== "lib/panelIcons.tsx" && /from "(lucide-react|@tabler\/icons-react)"/.test(readFileSync(root + file, "utf8")));
  expect(hits).toEqual([]);
  expect(readFileSync(new URL("../package.json", import.meta.url), "utf8")).not.toContain("lucide-react");
  // Only the pack's default stroke is replaced, so an icon given its own strokeWidth keeps it.
  expect(css).toContain(':where(.tabler-icon:not([class*="-filled"])[stroke-width="2"]) { stroke-width: 1.5; }');
});
