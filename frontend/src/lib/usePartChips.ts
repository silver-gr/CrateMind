import { useMemo } from "react";
import type { BeatGrid } from "./beatGrid";
import { partChips } from "./partStrip";
import { usePref } from "./prefs";
import type { TrackStructure } from "./trackStructure";

export function usePartChips(
  structure: Pick<TrackStructure, "quality" | "sections" | "anchors" | "phrases"> | null | undefined,
  grid: BeatGrid | null | undefined,
  duration: number,
) {
  const [dropGapBars] = usePref("dropGapBars");
  return useMemo(() => partChips(structure, grid, duration), [structure, grid, duration, dropGapBars]);
}
