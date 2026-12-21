import { beatPhase, beatPosition, gridBpm, timeAtBeat, trustedBarLine, type BeatGrid } from "./beatGrid";
import { getFxRack } from "./fxRack";
import { masterHostInUse } from "./masterHost";
import { isPurePlaying } from "./audio/purePlayState";
import { resolveKey } from "./camelot";
import { gridFits, LOCK_SPAN } from "./deckSync";
import { deckTransportOf, transportOwnerOf, type DeckTransport } from "./mix/deckTransport";
import { automationAt, type Automation } from "./mixObservation";
import { eqDb, getCrossfaderCurve, getMixer } from "./mixer";
import { existingPlaybackContext, playbackLatency, playbackVolume } from "./playbackAudio";
import type { DeckId, DeckSlots } from "./player";
import type { BeatGridDto, Track } from "./types";

export type Load = {
  ref: number; deck: DeckId; track: number; token: number; artist: string | null; title: string | null;
  key: string | null; uncertain: boolean; bpm: number | null;
  grid: null | { source: string; bpm: number | null; confidence: number | null; anchor: number | null; down: number | null;
    override: number | null; beats: number[] | null; bar_trusted: boolean; phrases: number[] };
};
export type Association = { deck: DeckId; token: number; track: number; play: number; start: number };
export type Channel = {
  ref: number; playing: boolean | null; engine: boolean; pos: number | null; beat: number | null; period: number | null;
  pure: boolean; phase_ok: boolean; rate: number; lock: boolean; shift: number; loop: [number, number] | null; landing: number | null;
  latency: number; gain: number; volume: number; trim: number; pitch: number; eq: number[]; filter: number; auto: Automation | null;
};
export type Frame = { t: number; mono?: number; webkit?: boolean; hz?: number; clock: number | null; sync: DeckId | null; fold: number | null;
  cross: number; curve: string; master: number; a: Channel | null; b: Channel | null; gap: boolean;
  /** The window was hidden or covered at this reading or the one before: the system then ticks page timers once a second. */
  hidden?: boolean };
export type SampleBatch = { run: string; log: string | null; first: number; frames: Frame[]; contexts: Load[];
  links: Association[]; closed: boolean; lost: "post" | "queue" | null };

const rounded = (x: number) => Math.round(x * 1e6) / 1e6;
const clean = (s?: string | null) => s?.trim().slice(0, 512) || null;

function loadInfo(ref: number, deck: DeckId, track: Track, token: number, d: DeckTransport): Load {
  const key = resolveKey(track), raw = d.gridEvidence?.(), dto = raw?.dto, g = d.grid;
  return { ref, deck, track: track.id, token, artist: clean(track.artist), title: clean(track.title),
    key: key.key?.slice(0, 80) || null, uncertain: key.uncertain, bpm: d.bpm,
    grid: g ? { source: g.source ?? "estimated", bpm: dto?.bpm ?? null, confidence: dto?.confidence ?? null,
      anchor: dto?.anchor_s ?? null, down: dto?.first_downbeat_index ?? null, override: raw?.override ?? null,
      beats: dto?.beats ?? null, bar_trusted: !g.estimated && trustedBarLine(g),
      phrases: (g.phrases ?? []).filter(t => beatPhase(g, t) >= 0).map(t => rounded(beatPosition(g, t))) } : null };
}

// Missing imported beats filled for display can't establish phase.
function originalInterval(dto: BeatGridDto | null, t: number, period: number) {
  const times = dto?.beats;
  if (!times || dto?.source !== "djay") return true;
  let lo = 0, hi = times.length - 1;
  while (hi > lo + 1) {
    const mid = (hi + lo) >> 1;
    if (times[mid] <= t) lo = mid; else hi = mid;
  }
  return times[hi] - times[lo] < period * 1.5;
}

export function sampleReader() {
  const ua = globalThis.navigator?.userAgent ?? "";
  const webkit = /Macintosh/.test(ua) && /AppleWebKit/.test(ua) && !/Chrom(e|ium)/.test(ua);
  let ref = 0, prevTime = 0, prevClock: number | null = null, wasHidden = false;
  const known = new Map<DeckId, { token: number; track: Track; grid: BeatGrid | null; info: Load }>();
  const live = new Map<DeckId, { token: number; source: DeckTransport["media"] }>();
  function read(slots: DeckSlots, t: number) {
    const ctx = existingPlaybackContext();
    const clock = ctx?.state === "running" ? ctx.currentTime : null;
    const gap = prevTime > 0 && (t < prevTime || t - prevTime > 150 || (clock == null) !== (prevClock == null)
      || (clock != null && prevClock != null && (clock < prevClock || Math.abs(1000 * (clock - prevClock) - t + prevTime) > 100)));
    prevTime = t; prevClock = clock;
    const hiddenNow = globalThis.document?.hidden === true, hidden = hiddenNow || wasHidden;
    wasHidden = hiddenNow;
    if (gap) live.clear();
    const mixer = getMixer();
    const contexts: Load[] = [];
    let fold: number | null = null;
    function channel(deck: DeckId): Channel | null {
      const d = deckTransportOf(deck), { token, track } = slots[deck];
      if (!track || !d?.media || track.id !== d.trackId) { live.delete(deck); return null; }
      const media = d.media, engine = d.onEngine ? d.engine : null, g = d.grid;
      const prev = known.get(deck);
      const info = prev?.token === token && prev.track === track && prev.grid === g ? prev.info : loadInfo(++ref, deck, track, token, d);
      if (info !== prev?.info) known.set(deck, { token, track, grid: g, info });
      contexts.push(info);
      const raw = d.gridEvidence?.();
      if (deck === mixer.syncLock && raw && raw.otherTrack === slots[deck === "A" ? "B" : "A"].track?.id) fold = raw.fold;
      const a = engine?.clock.anchor, loop = engine?.loop;
      // halt() retains the final stop position on an inactive anchor a few ms into the future.
      const pending = a?.active && clock != null && a.output > clock;
      const was = live.get(deck);
      let playing: boolean | null = d.playing && !media.ended && !media.muted;
      if (playing && (!d.ready || d.scrubbing || (engine ? clock == null || !a?.active : media.readyState < 3))) playing = null;
      if (playing && pending) playing = was?.source === media && was.token === token ? true : null;
      if (playing) live.set(deck, { token, source: media }); else live.delete(deck);
      const pos = !d.ready || pending || media.seeking || d.scrubbing ? null :
        engine ? (clock == null ? null : engine.positionAt(clock)) : d.position();
      const usable = g && !g.estimated && pos != null && gridFits(g, d.bpm) && beatPhase(g, pos) >= 0;
      const beat = usable ? beatPosition(g, pos) : null;
      const n = Math.floor(beat ?? 0);
      const period = usable ? timeAtBeat(g, n + 1) - timeAtBeat(g, n) : null;
      const rack = getFxRack().decks[deck];
      const phase = !masterHostInUse() && !rack.on && !rack.tail && !rack.releasing && !!engine && usable && period != null && period > 0
        && (g.period == null || gridBpm(g, d.bpm) != null)
        && (!d.bpm || Math.abs(period * d.bpm / 60 - 1) <= LOCK_SPAN)
        && originalInterval(raw?.dto ?? null, pos, period);
      const fx = mixer.fx[deck];
      return { ref: info.ref, playing, engine: !!engine, pos: pos == null ? null : rounded(pos),
        beat: beat == null ? null : rounded(beat), period: period == null ? null : rounded(period), pure: isPurePlaying(deck), phase_ok: !!phase,
        rate: rounded(d.rate), lock: engine?.preservesPitch ?? false, shift: engine?.keyShift ?? 0,
        loop: loop ? [loop.start, loop.end] : null, landing: pending ? a.output : null,
        latency: playbackLatency(media), gain: rounded(playbackVolume(media)), volume: mixer.volume[deck],
        trim: fx.trim, pitch: fx.pitch, eq: [eqDb(fx.eq.lo), eqDb(fx.eq.mid), eqDb(fx.eq.hi)], filter: fx.filter,
        auto: engine && clock != null ? (automationAt(engine, clock, transportOwnerOf(deck) === "mix")?.map(rounded) as Automation | undefined) ?? null : [1, 0, 0, 0, 0] };
    }
    const a = channel("A"), b = channel("B");
    const frame: Frame = { t, mono: Math.round(performance.now()), webkit, hz: ctx?.sampleRate, clock, sync: mixer.syncLock, fold, a, b, master: mixer.master,
      cross: mixer.crossfader, curve: getCrossfaderCurve(), gap, hidden };
    return { frame, contexts };
  }
  return { read, stop: (deck: DeckId) => live.delete(deck) };
}
