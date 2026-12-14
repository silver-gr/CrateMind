import { PRESET_GROUP_LABELS } from "./copy";
import type { Preset } from "./types";

type ColoredPreset = Exclude<Preset, "auto" | "none" | "custom">;

export const PRESET_GROUPS = [
  { label: PRESET_GROUP_LABELS.smooth, hue: 262, members: ["fade", "afterglow"] },
  { label: PRESET_GROUP_LABELS.eq, hue: 74, members: ["blend", "band_by_band", "long_blend"] },
  { label: PRESET_GROUP_LABELS.bothFilters, hue: 340, members: ["rise", "wave", "melt"] },
  { label: PRESET_GROUP_LABELS.oneFilter, hue: 300, members: ["dissolve", "surge", "lull_drop"] },
  { label: PRESET_GROUP_LABELS.cuts, hue: 112, members: ["slam", "echo_out"] },
] as const satisfies readonly { label: string; hue: number; members: readonly ColoredPreset[] }[];

/** DOM and Tab order run down each column. The two neutral choices bookend the grid. */
export const PRESET_GRID = [
  ["auto", ...PRESET_GROUPS[0].members],
  PRESET_GROUPS[1].members,
  PRESET_GROUPS[2].members,
  PRESET_GROUPS[3].members,
  [...PRESET_GROUPS[4].members, "none"],
] as const;

export const GRID_ROW_HEIGHT = 58;
export const GRID_GAP = 6;
export const LEGEND_HEIGHT = 20;
export const PRESET_PICKER_HEIGHT = PRESET_GRID[0].length * (GRID_ROW_HEIGHT + GRID_GAP) + LEGEND_HEIGHT;

const memberColors = new Map<Preset, { hue: number; ink: string }>(
  PRESET_GROUPS.flatMap(({ hue, members }) => members.map((preset, index) => [preset, {
    hue: hue + (index - (members.length - 1) / 2) * 8,
    ink: index === 1 ? "--cm-preset-ink-alt" : "--cm-substyle-ink",
  }] as const)),
);

export const presetHue = (preset: Preset) => memberColors.get(preset)?.hue;
export const presetInk = (preset: Preset) => memberColors.get(preset)?.ink;
