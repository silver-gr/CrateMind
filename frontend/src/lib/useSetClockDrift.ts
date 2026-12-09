// «Ρολόι βραδιάς»: while a deck plays a track of the open set, how far ahead or behind its plan it is (lib/setClock.ts).
// Reads the playing deck's media time once a second, only while a track of the set plays and the set has a plan; the
// page re-renders only when the words change (at rate 1 the drift holds still, since the clock and the track move together).
import { useEffect, useRef, useState } from "react";
import { deckPlayback, usePlayer } from "./player";
import type { SetClockPlan } from "./prefs";
import { playingRow, secondsOfDay, setClock, type Drift } from "./setClock";
import type { SetTrackRow } from "./types";

export type RowDrift = { position: number; drift: Drift };

export function useSetClockDrift(rows: SetTrackRow[], plan: SetClockPlan | null): RowDrift | null {
  const { playingTrackId } = usePlayer();
  const [value, setValue] = useState<RowDrift | null>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const active = plan !== null && playingTrackId !== null && rows.some(row => row.track.id === playingTrackId);
  const start = plan?.start ?? "";
  const overlap = plan?.overlap ?? 0;

  useEffect(() => {
    if (!active || playingTrackId === null) { setValue(null); return; }
    const tick = () => {
      const deck = (["A", "B"] as const).map(deckPlayback).find(playback => playback?.playing && playback.trackId === playingTrackId);
      const current = rowsRef.current;
      const clock = deck ? setClock(current.map(row => row.track.duration), { start, end: null, overlap }) : null;
      const found = deck && clock
        ? playingRow(current.map(row => row.track.id), playingTrackId, clock, start, deck.currentTime, secondsOfDay(Date.now()))
        : null;
      const next = found ? { position: current[found.index].position, drift: found.drift } : null;
      setValue(prev => (prev?.position === next?.position && prev?.drift.text === next?.drift.text ? prev : next));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [active, playingTrackId, start, overlap, rows]);

  return active ? value : null;
}
