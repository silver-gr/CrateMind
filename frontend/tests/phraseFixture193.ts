// A 193 BPM psytrance track of 7:13, hand-written after a measured track (no track is named): a straight grid with its
// anchor at 0, the sections as the backend split them, the anchors on their bar lines, and the phrase lines as
// `structure_from_beats` (backend/app/services/track_structure.py) makes them. Shared by tests/phraseBlocks.test.ts and
// the part cues' tests.
import type { BeatGrid } from "../src/lib/beatGrid";
import type { TrackStructure } from "../src/lib/trackStructure";

export const BPM_193 = 193;
export const BEAT_193 = 60 / BPM_193;
export const DURATION_193 = 432.8;
/** Beats in the track: the sections' beats add up to it. */
const N = Math.round(DURATION_193 / BEAT_193);   // 1392

export const GRID_193: BeatGrid = { kind: "straight", anchor: 0, period: BEAT_193, estimated: false, overridden: false, source: "cratemind" };

/** Section starts in beats, no bass first, then bass and no bass in turn. */
export const SECTION_BEATS_193 = [0, 63, 177, 192, 534, 639, 893, 928, 1009, 1024, 1344];
/** The bass starts moved to their bar lines. */
const ANCHOR_BEATS = [64, 192, 640, 928, 1024];
const PHRASE_BEATS = 32, LATE_LINE = 8;

/** The phrase lines as the backend counts them: back from the first anchor to 0, then every 8 bars from each anchor. */
function phraseBeats(): number[] {
  const lines: number[] = [];
  for (let k = ANCHOR_BEATS[0]; k >= 0; k -= PHRASE_BEATS) lines.unshift(k);
  ANCHOR_BEATS.forEach((a, i) => {
    const next = i + 1 < ANCHOR_BEATS.length ? ANCHOR_BEATS[i + 1] : N + LATE_LINE;
    for (let k = a + PHRASE_BEATS; k < next; k += PHRASE_BEATS) if (next - k >= LATE_LINE && k < N) lines.push(k);
    if (next < N) lines.push(next);
  });
  return lines;
}

const at = (beat: number) => Math.round(beat * BEAT_193 * 1000) / 1000;

export const STRUCTURE_193: TrackStructure = {
  track_id: 193, version: 4, quality: 0.885,
  sections: SECTION_BEATS_193.map((beat, i) => ({
    start_s: beat * BEAT_193,
    beats: (i + 1 < SECTION_BEATS_193.length ? SECTION_BEATS_193[i + 1] : N) - beat,
    bass: i % 2 === 1,
    level: i % 2 === 1 ? 0.85 : 0.3,
  })),
  anchors: ANCHOR_BEATS.map(at),
  phrases: phraseBeats().map(at),
};

/** What the blocks read, part by part: the part's short name on its first block, then each block's bars. */
// The returns after the two 4-bar stops are «Groove»: a drop needs 8 bars without bass or a build-up before it.
export const BLOCKS_193 = "Εισ. 16 | Κύριο 16 12 | Break 4 | Groove 16 16 16 16 16 6 | Break 10 16 | Drop 16 16 16 16 | Break 8 | Drop 16 4 | Break 4 | Groove 16 16 16 16 16 | Κλείσ. 12";
