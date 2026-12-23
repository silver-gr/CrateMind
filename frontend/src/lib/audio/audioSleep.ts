/**
 * When the shared AudioContext sleeps. A running context costs CPU and memory even on silence, so after 30 s in a row with
 * nothing that needs sound it is suspended, also when it only started at launch. In doubt it stays awake.
 *
 * It wakes at once on anything that asks for sound (unlockPlaybackAudio: every play, load, REC, VST3 and mix start), on a deck
 * that starts, on an effect that is switched on (some sound by themselves on a stopped deck; from then on the master's level
 * decides), on any controller message and on a press inside the decks, so the press that makes sound finds it running.
 * The same check every half second is the net under those: a need seen while asleep wakes it. The context's clock stands
 * still meanwhile, and every schedule is made from it, so nothing falls due during the sleep.
 */
import { getFxRack, subscribe as subscribeFxRack } from "../fxRack";
import { subscribeDeckPlayState, getDeckPlayState } from "../lastPlayingDeck";
import { masterHostInUse } from "../masterHost";
import { FLX4_MIDI_EVENT } from "../midiFlx4";
import { deckTransportOf, transportOwnerOf } from "../mix/deckTransport";
import { getMixSession } from "../mix/mixSession";
import { isWindowOpen } from "../openWindows";
import * as playback from "../playbackAudio";
import { getPref } from "../prefs";
import { recordingActive } from "../recorder";
import { openMasterEar, type MasterEar } from "./masterBus";

export const CHECK_MS = 500;
/** Counted in checks, not on a clock: a throttled or sleeping page only makes the wait longer. */
export const SLEEP_AFTER_CHECKS = 30_000 / CHECK_MS;
/** -100 dBFS: an effect that rings louder than this keeps the engine awake. */
export const QUIET_PEAK = 1e-5;
/** The dock (decks and mixer), the lanes' panel and the decks of «Μία οθόνη»: a press there may be about to make sound, one elsewhere is not. */
const DECKS = "[data-dock-sides], [data-deck-view-panel], [data-one-decks]";

/** What needs a running engine right now; any one of them keeps it awake, and wakes it. */
export interface AudioNeeds {
  /** A deck plays, previews its cue, or waits to start (so also a start queued on the other deck, which must be playing). */
  playing: boolean;
  loading: boolean;
  seeking: boolean;
  /** The pointer is held down on the decks: a scrub on the lane, a knob, a held Cue. */
  held: boolean;
  /** Any `<audio>` on the page plays (the previews in the link pages). */
  element: boolean;
  recording: boolean;
  host: boolean;
  /** A set mix, Automix or a transition preview (the transition editor's too). */
  mixing: boolean;
  /** An armed or running transition holds a deck. */
  owned: boolean;
  /** Settings is open with the test tools shown, so the headphone check may be on screen (leaving it stops its tone). */
  probe: boolean;
}

export interface SleepState {
  running: boolean;
  asleep: boolean;
  needs: AudioNeeds;
  /** The master's loudest sample since the last check. */
  peak: number;
  /** Quiet checks in a row so far. */
  quiet: number;
}

export function sleepStep({ running, asleep, needs, peak, quiet }: SleepState): { quiet: number; action: "sleep" | "wake" | null } {
  const needed = Object.values(needs).some(Boolean);
  if (asleep) return { quiet: 0, action: needed ? "wake" : null };
  // Stopped without being asleep: a lost device, which playbackAudio's recover() handles.
  if (!running || needed || !(peak <= QUIET_PEAK)) return { quiet: 0, action: null };
  return quiet + 1 >= SLEEP_AFTER_CHECKS ? { quiet: 0, action: "sleep" } : { quiet: quiet + 1, action: null };
}

export function readNeeds(held: boolean): AudioNeeds {
  const decks = [deckTransportOf("A"), deckTransportOf("B")];
  return {
    playing: decks.some(t => t !== null && t.playing && !t.media?.ended),
    loading: decks.some(t => t !== null && t.trackId !== null && !t.ready && !t.media?.error),
    seeking: decks.some(t => t?.media?.seeking === true),
    held,
    element: Array.from(document.getElementsByTagName("audio")).some(audio => !audio.paused && !audio.ended),
    recording: recordingActive(),
    host: masterHostInUse(),
    mixing: getMixSession().status !== "idle",
    owned: transportOwnerOf("A") !== null || transportOwnerOf("B") !== null,
    probe: getPref("testTools") && isWindowOpen("settings"),
  };
}

type Engine = Pick<typeof playback, "existingPlaybackContext" | "playbackAsleep" | "sleepPlaybackAudio" | "soundRequests" | "unlockPlaybackAudio">;

/** Mounted once, in AppShell (the parameters are for the tests). Returns its cleanup. */
export function installAudioSleep(read: (held: boolean) => AudioNeeds = readNeeds, engine: Engine = playback): () => void {
  const { existingPlaybackContext, playbackAsleep, sleepPlaybackAudio, soundRequests, unlockPlaybackAudio } = engine;
  let quiet = 0;
  let held = false;
  let seen = soundRequests();
  let ear: MasterEar | null = null;

  const wake = () => {
    quiet = 0;
    if (playbackAsleep()) void unlockPlaybackAudio().catch(() => {});
  };
  const check = () => {
    const ctx = existingPlaybackContext();
    if (!ctx) return;
    if (soundRequests() !== seen) { seen = soundRequests(); quiet = 0; }
    const needs = read(held);
    const running = ctx.state === "running" && !playbackAsleep();
    if (running && !Object.values(needs).some(Boolean)) ear ??= openMasterEar(ctx);
    else { ear?.close(); ear = null; }
    const step = sleepStep({ running, asleep: playbackAsleep(), needs, peak: ear?.peak() ?? 0, quiet });
    quiet = step.quiet;
    if (step.action === "wake") wake();
    else if (step.action === "sleep") { ear?.close(); ear = null; sleepPlaybackAudio(); }
  };

  const onDown = (e: Event) => {
    held = e.target instanceof Element && e.target.closest(DECKS) !== null;
    if (held) wake();
  };
  const onUp = () => { if (held) { held = false; quiet = 0; } };
  const onPlayState = () => { const { playing } = getDeckPlayState(); if (playing.A || playing.B) wake(); };

  const onFx = () => { const { A, B } = getFxRack().decks; if (A.on || B.on) wake(); };

  const listeners: [string, (e: Event) => void][] = [
    ["cratemind:midi", wake], [FLX4_MIDI_EVENT, wake], ["pointerdown", onDown], ["pointerup", onUp], ["pointercancel", onUp],
  ];
  for (const [type, fn] of listeners) window.addEventListener(type, fn, { capture: true, passive: true });
  const unsubscribe = [subscribeDeckPlayState(onPlayState), subscribeFxRack(onFx)];
  const timer = setInterval(check, CHECK_MS);
  return () => {
    clearInterval(timer);
    for (const off of unsubscribe) off();
    for (const [type, fn] of listeners) window.removeEventListener(type, fn, { capture: true });
    ear?.close();
  };
}
