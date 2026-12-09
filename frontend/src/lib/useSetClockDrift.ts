// «Ρολόι βραδιάς»: while a deck plays a track of the open set, how far ahead or behind its plan it is (lib/setClock.ts).
// Reads both decks once a second while the set has a plan and rows, and follows the deck heard on the master (`driftDeck`:
// the loudest playing deck that holds a set track); the page re-renders only when the words change (at rate 1 the drift
// holds still, since the clock and the track move together).
import { useEffect, useRef, useState } from "react";
import { deckGain, getMixer, isTwoDeck } from "./mixer";
import { deckPlayback, usePlayer } from "./player";
import type { SetClockPlan } from "./prefs";
import { driftDeck, playingRow, secondsOfDay, setClock, type Drift, type DriftDeck } from "./setClock";
import type { SetTrackRow } from "./types";

export type RowDrift = { position: number; drift: Drift };

export function useSetClockDrift(rows: SetTrackRow[], plan: SetClockPlan | null): RowDrift | null {
  const { slots } = usePlayer();
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const [value, setValue] = useState<RowDrift | null>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const active = plan !== null && rows.length > 0;
  const start = plan?.start ?? "";
  const overlap = plan?.overlap ?? 0;

  useEffect(() => {
    if (!active) { setValue(null); return; }
    const tick = () => {
      const current = rowsRef.current;
      const mixer = getMixer();
      const twoDeck = isTwoDeck(mixer.midiConnected, slotsRef.current.B.track);
      const decks = (["A", "B"] as const).map((deck): DriftDeck => {
        const playback = deckPlayback(deck);
        return {
          deck, trackId: playback?.trackId ?? null, playing: playback?.playing ?? false,
          currentTime: playback?.currentTime ?? 0, gain: twoDeck ? deckGain(deck, mixer) : 1,
        };
      });
      const ids = current.map(row => row.track.id);
      const heard = driftDeck(decks, ids);
      const clock = heard ? setClock(current.map(row => row.track.duration), { start, end: null, overlap }) : null;
      const found = heard && clock && heard.trackId !== null
        ? playingRow(ids, heard.trackId, clock, start, heard.currentTime, secondsOfDay(Date.now()))
        : null;
      // A row whose plan is approximate (after a track without a length) says so in its chip («≈»).
      const next = found && clock
        ? { position: current[found.index].position,
            drift: clock.rows[found.index].approx ? { ...found.drift, text: `≈ ${found.drift.text}` } : found.drift }
        : null;
      setValue(prev => (prev?.position === next?.position && prev?.drift.text === next?.drift.text ? prev : next));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [active, start, overlap, rows]);

  return active ? value : null;
}
