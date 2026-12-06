import { fitsBudget } from "../audio/stretchDeck";
import type { Track } from "../types";

/** Can the track play on the stretch engine (and so take a scheduled mix)? A track over the decode budget plays on
 *  the element and takes the cut path. No format is refused up front. */
export function isMixable(track: Pick<Track, "duration">, sampleRate: number): boolean {
  return fitsBudget(track.duration, sampleRate);
}
