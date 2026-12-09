// «Now playing» for streams (OBS): which track is heard on the master, and when to tell the backend, which writes
// now-playing.txt and now-playing.json into the export folder (backend/app/services/now_playing.py). Pure; the hook
// lib/useNowPlaying.ts samples the decks once a second, as the play history does, and nothing runs with the switch off.
import { AUDIBLE_GAIN } from "./playHistory";
import type { DeckId } from "./player";

/** A deck must lead the master this long before it is announced: a short cue-in or a fader slip never is. */
export const NOW_PLAYING_HOLD_MS = 3_000;
/** A tick never counts more than this (a sleep/wake gap or a throttled timer). */
export const NOW_PLAYING_MAX_TICK_MS = 2_000;

export const NOW_PLAYING_TITLE = "Now playing για streams";
export const NOW_PLAYING_LABEL = "Γράψε το track που ακούγεται σε αρχεία για OBS";
export const NOW_PLAYING_HELP = "Κάθε φορά που αλλάζει το track που ακούγεται στο master, γράφονται δύο αρχεία στον φάκελο εξαγωγών: "
  + "το now-playing.txt με «Καλλιτέχνης - Τίτλος», όπως τα δείχνουν οι λίστες, και το now-playing.json με BPM, key, deck "
  + "και ώρα έναρξης. Στο OBS διάλεξε «Text» με «Read from file». Τίποτα δεν φεύγει από τον υπολογιστή.";
export const NOW_PLAYING_FAILED = "Το now playing δεν γράφτηκε";

/** One deck at one tick: its slot's track and load token, the registry's track, play state and gain on the master. */
export type NowPlayingSample = {
  deck: DeckId;
  trackId: number | null;
  token: number;
  regTrackId: number | null;
  playing: boolean;
  /** The deck's gain on the master (faders and crossfader); 1 for a single deck. */
  gain: number;
};

type Candidate = { deck: DeckId; token: number; trackId: number };

export type NowPlayingState = {
  /** What was announced last (null: nothing yet). */
  shown: Candidate | null;
  /** The deck that leads now but is not announced yet, since when, and for how long it has led. */
  pending: (Candidate & { since: number; heldMs: number }) | null;
};

export type NowPlayingWrite = { trackId: number; deck: DeckId; startedAt: number };

export const emptyNowPlaying = (): NowPlayingState => ({ shown: null, pending: null });

const same = (a: Candidate | null, b: Candidate | null) =>
  !!a && !!b && a.deck === b.deck && a.token === b.token && a.trackId === b.trackId;

/**
 * One tick. The heard decks are those playing their slot's track at an audible gain (`counting` is false on /tag, where
 * the play history counts nothing either); the leader is the loudest, the one already announced on a tie. A new leader
 * is announced once it has led for `NOW_PLAYING_HOLD_MS`, with the time it began to lead. Silence (both decks paused or
 * faded out) announces nothing and keeps the last line, as a stream overlay should. Off, nothing is kept or written.
 */
export function stepNowPlaying(state: NowPlayingState, samples: NowPlayingSample[], now: number, dtMs: number,
  enabled: boolean, counting = true): { state: NowPlayingState; write: NowPlayingWrite | null } {
  if (!enabled) return { state: emptyNowPlaying(), write: null };
  const heard = samples.filter(sample => counting && sample.playing && sample.trackId !== null
    && sample.regTrackId === sample.trackId && sample.gain >= AUDIBLE_GAIN);
  let leader: NowPlayingSample | null = null;
  for (const sample of heard) {
    if (!leader || sample.gain > leader.gain
      || (sample.gain === leader.gain && state.shown?.deck === sample.deck)) leader = sample;
  }
  if (!leader) return { state: { ...state, pending: null }, write: null };
  const candidate: Candidate = { deck: leader.deck, token: leader.token, trackId: leader.trackId as number };
  if (same(state.shown, candidate)) return { state: { ...state, pending: null }, write: null };
  const step = Math.min(Math.max(dtMs, 0), NOW_PLAYING_MAX_TICK_MS);
  const pending = state.pending && same(state.pending, candidate)
    ? { ...state.pending, heldMs: state.pending.heldMs + step }
    : { ...candidate, since: now, heldMs: 0 };
  if (pending.heldMs < NOW_PLAYING_HOLD_MS) return { state: { ...state, pending }, write: null };
  return {
    state: { shown: candidate, pending: null },
    write: { trackId: candidate.trackId, deck: candidate.deck, startedAt: pending.since },
  };
}
