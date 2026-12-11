import { useEffect, useRef } from "react";
import { api } from "./api";
import { askLoaded, type OnLoadIo } from "./analyzeOnLoad";
import { ANALYSIS_FINISHED } from "./bpmUpdates";
import { analyzeLoadedTrack } from "./jobRun";
import { usePlayer } from "./player";
import { getPref, usePref } from "./prefs";

const IO: OnLoadIo = {
  on: () => getPref("analyzeOnLoad"),
  measured: id => api.getGridMeasured(id).then(answer => answer.measured === true, () => null),
  start: analyzeLoadedTrack,
};

/** «Ανάλυση στη φόρτωση»: mounted once in AppShell. Off, it adds no listener and sends nothing. */
export function useAnalyzeOnLoad(): void {
  const [on] = usePref("analyzeOnLoad");
  const { slots } = usePlayer();
  const a = slots.A.track?.id ?? null;
  const b = slots.B.track?.id ?? null;
  const loaded = useRef<readonly (number | null)[]>([a, b]);
  loaded.current = [a, b];
  useEffect(() => {
    if (on) void askLoaded([a, b], IO);
  }, [on, a, b]);
  // A job's end is the next turn: the second of two unmeasured decks, or a track that found the backend busy.
  useEffect(() => {
    if (!on) return;
    const again = () => { void askLoaded(loaded.current, IO); };
    window.addEventListener(ANALYSIS_FINISHED, again);
    return () => window.removeEventListener(ANALYSIS_FINISHED, again);
  }, [on]);
}
