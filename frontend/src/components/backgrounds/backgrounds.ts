/** The two backgrounds that are plain CSS: no canvas, no WebGL context and no frame loop (SoftAuroraBackground.tsx). */
export const QUIET_BACKGROUNDS = ["quiet", "quiet-drift"] as const;

/** The backgrounds that fill the window with strong colour: the Mac app's see-through keeps less of them around the page
 *  (index.css, `data-vivid` on the layer), since Heatwave at the balanced strength hid the desktop (the owner,
 *  2026-12-03). Every other background, the two Quiet Voids included, is balanced. A first split by eye: move one
 *  between the groups when it reads wrong. */
export const VIVID_BACKGROUNDS = [
  "heatwave", "grainient", "grainient-aurora", "grainient-neon", "iridescence", "iridescence-violet", "balatro", "aurora", "prism",
] as const;

/** The backgrounds whose layer already lets the desktop through (thin lines on a see-through ground): the see-through
 *  keeps more of them over the title bar than of the others (index.css `data-airy`), since they are the best integrated
 *  as they are (the owner, 2026-12-03). */
export const AIRY_BACKGROUNDS = ["line-spiral", "prismatic-burst-prism"] as const;

export const BACKGROUND_OPTIONS = [
  { value: "quiet", label: "Quiet Void" },
  { value: "quiet-drift", label: "Quiet Void · Drift" },
  { value: "soft-aurora", label: "Soft Aurora" },
  { value: "scanner", label: "Scanner" },
  { value: "grainient", label: "Grainient · Lagoon" },
  { value: "grainient-aurora", label: "Grainient · Aurora" },
  { value: "grainient-neon", label: "Grainient · Neon Aurora" },
  { value: "threads", label: "Threads" },
  { value: "particles", label: "Particles" },
  { value: "aurora", label: "Aurora" },
  { value: "prismatic-burst", label: "Prismatic Burst" },
  { value: "prismatic-burst-vortex", label: "Prismatic Burst · Vortex" },
  { value: "prismatic-burst-prism", label: "Prismatic Burst · Prism" },
  { value: "faulty-terminal", label: "Faulty Terminal" },
  { value: "iridescence", label: "Iridescence · Pearl" },
  { value: "iridescence-violet", label: "Iridescence · Violet" },
  { value: "gradient-ascii", label: "Gradient ASCII" },
  { value: "prism", label: "Prism" },
  { value: "particles-warp", label: "Particles · Warp" },
  { value: "balatro", label: "Balatro" },
  { value: "waves", label: "Waves" },
  { value: "heatwave", label: "Heatwave" },
  { value: "line-spiral", label: "Line Spiral" },
] as const;

export type BackgroundId = (typeof BACKGROUND_OPTIONS)[number]["value"];

export function isBackgroundId(value: unknown): value is BackgroundId {
  return BACKGROUND_OPTIONS.some((option) => option.value === value);
}
