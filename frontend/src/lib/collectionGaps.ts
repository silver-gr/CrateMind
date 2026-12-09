import { BANDS } from "./tasteProfile";
import type { CollectionGaps, GapCell, GapMap } from "./types";

/** The «Κενά συλλογής» view's pure parts. The counting, the tempo bands, the gap rule and every search term come from
 *  the backend (services/collection_gaps.py); this file only lays them out and words them. */

type KeyMap = CollectionGaps["key_map"];
type TempoCol = KeyMap["cols"][number];

/** A cell's place in its map. */
export const cellId = (row: string, col: number | string) => `${row}|${col}`;

export function cellsById(map: Pick<GapMap<unknown, unknown>, "cells">): Map<string, GapCell> {
  return new Map(map.cells.map(cell => [cellId(cell.row, cell.col), cell]));
}

/** The tempo columns worth a column: from the first that holds a cell (tracks or a gap) to the last, so a library
 *  of hi-tech is not drawn with ten empty columns of slower tempos before it. None for a map without cells. */
export function shownTempoCols(map: Pick<KeyMap, "cols" | "cells">): TempoCol[] {
  const used = new Set(map.cells.map(cell => cell.col));
  const first = map.cols.findIndex(col => used.has(col.id));
  if (first < 0) return [];
  const last = map.cols.length - 1 - [...map.cols].reverse().findIndex(col => used.has(col.id));
  return map.cols.slice(first, last + 1);
}

/** «130–134», «<130», «220+». */
export function tempoLabel(col: Pick<TempoCol, "lo" | "hi">): string {
  if (col.lo === null) return `<${(col.hi ?? 0) + 1}`;
  if (col.hi === null) return `${col.lo}+`;
  return `${col.lo}–${col.hi}`;
}

/** The minor keys first (1A to 12A), then the major ones, as the wheel's inner and outer rings. */
export function keyRowsInOrder<T extends { id: string }>(rows: readonly T[]): T[] {
  const side = (row: T) => row.id.endsWith("A") ? 0 : 1;
  const number = (row: T) => Number.parseInt(row.id, 10);
  return [...rows].sort((a, b) => side(a) - side(b) || number(a) - number(b));
}

export const NO_ENERGY_LABEL = "χωρίς ενέργεια";

/** An energy column's name: the band's own word, or «χωρίς ενέργεια». */
export function energyColLabel(id: number | string): string {
  return typeof id === "number" ? BANDS.energy[id - 1]?.name ?? String(id) : NO_ENERGY_LABEL;
}

/** The search that shows a cell's tracks: the playable term, then the row's and the column's. */
export function cellQuery(report: Pick<CollectionGaps, "query">, rowTerm: string, colTerm: string): string {
  return `${report.query} ${rowTerm} ${colTerm}`;
}

/** 0 to 1, on a square-root scale: a map's counts run from 1 to a few dozen, and the ones and twos must still show. */
export function heat(count: number, max: number): number {
  return count > 0 && max > 0 ? Math.min(1, Math.sqrt(count / max)) : 0;
}

/** The gaps, the fullest neighbour first (then by row and column), at most `limit`. */
export function rankedGaps(map: Pick<GapMap<unknown, unknown>, "cells">, limit = 8): GapCell[] {
  return map.cells.filter(cell => cell.gap)
    .sort((a, b) => b.gap!.count - a.gap!.count || a.count - b.count || a.row.localeCompare(b.row) || String(a.col).localeCompare(String(b.col)))
    .slice(0, limit);
}

/** «1 κομμάτι», «9 κομμάτια» (a count says «κομμάτια»). */
export const tracksText = (n: number) => `${n.toLocaleString("el-GR")} ${n === 1 ? "κομμάτι" : "κομμάτια"}`;

/** What a cell says in its tooltip and to a screen reader. */
export function cellText(where: string, cell: GapCell | undefined, near?: string): string {
  const count = cell?.count ?? 0;
  const parts = [`${where}: ${count === 0 ? "κανένα κομμάτι" : tracksText(count)}`];
  if (cell?.core) parts.push(`εδώ παίζεις πολύ (${cell.plays} παιξίματα)`);
  if (cell?.gap) parts.push(`λίγα κομμάτια εδώ, δίπλα σε ${near ?? cell.gap.row} με ${tracksText(cell.gap.count)}`);
  return parts.join(" · ");
}

const DAY_MS = 86_400_000;

/** «ποτέ», «σήμερα», «πριν 12 μέρες», «πριν 4 μήνες», «πριν 2 χρόνια» (never «1 μήνες»: from 60 days the months start
 *  at 2, from 730 the years). The backend sends UTC without an offset. */
export function sinceText(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "ποτέ";
  const at = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(iso) ? iso : `${iso}Z`);
  if (Number.isNaN(at)) return "ποτέ";
  const days = Math.max(0, Math.floor((now - at) / DAY_MS));
  if (days === 0) return "σήμερα";
  if (days < 60) return days === 1 ? "πριν 1 μέρα" : `πριν ${days} μέρες`;
  if (days < 730) return `πριν ${Math.max(2, Math.floor(days / 30.44))} μήνες`;
  return `πριν ${Math.max(2, Math.floor(days / 365.25))} χρόνια`;
}
