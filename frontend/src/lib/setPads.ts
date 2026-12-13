// The status bank's Shift layer (Shift + SAMPLE pads): pads 1-5 rate the transition into the deck's track from the track
// played before it, pad 6 adds the deck's track to the active set (the set open last in «Χτίσιμο set»). Existing routes only.
import { readActiveSet, type ActiveSet } from "./activeSet";
import { api } from "./api";
import { deckTransportOf } from "./mix/deckTransport";
import { playEndMs, playStartMs } from "./playHistory";
import type { DeckId } from "./player";
import type { PlayHistoryEntry } from "./types";
import { toast } from "sonner";

/** Two plays further apart than this are not one after the other in a set (the history page's session gap). */
export const PAIR_GAP_MS = 30 * 60_000;

/**
 * The track played before `trackId`, from the play history (newest first): the play just before this track's own fresh
 * play, or, while this load has not been logged yet (a play is logged after 30 s of sound), the newest play. null when
 * that play is of the same track or too old to be the track mixed out of.
 */
export function previousPlay(plays: readonly PlayHistoryEntry[], trackId: number, nowMs: number, gapMs = PAIR_GAP_MS): PlayHistoryEntry | null {
  const own = plays.findIndex(play => play.track_id === trackId && nowMs - playEndMs(play) <= gapMs);
  const before = own >= 0 ? plays[own + 1] : plays[0];
  if (!before || before.track_id === trackId) return null;
  const apart = own >= 0 ? playStartMs(plays[own]) - playEndMs(before) : nowMs - playEndMs(before);
  return apart <= gapMs ? before : null;
}

type Toasts = { success(message: string): void; error(message: string): void; info(message: string): void };
export type SetPadIo = {
  trackId: (deck: DeckId) => number | null;
  plays: () => Promise<PlayHistoryEntry[]>;
  createPairNote: (body: { from_track_id: number; to_track_id: number; rating: number }) => Promise<unknown>;
  activeSet: () => ActiveSet | null | Promise<ActiveSet | null>;
  setTrackIds: (setId: number) => Promise<number[]>;
  addSetTrack: (setId: number, trackId: number) => Promise<unknown>;
  now: () => number;
  toast: Toasts;
  /** Tells Set Builder to reload its pair notes. */
  emit: () => void;
};

const liveIo: SetPadIo = {
  trackId: deck => deckTransportOf(deck)?.trackId ?? null,
  plays: async () => (await api.historyList()).plays,
  createPairNote: body => api.createPairNote(body),
  activeSet: readActiveSet,
  setTrackIds: async setId => (await api.getSet(setId)).tracks.map(row => row.track.id),
  addSetTrack: (setId, trackId) => api.addSetTrack(setId, trackId),
  now: () => Date.now(),
  toast: { success: message => { toast.success(message); }, error: message => { toast.error(message); }, info: message => { toast.info(message); } },
  emit: () => { window.dispatchEvent(new CustomEvent("cratemind:pair-note")); },
};

/** Shift + pad 1-5: `rating` (1..5) for the pair previous track → the deck's track. Only the rating is sent, so an
 * existing note keeps its text and type (the pair note the Set Builder writes, and the suggestions' pair memory reads). */
export async function ratePreviousTransition(deck: DeckId, rating: number, io: SetPadIo = liveIo): Promise<boolean> {
  const trackId = io.trackId(deck);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return false;
  if (trackId === null) { io.toast.info(`Βαθμολογία μετάβασης: το Deck ${deck} δεν έχει κομμάτι.`); return false; }
  try {
    const before = previousPlay(await io.plays(), trackId, io.now());
    if (!before) { io.toast.info("Βαθμολογία μετάβασης: το ιστορικό δεν έχει προηγούμενο κομμάτι για αυτό το deck. Δεν γράφτηκε τίποτα."); return false; }
    if (io.trackId(deck) !== trackId) return false; // the deck was loaded again meanwhile
    await io.createPairNote({ from_track_id: before.track_id, to_track_id: trackId, rating });
    io.toast.success(`Μετάβαση από «${before.track.title || before.track.file_name}» στο κομμάτι του Deck ${deck}: ${rating}/5`);
    io.emit();
    return true;
  } catch {
    io.toast.error("Η βαθμολογία μετάβασης δεν αποθηκεύτηκε.");
    return false;
  }
}

/** Shift + pad 6: the deck's track goes to the end of the active set, unless it is already in it. */
export async function addDeckTrackToActiveSet(deck: DeckId, io: SetPadIo = liveIo): Promise<boolean> {
  const trackId = io.trackId(deck);
  if (trackId === null) { io.toast.info(`Προσθήκη στο set: το Deck ${deck} δεν έχει κομμάτι.`); return false; }
  try {
    const set = await io.activeSet();
    if (!set) { io.toast.info("Προσθήκη στο set: δεν υπάρχει set. Φτιάξε ένα με «Νέο set» στα Αρχεία. Δεν γράφτηκε τίποτα."); return false; }
    if ((await io.setTrackIds(set.id)).includes(trackId)) { io.toast.info(`Το κομμάτι του Deck ${deck} υπάρχει ήδη στο «${set.title}». Δεν προστέθηκε ξανά.`); return false; }
    await io.addSetTrack(set.id, trackId);
    io.toast.success(`Το κομμάτι του Deck ${deck} προστέθηκε στο τέλος του «${set.title}»`);
    return true;
  } catch {
    io.toast.error("Δεν ήταν δυνατή η προσθήκη στο set");
    return false;
  }
}
