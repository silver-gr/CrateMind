import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { ANALYSIS_FINISHED } from "../../lib/bpmUpdates";
import { LIBRARY_LIST_CAP } from "../../lib/libraryLimit";

/** The tracks whose first beat is a guess: one read for the whole column «Mix», while it shows, instead of four for each row. Null until
 *  it is there. */
export function useGuessed(shown: boolean): ReadonlySet<number> | null {
  const [ids, setIds] = useState<ReadonlySet<number> | null>(null);
  useEffect(() => {
    const forget = () => setIds(null);
    window.addEventListener(ANALYSIS_FINISHED, forget);
    return () => window.removeEventListener(ANALYSIS_FINISHED, forget);
  }, []);
  useEffect(() => {
    if (!shown || ids) return;
    const ask = new AbortController();
    api.listTracks("needs_downbeat", LIBRARY_LIST_CAP, 0, undefined, ask.signal).then(tracks => setIds(new Set(tracks.map(track => track.id))), () => {});
    return () => ask.abort();
  }, [shown, ids]);
  return ids;
}
