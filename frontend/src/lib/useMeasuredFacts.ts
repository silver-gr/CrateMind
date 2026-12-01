// The measured facts of one track on screen (the inspector, «Χαρακτηρισμός tracks»): at most four small cached reads,
// three of them the decks' own caches. Never used per row of a list.
import { useEffect, useState } from "react";
import { api } from "./api";
import { useBeatGridDtoState } from "./beatGrid";
import { ANALYSIS_FINISHED } from "./bpmUpdates";
import { breakFact, mixReadiness, type BreakFact, type MixReadiness } from "./measuredFacts";
import { effectiveBpm } from "./tempo";
import { useDownbeat } from "./trackDownbeat";
import { useTrackStructureState } from "./trackStructureStore";
import type { Track } from "./types";

const measuredCache = new Map<number, boolean>();
/** Tracks left the library: their ids can be given to other files. */
export function forgetGridMeasured(trackIds: readonly number[]): void { for (const id of trackIds) measuredCache.delete(id); }

/** Whether the analysis measured the track's own grid: undefined while loading, null when the read failed (asked again on the next track load). */
export function useGridMeasured(trackId: number | null): boolean | null | undefined {
  const [state, setState] = useState<{ id: number; measured: boolean | null } | null>(null);
  const [stale, setStale] = useState(0);
  useEffect(() => {
    const refresh = () => { measuredCache.clear(); setStale(n => n + 1); };
    window.addEventListener(ANALYSIS_FINISHED, refresh);
    return () => window.removeEventListener(ANALYSIS_FINISHED, refresh);
  }, []);
  useEffect(() => {
    if (trackId == null || measuredCache.has(trackId)) return;
    let active = true;
    api.getGridMeasured(trackId).then(r => r.measured === true, () => null).then(measured => {
      if (measured === true) measuredCache.set(trackId, measured);   // "not yet" is asked again: an analysis may measure it
      if (active) setState({ id: trackId, measured });
    });
    return () => { active = false; };
  }, [trackId, stale]);
  if (trackId == null) return undefined;
  return measuredCache.get(trackId) ?? (state?.id === trackId ? state.measured : undefined);
}

/** «Έτοιμο για mix» and «Μεγαλύτερο break» for `track` (null: no track, both loading and nothing is read). */
export function useMeasuredFacts(track: Track | null): { readiness: MixReadiness; longest: BreakFact } {
  const id = track?.id ?? null;
  const measured = useGridMeasured(id);
  const dto = useBeatGridDtoState(id);
  const downbeat = useDownbeat(id);
  const structure = useTrackStructureState(id);
  if (!track) return { readiness: { state: "loading" }, longest: { state: "loading" } };
  return {
    readiness: mixReadiness({ measured, dto, downbeat, structure, bpm: effectiveBpm(track) }),
    longest: breakFact(measured, structure),
  };
}
