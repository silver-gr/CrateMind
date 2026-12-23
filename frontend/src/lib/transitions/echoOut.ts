// «Έξοδος με echo» (pure): where in the window the outgoing deck's Echo rises. The volume curve `echo_out` cuts at the
// middle; the echo comes up over the last beats before that cut and its tail rings over the second half.

/** The cut, as a fraction of the window. */
export const ECHO_CUT_U = 0.5;
/** The recipe's cut (`echo_line`): the middle, or with an odd number of bars the bar line before it, as `swapBar` counts it. */
export const echoLineCutU = (bars: number) => Math.floor(bars / 2) / bars;
/** The echo rises over this many beats before the cut (less when the first half is shorter). */
export const ECHO_RISE_BEATS = 8;
/** The FX rack amount the echo reaches (the rack's default amount). */
export const ECHO_AMOUNT = 0.7;

/** The rise as fractions of the window: silent before `fromU`, full from `toU` (the cut). */
export interface EchoWindow { fromU: number; toU: number }

/** `beatFraction` = one beat as a fraction of the window. */
export const echoWindow = (beatFraction: number, cutU = ECHO_CUT_U): EchoWindow =>
  ({ fromU: Math.max(0, cutU - ECHO_RISE_BEATS * beatFraction), toU: cutU });

/** The echo's level 0..1 at `u`: 0 before the rise, linear through it, 1 from the cut on. */
export function echoLevel(e: EchoWindow, u: number): number {
  if (u >= e.toU) return 1;
  return u <= e.fromU ? 0 : (u - e.fromU) / (e.toU - e.fromU);
}
