// How the music's sound drives a background in «Οπτικά» (components/visuals/VisualsMode.tsx): band energies and a kick
// onset from the master bus (lib/visualsAudio.ts), read once a drawn frame. A renderer given no `drive` (the app's own
// background) never calls any of this, so it draws exactly as before.

/** One frame of the music, each 0..1: the band energies (smoothed, against the last few seconds' loudest) and a kick onset
 *  (0 on every frame but the one a kick starts on, then its strength). */
export interface AudioDrive {
  bass: number;
  mid: number;
  high: number;
  kick: number;
}

export const SILENT_DRIVE: AudioDrive = { bass: 0, mid: 0, high: 0, kick: 0 };

/** How much a beat's burst grows with the bass under it: a beat over a full bass is this much stronger than a click's
 *  share alone (BAR_POWER / BEAT_POWER), and a beat over a silent low end keeps 60% of it. */
export const BASS_BURST = 0.8;
/** The tunnel's pace on a full bass, against its own (1 = no change). */
export const BASS_PACE = 0.6;
/** The picture's exposure on full highs, against its own. */
export const HIGH_SPARKLE = 0.35;
/** How much the mids speed up the colour drift. */
export const MID_HUE = 2;
/** A kick's burst, when no deck reports a beat (no grid and no BPM, or a single deck that plays off the bus' beat clock). */
export const KICK_POWER = 0.7;

/** A beat's burst power with the bass under it. */
export function drivenPower(power: number, drive: AudioDrive | null): number {
  return drive ? power * (0.6 + BASS_BURST * clamp01(drive.bass)) : power;
}

/** A burst on the kick, only while no beat is known (the beat keeps the timing whenever there is one). */
export function kickBurst(beatKnown: boolean, drive: AudioDrive | null): number {
  if (beatKnown || !drive || drive.kick <= 0) return 0;
  return KICK_POWER * (0.5 + 0.5 * clamp01(drive.kick));
}

export const paceBoost = (drive: AudioDrive | null): number => 1 + BASS_PACE * clamp01(drive?.bass ?? 0);
export const exposureBoost = (drive: AudioDrive | null): number => 1 + HIGH_SPARKLE * clamp01(drive?.high ?? 0);
export const hueBoost = (drive: AudioDrive | null): number => 1 + MID_HUE * clamp01(drive?.mid ?? 0);

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
