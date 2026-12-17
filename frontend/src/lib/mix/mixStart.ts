// Starting a mix session from a click: the deck loads happen inside the gesture (B then A), then the session starts.
import { useSyncExternalStore } from "react";
import type { DeckId, DeckSlots, LoadOptions } from "../player";
import type { SetTransition } from "../transitions/types";
import type { Track } from "../types";
import { dispatchMix, getMixSession, notifyMixSetChanged, startMixSession, subscribeMix, type MixSession } from "./mixSession";

/** A deck is playing a track outside the set, or a set mix is running (`session`): starting would replace it, so the
 *  button asks for a second press. */
export function shouldRequireSecondPress(
  slots: DeckSlots, playing: (deck: DeckId) => boolean, setTrackIds: ReadonlySet<number>, session?: MixSession,
): boolean {
  if (session?.mode === "set" && session.status !== "idle" && session.status !== "stopping") return true;
  return (["A", "B"] as const).some(d => {
    const t = slots[d].track;
    return t != null && playing(d) && !setTrackIds.has(t.id);
  });
}

export const SECOND_PRESS_MS = 5000;

/** «Πάτα ξανά για αντικατάσταση»: `confirm(now)` is true only for a press within 5 s of the previous one. */
export function createSecondPress() {
  let armedAt: number | null = null;
  return {
    confirm(now: number): boolean {
      if (armedAt != null && now - armedAt < SECOND_PRESS_MS) { armedAt = null; return true; }
      armedAt = now;
      return false;
    },
    reset() { armedAt = null; },
  };
}

export interface PreviewDeps {
  load(deck: DeckId, track: Track, opts?: LoadOptions): boolean;
  /** `unlockPlaybackAudio`, called inside the gesture. */
  unlock(): void;
  mixer(): { fx: Record<DeckId, { keylock: boolean; range: number }> };
}

const restoreOf = (mixer: PreviewDeps["mixer"]): MixSession["restore"] => {
  const { fx } = mixer();
  return { keylock: { A: fx.A.keylock, B: fx.B.keylock }, range: { A: fx.A.range, B: fx.B.range } };
};

export const AUTOMIX_NOW_TITLE = "Automix";

/** Adopt the track already on the deck. The feed supplies the next track. */
export function startAutomixNow(deps: Pick<PreviewDeps, "mixer">, { deck, track }: { deck: DeckId; track: Track }): void {
  startMixSession({
    mode: "set", setId: null, setTitle: AUTOMIX_NOW_TITLE, tracks: [track], transitions: [], startIndex: 0,
    restore: restoreOf(deps.mixer), endless: true, deck,
  });
}

/** Preview one transition on the decks: the outgoing track on A, the incoming on B, both paused; the conductor seeks
 *  A to 4 bars before the window, plays it and arms the transition. Not tied to a set (set edits never reach it). */
export function startTransitionPreview(deps: PreviewDeps, input: { from: Track; to: Track; transition: SetTransition }): void {
  deps.load("B", input.to, { play: false, placed: "deck" });
  deps.load("A", input.from, { play: false, placed: "deck" });
  deps.unlock();
  startMixSession({
    mode: "preview", setId: null, setTitle: "", tracks: [input.from, input.to], transitions: [input.transition], startIndex: 0,
    restore: restoreOf(deps.mixer),
  });
}

/** «Αναπαραγωγή ως μίξη»: the second track on B (paused), then the first on A (playing; a two-deck load unlocks the
 *  audio inside this gesture), then the set session; the conductor pre-loads every later track itself.
 *  `startIndex` («Μίξη set από εδώ»): the mix starts at that row and needs one row after it. */
export function startSetMix(
  deps: Pick<PreviewDeps, "load" | "mixer">,
  input: { setId: number; setTitle: string; tracks: Track[]; transitions: SetTransition[]; startIndex?: number },
): void {
  const startIndex = Math.max(0, input.startIndex ?? 0);
  const first = input.tracks[startIndex], second = input.tracks[startIndex + 1];
  if (!first || !second) return;
  loadPair(deps, first, second);
  startMixSession({
    mode: "set", setId: input.setId, setTitle: input.setTitle, tracks: input.tracks, transitions: input.transitions, startIndex,
    restore: restoreOf(deps.mixer),
  });
}

/** The first pair of a mix: the second track on B (paused), then the first on A (playing). */
function loadPair(deps: Pick<PreviewDeps, "load">, first: Track, second: Track): void {
  deps.load("B", second, { play: false, placed: "deck" });
  deps.load("A", first, { play: true, placed: "deck" });
}

/** «Αυτόματη μίξη»: a list (no saved set) on the two decks, as startSetMix loads it. False with fewer than two tracks. */
export function startListMix(
  deps: Pick<PreviewDeps, "load" | "mixer">,
  input: { title: string; tracks: Track[]; transitions: SetTransition[]; plain: boolean; endless?: boolean },
): boolean {
  const [first, second] = input.tracks;
  if (!first || !second) return false;
  loadPair(deps, first, second);
  startMixSession({
    mode: "set", setId: null, setTitle: input.title, tracks: input.tracks, transitions: input.plain ? [] : input.transitions,
    startIndex: 0, restore: restoreOf(deps.mixer), plain: input.plain, endless: input.endless,
  });
  return true;
}

/** A removal from the collection reaches a running list mix (its queue is its own; ids are given out again). */
export function dropFromListMix(trackIds: readonly number[]): void {
  const s = getMixSession();
  if (s.mode !== "set" || s.setId !== null || s.status === "idle" || s.status === "stopping") return;
  const gone = new Set(trackIds);
  const rest = s.queue.slice(s.index);
  if (!rest.some(q => gone.has(q.trackId))) return;
  const kept = rest.filter(q => !gone.has(q.trackId));
  dispatchMix({ type: "setChanged", tracks: kept.map(q => q.track), transitions: kept.flatMap(q => (q.transition ? [q.transition] : [])) });
}

/** The header button's state for one set: a running set session for it, one winding down (restoring key lock), or none. */
export function setMixState(s: MixSession, setId: number | null): "idle" | "active" | "stopping" {
  if (setId === null || s.mode !== "set" || s.setId !== setId || s.status === "idle") return "idle";
  return s.status === "stopping" ? "stopping" : "active";
}
/** Re-renders only when the state for this set changes, not on every countdown tick. */
export const useSetMixState = (setId: number | null) => {
  const read = () => setMixState(getMixSession(), setId);
  return useSyncExternalStore(subscribeMix, read, read);
};

/** An edit of the set as the Set Builder saw it (add, reorder, removal, a saved or reset transition): committed (with the
 *  set's order and transitions) or failed (409, network). */
export type SetMutationResult =
  | { ok: true; setId: number; tracks: Track[]; transitions: SetTransition[] }
  | { ok: false; error: unknown };

/** Only a committed edit reaches a running mix of that set (its queue is rebuilt from the new order, or the mix stops
 *  when the playing track was removed); a failed one never does. */
export function afterSetMutation(result: SetMutationResult): void {
  if (result.ok) notifyMixSetChanged(result.setId, result.tracks, result.transitions);
}
