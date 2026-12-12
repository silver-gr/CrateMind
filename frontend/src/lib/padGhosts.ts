// The suggested cues a deck's pads show («Προτεινόμενα cues από τη δομή»): nothing is asked for or computed with the switch off.
import { useMemo } from "react";
import type { BeatGrid } from "./beatGrid";
import type { CuePadSlots } from "./cuePads";
import { cuePadsFollowOf, cuePartCountOf, cueSuggestModeOf, ghostsFor } from "./partCues";
import { usePref } from "./prefs";
import { cueRulesFrom, deckCueCandidates, deckCueSuggestions, ghostPads, nextDeckCues, type CueRules, type CueSuggestion } from "./trackStructure";
import { useTrackStructure } from "./trackStructureStore";
import type { TrackCue } from "./types";

const NONE: readonly (CueSuggestion | null)[] = [];

/** The placement rules of the suggested cues, from the two preferences (Settings › Decks). */
export function useCueRules(): CueRules {
  const [preDrop] = usePref("cuePreDrop");
  const [off] = usePref("cuePointsOff");
  return useMemo(() => cueRulesFrom({ cuePreDrop: preDrop, cuePointsOff: off }), [preDrop, off]);
}

/**
 * One entry per pad (or none at all): the suggestion that pad shows, after «Τι προτείνουν τα pads» (the mix points, or each
 * part's start in its colour). `ready`: the track's cues have loaded.
 */
export function usePadGhosts(trackId: number | null, grid: BeatGrid | null, duration: number, slots: CuePadSlots, cues: TrackCue[], ready: boolean, position: number): readonly (CueSuggestion | null)[] {
  const [on] = usePref("cueSuggestions");
  const [modePref] = usePref("cueSuggestMode");
  const mode = cueSuggestModeOf(modePref);
  const [count] = usePref("cuePartCount");
  const [follow] = usePref("cuePadsFollow");
  const rules = useCueRules();
  const loadedStructure = useTrackStructure(on ? trackId : null);
  const structure = on && ready ? loadedStructure : null;
  const followsDeck = mode === "mix" && cuePadsFollowOf(follow) === "deck";
  const candidates = useMemo(() => followsDeck && structure && grid ? deckCueCandidates(structure, grid, duration, rules) : null,
    [followsDeck, structure, grid, duration, rules]);
  const [nextBreak, nextEntry] = candidates && grid ? nextDeckCues(candidates, grid, position) : [];
  return useMemo(() => {
    if (!structure) return NONE;
    if (candidates) return ghostPads(deckCueSuggestions(candidates, nextBreak, nextEntry), slots, cues, true);
    return ghostsFor(mode, structure, grid, duration, rules, slots, cues, cuePartCountOf(count));
  }, [structure, grid, duration, rules, mode, count, slots, cues, candidates, nextBreak, nextEntry]);
}
