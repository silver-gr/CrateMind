import type { Track } from "./types";
import { nextShownTrack, startedDeck, trackLine } from "./visuals";

type Deck = "A" | "B";
type CurrentTrack = Pick<Track, "id" | "title" | "artist" | "file_name">;

/** Polls the decks when its host asks. A stopped deck can hand over the playing line without announcing a new track. */
export function createTrackWatcher(
  isPlaying: (deck: Deck) => boolean,
  lastDeck: () => Deck | null,
  track: (deck: Deck) => CurrentTrack | null,
  lastId: number | null = null,
) {
  let wasPlaying = { A: false, B: false };
  return () => {
    const now = { A: isPlaying("A"), B: isPlaying("B") };
    const last = lastDeck();
    const deck = startedDeck(wasPlaying, now, last);
    wasPlaying = now;
    const current = last && now[last] ? track(last) : null;
    const started = deck ? track(deck) : null;
    const next = nextShownTrack(lastId, started?.id ?? null);
    lastId = next.lastId;
    return {
      current,
      playing: trackLine(current),
      announcement: next.show ? trackLine(started) : null,
      lastId,
    };
  };
}
