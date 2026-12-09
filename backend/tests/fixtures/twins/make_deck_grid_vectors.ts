// Writes deck_grid_vectors.json: the grid the decks build from a stored beat grid (`buildBeatGrid` in
// frontend/src/lib/beatGrid.ts) and the cue on each pad (`loadCuePadSlots` in frontend/src/lib/cuePads.ts), for the
// Rekordbox export's twins (`deck_grid` and `pad_slots` in backend/app/services/exporter_rekordbox.py).
// The expected values are the frontend's own answers at the time of writing (the decks are the reference the export
// copies); frontend/tests/deckGridTwin.test.ts checks they still are, backend/tests/test_export_rekordbox_twin.py
// that the backend agrees. Run from frontend/: bun ../backend/tests/fixtures/twins/make_deck_grid_vectors.ts
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildBeatGrid } from "../../../../frontend/src/lib/beatGrid";
import { loadCuePadSlots } from "../../../../frontend/src/lib/cuePads";
import type { BeatGridDto, TrackCue } from "../../../../frontend/src/lib/types";

type GridCase = { name: string; dto: BeatGridDto; bpm: number | null; downbeat: number | null };
const own = (dto: Partial<BeatGridDto>): BeatGridDto => ({ bpm: 145, straight: true, anchor_s: 0.5, first_downbeat_index: 0, beats: null, source: "cratemind", ...dto });
const steady = (start: number, bpm: number, n: number) => Array.from({ length: n }, (_, k) => start + k * 60 / bpm);
const twoTempos = [...steady(10, 145, 32), ...steady(10 + 32 * 60 / 145, 150, 32)];
const skipped = steady(2, 140, 24).filter((_, i) => i !== 7 && i !== 8 && i !== 15);

const GRIDS: GridCase[] = [
  { name: "steady, same tempo", dto: own({}), bpm: 145, downbeat: null },
  { name: "steady, half the shown tempo (folded)", dto: own({ bpm: 72.5 }), bpm: 145, downbeat: null },
  { name: "steady, double the shown tempo (folded)", dto: own({ bpm: 290 }), bpm: 145, downbeat: null },
  { name: "steady, another tempo beyond 3%", dto: own({}), bpm: 150, downbeat: null },
  { name: "steady, no shown tempo", dto: own({}), bpm: null, downbeat: null },
  { name: "steady, user downbeat one beat later", dto: own({}), bpm: 145, downbeat: 0.5 + 60 / 145 },
  { name: "steady, user downbeat between beats", dto: own({}), bpm: 145, downbeat: 0.5 + 1.3 * 60 / 145 },
  { name: "steady, user downbeat far before the anchor", dto: own({ anchor_s: 30 }), bpm: 145, downbeat: 1.1 },
  { name: "steady, anchor just before 0:00", dto: own({ anchor_s: -0.004 }), bpm: 145, downbeat: 0.41 },
  { name: "steady, downbeat on a half beat (rounds up)", dto: own({ bpm: 120, anchor_s: 0 }), bpm: 120, downbeat: 0.25 },
  { name: "steady, djay", dto: own({ source: "djay", anchor_s: 0.12 }), bpm: 145, downbeat: null },
  { name: "list, own, two tempos", dto: own({ straight: false, anchor_s: 10, first_downbeat_index: 2, beats: twoTempos }), bpm: 147, downbeat: null },
  { name: "list, own, downbeat moves the bar", dto: own({ straight: false, anchor_s: 10, first_downbeat_index: 2, beats: twoTempos }), bpm: 147, downbeat: twoTempos[5] + 0.01 },
  { name: "list, own, downbeat before the first beat", dto: own({ straight: false, anchor_s: 10, first_downbeat_index: 3, beats: twoTempos }), bpm: 147, downbeat: 0 },
  { name: "list, own, no downbeat index", dto: own({ straight: false, anchor_s: 10, first_downbeat_index: null, beats: twoTempos }), bpm: 147, downbeat: null },
  { name: "list, djay, skipped beats filled", dto: own({ source: "djay", straight: false, anchor_s: 2, first_downbeat_index: 9, beats: skipped }), bpm: 140, downbeat: null },
  { name: "list, djay, downbeat index on a skipped stretch", dto: own({ source: "djay", straight: false, anchor_s: 2, first_downbeat_index: 0, beats: skipped }), bpm: 140, downbeat: 5.0 },
  { name: "list, djay, two beats", dto: own({ source: "djay", straight: false, anchor_s: 2, first_downbeat_index: 1, beats: [2, 2.5] }), bpm: 120, downbeat: null },
  { name: "list, one beat (the deck estimates)", dto: own({ straight: false, beats: [2] }), bpm: 120, downbeat: null },
  { name: "no tempo in the grid (the deck estimates)", dto: own({ bpm: 0 }), bpm: 145, downbeat: null },
  { name: "steady without an anchor (the deck estimates)", dto: own({ anchor_s: null }), bpm: 145, downbeat: null },
];

type Slot = number | null;
type PadCase = { name: string; cues: { id: number; position_ms: number }[]; saved: unknown };
const cues = (pairs: [number, number][]) => pairs.map(([id, position_ms]) => ({ id, position_ms }));
const many = cues([[5, 9000], [2, 1000], [9, 1000], [3, 4000], [1, 70000], [4, 2000], [6, 3000], [7, 8000], [8, 500], [10, 100000]]);
const PADS: PadCase[] = [
  { name: "no cues", cues: [], saved: null },
  { name: "no layout: time order, ties by id, eight at most", cues: many, saved: null },
  { name: "a saved layout keeps its holes", cues: many, saved: [null, 3, null, 1, null, null, null, 5] },
  { name: "a deleted cue leaves a hole", cues: many, saved: [99, 3, null, null, null, null, null, null] },
  { name: "seven slots: not a layout", cues: many, saved: [1, 2, 3, 4, 5, 6, 7] },
  { name: "a repeated cue: not a layout", cues: many, saved: [1, 1, null, null, null, null, null, null] },
  { name: "a zero: not a layout", cues: many, saved: [0, null, null, null, null, null, null, null] },
  { name: "a fraction: not a layout", cues: many, saved: [1.5, null, null, null, null, null, null, null] },
  { name: "a text: not a layout", cues: many, saved: ["1", null, null, null, null, null, null, null] },
];

const TRACK = 7;
function slots(c: PadCase): Slot[] {
  const storage = { getItem: () => c.saved === null ? null : JSON.stringify({ [TRACK]: c.saved }), setItem: () => {} };
  return loadCuePadSlots(storage, TRACK, c.cues.map(cue => ({ ...cue, track_id: TRACK, kind: "cue", label: null }) as unknown as TrackCue));
}

export function gridAnswer(c: GridCase) {
  const g = buildBeatGrid(c.dto, c.bpm, null, c.downbeat);
  if (!g || g.estimated) return null;
  return g.kind === "straight" ? { kind: "straight", anchor: g.anchor, period: g.period } : { kind: "list", times: g.times, down: g.downIndex };
}

if (import.meta.main) {
  const out = {
    grids: GRIDS.map(c => ({ ...c, expected: gridAnswer(c) })),
    pads: PADS.map(c => ({ ...c, expected: slots(c) })),
  };
  writeFileSync(fileURLToPath(new URL("./deck_grid_vectors.json", import.meta.url)), JSON.stringify(out, null, 1) + "\n");
}
export { GRIDS, PADS, slots };
