// The phrase panel's rulers («Μετρητής φράσεων»): RULER_BARS bars of one deck round its playhead, the phrase blocks
// (lib/phraseBlocks.ts) as bands in their parts' colours, and a tick on every bar line. Pure: what to paint and where;
// components/PhraseMeterStrip.tsx paints it on a canvas per deck.
import { beatPosition, beatsInRange, timeAtBeat, type BeatGrid } from "./beatGrid";
import { blockIndexAt, type PhraseBlocks } from "./phraseBlocks";
import type { SectionKind } from "./trackStructure";

/** Bars across one ruler. */
export const RULER_BARS = 32;

/** A block's band (`active`: the block the playhead is in; `first`: a part's first block). */
export type RulerBand = { x: number; w: number; kind: SectionKind; active: boolean; first: boolean };
/** A bar line: in its block's part colour (`kind` null outside the blocks), `strong` at a block's start. */
export type RulerTick = { x: number; kind: SectionKind | null; strong: boolean };
export type RulerPaint = { bands: RulerBand[]; ticks: RulerTick[] };

const EMPTY: RulerPaint = { bands: [], ticks: [] };

/**
 * What a ruler `width` px wide shows with the playhead at `share` of its width: x = share · width + (bars from the playhead)
 * · width / RULER_BARS. With blocks that are sure, the blocks' bands and ticks in their colours on the blocks' grid; without
 * (or unsure) but with a trusted `grid`, plain bar ticks; with neither, nothing. Ticks only on bar lines between 0:00 and
 * the duration (on a beat list, inside the list), and only inside the ruler.
 */
export function rulerPaint(pb: PhraseBlocks | null, grid: BeatGrid | null, position: number, duration: number, width: number, share: number): RulerPaint {
  const blocks = pb && !pb.unsure ? pb : null;
  const g = blocks?.grid ?? grid;
  if (!g || !(width > 0) || !Number.isFinite(position) || !(duration > 0)) return EMPTY;
  const here = beatPosition(g, position) / 4;
  const scale = width / RULER_BARS;
  const xAt = (t: number) => share * width + (beatPosition(g, t) / 4 - here) * scale;

  const bands: RulerBand[] = [];
  if (blocks) {
    const active = blockIndexAt(blocks, position);
    for (const b of blocks.blocks) {
      const x0 = Math.max(0, xAt(b.start_s)), x1 = Math.min(width, xAt(b.end_s));
      if (x1 <= x0) continue;
      bands.push({ x: x0, w: x1 - x0, kind: b.kind, active: b.index === active, first: b.first });
    }
  }

  const from = Math.max(0, timeAtBeat(g, 4 * (here - share * RULER_BARS)));
  const to = Math.min(duration, timeAtBeat(g, 4 * (here + (1 - share) * RULER_BARS)));
  const ticks: RulerTick[] = [];
  for (const beat of beatsInRange(g, from, to)) {
    if (!beat.downbeat || beat.time < 0 || beat.time > duration) continue;
    const x = xAt(beat.time);
    if (x < 0 || x > width) continue;
    let kind: SectionKind | null = null, strong = false;
    if (blocks) {
      const i = blockIndexAt(blocks, beat.time);
      const block = blocks.blocks[i];
      if (block) {
        kind = block.kind;
        strong = Math.round(beatPosition(g, beat.time) / 4) === block.startBar;
      }
    }
    ticks.push({ x, kind, strong });
  }
  return { bands, ticks };
}
