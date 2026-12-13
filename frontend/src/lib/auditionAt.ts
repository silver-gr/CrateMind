// «Ακρόαση από το σημείο»: a plain click on a Library row's «Κυματομορφή» strip auditions that track from the clicked time,
// through the decks' own routing. The track is never loaded to play at once: on the `<audio>` element an autoplay load can
// sound from 0:00 before its `loadedmetadata` is handled, and a late tick drops a start-point seek silently. So it is loaded
// paused (`placed: "seek"`), the waiter seeks once the source is ours and ready, reads the position back, and only then
// plays. In two-deck mode, while any deck plays, a click never starts sound, never replaces a loaded deck and never seeks
// the playing deck.
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { routePlay, usePlayer, getLastActiveDeck, type DeckId, type DeckSlots, type LoadOptions } from "./player";
import { deckTransportOf, transportOwnerOf } from "./mix/deckTransport";
import { getMixSession } from "./mix/mixSession";
import { getMixer, isTwoDeck } from "./mixer";
import { getPref } from "./prefs";
import { unlockPlaybackAudio } from "./playbackAudio";
import { stripTime } from "./waveStrip";
import type { Track } from "./types";

export type DeckFacts = { ready: boolean; failed: boolean; playing: boolean; owned: boolean };
/** move: a playing deck is only moved; cue: seek, stay paused; play: seek, then play. */
export type AuditionMode = "move" | "cue" | "play";
export type AuditionPlan =
  | { kind: "seek"; deck: DeckId; mode: AuditionMode }
  | { kind: "load"; deck: DeckId; mode: "cue" | "play" }
  | { kind: "refuse"; why: "mixing" | "owned" | "live" | "occupied" | "both"; deck?: DeckId };

const other = (deck: DeckId): DeckId => (deck === "A" ? "B" : "A");

/** Where a strip click goes (rules R1–R5). */
export function auditionPlan(
  trackId: number,
  s: { twoDeck: boolean; mixing: boolean; slots: DeckSlots; decks: Record<DeckId, DeckFacts>; lastActive: DeckId | null },
): AuditionPlan {
  const holds = (d: DeckId) => s.slots[d].track?.id === trackId;
  // R1
  if (s.mixing) return { kind: "refuse", why: "mixing" };
  // R2: single deck, deck A only.
  if (!s.twoDeck) {
    const a = s.decks.A;
    if (a.owned) return { kind: "refuse", why: "owned", deck: "A" };
    if (holds("A") && !a.failed) return { kind: "seek", deck: "A", mode: a.playing ? "move" : "play" };
    return { kind: "load", deck: "A", mode: "play" };
  }
  const playingA = s.decks.A.playing, playingB = s.decks.B.playing;
  // R3: two decks, neither playing.
  if (!playingA && !playingB) {
    const holding = (["A", "B"] as const).filter(d => holds(d) && !s.decks[d].owned);
    const d = holding.length === 2 ? (s.lastActive === "A" ? "B" : "A") : holding[0];
    if (d) return s.decks[d].failed ? { kind: "load", deck: d, mode: "play" } : { kind: "seek", deck: d, mode: "play" };
    const route = routePlay(s.slots, () => false, s.lastActive, true)!;
    if (s.decks[route.deck].owned) return { kind: "refuse", why: "owned", deck: route.deck };
    return { kind: "load", deck: route.deck, mode: "play" };
  }
  // R5
  if (playingA && playingB) return { kind: "refuse", why: "both" };
  // R4: exactly one playing.
  const p: DeckId = playingA ? "A" : "B";
  const o = other(p);
  if (holds(p)) return { kind: "refuse", why: "live", deck: p };
  if (s.decks[o].owned) return { kind: "refuse", why: "owned", deck: o };
  if (holds(o)) return s.decks[o].failed ? { kind: "load", deck: o, mode: "cue" } : { kind: "seek", deck: o, mode: "cue" };
  if (s.slots[o].track === null) return { kind: "load", deck: o, mode: "cue" };
  return { kind: "refuse", why: "occupied", deck: o };
}

/** The toast of a refusal. */
export function refusalText(plan: Extract<AuditionPlan, { kind: "refuse" }>): string {
  switch (plan.why) {
    case "live": return `Το Deck ${plan.deck} παίζει αυτό το κομμάτι — άλλαξε θέση από το deck`;
    case "occupied": return `Το Deck ${plan.deck} έχει ήδη κομμάτι — δεν αντικαταστάθηκε όσο παίζει το Deck ${plan.deck ? other(plan.deck) : ""}`;
    case "both": return "Και τα δύο decks παίζουν";
    default: return "Τρέχει μίξη — η ακρόαση από τη λίστα δεν είναι διαθέσιμη";
  }
}

export interface AuditionEnv {
  /** As of the click. */
  slots: DeckSlots;
  load(deck: DeckId, track: Track, opts?: LoadOptions): boolean;
  /** The slot's PRESENT token (kept current by the hook). */
  token(deck: DeckId): number;
  /** Audio unlock, inside the click. */
  unlock(twoDeck: boolean): void;
  toast(text: string): void;
}

const POLL_MS = 50;
const WAIT_MAX_MS = 60_000;
const LANDED_S = 0.05;
const END_ROOM_S = 2;
const SEEK_TRIES = 20;
let run = 0;

/** Ends a pending audition wait (the deck keeps what it loaded, cued). */
export function cancelAudition(): void { run += 1; }

export function runAudition(track: Track, seconds: number, env: AuditionEnv): AuditionPlan {
  const twoDeck = isTwoDeck(getMixer().midiConnected, env.slots.B.track);
  const facts = (d: DeckId): DeckFacts => {
    const t = deckTransportOf(d);
    const ours = t?.trackId === env.slots[d].track?.id && env.slots[d].track !== null;
    return {
      ready: ours && Boolean(t?.ready),
      failed: ours && Boolean(t?.media?.error),
      playing: t?.playing ?? false,
      owned: transportOwnerOf(d) !== null,
    };
  };
  const plan = auditionPlan(track.id, {
    twoDeck, mixing: getMixSession().status !== "idle", slots: env.slots,
    decks: { A: facts("A"), B: facts("B") }, lastActive: getLastActiveDeck(),
  });
  if (plan.kind === "refuse") { env.toast(refusalText(plan)); return plan; }
  if (plan.mode === "play") env.unlock(twoDeck);
  const want = env.slots[plan.deck].token + (plan.kind === "load" ? 1 : 0);
  if (plan.kind === "load" && !env.load(plan.deck, track, { play: false, placed: "seek" })) return plan;
  startAt(plan.deck, track.id, seconds, plan.mode, want, plan.kind === "load", env);
  return plan;
}

function startAt(deck: DeckId, trackId: number, seconds: number, start: AuditionMode, want: number, loaded: boolean, env: AuditionEnv): void {
  const mine = ++run;   // the latest click wins: a newer audition on either deck ends an earlier wait
  const began = Date.now();
  let mode = start;
  let tries = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let done = false;
  const stop = () => { done = true; if (timer !== null) clearInterval(timer); };
  const tick = () => {
    if (done) return;
    if (mine !== run || Date.now() - began > WAIT_MAX_MS) { stop(); return; }
    const token = env.token(deck);
    if (token > want) { stop(); return; }   // a later load took the deck
    if (token < want) return;               // the page has not shown our load yet
    if (transportOwnerOf(deck) !== null || getMixSession().status !== "idle") { stop(); return; }
    const t = deckTransportOf(deck);
    if (!t || t.trackId !== trackId || !t.ready) return;   // wait; an errored source runs into the timeout
    const at = t.duration > 0 ? Math.min(seconds, Math.max(0, t.duration - END_ROOM_S)) : seconds;
    if (mode === "move") { t.seekTo(at); stop(); return; }
    if (t.playing) { stop(); return; }   // someone started the deck meanwhile: their press stands
    // A deck started on the other side during the wait never gets this track started over it.
    if (mode === "play" && deckTransportOf(other(deck))?.playing) mode = "cue";
    if (Math.abs(t.position() - at) > LANDED_S) {
      tries += 1;
      if (tries > SEEK_TRIES) { env.toast("Η ακρόαση από το σημείο δεν ξεκίνησε"); stop(); return; }
      t.seekTo(at);
      // MiniPlayer's seekTo returns silently when its source is not current, so the read-back is the proof.
      if (Math.abs(t.position() - at) > LANDED_S) return;
    }
    if (mode === "play") t.play();
    else {
      const clock = stripTime({ duration: at }, 1);
      env.toast(loaded ? `Φορτώθηκε στο Deck ${deck} στο ${clock}` : `Deck ${deck} στο ${clock}`);
    }
    stop();
  };
  timer = setInterval(tick, POLL_MS);
  tick();   // a click on a ready deck acts inside the gesture
}

/** The Library's strip click: audition `track` from `seconds`. Leaving the Library ends a pending audition. */
export function useAuditionAt(): (track: Track, seconds: number) => void {
  const { slots, load } = usePlayer();
  const live = useRef({ slots, load });
  live.current = { slots, load };
  useEffect(() => cancelAudition, []);
  return useCallback((track: Track, seconds: number) => {
    runAudition(track, seconds, {
      slots: live.current.slots,
      load: (d, t, o) => live.current.load(d, t, o),
      token: d => live.current.slots[d].token,
      unlock: twoDeck => { if (getPref("autoGain") || getPref("audioLimiter") || twoDeck) void unlockPlaybackAudio().catch(() => {}); },
      toast: text => { toast.info(text); },
    });
  }, []);
}
