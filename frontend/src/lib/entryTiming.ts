import { beatPhase, beatPosition, timeAtBeat } from "./beatGrid";
import { lockStep, newLock, type SyncFold } from "./deckSync";
import type { CuePlacement, MixDeck } from "./mixPoint";

/** Can Sync follow the two grids from this press all the way to the advertised bass entry?
 * Test the ideal aligned positions using the engine's own lock limits. A prediction must not
 * rely on a previously established lock coasting across an odd gap in a beat list. */
export function entryTimingFits(out: MixDeck, inc: MixDeck, placement: CuePlacement, fold: SyncFold): boolean {
  const { grid: a, bpm: refBpm } = out;
  const { grid: b, bpm: ownBpm } = inc;
  const { cue, pressAt, target, drop } = placement;
  if (!a || !b || !refBpm || !ownBpm || refBpm <= 0 || ownBpm <= 0 ||
      beatPhase(a, pressAt) < 0 || beatPhase(a, target.time) < 0 ||
      beatPhase(b, cue) < 0 || beatPhase(b, drop.time) < 0) return false;
  const startA = beatPosition(a, pressAt), startB = beatPosition(b, cue);
  const beatsA = beatPosition(a, target.time) - startA;
  const beatsB = beatPosition(b, drop.time) - startB;
  if (!(beatsA >= 0 && beatsB >= 0 && Math.abs(beatsA - beatsB * fold) < 1e-6)) return false;

  // The reference fader scales both the required rate and the lock's base rate equally.
  const expected = refBpm / (ownBpm * fold);
  if (!(expected > 0 && Number.isFinite(expected))) return false;
  const steps = Math.ceil(Math.max(a.kind === "list" ? beatsA : 0, b.kind === "list" ? beatsB : 0));
  const idle = newLock();
  for (let i = 0; i <= steps; i++) {
    const fraction = steps ? i / steps : 0;
    const ref = { grid: a, rate: 1, position: timeAtBeat(a, startA + beatsA * fraction) };
    const own = { grid: b, rate: expected, position: timeAtBeat(b, startB + beatsB * fraction) };
    if (lockStep(idle, { at: 0, ref, own, expected, fold, canHold: true, snap: false, hand: false }).rate == null) return false;
  }
  return true;
}
