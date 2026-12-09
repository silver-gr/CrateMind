// The suggested cues a deck's pads show («Προτεινόμενα cues από τη δομή»): nothing is asked for or computed with the switch off.
import { useMemo } from "react";
import type { BeatGrid } from "./beatGrid";
import type { CuePadSlots } from "./cuePads";
import { usePref } from "./prefs";
import { cueRulesFrom, cueSuggestions, ghostPads, type CueRules, type CueSuggestion } from "./trackStructure";
import { useTrackStructure } from "./trackStructureStore";
import type { TrackCue } from "./types";

const NONE: readonly (CueSuggestion | null)[] = [];

/** The placement rules of the suggested cues, from the two preferences (Settings › Decks). */
export function useCueRules(): CueRules {
  const [preDrop] = usePref("cuePreDrop");
  const [off] = usePref("cuePointsOff");
  return useMemo(() => cueRulesFrom({ cuePreDrop: preDrop, cuePointsOff: off }), [preDrop, off]);
}

/** One entry per pad (or none at all): the suggestion that pad shows. `ready`: the track's cues have loaded. */
export function usePadGhosts(trackId: number | null, grid: BeatGrid | null, duration: number, slots: CuePadSlots, cues: TrackCue[], ready: boolean): readonly (CueSuggestion | null)[] {
  const [on] = usePref("cueSuggestions");
  const rules = useCueRules();
  const structure = useTrackStructure(on ? trackId : null);
  return useMemo(() => (on && ready && structure ? ghostPads(cueSuggestions(structure, grid, duration, rules), slots, cues) : NONE),
    [on, ready, structure, grid, duration, slots, cues, rules]);
}
