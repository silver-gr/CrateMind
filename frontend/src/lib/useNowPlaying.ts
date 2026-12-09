// «Now playing» for streams: mount once (AppShell). While Settings › «Σύστημα» › «Now playing για streams» is on, it
// samples the decks once a second (as the play history does) and, when the track heard on the master changes, asks the
// backend to write now-playing.txt and now-playing.json into the export folder. With the switch off it runs no timer and
// sends nothing.
import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { toast } from "sonner";
import { api } from "./api";
import { deckGain, getMixer, isTwoDeck } from "./mixer";
import { NOW_PLAYING_TICK_MS, createNowPlayingSender, emptyNowPlaying, stepNowPlaying, type NowPlayingSample } from "./nowPlaying";
import { deckPlayback, usePlayer } from "./player";
import { isTaggingScreen } from "./playHistory";
import { usePref } from "./prefs";


export function useNowPlaying() {
  const [enabled] = usePref("nowPlaying");
  const { slots } = usePlayer();
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const { pathname } = useLocation();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    if (!enabled) return;
    let state = emptyNowPlaying();
    let last = Date.now();
    const sender = createNowPlayingSender(
      write => api.writeNowPlaying({ track_id: write.trackId, deck: write.deck, started_at: new Date(write.startedAt).toISOString() }),
      message => toast.error(message),
    );

    const timer = window.setInterval(() => {
      const now = Date.now();
      const dt = now - last;
      last = now;
      const current = slotsRef.current;
      const mixer = getMixer();
      const twoDeck = isTwoDeck(mixer.midiConnected, current.B.track);
      const samples = (["A", "B"] as const).map((deck): NowPlayingSample => {
        const playback = deckPlayback(deck);
        return {
          deck, trackId: current[deck].track?.id ?? null, token: current[deck].token,
          regTrackId: playback?.trackId ?? null, playing: playback?.playing ?? false,
          gain: twoDeck ? deckGain(deck, mixer) : 1,
        };
      });
      const step = stepNowPlaying(state, samples, now, dt, true, !isTaggingScreen(pathRef.current));
      state = step.state;
      if (step.write) sender.queue(step.write);
      else sender.flush();
    }, NOW_PLAYING_TICK_MS);
    return () => { window.clearInterval(timer); sender.cancel(); };
  }, [enabled]);
}
