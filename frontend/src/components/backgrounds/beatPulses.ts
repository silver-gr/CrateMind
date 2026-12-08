// Beat pulses for the Line Spiral background (the owner, 2026-12-09: "simulate a mouse click on each beat of the playing
// music … but also move it around a bit so the epicentre is not always the same"). LineSpiral reads `playingBeat` once a
// drawn frame (its 30 fps loop runs anyway), so nothing here runs while the background is still, hidden or reduced.
import { beatPosition } from "../../lib/beatGrid";
import { gridTrusted } from "../../lib/fxRackClock";
import { lastPlayingDeck } from "../../lib/lastPlayingDeck";
import { deckTransportOf } from "../../lib/mix/deckTransport";

/** Where the music's beat stands: `beat` counts beats along the track; with `bars`, a whole multiple of 4 is a bar line. */
export interface BeatReading {
  beat: number;
  bars: boolean;
}

/** How hard a beat bursts against a click (1): the bar line in full, the other beats lighter. */
export const BAR_POWER = 1;
export const BEAT_POWER = 0.6;
/** The speed surge a full-power beat adds (a click adds 1; at ~145 BPM the beats keep the tunnel at about twice its pace). */
export const BEAT_SURGE = 0.25;

/**
 * The playing deck's beat now: the deck the FX rack follows (`lastPlayingDeck`), on its grid (the bars count only on a grid
 * Sync would trust), else by the track's own BPM from the track's start; null when no deck plays or the track has no tempo.
 */
export function playingBeat(): BeatReading | null {
  const deck = lastPlayingDeck();
  const t = deck ? deckTransportOf(deck) : null;
  if (!t || !t.playing || !t.ready) return null;
  const position = t.position();
  if (t.grid) return { beat: beatPosition(t.grid, position), bars: gridTrusted(t.grid) };
  return t.trackBpm ? { beat: (position * t.trackBpm) / 60, bars: false } : null;
}

/**
 * One frame's step: the whole beat now, and whether it bursts (the whole beat changed since the last frame while something
 * played: a new beat, or a jump, a cue or a loop's wrap, which land on a beat too). The first frame of a play only counts.
 */
export function beatStep(last: number | null, reading: BeatReading | null): { index: number | null; fire: boolean; power: number } {
  if (!reading || !Number.isFinite(reading.beat)) return { index: null, fire: false, power: 0 };
  const index = Math.floor(reading.beat + 1e-6);
  const bar = reading.bars && ((index % 4) + 4) % 4 === 0;
  return { index, fire: last !== null && index !== last, power: bar ? BAR_POWER : BEAT_POWER };
}

/**
 * Where burst `n` starts, in the shader's units (screen height 1, centre 0, x across ±aspect/2): a slow Lissajous over the
 * middle of the screen, so each beat starts a little way from the last and none twice in a row at the same point.
 */
export function beatOrigin(n: number, aspect: number): { x: number; y: number } {
  return {
    x: 0.3 * aspect * Math.sin(n * 0.23 + 0.8 * Math.sin(n * 0.11)),
    y: 0.28 * Math.sin(n * 0.17 + 1.7),
  };
}
