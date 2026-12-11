import type { CSSProperties } from "react";

/** The Library table's text size (`Prefs.libraryFontSize`) and row height (`Prefs.libraryRowSize`); "normal" is the table as it always was. */
export type TableFontSize = "small" | "normal" | "large" | "xlarge";
export type TableRowSize = "compact" | "normal" | "roomy";

export const TABLE_FONT_SCALE: Record<TableFontSize, number> = { small: 0.92, normal: 1, large: 1.12, xlarge: 1.25 };
export const TABLE_ROW_PX: Record<TableRowSize, number> = { compact: 44, normal: 52, roomy: 64 };

export const FONT_SIZE_LABEL = "Μέγεθος γραμμάτων";
export const ROW_SIZE_LABEL = "Ύψος γραμμών";
export const FONT_SIZE_OPTIONS: { value: TableFontSize; label: string }[] = [
  { value: "small", label: "Μικρά" }, { value: "normal", label: "Κανονικά" }, { value: "large", label: "Μεγάλα" }, { value: "xlarge", label: "Πολύ μεγάλα" },
];
export const ROW_SIZE_OPTIONS: { value: TableRowSize; label: string }[] = [
  { value: "compact", label: "Πυκνές" }, { value: "normal", label: "Κανονικές" }, { value: "roomy", label: "Άνετες" },
];
export const TABLE_SIZE_HELP = "Στον πίνακα των Αρχείων. Με μεγαλύτερα γράμματα οι γραμμές ψηλώνουν όσο χρειάζεται για τον τίτλο και τον καλλιτέχνη.";

/** A stored value this build does not know reads as "normal". */
export const fontSizeOf = (value: unknown): TableFontSize => (typeof value === "string" && value in TABLE_FONT_SCALE ? value as TableFontSize : "normal");
export const rowSizeOf = (value: unknown): TableRowSize => (typeof value === "string" && value in TABLE_ROW_PX ? value as TableRowSize : "normal");

/** The track cell's two lines (a 20 px title over a 16 px artist at the normal size) and 8 px of air. */
const TWO_LINES_PX = 36;

/** A row's height: the chosen one, raised where the text would not fit. Normal and normal give the 52 px of before. */
export function tableRowHeight(row: TableRowSize, font: TableFontSize): number {
  return Math.max(TABLE_ROW_PX[row], Math.ceil(TWO_LINES_PX * TABLE_FONT_SCALE[font] + 8));
}

/** The cover beside the title: 32 px in a 52 px row, growing and shrinking with the row, never under 24 or over 44 px. */
export const tableCoverPx = (rowHeight: number): number => Math.max(24, Math.min(44, rowHeight - 20));

/** The type scale's sizes (index.css and Tailwind's own) as the table's element scales them; Tailwind's xs, sm and base
 *  line heights are ratios, so only the two in rem scale here. */
const TEXT_REM: Record<string, number> = {
  "--text-2xs": 0.6875, "--text-2xs--line-height": 1, "--text-xs": 0.75,
  "--text-ui": 0.8125, "--text-ui--line-height": 1.25, "--text-sm": 0.875, "--text-base": 1,
};

/** The scaled sizes as custom properties for the table's root, which every text utility inside reads; none at the normal size. */
export function tableTextVars(font: TableFontSize): CSSProperties | undefined {
  const scale = TABLE_FONT_SCALE[font];
  if (scale === 1) return undefined;
  return Object.fromEntries(Object.entries(TEXT_REM).map(([name, rem]) => [name, `${+(rem * scale).toFixed(4)}rem`])) as CSSProperties;
}
