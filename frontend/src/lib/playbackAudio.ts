import { PeakLimiterDSP } from "./audio/peak-limiter-core.js";
import peakLimiterWorkletUrl from "./audio/peak-limiter.worklet.js?worker&url";
import { FILTER_Q_DB, LOW_KILL_Q_DB, eqDb, filterParams, lowKillHz, type DeckFx } from "./mixer";
import type { MediaLike } from "./media";
import { levelFromAmp } from "./deckTelemetry";
import { masterInput } from "./audio/masterBus";
export { peakLimiterWorkletUrl };

/** Desired EQ and filter for a deck (mixer values, -1..1). */
export type PlaybackTone = Pick<DeckFx, "eq" | "filter">;

/** Optional playback-only DSP. Nodes stay associated with their media source for its lifetime. */
export interface PlaybackProcessing {
  gainDb: number;
  limiterEnabled: boolean;
  immediate?: boolean;
  /** Mixer trim in dB, added to `gainDb` in the pre-EQ stage (so the limiter still guards peaks). Kept across configurePlayback. */
  trimDb?: number;
}

/** A deck's FX insert after its fader: `master → input … output → bus`. `fader` (the node's AudioParam) mirrors `master.gain`. */
export interface PlaybackInsert {
  input: AudioNode;
  output: AudioNode;
  fader: AudioParam;
}

interface Limiter {
  node: AudioNode;
  engine: "worklet" | "compatibility";
  ready: boolean;
  reset(): void;
  release(): void;
}

interface PlaybackGraph {
  desired: PlaybackProcessing;
  revision: number;
  lifecycle: number;
  source?: AudioNode;
  gain?: GainNode;
  master?: GainNode;
  /** Meter tap after master (post-fader), or after the insert so it shows tails; a side branch, never connected onward. */
  analyser?: AnalyserNode;
  insert?: PlaybackInsert;
  /** The deck's own input on the master bus (setPlaybackBus); sticky, never cleared. */
  bus?: AudioNode;
  meterBuf?: Float32Array<ArrayBuffer>;
  lo?: BiquadFilterNode;
  /** The LOW kill zone's two cascaded high-passes, right after the shelf (lowKillHz). */
  kill?: [BiquadFilterNode, BiquadFilterNode];
  mid?: BiquadFilterNode;
  hi?: BiquadFilterNode;
  hp?: BiquadFilterNode;
  lp?: BiquadFilterNode;
  limiter?: Limiter;
  connected: boolean;
  limiterFailed: boolean;
  workletFailed?: boolean;
}

const graphs = new WeakMap<MediaLike, PlaybackGraph>();
// Kept apart from the graph so a tone set before the graph exists is applied when it is created.
const tones = new WeakMap<MediaLike, PlaybackTone>();
const FLAT_TONE: PlaybackTone = { eq: { hi: 0, mid: 0, lo: 0 }, filter: 0 };
const TONE_TIME_CONSTANT = 0.015;
// setTargetAtTime never arrives; a neutral filter is snapped exactly after ~7 time constants.
const TONE_SNAP_S = 0.1;
let context: AudioContext | undefined;
/** The context was suspended on purpose (sleepPlaybackAudio): recover() leaves it alone until sound is wanted again. */
let asleep = false;
let requests = 0;
let wakeLate = () => {};
let workletLoading: Promise<void> | undefined;

function loadWorklet(audioContext: AudioContext): Promise<void> {
  // Some hosts leave module loading paused indefinitely. Switch to the compatible DSP path.
  const loading = audioContext.audioWorklet.addModule(peakLimiterWorkletUrl);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Audio worklet loading timed out")), 1500);
    loading.then(() => { clearTimeout(timeout); resolve(); }, error => { clearTimeout(timeout); reject(error); });
  });
}

function stateFor(audio: MediaLike): PlaybackGraph {
  let state = graphs.get(audio);
  if (!state) {
    state = { desired: { gainDb: 0, limiterEnabled: false }, revision: 0, lifecycle: 0,
      connected: false, limiterFailed: false };
    graphs.set(audio, state);
  }
  return state;
}

/** Resumes in a row that a state change alone may trigger; a failing resume can itself fire statechange. */
export const MAX_STATECHANGE_RESUMES = 3;

/**
 * Whether to resume a context that stopped after it had played, and the attempt count to keep (null: don't).
 * A statechange retry counts toward the cap; an outside event (focus, visibility, device change, gesture) starts the count again,
 * so a device that is truly gone never loops.
 */
export function nextResumeAttempt(state: string, hasRun: boolean, attempts: number, trigger: "statechange" | "external"): number | null {
  if (!hasRun || (state !== "suspended" && state !== "interrupted")) return null;
  const used = trigger === "external" ? 0 : attempts;
  return used < MAX_STATECHANGE_RESUMES ? used + 1 : null;
}

/** The shared context if playback already created it; never creates one (for read-only views such as meters). */
export const existingPlaybackContext = (): AudioContext | undefined => context;

/** The shared context, created suspended on first use (no gesture needed to create it). */
export function playbackContext(): AudioContext | undefined {
  if (!context) {
    const Constructor = globalThis.AudioContext;
    if (!Constructor) return undefined;
    context = new Constructor();
    // Sleep/wake or a device change suspends the context (WebKit says 'interrupted' for a lost device); try to get back
    // without a new gesture, and again on the next focus, visibility, device change or gesture while it is not running.
    const created = context;
    let hasRun = false;
    let attempts = 0;
    const recover = (trigger: "statechange" | "external") => {
      // A context that came back by itself (the engine's own resume, the system) is no longer asleep.
      if (created.state === "running") { hasRun = true; attempts = 0; if (trigger === "statechange") asleep = false; return; }
      if (asleep) return;
      const next = nextResumeAttempt(created.state, hasRun, attempts, trigger);
      if (next === null) return;
      attempts = next;
      void created.resume().catch(() => {});
    };
    created.addEventListener("statechange", () => recover("statechange"));
    const external = () => recover("external");
    wakeLate = external;
    if (typeof window !== "undefined") {
      for (const type of ["focus", "pointerdown", "keydown"]) window.addEventListener(type, external, { capture: true, passive: true });
    }
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (!document.hidden) external(); });
    globalThis.navigator?.mediaDevices?.addEventListener?.("devicechange", external);
  }
  return context;
}

/** True from sleepPlaybackAudio() until sound is wanted again; never for a context a lost device stopped. */
export const playbackAsleep = () => asleep;
/** How many times sound was asked for: lib/audio/audioSleep.ts starts its quiet time again when this moves. */
export const soundRequests = () => requests;

/**
 * Suspends the running context on purpose; only lib/audio/audioSleep.ts decides when. unlockPlaybackAudio() ends it. The
 * context reads "running" until the suspend lands, so a wake that came in between has nothing to resume yet: it is carried
 * out when the suspend lands, by the statechange, and here in case that event was missed.
 */
export function sleepPlaybackAudio(): void {
  if (!context || asleep || context.state !== "running") return;
  asleep = true;
  context.suspend().catch(() => { asleep = false; }).then(() => wakeLate());
}

/** Invoke before awaiting anything in an actual play/toggle gesture. Also wakes a context that sleeps. */
export async function unlockPlaybackAudio(): Promise<void> {
  requests++;
  asleep = false;
  const audioContext = playbackContext();
  if (audioContext && (audioContext.state === "suspended" || (audioContext.state as string) === "interrupted")) await audioContext.resume();
}

export function hasPlaybackGraph(audio: MediaLike): boolean {
  return Boolean(graphs.get(audio)?.source);
}

export function playbackProcessingStatus(audio: MediaLike) {
  const state = graphs.get(audio);
  // Asleep, the next play starts it by itself: to the user it is as active as before.
  const active = Boolean(state?.connected && (context?.state === "running" || asleep));
  return { active, limiterReady: Boolean(active && state?.limiter?.ready && !state.limiterFailed && state.desired.limiterEnabled),
    limiterUnavailable: Boolean(state?.limiterFailed), limiterEngine: state?.limiter?.engine ?? null };
}

function route(state: PlaybackGraph) {
  const { source, gain, lo, kill, mid, hi, hp, lp, master } = state;
  if (!context || !source || !gain || !lo || !kill || !mid || !hi || !hp || !lp || !master) return;
  const chain = [gain, lo, ...kill, mid, hi, hp, lp];
  source.disconnect();
  chain.forEach(node => node.disconnect());
  master.disconnect();
  state.analyser?.disconnect();
  state.limiter?.node.disconnect();
  source.connect(gain);
  chain.slice(1).forEach((node, i) => chain[i].connect(node));
  if (state.desired.limiterEnabled && state.limiter && !state.limiterFailed) {
    lp.connect(state.limiter.node);
    state.limiter.node.connect(master);
  } else {
    lp.connect(master);
  }
  const { analyser, insert } = state;
  master.connect(insert?.input ?? state.bus ?? masterInput(context));
  if (analyser && insert) {
    // `output` is shared by the deck's two media: drop only this graph's own tap, never all of its edges.
    try { insert.output.disconnect(analyser); } catch { /* not tapped yet */ }
    insert.output.connect(analyser);
  } else if (analyser) {
    master.connect(analyser);
  }
  state.connected = true;
}

function applyTone(audio: MediaLike, state: PlaybackGraph, ramp: boolean) {
  const { lo, kill, mid, hi, hp, lp } = state;
  if (!context || !lo || !kill || !mid || !hi || !hp || !lp) return;
  const tone = tones.get(audio) ?? FLAT_TONE;
  const filter = filterParams(tone.filter, context.sampleRate);
  const now = context.currentTime;
  const set = (parameter: AudioParam, value: number, snap = false) => {
    if (!ramp) { parameter.value = value; return; }
    parameter.cancelScheduledValues(now);
    parameter.setTargetAtTime(value, now, TONE_TIME_CONSTANT);
    if (snap) parameter.setValueAtTime(value, now + TONE_SNAP_S);
  };
  set(lo.gain, eqDb(tone.eq.lo));
  const killHz = lowKillHz(tone.eq.lo);
  for (const node of kill) set(node.frequency, killHz, killHz === 0);
  set(mid.gain, eqDb(tone.eq.mid));
  set(hi.gain, eqDb(tone.eq.hi));
  set(lp.frequency, filter.lpHz, filter.neutral);
  set(hp.frequency, filter.hpHz, filter.neutral);
}

/** Stores the tone (even before a graph exists) and ramps the nodes when they do. False = no graph yet. */
export function setPlaybackTone(audio: MediaLike, tone: PlaybackTone): boolean {
  tones.set(audio, tone);
  const state = graphs.get(audio);
  if (!state?.source) return false;
  applyTone(audio, state, true);
  return true;
}

function createFilters(audioContext: AudioContext, state: PlaybackGraph) {
  const filter = (type: BiquadFilterType, frequency: number, q?: number) => {
    const node = audioContext.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    if (q !== undefined) node.Q.value = q;
    return node;
  };
  state.lo = filter("lowshelf", 250);
  state.mid = filter("peaking", 1000, 0.7);
  state.hi = filter("highshelf", 4000);
  state.hp = filter("highpass", 0, FILTER_Q_DB);
  state.lp = filter("lowpass", audioContext.sampleRate / 2, FILTER_Q_DB);
  state.kill = [filter("highpass", 0, LOW_KILL_Q_DB[0]), filter("highpass", 0, LOW_KILL_Q_DB[1])];
}

/** Total pre-EQ gain: loudness normalization plus the mixer trim. */
export const preEqDb = (p: Pick<PlaybackProcessing, "gainDb" | "trimDb">) => p.gainDb + (p.trimDb ?? 0);

function setGain(state: PlaybackGraph) {
  if (!context || !state.gain) return;
  const parameter = state.gain.gain;
  parameter.cancelAndHoldAtTime(context.currentTime);
  const value = Math.pow(10, preEqDb(state.desired) / 20);
  if (state.desired.immediate) parameter.setValueAtTime(value, context.currentTime);
  else parameter.linearRampToValueAtTime(value, context.currentTime + 0.1);
}

function processingChanged(audio: MediaLike) {
  audio.dispatchEvent(new Event("cratemind-processing-change"));
}

function markReady(audio: MediaLike, state: PlaybackGraph, limiter: Limiter) {
  if (state.limiter !== limiter || limiter.ready) return;
  limiter.ready = true;
  if (state.connected && state.desired.limiterEnabled) processingChanged(audio);
}

function installCompatibilityLimiter(audio: MediaLike, state: PlaybackGraph): boolean {
  if (!context) return false;
  state.limiter?.release();
  state.limiter = undefined;
  try {
    // Deprecated, but retained only for hosts whose preferred AudioWorklet path cannot start.
    // 1024-frame blocks balance main-thread callback overhead with playback latency.
    const node = context.createScriptProcessor(1024, 2, 2);
    const dsp = new PeakLimiterDSP(context.sampleRate);
    const limiter: Limiter = { node, engine: "compatibility", ready: false,
      reset: () => dsp.reset(),
      release: () => { node.disconnect(); node.onaudioprocess = null; dsp.reset(); },
    };
    node.onaudioprocess = event => {
      const output = Array.from({ length: event.outputBuffer.numberOfChannels }, (_, channel) =>
        event.outputBuffer.getChannelData(channel));
      if (state.limiter !== limiter || !state.connected || !state.desired.limiterEnabled) {
        output.forEach(channel => channel.fill(0));
        dsp.reset();
        return;
      }
      const input = Array.from({ length: event.inputBuffer.numberOfChannels }, (_, channel) =>
        event.inputBuffer.getChannelData(channel));
      dsp.process(input, output);
      markReady(audio, state, limiter);
    };
    state.limiter = limiter;
    state.limiterFailed = false;
  } catch {
    state.limiterFailed = true;
  }
  route(state);
  processingChanged(audio);
  return !state.limiterFailed;
}

function installWorkletLimiter(audio: MediaLike, state: PlaybackGraph, audioContext: AudioContext) {
  const node = new AudioWorkletNode(audioContext, "cratemind-peak-limiter", {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
    channelCount: 2, channelCountMode: "clamped-max", channelInterpretation: "speakers",
  });
  const limiter: Limiter = { node, engine: "worklet", ready: false,
    reset: () => node.port.postMessage({ type: "reset" }),
    release: () => { node.disconnect(); node.onprocessorerror = null; node.port.onmessage = null; },
  };
  node.port.onmessage = ({ data }) => { if (data?.type === "ready") markReady(audio, state, limiter); };
  node.onprocessorerror = () => {
    if (state.limiter !== limiter) return;
    state.workletFailed = true;
    if (state.connected) installCompatibilityLimiter(audio, state);
    else { limiter.release(); state.limiter = undefined; }
  };
  state.limiter = limiter;
  route(state);
  processingChanged(audio);
}

function attach(audio: MediaLike, state: PlaybackGraph) {
  if (!context) return;
  if (!state.source) {
    state.gain = context.createGain();
    state.master = context.createGain();
    state.analyser = context.createAnalyser();
    state.analyser.fftSize = 512;
    state.meterBuf = new Float32Array(state.analyser.fftSize);
    state.master.gain.value = audio.muted ? 0 : audio.volume;
    if (state.insert) state.insert.fader.value = state.master.gain.value;
    createFilters(context, state);
    applyTone(audio, state, false);
    // Engines render into the graph themselves; elements need a source node (attached once per element).
    state.source = audio.output ?? context.createMediaElementSource(audio as unknown as HTMLMediaElement);
    route(state);
    audio.volume = 1;
    audio.muted = false;
  } else if (!state.connected) {
    route(state);
  }
}

export async function preparePlayback(audio: MediaLike): Promise<void> {
  const state = stateFor(audio);
  const lifecycle = state.lifecycle;
  try {
    // Engines have no native output, so they are routed even while the context is still suspended.
    if (audio.output && playbackContext()) attach(audio, state);
    await unlockPlaybackAudio();
    // For elements, leave the native output untouched until the context runs.
    if (!context || (context.state !== "running" && !audio.output) || state.lifecycle !== lifecycle) return;
    attach(audio, state);
    await configurePlayback(audio, state.desired);
  } catch {
    // Before attachment native playback remains available; existing graphs retain their bypass.
  }
}

/** False means requested limiting is unavailable; normalization keeps an audible bypass. */
export async function configurePlayback(audio: MediaLike, processing: PlaybackProcessing): Promise<boolean> {
  const state = stateFor(audio);
  state.desired = {
    gainDb: Number.isFinite(processing.gainDb) ? Math.min(12, processing.gainDb) : 0,
    limiterEnabled: Boolean(processing.limiterEnabled),
    immediate: processing.immediate,
    trimDb: processing.trimDb ?? state.desired.trimDb,
  };
  const revision = ++state.revision;
  if (!state.source || !context || !state.connected) return !state.desired.limiterEnabled;
  setGain(state);
  if (!state.desired.limiterEnabled) {
    state.limiter?.reset();
    route(state);
    return true;
  }
  if (state.limiterFailed) return false;
  if (state.limiter) { route(state); return true; }
  if (state.workletFailed || !context.audioWorklet || !globalThis.AudioWorkletNode) {
    return installCompatibilityLimiter(audio, state);
  }
  try {
    // Static same-origin asset works under desktop script-src 'self', with no blob URL or dependency.
    workletLoading ??= loadWorklet(context);
    await workletLoading;
    if (revision !== state.revision || !state.connected) return false;
    installWorkletLimiter(audio, state, context);
    return true;
  } catch {
    if (revision !== state.revision || !state.connected) return false;
    state.workletFailed = true;
    return installCompatibilityLimiter(audio, state);
  }
}

/** Update a deck's validated Auto Gain without changing its routing or limiter. */
export function setPlaybackAutoGain(audio: MediaLike, gainDb: number): void {
  const state = stateFor(audio);
  if (gainDb === state.desired.gainDb) return;
  state.desired = { ...state.desired, gainDb, immediate: false };
  if (state.connected) setGain(state);
}

/** Mixer trim (dB) for a deck's source; stored before the graph exists and ramped in once it does. */
export function setPlaybackTrim(audio: MediaLike, trimDb: number): void {
  const state = stateFor(audio);
  state.desired = { ...state.desired, trimDb: Number.isFinite(trimDb) ? trimDb : 0, immediate: false };
  if (state.source && context && state.connected) setGain(state);
}

/** The current fader even when the element is pinned at unity inside a playback graph. */
export function playbackVolume(audio: MediaLike): number {
  const graph = graphs.get(audio);
  const fader = graph?.source ? graph.master?.gain.value : undefined;
  return audio.muted ? 0 : fader ?? audio.volume;
}

export function setPlaybackVolume(audio: MediaLike, volume: number): void {
  const value = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0;
  const state = graphs.get(audio);
  if (state?.master && state.source) {
    state.master.gain.value = value;
    if (state.insert) state.insert.fader.value = value;
    audio.volume = 1;
    audio.muted = false;
  } else {
    audio.muted = false;
    audio.volume = value;
  }
}

/** Puts `insert` between the deck's fader and the master bus (null = straight to the deck's bus input); stored before the graph exists. */
export function setPlaybackInsert(audio: MediaLike, insert: PlaybackInsert | null): void {
  const state = stateFor(audio);
  const prev = state.insert ?? null;
  if (prev === insert) return;
  if (prev && state.analyser) {
    try { prev.output.disconnect(state.analyser); } catch { /* not tapped */ }
  }
  state.insert = insert ?? undefined;
  if (insert && state.master && state.source) insert.fader.value = state.master.gain.value;
  if (state.connected) route(state);
}

/** The deck's own bus input for this media (its FX insert, when bound, still comes first); stored before the graph exists. */
export function setPlaybackBus(audio: MediaLike, bus: AudioNode): void {
  const state = stateFor(audio);
  if (state.bus === bus) return;
  state.bus = bus;
  // A graph attach() already wired to the shared bus input moves now, also when no insert follows (a faulted FX unit).
  if (state.connected) route(state);
}

/** Seconds the deck's limiter delays its audio: the worklet's 5 ms lookahead, the fallback's 1024-frame block plus it, or 0. */
export function playbackLatency(audio: MediaLike): number {
  const state = graphs.get(audio);
  if (!context || !state?.limiter || state.limiterFailed || !state.desired.limiterEnabled) return 0;
  const fs = context.sampleRate;
  const lookahead = Math.round(fs * 0.005) / fs;
  return state.limiter.engine === "worklet" ? lookahead : lookahead + 1024 / fs;
}

/** Drop lookahead audio at seeks/source changes without changing track normalization. */
export function resetLimiter(audio: MediaLike): void {
  graphs.get(audio)?.limiter?.reset();
}

/** Keep source/context ownership so React's cleanup/remount cycle can safely reconnect. */
export function disposePlayback(audio: MediaLike): void {
  const state = graphs.get(audio);
  if (!state) return;
  ++state.revision;
  ++state.lifecycle;
  state.source?.disconnect();
  state.gain?.disconnect();
  [state.lo, ...(state.kill ?? []), state.mid, state.hi, state.hp, state.lp].forEach(node => node?.disconnect());
  state.master?.disconnect();
  if (state.insert && state.analyser) {
    try { state.insert.output.disconnect(state.analyser); } catch { /* not tapped */ }
  }
  state.analyser?.disconnect();
  state.limiter?.node.disconnect();
  state.limiter?.reset();
  state.connected = false;
}

/** Post-fader VU level (0..1, the deckLevel dB scale) read from the deck's real graph; null when there is none to read. */
export function deckGraphLevel(audio: MediaLike): number | null {
  const state = graphs.get(audio);
  if (!state?.analyser || !state.meterBuf || !state.connected || context?.state !== "running") return null;
  state.analyser.getFloatTimeDomainData(state.meterBuf);
  let sum = 0;
  for (let i = 0; i < state.meterBuf.length; i++) sum += state.meterBuf[i] * state.meterBuf[i];
  return levelFromAmp(Math.sqrt(sum / state.meterBuf.length));
}
