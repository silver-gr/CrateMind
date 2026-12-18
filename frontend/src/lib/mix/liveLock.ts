// Until when a save in «Επεξεργασία μετάβασης» still reaches the mix that plays this set. A saved row changes the pair's
// plan until the conductor arms it (`armDeadline`); from then on the armed pair plays out as it was, and the save is for
// the next time. The strip's brackets lock earlier, at LIVE_EDGE_LEAD_S: a drag there acts at once, with no save.
import type { SetTransition } from "../transitions/types";
import { liveSession, useLiveSample, type LiveDeck } from "./liveBrackets";
import { armDeadline, getMixSession, subscribeMix, useMixSession, type MixSession } from "./mixSession";

export type LockPair = { setId: number; from: number; to: number };
/** `open`: a save in the next `leftS` seconds is heard now. `passed`: the draft's window starts too close, or behind what
 *  plays. `locked`: the pair plays as it was saved. `atS`: the cut-off on the outgoing track, in its own seconds. */
export type LiveLock = { state: "open" | "passed" | "locked"; leftS: number; atS: number | null };

/** The countdown ends this early, since a save is two local requests away from the mix (the save, then the set's rows).
 *  `locked` is never early: it says what the mix did. */
export const SAVE_MARGIN_S = 1;
const SAVED_WAIT_MS = 2000;

/** A running mix of this set plays `from` now and `to` next. */
const holds = (s: MixSession, pair: LockPair): boolean =>
  liveSession(s) && s.setId === pair.setId && s.queue[s.index]?.trackId === pair.from && s.queue[s.index + 1]?.trackId === pair.to;
/** The pair plays out as planned whatever its row says; `forceCut`: the next track was late, so the hand-over is a cut. */
const committed = (s: MixSession): boolean => s.status === "armed" || s.status === "transitioning" || s.forceCut;

/** Null while no mix of this set is about to play this pair, or while the moment is unknown (a pause, a loop, a replan).
 *  `draftStartS`: where an unsaved draft's window starts on the outgoing track; null for none, and for a cut. */
export function liveLock(s: MixSession, pair: LockPair, now: number, out: LiveDeck | null, draftStartS: number | null): LiveLock | null {
  if (!holds(s, pair)) return null;
  const w = s.window;
  const rate = out && out.rate > 0 ? out.rate : 1;
  const leadS = -armDeadline(0, w?.kind === "mix" ? w.windowAudioS : 0);
  const atS = w && (w.kind === "mix" ? w.outStartS : w.outEndS) - leadS * rate;
  const locked: LiveLock = { state: "locked", leftS: 0, atS };
  if (committed(s)) return locked;
  if (w == null || s.transitionAt == null) return null;
  const leftS = s.transitionAt - leadS - now;
  if (leftS <= 0) return locked;
  const draftLeftS = draftStartS == null || !out ? leftS : (draftStartS - out.positionS) / rate - leadS;
  if (draftLeftS <= 0) return { state: "passed", leftS: 0, atS };
  return { state: "open", leftS: Math.max(0, Math.min(leftS, draftLeftS) - SAVE_MARGIN_S), atS };
}

/**
 * Whether a saved (or reset) row is heard in this play, asked of the mix itself: true once its queue took the row before
 * the pair was armed, false when it was armed, handed over or stopped first, or never read the row. True with no mix of
 * this pair. Call it after the row is announced, or with nothing to wait for it waits `SAVED_WAIT_MS`.
 */
export function savedInTime(pair: LockPair, row: Pick<SetTransition, "updated_at">): Promise<boolean> {
  if (!holds(getMixSession(), pair)) return Promise.resolve(true);
  return new Promise(resolve => {
    const done = (inTime: boolean) => { off(); clearTimeout(timer); resolve(inTime); };
    const read = () => {
      const s = getMixSession();
      if (!holds(s, pair)) done(false);
      else if (s.queue[s.index].transition?.updated_at === row.updated_at) done(!committed(s));
    };
    const off = subscribeMix(read);
    const timer = setTimeout(() => done(false), SAVED_WAIT_MS);
    read();
  });
}

/** On the shared 4 Hz reading. */
export function useLiveLock(pair: LockPair | null, draftStartS: number | null): LiveLock | null {
  const s = useMixSession();
  const { decks, now } = useLiveSample(pair !== null);
  return pair && now > 0 ? liveLock(s, pair, now, decks[s.currentDeck], draftStartS) : null;
}
