import { useEffect, useState, useSyncExternalStore } from "react";
import { getDeckPlayState, subscribeDeckPlayState } from "./lastPlayingDeck";

/** «Μόνο όταν παίζει μουσική» (the ProjectM background): drawn, fading out, or not mounted (no worker, no WebGL). */
export type MusicStage = "on" | "leaving" | "off";

/** A gap between two tracks keeps the picture this long after the last deck stopped. */
export const MUSIC_HOLD_MS = 4000;
/** The fade before it is unmounted (Backgrounds.css, `data-leaving`). */
export const MUSIC_FADE_MS = 900;

/** The stages that follow a change, each with its delay. `only`: the switch; without it the picture always stays. */
export function musicStages(only: boolean, playing: boolean): [delay: number, stage: MusicStage][] {
  return !only || playing ? [[0, "on"]] : [[MUSIC_HOLD_MS, "leaving"], [MUSIC_HOLD_MS + MUSIC_FADE_MS, "off"]];
}

const anyPlaying = () => { const { playing } = getDeckPlayState(); return playing.A || playing.B; };

export function useMusicStage(only: boolean): MusicStage {
  const playing = useSyncExternalStore(subscribeDeckPlayState, anyPlaying, () => false);
  // Mounted with nothing playing, it starts off: no picture that shows for the hold and goes.
  const [stage, setStage] = useState<MusicStage>(() => (!only || playing ? "on" : "off"));
  useEffect(() => {
    const timers = musicStages(only, playing).map(([delay, next]) =>
      setTimeout(() => setStage(now => (next === "leaving" && now === "off" ? now : next)), delay));
    return () => timers.forEach(clearTimeout);
  }, [only, playing]);
  return stage;
}
