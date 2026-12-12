// What follows a removal from the library outside the pages (they follow TRACKS_REMOVED themselves): the per-track
// stores forget the removed ids, and a running set mix is told about the rows its set lost.
import { forgetArtwork } from "../components/ui/Artwork";
import { forgetAnalyzeOnLoad } from "./analyzeOnLoad";
import { api } from "./api";
import { forgetBeatGrids } from "./beatGrid";
import { afterSetMutation, dropFromListMix } from "./mix/mixStart";
import { getMixSession } from "./mix/mixSession";
import { forgetNextUp } from "./nextUp";
import { forgetPrepTracks } from "./prepQueue";
import { forgetCueBatchTracks } from "./cueBatch";
import { forgetTrackCues } from "./trackCues";
import { forgetDownbeats } from "./trackDownbeat";
import { forgetStructures } from "./trackStructureStore";
import { forgetWaveStrips } from "./waveStripStore";
import { forgetGridMeasured } from "./useMeasuredFacts";
import { getPref, setPref } from "./prefs";
import { withoutTracks } from "./transitions/introLead";

/** `tracks.id` is given out again (no AUTOINCREMENT): the next scanned file can take a removed track's id, so nothing
 * the app keeps per track id for its lifetime may outlive the track. A new per-id store must join here. */
export function forgetRemovedTracks(trackIds: readonly number[]): void {
  const intros = getPref("transitionIntroLeads");
  const keptIntros = withoutTracks(intros, trackIds);
  if (keptIntros !== intros) setPref("transitionIntroLeads", keptIntros);
  forgetTrackCues(trackIds);
  forgetDownbeats(trackIds);
  forgetBeatGrids(trackIds);
  forgetStructures(trackIds);
  forgetWaveStrips(trackIds);
  forgetGridMeasured(trackIds);
  forgetAnalyzeOnLoad(trackIds);
  forgetArtwork(trackIds);
  forgetNextUp(trackIds);
  dropFromListMix(trackIds);
  forgetPrepTracks(trackIds);
  forgetCueBatchTracks(trackIds);
}

/** A set mix runs from its own queue, whatever page is open: when its set lost rows, the set is read again and the mix
 * follows the rows that are left, as after an edit in Set Builder. A failed read leaves the mix as it is. */
export async function followRemovalInMix(setIds: readonly number[], read = { getSet: api.getSet, getSetTransitions: api.getSetTransitions }): Promise<void> {
  const mix = getMixSession();
  const id = mix.setId;
  if (mix.status === "idle" || id == null || !setIds.includes(id)) return;
  try {
    const [set, transitions] = await Promise.all([read.getSet(id), read.getSetTransitions(id)]);
    afterSetMutation({ ok: true, setId: id, tracks: set.tracks.map(row => row.track), transitions });
  } catch { /* the mix keeps its queue; it stops by itself if the removed track's turn comes */ }
}
