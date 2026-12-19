import { chooseEngine, isEngineUnavailable } from "./audio/stretchDeck";
import { planSync, syncSourceOf, type SyncSource } from "./deckSync";
import { getDeckPlayState } from "./lastPlayingDeck";
import type { DeckCommand } from "./midi";
import { mixExitOf, type MixDeck } from "./mixPoint";
import { deckTransportOf, transportOwnerOf, transportOwnershipVersionOf, type DeckTransport } from "./mix/deckTransport";
import { getMixSession } from "./mix/mixSession";
import { getMixer } from "./mixer";
import type { NextUpAnchor } from "./nextUp";
import { readNextUpCandidate, sameBeatGeometry, savedCue, type NextUpCandidate } from "./nextUpData";
import { planNextUpEntry, reachableNextUpEntry, sameNextUpEntry, type NextUpEntry } from "./nextUpEntry";
import { playbackContext } from "./playbackAudio";
import { deckIsPlaying, type DeckSlots, type LoadOptions } from "./player";
import { getPref } from "./prefs";
import { cachedTrackCues } from "./trackCues";
import { cueRulesFrom } from "./trackStructure";
import { peekTrackStructure } from "./trackStructureStore";
import { loadInfoOf } from "./transitionNote";
import type { Track } from "./types";

export type NextUpSource = { deck: MixDeck; sync: SyncSource; media: DeckTransport["media"]; clock: unknown; ownership: number };
type TargetSnapshot = { token: number; id: number | null; media: DeckTransport["media"]; clock: unknown; position: number; ownership: number };
type PlacementRequest = { anchor: NextUpAnchor; fromToken: number; targetBefore: TargetSnapshot; trackId: number; entry: NextUpEntry; source: NextUpSource };
export type NextUpPlaced = PlacementRequest & { candidate: NextUpCandidate };
export type PlacementResult = { kind: "placed"; value: NextUpPlaced } | { kind: "loaded" | "stale" };

type PublishedEntry = { value: NextUpPlaced; slots(): DeckSlots; current(): boolean };
let publishedEntry: PublishedEntry | null = null;
const listeners = new Set<() => void>();
export const getPublishedNextUpEntry = () => publishedEntry;
export function subscribePublishedNextUpEntry(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function publishNextUpEntry(entry: PublishedEntry | null) {
  if (publishedEntry === entry) return;
  publishedEntry = entry;
  listeners.forEach(listener => listener());
}
const manualAimVersion = { A: 0, B: 0 };
export function releaseNextUpAim(target: NextUpAnchor["target"]) {
  manualAimVersion[target]++;
  if (publishedEntry?.value.anchor.target === target) publishNextUpEntry(null);
}

const LANDED_S = 0.001;
const MAX_WAIT_MS = 15_000;
const WAIT_INTERVAL_MS = 35;

function freeOfTransition(anchor: NextUpAnchor) {
  return getMixSession().status === "idle" && getMixer().syncLock !== anchor.from
    && transportOwnerOf(anchor.from) === null && transportOwnerOf(anchor.target) === null;
}

function targetPlaying(target: NextUpAnchor["target"]) {
  return Boolean(deckTransportOf(target)?.playing || deckIsPlaying(target) || getDeckPlayState().playing[target]);
}

export function readNextUpTarget(anchor: NextUpAnchor, slots: DeckSlots): TargetSnapshot | null {
  const { target } = anchor;
  if (!freeOfTransition(anchor) || targetPlaying(target)) return null;
  const slot = slots[target];
  const t = deckTransportOf(target);
  const id = slot.track?.id ?? null;
  if (id !== null && (!t?.ready || t.trackId !== id || t.media?.seeking || t.scrubbing || t.engine?.loop)) return null;
  return { token: slot.token, id, media: t?.media ?? null, clock: t?.engine?.clock.anchor, position: t?.position() ?? 0, ownership: transportOwnershipVersionOf(target) };
}

export function readNextUpSource(anchor: NextUpAnchor): NextUpSource | null {
  const t = deckTransportOf(anchor.from);
  const sync = syncSourceOf(anchor.from);
  if (!freeOfTransition(anchor) || targetPlaying(anchor.target) || !t?.engine || !t.onEngine || !t.ready
    || !t.playing || t.trackId !== anchor.trackId || t.engine.loop || t.media?.seeking || t.scrubbing || !sync?.engine) return null;
  const cues = cachedTrackCues(anchor.trackId);
  const structure = peekTrackStructure(anchor.trackId);
  if (!cues || !structure) return null;
  const deck: MixDeck = { grid: t.grid, bpm: t.bpm, position: t.position(), duration: t.duration, structure, exitCue: savedCue(cues, "exit") };
  return { deck, sync, media: t.media, clock: t.engine.clock.anchor, ownership: transportOwnershipVersionOf(anchor.from) };
}

export function nextUpPlan(source: NextUpSource, candidate: NextUpCandidate, target: NextUpAnchor["target"]) {
  const sampleRate = playbackContext()?.sampleRate;
  if (!sampleRate || !chooseEngine({ twoDeck: true, unavailable: isEngineUnavailable(), duration: candidate.track.duration, sampleRate })) return null;
  const sync = planSync({ engine: true, bpm: candidate.deck.bpm, fx: getMixer().fx[target] }, source.sync);
  if (!sync.ok) return null;
  const result = planNextUpEntry(source.deck, candidate.deck, {
    fold: sync.fold,
    exit: mixExitOf(getPref("mixExits")[0]),
    preDropBars: cueRulesFrom({ cuePreDrop: getPref("cuePreDrop") }).preDropBars,
  });
  return typeof result === "string" ? null : result;
}

type PlacementIO = {
  slots(): DeckSlots;
  load(deck: NextUpAnchor["target"], track: Track, options: LoadOptions): boolean;
  current(beforeLoad: boolean): boolean;
  signal: AbortSignal;
  read?: typeof readNextUpCandidate;
  readSource?: typeof readNextUpSource;
  plan?: typeof nextUpPlan;
  wait?: () => Promise<void>;
};

function sameSource(before: NextUpSource, now: NextUpSource): boolean {
  return before.media === now.media && before.clock === now.clock && before.ownership === now.ownership && before.deck.grid === now.deck.grid
    && before.deck.structure === now.deck.structure && before.deck.exitCue === now.deck.exitCue && before.deck.bpm === now.deck.bpm;
}

const waitForDeck = () => new Promise<void>(resolve => setTimeout(resolve, WAIT_INTERVAL_MS));

/** A single explicit placement. Checked against both slot tokens and the actual outgoing audio clock at each boundary. */
export async function applyNextUpEntry(request: PlacementRequest, io: PlacementIO): Promise<PlacementResult> {
  let interrupted = false;
  const command = (event: Event) => {
    const detail = (event as CustomEvent<DeckCommand>).detail;
    if (!detail || (detail.deck !== request.anchor.target && detail.deck !== request.anchor.from)) return;
    if (detail.cmd === "toggle" || detail.cmd === "seek" || detail.cmd === "cue" || detail.cmd === "cue-release"
      || detail.cmd === "pad" || detail.cmd === "sync" || detail.cmd.startsWith("loop-")) interrupted = true;
  };
  if (typeof window !== "undefined") window.addEventListener("cratemind:deck", command, true);
  const stop = () => {
    if (typeof window !== "undefined") window.removeEventListener("cratemind:deck", command, true);
    io.signal.removeEventListener("abort", stop);
  };
  io.signal.addEventListener("abort", stop, { once: true });
  try { return await applyUninterruptedEntry(request, io, () => interrupted); }
  finally { stop(); }
}

async function applyUninterruptedEntry(request: PlacementRequest, io: PlacementIO, interrupted: () => boolean): Promise<PlacementResult> {
  const { anchor, fromToken, targetBefore, trackId, entry } = request;
  const { from, target } = anchor;
  const readSource = io.readSource ?? readNextUpSource;
  const plan = io.plan ?? nextUpPlan;
  const read = io.read ?? readNextUpCandidate;
  const began = performance.now();
  const mixId = getMixSession().id;
  const manualVersion = manualAimVersion[target];
  let targetMoved = false;
  const moved = () => { targetMoved = true; };
  function checkedSource(beforeLoad: boolean) {
    if (interrupted() || io.signal.aborted || !io.current(beforeLoad) || performance.now() - began > MAX_WAIT_MS
      || getMixSession().id !== mixId || transportOwnershipVersionOf(from) !== request.source.ownership
      || transportOwnershipVersionOf(target) !== targetBefore.ownership || manualAimVersion[target] !== manualVersion
      || !freeOfTransition(anchor) || targetPlaying(target)) return null;
    const slots = io.slots();
    if (slots[from].token !== fromToken || slots[from].track?.id !== anchor.trackId) return null;
    if (beforeLoad) {
      const current = readNextUpTarget(anchor, slots);
      if (targetMoved || !current || current.id !== targetBefore.id || current.token !== targetBefore.token || current.clock !== targetBefore.clock
        || current.media !== targetBefore.media || !(Math.abs(current.position - targetBefore.position) <= LANDED_S)) return null;
    } else {
      const slot = slots[target];
      if (slot.token !== targetBefore.token + 1 || slot.track?.id !== trackId || slot.autoPlay) return null;
    }
    const source = readSource(anchor);
    return source && sameSource(request.source, source) && source.deck.position < entry.placement.pressAt ? source : null;
  }

  if (!checkedSource(true)) return { kind: "stale" };
  const movement = ["play", "seeking", "loadedmetadata"];
  movement.forEach(event => targetBefore.media?.addEventListener(event, moved));
  const stopWatching = () => {
    movement.forEach(event => targetBefore.media?.removeEventListener(event, moved));
    io.signal.removeEventListener("abort", stopWatching);
  };
  io.signal.addEventListener("abort", stopWatching, { once: true });
  const [candidate, measuredFrom] = await Promise.all([read(trackId), read(anchor.trackId)]).catch(() => [null, null]).finally(() => {
    stopWatching();
  });
  const source = checkedSource(true);
  if (!source || !candidate || !measuredFrom || !sameBeatGeometry(source.deck.grid, measuredFrom.deck.grid)
    || source.deck.bpm !== measuredFrom.deck.bpm || source.deck.exitCue !== measuredFrom.deck.exitCue) return { kind: "stale" };
  const matched = plan({ ...source, deck: { ...source.deck, structure: measuredFrom.deck.structure } }, candidate, target);
  if (!matched || !sameNextUpEntry(entry, matched) || !checkedSource(true)) return { kind: "stale" };
  if (!io.load(target, candidate.track, { play: false, ifIdle: true, placed: "seek" })) return { kind: "stale" };

  for (;;) {
    const live = checkedSource(false);
    if (!live) break;
    const t = deckTransportOf(target);
    if (t?.trackId === trackId && (t.media?.error || t.scrubbing)) break;
    if (t?.trackId === trackId && t.ready) {
      // Play history can still belong to the previous slot until MiniPlayer attaches the new source.
      const started = loadInfoOf(target);
      if (started?.trackId === trackId && started.startedAt !== null) break;
      // The decoder initializes the paused anchor at zero. A seek away and back still replaces its clock origin.
      if (!t.onEngine || !t.engine || t.media?.seeking || t.engine.loop || t.engine.clock.anchor.output !== 0
        || !(Math.abs(t.position()) <= LANDED_S)) break;
      if (sameBeatGeometry(t.grid, candidate.deck.grid) && t.bpm === candidate.deck.bpm
        && cachedTrackCues(trackId) && savedCue(t.cues, "entry") === candidate.deck.entryCue) {
        const observed = { ...candidate.deck, grid: t.grid, bpm: t.bpm, duration: t.duration };
        const first = mixExitOf(getPref("mixExits")[0]);
        const exact = reachableNextUpEntry(live.deck, observed, entry, first);
        if (!exact || !sameNextUpEntry(entry, exact) || !checkedSource(false)) break;
        // An engine seek is synchronous. Only one is issued, with a read-back before reporting success.
        const cue = exact.placement.cue;
        t.seekTo(cue);
        if (!checkedSource(false) || !(Math.abs(t.position() - cue) <= LANDED_S)) break;
        return { kind: "placed", value: { ...request, candidate } };
      }
    }
    await (io.wait ?? waitForDeck)();
  }
  return { kind: "loaded" };
}

/** Keep the launch instructions on screen after the loaded card leaves the recommendation list. */
export function placedNextUpEntry(placed: NextUpPlaced, source: NextUpSource, slots: DeckSlots): NextUpEntry | null {
  const { anchor, entry, fromToken, targetBefore, trackId, candidate } = placed;
  if (!sameSource(placed.source, source) || slots[anchor.from].token !== fromToken || slots[anchor.target].token !== targetBefore.token + 1
    || slots[anchor.target].track?.id !== trackId || transportOwnershipVersionOf(anchor.target) !== targetBefore.ownership) return null;
  const t = deckTransportOf(anchor.target);
  if (!t?.ready || !t.onEngine || t.trackId !== trackId || t.playing || t.scrubbing || t.engine?.loop
    || !(Math.abs(t.position() - entry.placement.cue) <= LANDED_S) || !sameBeatGeometry(t.grid, candidate.deck.grid) || t.bpm !== candidate.deck.bpm
    || savedCue(t.cues, "entry") !== candidate.deck.entryCue) return null;
  return reachableNextUpEntry(source.deck, { ...candidate.deck, grid: t.grid, bpm: t.bpm, duration: t.duration }, entry, mixExitOf(getPref("mixExits")[0]));
}

/** The optional mix-point chip must use the same prepared entry while it remains valid. */
export function preparedNextUpEntry(target: NextUpAnchor["target"], trackId: number, outTrackId: number): NextUpEntry | null {
  const active = getPublishedNextUpEntry();
  if (!active?.current() || active.value.anchor.target !== target || active.value.anchor.trackId !== outTrackId
    || active.value.trackId !== trackId) return null;
  const source = readNextUpSource(active.value.anchor);
  return source ? placedNextUpEntry(active.value, source, active.slots()) : null;
}
