// «Έξοδος OSC»: mount once (AppShell). While Settings › «Σύστημα» › «Έξοδος OSC» is on, it reads both decks once a
// second, and at once when a deck starts or stops, and posts their state to the backend, which sends it as OSC over UDP
// to 127.0.0.1 only. With the switch off it runs no timer, holds no listener and sends nothing.
import { useEffect, useRef } from "react";
import { api } from "./api";
import { shownKey } from "./camelot";
import { getDeckKeys } from "./deckFacts";
import { snapshot } from "./deckTelemetry";
import { subscribeDeckPlayState } from "./lastPlayingDeck";
import { deckGain, getMixer, isTwoDeck } from "./mixer";
import { OSC_TICK_MS, createOscSender, oscBody, oscDeck, oscPortOf } from "./oscOut";
import { usePlayer, type DeckId } from "./player";
import { usePref } from "./prefs";
import { peekTrackStructure } from "./trackStructureStore";

export function useOscOut() {
  const [enabled] = usePref("oscOut");
  const [stored] = usePref("oscPort");
  const port = oscPortOf(stored);
  const { slots } = usePlayer();
  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  useEffect(() => {
    if (!enabled) return;
    const sender = createOscSender(() => {
      const current = slotsRef.current;
      const mixer = getMixer();
      const twoDeck = isTwoDeck(mixer.midiConnected, current.B.track);
      const live = snapshot();
      const keys = getDeckKeys();
      const deck = (id: DeckId) => {
        const track = current[id].track;
        return oscDeck({
          track, telemetry: live[id], key: shownKey(track), keyShift: keys[id].shift,
          structure: track ? peekTrackStructure(track.id) : null, gain: twoDeck ? deckGain(id, mixer) : 1,
        });
      };
      return oscBody(port, deck("A"), deck("B"));
    }, body => api.sendOsc(body));
    sender.tick();
    const timer = window.setInterval(sender.tick, OSC_TICK_MS);
    const off = subscribeDeckPlayState(sender.tick);
    return () => { window.clearInterval(timer); off(); sender.cancel(); };
  }, [enabled, port]);
}
