// «Οπτικά»'s ears: band energies and a kick onset from the master bus, for the visuals (components/visuals/VisualsMode.tsx).
// The listener only reads the bus's spectrum tap (openMasterSpectrum: one analyser off `out`, connected onward to nothing),
// opens it on its first read and closes it with the mode; it never builds a bus or an AudioContext, so a single deck that
// plays natively stays off the bus (and the visuals then follow only the deck's beat).
import type { AudioDrive } from "../components/backgrounds/audioDrive";
import { SPECTRUM_FFT, WAVE_FRAMES, openMasterSpectrum, openMasterWave, type MasterSpectrum, type MasterWave } from "./audio/masterBus";
import { existingPlaybackContext } from "./playbackAudio";

export const createMasterDrive = () => createBusListener(() => {
  const ctx = existingPlaybackContext();
  return ctx ? openMasterSpectrum(ctx) : null;
});

export const createMasterWave = () => createWaveListener(() => {
  const ctx = existingPlaybackContext();
  return ctx ? openMasterWave(ctx) : null;
});

/** The three bands in Hz: the kick and the bass line, the body (leads, pads, the snare), and the hats and air. */
export const BANDS = { bass: [30, 140], mid: [140, 2500], high: [2500, 14000] } as const;
export type Band = keyof typeof BANDS;

/** A band quieter than this (dB of mean bin power) is silence: 0, and its loudness memory keeps falling. */
export const SILENCE_DB = -95;
/** A band reads 1 at the loudest it reached in the last few seconds and 0 this far below it. */
export const RANGE_DB = 24;
/** How fast that remembered loudest falls when the music gets quieter, so a quiet break still moves the picture. */
export const PEAK_FALL_DB_PER_S = 3;
/** The shown energy rises this fast and falls this slowly (time constants, s). */
export const ATTACK_S = 0.02;
export const RELEASE_S = 0.22;
/**
 * The kick is read on its own narrow band, apart from the shown bass: a psytrance bass rolls on the three 16ths between the
 * kicks, and the wider band took a third of those for kicks. A kick: the kick band rises above its own recent level by at
 * least KICK_RISE and by at least KICK_SHARE of the largest rise of the last second or so, from at least KICK_FLOOR, and
 * not again before KICK_GAP_S (a kick every beat up to 180 BPM; a 16th after a kick never counts). Measured on 30 fps
 * analyser spectra of 48 of the owner's psytrance tracks against their CrateMind grids (the visuals lane's report, 2026-12-09):
 * on 24 held-out tracks, 74% of the grid's beats found (breakdowns without a kick included) and 88% of the kicks on a
 * beat, where the first version (whole bass band, fixed rise 0.18, gap 0.22 s) found 66% at 75%.
 */
export const KICK_BAND = [40, 100] as const;
export const KICK_RISE = 0.12;
export const KICK_SHARE = 0.85;
export const KICK_FLOOR = 0.45;
export const KICK_GAP_S = 0.33;
/** The time constants of the kick band's recent level that a kick rises above, and of the largest recent rise. */
export const KICK_AVERAGE_S = 0.4;
export const KICK_PEAK_S = 1;

/** A band's level in dB: the mean of its bins' power (bins in dB, as getFloatFrequencyData gives them). */
export function bandDb(bins: ArrayLike<number>, sampleRate: number, fftSize: number, band: readonly [number, number]): number {
  const hz = sampleRate / fftSize;
  const from = Math.max(1, Math.ceil(band[0] / hz));
  const to = Math.min(bins.length - 1, Math.floor(band[1] / hz));
  if (to < from) return -Infinity;
  let sum = 0;
  for (let i = from; i <= to; i++) {
    const db = bins[i];
    if (Number.isFinite(db)) sum += Math.pow(10, db / 10);
  }
  return sum > 0 ? 10 * Math.log10(sum / (to - from + 1)) : -Infinity;
}

/** One band's memory: the loudest it reached lately (dB) and the shown, smoothed energy (0..1). */
export interface BandState {
  peakDb: number;
  level: number;
}
export const QUIET_BAND: BandState = { peakDb: -Infinity, level: 0 };

/** Where `db` stands against the remembered loudest, 0..1 (no smoothing), and the new loudest. */
export function normalise(peakDb: number, db: number, dt: number): { peakDb: number; value: number } {
  const fallen = Number.isFinite(peakDb) ? peakDb - PEAK_FALL_DB_PER_S * Math.max(0, dt) : -Infinity;
  if (!(db > SILENCE_DB)) return { peakDb: fallen, value: 0 };
  const peak = Math.max(db, fallen);
  return { peakDb: peak, value: Math.min(1, Math.max(0, (db - (peak - RANGE_DB)) / RANGE_DB)) };
}

/** One step of the shown energy toward `target`: up in ATTACK_S, down in RELEASE_S. */
export function smooth(level: number, target: number, dt: number): number {
  if (dt <= 0) return level;
  const tau = target > level ? ATTACK_S : RELEASE_S;
  return level + (target - level) * (1 - Math.exp(-dt / tau));
}

/** The kick detector's memory: the kick band's recent level, its largest recent rise, and when the last kick was (s). */
export interface OnsetState {
  average: number;
  peakRise: number;
  lastKick: number;
}
export const QUIET_ONSET: OnsetState = { average: 0, peakRise: 0, lastKick: -Infinity };

/** One frame of the kick detector on the kick band's raw (normalised, unsmoothed) value at time `now` (s): the kick's
 *  strength (how far it rose, 0..1), else 0. */
export function onsetStep(state: OnsetState, level: number, now: number, dt: number): { state: OnsetState; kick: number } {
  const rise = level - state.average;
  const peakRise = Math.max(rise, dt > 0 ? state.peakRise * Math.exp(-dt / KICK_PEAK_S) : state.peakRise);
  const kick = rise > KICK_RISE && rise >= KICK_SHARE * peakRise && level >= KICK_FLOOR && now - state.lastKick >= KICK_GAP_S
    ? Math.min(1, rise / 0.5)
    : 0;
  const average = dt > 0 ? state.average + (level - state.average) * (1 - Math.exp(-dt / KICK_AVERAGE_S)) : state.average;
  return { state: { average, peakRise, lastKick: kick > 0 ? now : state.lastKick }, kick };
}

/** The whole analysis's memory between frames. */
export interface DriveState {
  bands: Record<Band, BandState>;
  /** The kick band's remembered loudest (dB). */
  kickPeakDb: number;
  onset: OnsetState;
}
export const quietDrive = (): DriveState => ({ bands: { bass: QUIET_BAND, mid: QUIET_BAND, high: QUIET_BAND }, kickPeakDb: -Infinity, onset: QUIET_ONSET });

/** One frame from a spectrum (dB bins) at time `now`, `dt` after the last: the drive and the next memory. */
export function driveStep(state: DriveState, bins: ArrayLike<number>, sampleRate: number, fftSize: number, now: number, dt: number): { state: DriveState; drive: AudioDrive } {
  const bands = {} as Record<Band, BandState>;
  for (const band of Object.keys(BANDS) as Band[]) {
    const { peakDb, value } = normalise(state.bands[band].peakDb, bandDb(bins, sampleRate, fftSize, BANDS[band]), dt);
    bands[band] = { peakDb, level: smooth(state.bands[band].level, value, dt) };
  }
  const kickBand = normalise(state.kickPeakDb, bandDb(bins, sampleRate, fftSize, KICK_BAND), dt);
  const onset = onsetStep(state.onset, kickBand.value, now, dt);
  return {
    state: { bands, kickPeakDb: kickBand.peakDb, onset: onset.state },
    drive: { bass: bands.bass.level, mid: bands.mid.level, high: bands.high.level, kick: onset.kick },
  };
}

/** A frame source for the visuals: `read` once a drawn frame (null while nothing can be heard), `close` with the mode. */
export interface VisualsListener {
  read(now: number): AudioDrive | null;
  close(): void;
}

/** A stand-in for the bus, for the screenshot harness and tests (window.__cratemindVisuals in a dev build). */
let stand: ((now: number) => AudioDrive | null) | null = null;
export function setVisualsInput(input: ((now: number) => AudioDrive | null) | null): void {
  stand = input;
}

/**
 * Listens to the master bus through `open` (VisualsMode: openMasterSpectrum on the existing playback context, never a new
 * one). The tap is opened on the first read that finds a bus, and closed by `close`.
 */
export function createBusListener(open: () => MasterSpectrum | null): VisualsListener {
  let spectrum: MasterSpectrum | null = null;
  let closed = false;
  let state = quietDrive();
  let last = 0;
  const bins = new Float32Array(SPECTRUM_FFT / 2);
  return {
    read(now) {
      if (closed) return null;
      if (stand) return stand(now);
      spectrum ??= open();
      if (!spectrum || !spectrum.read(bins)) { last = 0; return null; }
      const seconds = now / 1000;
      const dt = last ? Math.min(0.1, seconds - last) : 0;
      last = seconds;
      const step = driveStep(state, bins, spectrum.sampleRate, SPECTRUM_FFT, seconds, dt);
      state = step.state;
      return step.drive;
    },
    close() {
      closed = true;
      spectrum?.close();
      spectrum = null;
    },
  };
}

/** One frame of the waveform for the MilkDrop scene: the mono mix and the two channels as time-domain bytes (128 = silence),
 *  each WAVE_FRAMES long. The scene hands projectM the mono mix as floats (lib/projectm.ts bytesToPcm). */
export interface WaveFrame {
  timeByteArray: Uint8Array;
  timeByteArrayL: Uint8Array;
  timeByteArrayR: Uint8Array;
}

/** A frame of silence. */
export function silentWave(): WaveFrame {
  return {
    timeByteArray: new Uint8Array(WAVE_FRAMES).fill(128),
    timeByteArrayL: new Uint8Array(WAVE_FRAMES).fill(128),
    timeByteArrayR: new Uint8Array(WAVE_FRAMES).fill(128),
  };
}

/** The waveform's source for the MilkDrop scene: `read` once a drawn frame (always a frame: silence while nothing can be
 *  heard), `close` with the scene. */
export interface WaveListener {
  read(now: number): WaveFrame;
  close(): void;
}

/** A stand-in for the bus's waveform, for the screenshot harness and tests (window.__cratemindVisuals.setWave in a dev
 *  build): it fills the frame it is given. */
let waveStand: ((now: number, into: WaveFrame) => void) | null = null;
export function setVisualsWave(input: ((now: number, into: WaveFrame) => void) | null): void {
  waveStand = input;
}

/**
 * Listens to the master bus's waveform through `open` (VisualsMode: openMasterWave on the existing playback context, never a
 * new one). The tap is opened on the first read that finds a bus, and closed by `close`. The frame's three arrays are its
 * own and reused on every read.
 */
export function createWaveListener(open: () => MasterWave | null): WaveListener {
  let wave: MasterWave | null = null;
  let closed = false;
  const frame = silentWave();
  const silence = () => {
    frame.timeByteArray.fill(128);
    frame.timeByteArrayL.fill(128);
    frame.timeByteArrayR.fill(128);
    return frame;
  };
  return {
    read(now) {
      if (closed) return silence();
      if (waveStand) { waveStand(now, frame); return frame; }
      wave ??= open();
      const left = frame.timeByteArrayL as Uint8Array<ArrayBuffer>;
      const right = frame.timeByteArrayR as Uint8Array<ArrayBuffer>;
      if (!wave || !wave.read(left, right)) return silence();
      const mono = frame.timeByteArray;
      for (let i = 0; i < mono.length; i++) mono[i] = (left[i] + right[i] + 1) >> 1;
      return frame;
    },
    close() {
      closed = true;
      wave?.close();
      wave = null;
    },
  };
}
