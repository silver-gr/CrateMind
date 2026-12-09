// What a track load does to its deck under Settings › Decks › «Φόρτωση». player.load calls `afterLoad` on every load.
// A load placed "deck" (deck rescue, a set mix or preview), a deck a transition owns and any load while a set mix runs are
// left alone; a load placed "seek" (Phrase Finder at a point) gets the reset but no start point. Every load, whatever its
// placing, ends the deck's key shift.
import { api } from "./api";
import { beatPosition, buildBeatGrid, gridBpm, timeAtBeat, type BeatGrid } from "./beatGrid";
import { release } from "./fxRack";
import type { MediaLike } from "./media";
import { deckTransportOf, transportOwnerOf } from "./mix/deckTransport";
import { getMixSession } from "./mix/mixSession";
import { resetDeckTone, setDeckKeyShift } from "./mixer";
import type { DeckId, LoadOptions } from "./player";
import { getPref, type LoadStartPoint } from "./prefs";
import { quantizeGrid } from "./quantize";
import { effectiveBpm } from "./tempo";
import type { Track, TrackCue } from "./types";

export type LoadContext = { placed: boolean; owned: boolean; mixing: boolean };

/** Pure: whether this load resets the deck's EQ, FILTER and FX. Off by default, and never for a placed or owned load. */
export function resetsOnLoad(on: boolean, ctx: LoadContext): boolean {
  return on && !ctx.placed && !ctx.owned && !ctx.mixing;
}

/** A beat this close before 0:00 (a djay anchor a few ms early) counts as at 0:00. */
const BEAT_SLACK_S = 0.02;

/**
 * Pure: where a loaded track starts, in seconds; 0 when the setting is «Αρχή αρχείου» or the track has no such point.
 * "cue": the earliest saved cue (entry or plain; an exit cue is where a track ends, never a start). "beat": the first beat
 * at or after 0:00 of the grid Sync would trust (`quantizeGrid`, with the deck's own tempo), on a beat list its first beat.
 */
export function loadStartSeconds(mode: LoadStartPoint, cues: readonly TrackCue[], grid: BeatGrid | null, bpm: number | null): number {
  if (mode === "cue") {
    const first = Math.min(...cues.filter(cue => cue.kind !== "exit").map(cue => cue.position_ms));
    return Number.isFinite(first) && first > 0 ? first / 1000 : 0;
  }
  if (mode === "beat") {
    const g = quantizeGrid(grid, gridBpm(grid, bpm) ?? bpm);
    if (!g) return 0;
    const from = g.kind === "list" ? Math.max(0, g.times[0]) : 0;
    return Math.max(0, timeAtBeat(g, Math.ceil(beatPosition(g, from - BEAT_SLACK_S))));
  }
  return 0;
}

/** The start point from the server, built the way the deck builds its grid (MiniPlayer: grid, entry cue, user downbeat). */
async function fetchStart(mode: LoadStartPoint, track: Track): Promise<number> {
  const bpm = effectiveBpm(track);
  const cues = await api.getTrackCues(track.id).catch(() => [] as TrackCue[]);
  if (mode !== "beat") return loadStartSeconds(mode, cues, null, bpm);
  const [dto, downbeat] = await Promise.all([
    api.getBeatGrid(track.id).catch(() => null),
    api.getTrackDownbeat(track.id).then(r => r.downbeat_s, () => null),
  ]);
  const entry = cues.find(cue => cue.kind === "entry")?.position_ms;
  return loadStartSeconds("beat", cues, buildBeatGrid(dto, bpm, entry != null ? entry / 1000 : null, downbeat), bpm);
}

const POLL_MS = 100;
const POLL_MAX_MS = 60_000;
/** A deck already further in than this was moved or started by someone: it is never jumped. */
const UNMOVED_S = 0.25;
const loads: Record<DeckId, number> = { A: 0, B: 0 };

/**
 * Seeks the deck to `start` once its new source is loaded, like deck rescue: on the source's `loadedmetadata`, which the
 * engine fires before it starts a play pressed during the decode, so an autoplay load starts there rather than jumping.
 * Gives up on a newer load, an owner, an error or after a minute; never moves a deck that has moved on.
 */
export function seekWhenLoaded(deck: DeckId, trackId: number, start: Promise<number>) {
  const gen = loads[deck];
  const started = Date.now();
  let target: number | null = null;
  let heard: MediaLike | null = null;
  let over = false;
  // The same track loaded again: the old source still reads ready until the deck reloads it, so wait for the reload.
  let fresh = deckTransportOf(deck)?.trackId !== trackId;
  const onMeta = () => { fresh = true; tick(); };
  const finish = () => {
    over = true;
    clearInterval(timer);
    heard?.removeEventListener("loadedmetadata", onMeta);
  };
  function tick() {
    if (over) return;
    const t = deckTransportOf(deck);
    const ours = t?.trackId === trackId;
    if (gen !== loads[deck] || transportOwnerOf(deck) || (ours && t.media?.error) || Date.now() - started > POLL_MAX_MS || target === 0) { finish(); return; }
    if (t?.media && t.media !== heard) { // the media changes when the engine falls back to the element
      heard?.removeEventListener("loadedmetadata", onMeta);
      heard = t.media;
      heard.addEventListener("loadedmetadata", onMeta);
    }
    if (!ours || !t.ready) { fresh = true; return; }
    if (target === null || !fresh) return;
    if (t.position() <= UNMOVED_S) t.seekTo(target);
    finish();
  }
  const timer = setInterval(tick, POLL_MS);
  start.then(s => { target = s; tick(); }, () => { target = 0; tick(); });
  setTimeout(tick, 0);
}

/** Called by player.load after a load went through. */
export function afterLoad(deck: DeckId, track: Track, placed: LoadOptions["placed"]): void {
  loads[deck] += 1; // any load, placed or not, ends a start-point wait of an earlier one
  // «Μετατόπιση τονικότητας» belongs to the track it was chosen for: every load, placed or owned too, plays the new track
  // in its own key. Key lock stays as it is (a deck setting, like the pitch fader).
  setDeckKeyShift(deck, 0);
  const ctx: LoadContext = { placed: placed === "deck", owned: transportOwnerOf(deck) !== null, mixing: getMixSession().status !== "idle" };
  if (resetsOnLoad(getPref("resetOnLoad"), ctx)) {
    resetDeckTone(deck);
    // A new track: the FX host turns the effect off itself, as a host release (an exit's dry comes back at once, not on the
    // next bar). The same track loaded again is no track change to the host, so that one is released here.
    if (deckTransportOf(deck)?.trackId === track.id) release(deck, true);
  }
  const mode = getPref("loadStartPoint");
  if (mode !== "file" && placed === undefined && !ctx.owned && !ctx.mixing) seekWhenLoaded(deck, track.id, fetchStart(mode, track));
}
