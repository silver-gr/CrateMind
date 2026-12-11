// «Loop στο μέρος»: a loop over one measured part of the track (its sections, services/track_structure.py), from the part's
// start to the next part's start. On a grid Sync trusts both ends sit on its beats (a whole number of them), so Sync holds
// the beats through the wrap. Pure but for `sectionLoopOf`, which reads the cached structure.
import { beatPosition, snapToBar, timeAtBeat, type BeatGrid } from "./beatGrid";
import { onGrid } from "./mixPoint";
import { PART_NEAR_S } from "./jumpPads";
import { quantizeGrid } from "./quantize";
import { formatBars, sectionNames, type StructureSection } from "./trackStructure";
import { peekTrackStructure } from "./trackStructureStore";

export type SectionLoop = { loop: { start: number; end: number }; name: string; beats: number; label: string };

/** The last section ends this far (seconds) before the track's end, as a jump does. */
const END_MARGIN_S = 0.05;

/**
 * The loop over the part at `position`. `exact` false: the playhead, where a part that starts within PART_NEAR_S after it
 * counts as the one it is in (as the part jump pads); true: an explicit place, taken as it is. `grid`: a grid Sync trusts,
 * or null (then the raw section times and the section's own beats). null when there is no such part or it is too short.
 */
export function sectionLoop(sections: readonly StructureSection[] | null | undefined, grid: BeatGrid | null, position: number, duration: number, exact = false): SectionLoop | null {
  if (!sections?.length || !Number.isFinite(position) || !(duration > 0)) return null;
  const reach = position + (exact ? 0 : PART_NEAR_S);
  let i = 0;
  sections.forEach((s, j) => { if (s.start_s <= reach) i = j; });
  const last = i === sections.length - 1;
  const rawStart = sections[i].start_s;
  const rawEnd = last ? duration - END_MARGIN_S : sections[i + 1].start_s;
  let start: number, end: number, beats: number;
  if (grid) {
    let sb = Math.round(beatPosition(grid, onGrid(grid, rawStart)));
    // A bar line just before 0:00 gives the next one: a start clamped to 0 would leave the loop off whole beats.
    for (let n = 0; n < 8 && timeAtBeat(grid, sb) < -1e-6; n++) sb += 4;
    const eb = Math.round(beatPosition(grid, last ? snapToBar(grid, rawEnd, "down") : onGrid(grid, rawEnd)));
    beats = eb - sb;
    if (beats < 4) return null;
    start = Math.max(0, timeAtBeat(grid, sb));
    end = timeAtBeat(grid, eb);
  } else {
    start = Math.max(0, rawStart);
    end = rawEnd;
    beats = sections[i].beats;
    if (end - start < 1) return null;
  }
  if (!(end > start) || end > duration) return null;
  const name = sectionNames(sections)[i];
  return { loop: { start, end }, name, beats, label: `${name} · ${formatBars(beats)}` };
}

/** The same for a deck: its track's cached structure and the grid Quantize and Sync go by. */
export function sectionLoopOf(trackId: number, grid: BeatGrid | null, bpm: number | null, position: number, duration: number, exact = false): SectionLoop | null {
  return sectionLoop(peekTrackStructure(trackId)?.sections, quantizeGrid(grid, bpm), position, duration, exact);
}
