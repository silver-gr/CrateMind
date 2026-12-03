/** The two backgrounds that are plain CSS: no canvas, no WebGL context and no frame loop (SoftAuroraBackground.tsx). */
export const QUIET_BACKGROUNDS = ["quiet", "quiet-drift"] as const;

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
