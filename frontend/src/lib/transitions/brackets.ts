import { timeAfterBars, type BeatGrid } from "../beatGrid";
import { chipEdges, type PartChip } from "../partStrip";
import { audioToSource, snapToBeat, snapWindow, windowAudioS, type LaneBounds, type WindowState } from "./dualWaveform";

export const PAIR_COPY = {
  outEnd: "Τέλος του track που φεύγει",
  inStart: "Αρχή του track που μπαίνει",
  outParts: "Μέρη του track που φεύγει",
  inParts: "Μέρη του track που μπαίνει",
} as const;

type BracketKind = "start" | "end";

export function bracketWindow(kind: BracketKind, atS: number, w: WindowState, outGrid: BeatGrid): WindowState {
  return kind === "end"
    ? { ...w, outStartS: timeAfterBars(outGrid, atS, -w.bars) }
    : { ...w, inStartS: atS };
}

const LANDING_S = 0.001;

/** Edges on a grid line where the snapped window will keep both its length and its other anchor. */
export function bracketEdges(kind: BracketKind, chips: readonly PartChip[], w: WindowState,
  out: LaneBounds, inn: LaneBounds, notBeforeS = 0): number[] {
  if (chips.some(chip => chip.bars === 0)) return [];
  return chipEdges(chips).filter(edge => {
    const at = kind === "end" ? edge : snapToBeat(inn.grid, edge, "nearest");
    const next = snapWindow(bracketWindow(kind, at, w, out.grid), out, inn, kind === "end" ? "bar" : "beat");
    if (next.bars !== w.bars || next.outStartS < notBeforeS) return false;
    const outEnd = timeAfterBars(out.grid, next.outStartS, next.bars);
    // snapWindow can return its minimum-length fallback even when neither lane has room for it.
    const inEnd = audioToSource({ anchorS: next.inStartS, rate: inn.rate }, windowAudioS(out.grid, next.outStartS, next.bars, out.rate));
    if (outEnd > out.duration + 1e-6 || inEnd > inn.duration + 1e-6) return false;
    return kind === "end"
      ? Math.abs(outEnd - edge) <= LANDING_S && Math.abs(next.inStartS - w.inStartS) <= LANDING_S
      // A recipe that starts on 0:00 can stand a few ms after its beat (`recipeWindow`): going back onto it is no move.
      : Math.abs(next.inStartS - edge) <= LANDING_S && Math.abs(next.outStartS - snapToBeat(out.grid, w.outStartS, "nearest")) <= LANDING_S;
  });
}
