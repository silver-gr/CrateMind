import { PRESET_GROUP_LABELS } from "./copy";
import type { Preset } from "./types";

type ColoredPreset = Exclude<Preset, "auto" | "none" | "custom">;
export type CellPreset = Exclude<Preset, "custom">;

/** The families of types the picker offers, each with the token its dot and sketches are drawn in. The older types are not
 *  offered: a saved transition that holds one still plays and is named in the heading. */
export const PRESET_GROUPS = [
  { label: PRESET_GROUP_LABELS.flow, token: "--cm-amber", members: ["bass_swap", "journey", "top_first"] },
  { label: PRESET_GROUP_LABELS.drops, token: "--cm-chartreuse", members: ["borrowed_drop", "cut_on_one", "short_lull"] },
  { label: PRESET_GROUP_LABELS.rescue, token: "--cm-violet", members: ["echo_tail"] },
  { label: PRESET_GROUP_LABELS.simple, token: "--cm-blue", members: ["fade", "afterglow"] },
] as const satisfies readonly { label: string; token: string; members: readonly ColoredPreset[] }[];

/** «Γενικά»: the two neutral choices, in the first column. */
export const PRESET_GENERAL = { label: PRESET_GROUP_LABELS.general, token: "--cm-faint", members: ["auto", "none"] } as const;

/** The columns, «Γενικά» first; DOM and Tab order run down each column. */
export const PRESET_COLUMNS = [PRESET_GENERAL, ...PRESET_GROUPS] as const;
export const PRESET_GRID: readonly (readonly CellPreset[])[] = PRESET_COLUMNS.map(column => column.members);

/** A 24 × 12 sketch of each type: the outgoing track's line (drawn faint) and the incoming one's (in the group's colour),
 *  as SVG polyline points; Auto is dashed. The mock-up's coordinates (`design.dc.html`, `PRE`). */
export const PRESET_SKETCH: Record<CellPreset, { out: string; in: string; dashed?: boolean }> = {
  auto: { out: "0,2 24,10", in: "0,10 24,2", dashed: true },
  none: { out: "0,2 20,2 20,10 24,10", in: "0,10 20,10 20,2 24,2" },
  fade: { out: "0,2 24,10", in: "0,10 24,2" },
  afterglow: { out: "0,2 12,4 24,10", in: "0,10 12,8 24,2" },
  blend: { out: "0,2 6,2 18,10 24,10", in: "0,10 6,10 18,2 24,2" },
  band_by_band: { out: "0,2 6,2 7,5 13,5 14,8 21,8 21,10 24,10", in: "0,10 6,10 7,7 13,7 14,4 21,4 21,2 24,2" },
  long_blend: { out: "0,2 10,2 12,6 22,7 24,10", in: "0,10 10,10 12,6 22,5 24,2" },
  rise: { out: "0,2 24,10", in: "0,10 10,8 24,2" },
  wave: { out: "0,2 8,4 12,7 24,10", in: "0,10 12,5 16,4 24,2" },
  melt: { out: "0,2 16,9 24,10", in: "0,10 8,3 24,2" },
  dissolve: { out: "0,2 18,6 18,10 24,10", in: "0,10 18,10 18,2 24,2" },
  surge: { out: "0,2 6,10 24,10", in: "0,6 18,6 18,2 24,2" },
  lull_drop: { out: "0,2 15,7 19,9 19,10 24,10", in: "0,10 19,10 19,2 24,2" },
  slam: { out: "0,2 12,2 12,10 24,10", in: "0,10 12,10 12,2 24,2" },
  echo_out: { out: "0,2 12,2 12,6 17,8 24,10", in: "0,10 12,10 12,2 24,2" },
  bass_swap: { out: "0,2 14,2 14,6 24,10", in: "0,8 12,6 14,6 14,2 24,2" },
  journey: { out: "0,2 9,2 9,5 19,7 24,10", in: "0,10 9,8 18,6 24,5" },
  borrowed_drop: { out: "0,8 17,3 17,10 24,10", in: "0,10 17,10 17,2 24,2" },
  top_first: { out: "0,2 7,2 9,4 16,4 18,7 20,10 24,10", in: "0,10 7,10 9,8 16,8 18,5 20,2 24,2" },
  cut_on_one: { out: "0,2 14,2 14,10 24,10", in: "0,10 16,10 16,2 24,2" },
  echo_tail: { out: "0,2 12,2 12,6 17,8 24,10", in: "0,10 12,10 12,2 24,2" },
  short_lull: { out: "0,2 6,2 15,7 15,10 24,10", in: "0,10 17,10 17,2 24,2" },
};

export const PICKER_HEADING_HEIGHT = 20;
export const PICKER_HEADING_GAP = 8;
export const COLUMN_HEAD_HEIGHT = 20;
/** A type's button: its name over its verdict for this pair. */
export const GRID_ROW_HEIGHT = 52;
export const GRID_GAP = 6;
/** The heading line, its gap, the column heads and the tallest column: as tall as the options column (`OPTIONS_HEIGHT`). */
export const PRESET_PICKER_HEIGHT = PICKER_HEADING_HEIGHT + PICKER_HEADING_GAP + COLUMN_HEAD_HEIGHT
  + Math.max(...PRESET_GRID.map(column => column.length)) * (GRID_ROW_HEIGHT + GRID_GAP);
