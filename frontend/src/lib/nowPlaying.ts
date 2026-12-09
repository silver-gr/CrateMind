// «Now playing» for streams (OBS): which track is heard on the master, and when to tell the backend, which writes
// now-playing.txt and now-playing.json into the export folder (backend/app/services/now_playing.py). Pure; the hook
// lib/useNowPlaying.ts samples the decks once a second, as the play history does, and nothing runs with the switch off.
import { AUDIBLE_GAIN } from "./playHistory";
import type { DeckId } from "./player";

/** A deck must lead the master this long before it is announced: a short cue-in or a fader slip never is. */
export const NOW_PLAYING_HOLD_MS = 3_000;
/** How often the hook samples the decks; never under the backend's one write a second (`MIN_GAP_S`). */
export const NOW_PLAYING_TICK_MS = 1_000;
/** A tick never counts more than this (a sleep/wake gap or a throttled timer). */
export const NOW_PLAYING_MAX_TICK_MS = 2_000;

export const NOW_PLAYING_TITLE = "Now playing για streams";
export const NOW_PLAYING_LABEL = "Γράψε το track που ακούγεται σε αρχεία για OBS";
export const NOW_PLAYING_HELP = "Κάθε φορά που αλλάζει το κομμάτι που ακούγεται στο master, γράφονται δύο αρχεία στον φάκελο εξαγωγών: "
  + "το now-playing.txt με «Καλλιτέχνης - Τίτλος», όπως τα δείχνουν οι λίστες, και το now-playing.json με BPM, key, deck "
  + "και ώρα έναρξης. Σε μια μετάβαση του set, που δεν κουνάει τα faders, το νέο κομμάτι γράφεται λίγα δευτερόλεπτα μετά το τέλος της. "
  + "Στο OBS διάλεξε «Text» με «Read from file». Τίποτα δεν φεύγει από τον υπολογιστή.";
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

const asCandidate = (sample: NowPlayingSample): Candidate => ({ deck: sample.deck, token: sample.token, trackId: sample.trackId as number });

const same = (a: Candidate | null, b: Candidate | null) =>
  !!a && !!b && a.deck === b.deck && a.token === b.token && a.trackId === b.trackId;

/** On a tie in gain: the track already announced first, then the one already waiting, so a tie never restarts a hold. */
const tieRank = (state: NowPlayingState, sample: NowPlayingSample) =>
  same(state.shown, asCandidate(sample)) ? 2 : same(state.pending, asCandidate(sample)) ? 1 : 0;

/**
 * One tick. The heard decks are those playing their slot's track at an audible gain (`counting` is false on /tag, where
 * the play history counts nothing either); the leader is the loudest; on a tie, the one already announced, then the one already waiting. A new leader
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
      || (sample.gain === leader.gain && tieRank(state, sample) > tieRank(state, leader))) leader = sample;
  }
  if (!leader) return { state: { ...state, pending: null }, write: null };
  const candidate = asCandidate(leader);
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

/** How many times the sender tries one write that failed for another reason (an OSError's 409, a 500) before it gives up
 * and warns: one attempt per tick, so a file OBS or an antivirus held open for a moment still gets the new line. */
export const NOW_PLAYING_TRIES = 3;

/**
 * The hook's sender: one write in flight, the newest write queued. A write refused before anything was written (429
 * within a second of the last, 409 `dataset_busy` during a library exchange) stays queued and `flush` (every tick) sends
 * it again; any other failure is tried again on the next ticks, `NOW_PLAYING_TRIES` attempts in all, then dropped with
 * one warning, said again only after a write went through. After `cancel` (the switch turned off) nothing more is sent
 * or said.
 */
export function createNowPlayingSender(send: (write: NowPlayingWrite) => Promise<unknown>, warn: (message: string) => void) {
  let queued: NowPlayingWrite | null = null;
  let failures = 0;
  let sending = false;
  let warned = false;
  let cancelled = false;
  const flush = () => {
    if (cancelled || sending || !queued) return;
    const write = queued;
    sending = true;
    send(write).then(() => {
      if (queued === write) queued = null;
      warned = false;
    }, cause => {
      const { status, code, message } = cause as { status?: number; code?: string; message?: string };
      if (status === 429 || code === "dataset_busy" || queued !== write) return;
      failures += 1;
      if (failures < NOW_PLAYING_TRIES) return;
      queued = null;
      if (!warned && !cancelled) { warned = true; warn(`${NOW_PLAYING_FAILED}: ${message ?? ""}`); }
    }).finally(() => { sending = false; });
  };
  return {
    queue(write: NowPlayingWrite) { queued = write; failures = 0; flush(); },
    flush,
    cancel() { cancelled = true; queued = null; },
  };
}
