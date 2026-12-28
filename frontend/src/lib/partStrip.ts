import type { BeatGrid } from "./beatGrid";
import { BLOCK_CHAR_PX, BLOCK_PAD_PX, PART_SHORT, phraseBlocks } from "./phraseBlocks";
import { sectionSpans } from "./sectionSpans";
import { CHANGE_LABELS, CHANGE_SHORT, DROP_LABEL, STRUCTURE_SURE, formatClock,
  type SectionKind, type StructureChangeKind, type TrackStructure } from "./trackStructure";

export type PartChip = {
  start_s: number;
  end_s: number;
  kind: SectionKind;
  name: string;
  bars: number;
  part: string;
  short: string;
  unsure: boolean;
};

type Structure = Pick<TrackStructure, "quality" | "sections" | "anchors" | "phrases">;
const measuredShort = new Map(Object.entries(CHANGE_LABELS).map(([change, name]) =>
  [name, CHANGE_SHORT[change as StructureChangeKind]]));

/** Phrase blocks across the whole track, or measured sections when there's no grid the blocks can use. */
export function partChips(structure: Structure | null | undefined, grid: BeatGrid | null | undefined, duration: number): PartChip[] {
  if (!structure?.sections.length) return [];
  const pb = phraseBlocks(structure, grid, duration);
  if (!pb?.blocks.length) {
    const unsure = structure.quality < STRUCTURE_SURE;
    return sectionSpans(structure.sections, duration).map(({ start_s, end_s, kind, name }) => ({
      start_s, end_s, kind, name, bars: 0, part: name,
      short: measuredShort.get(name) ?? (name === DROP_LABEL ? DROP_LABEL : PART_SHORT[kind]), unsure,
    }));
  }
  const last = pb.blocks.length - 1;
  const end = Number.isFinite(duration) && duration > 0 ? duration : pb.blocks[last].end_s;
  return pb.blocks.map((block, i) => {
    const part = pb.parts[block.part];
    // As in blockLabels, distinguish adjacent parts with the same name in the printed caption.
    const change = part.name === pb.parts[block.part - 1]?.name ? part.change : undefined;
    return {
      start_s: i === 0 ? 0 : block.start_s,
      end_s: i === last ? end : block.end_s,
      kind: block.kind,
      name: block.first ? (change ? part.detail ?? block.name : block.name) : "",
      bars: block.bars,
      part: block.name,
      short: change ? CHANGE_SHORT[change] : block.short,
      unsure: pb.unsure,
    };
  });
}

/** Fit a caption on its first chip or across the shortest run of chips in that part. */
export function chipLabels(chips: readonly PartChip[], width: number, duration: number, charPx = BLOCK_CHAR_PX, padPx = BLOCK_PAD_PX): { text: string; span: number }[] {
  const labelPixels = (text: string) => text.length * charPx + padPx;
  const labels = chips.map(() => ({ text: "", span: 1 }));
  if (!(width > 0 && duration > 0)) return labels;
  const px = chips.map(chip => ((chip.end_s - chip.start_s) / duration) * width);

  chips.forEach(({ name, short, bars }, i) => {
    if (labels[i].span === 0) return;
    const count = bars > 0 ? String(bars) : "";
    if (name) {
      const candidates = count ? [`${name} ${count}`, name, `${short} ${count}`, short] : [name, short];
      const alone = candidates.find(text => text && labelPixels(text) <= px[i]);
      if (alone) {
        labels[i].text = alone;
        return;
      }

      let end = i + 1;
      let whole = px[i];
      while (end < chips.length && !chips[end].name) whole += px[end++];
      const wide = [name, short].find(text => text && labelPixels(text) <= whole);
      if (wide) {
        const need = labelPixels(wide);
        let next = i + 1;
        let sum = px[i];
        while (next < end && sum < need - 1e-6) sum += px[next++];
        labels[i] = { text: wide, span: next - i };
        for (let j = i + 1; j < next; j++) labels[j].span = 0;
        return;
      }
    }
    if (count && labelPixels(count) <= px[i]) labels[i].text = count;
  });
  return labels;
}

export function chipTitle(chip: PartChip): string {
  const { part, short, bars, start_s, unsure } = chip;
  const count = bars > 0 ? ` · ${bars} ${bars === 1 ? "bar" : "bars"}` : "";
  return `${part || short}${count} · ${formatClock(Math.floor(start_s))}${unsure ? " · η δομή δεν είναι σίγουρη" : ""}`;
}

/** All chip boundaries in time order, without shared boundaries repeated. */
export function chipEdges(chips: readonly PartChip[]): number[] {
  return [...new Set(chips.flatMap(({ start_s, end_s }) => [start_s, end_s]))].sort((a, b) => a - b);
}

/** Chip intervals include the start and exclude the end. */
export function chipIndexAt(chips: readonly PartChip[], t: number): number {
  return chips.findIndex(chip => t >= chip.start_s && t < chip.end_s);
}

/** Find the nearest edge, favouring the earlier one at a tie. */
export function snapEdge(edges: readonly number[], t: number): number {
  return edges.length ? edges.reduce((best, edge) => {
    const gap = Math.abs(edge - t), bestGap = Math.abs(best - t);
    return gap < bestGap || (gap === bestGap && edge < best) ? edge : best;
  }) : t;
}

/** Step to the next edge in the given direction, or stay when there is none. Edges are sorted. */
export function stepEdge(edges: readonly number[], at: number, dir: 1 | -1): number {
  if (dir === 1) return edges.find(edge => edge > at) ?? at;
  for (let i = edges.length - 1; i >= 0; i--) if (edges[i] < at) return edges[i];
  return at;
}
