/**
 * One shared master bus per context: each deck → its deck input → in → [insert, else the safety limiter] → out → destination,
 * and out → each tap. While the VST3 slots run, the deck inputs feed the host's tap instead (A → input 0, B → input 1) and out
 * leaves the speakers.
 */
export type BusDeck = "A" | "B";

interface Bus {
  input: GainNode;
  output: GainNode;
  insert: AudioNode | null;
  /** The always-on safety limiter; it steps aside while an insert (the Maximizer) runs. Null until its worklet loads. */
  limiter: AudioNode | null;
  /** Listeners on `out` (the set recorder); they survive sink changes. */
  taps: Set<AudioNode>;
  /** Overlapping dips: only the last one to finish brings the bus back up. */
  dips: number;
  /** Per-deck unity gains, built on first use. */
  decks: Partial<Record<BusDeck, GainNode>>;
  /** Overlapping `{decks: true}` dips, counted apart: only the last of them brings the deck inputs back. */
  deckDips: number;
  /** The tap the deck inputs feed instead of `in`; null = the normal path. */
  sink: AudioNode | null;
  /** The level meter's read-only taps (openMasterMeter); null while no meter is open. */
  meter: Meter | null;
  /** «Οπτικά»'s read-only spectrum tap on `out` (openMasterSpectrum); null while the mode is closed. */
  spectrum: Spectrum | null;
  /** «Οπτικά»'s read-only waveform tap on `out` for the MilkDrop scene (openMasterWave); null while it does not show. */
  wave: Wave | null;
}

interface Wave {
  splitter: ChannelSplitterNode;
  left: AnalyserNode;
  right: AnalyserNode;
  users: number;
}

interface Spectrum {
  analyser: AnalyserNode;
  users: number;
}

interface Meter {
  /** Splits `in` (what reaches the safety limiter) and `out` (what the speakers and taps hear) into left and right. */
  pre: ChannelSplitterNode;
  post: ChannelSplitterNode;
  /** Pre left, pre right, post left, post right: side branches, never connected onward. */
  analysers: AnalyserNode[];
  buf: Float32Array<ArrayBuffer>;
  users: number;
}

const buses = new WeakMap<BaseAudioContext, Bus>();
const DIP_S = 0.015;
const DIP_MAX_WAIT_MS = 2000;
const TAP_INPUT: Record<BusDeck, number> = { A: 0, B: 1 };

function busFor(ctx: BaseAudioContext): Bus {
  let bus = buses.get(ctx);
  if (!bus) {
    bus = { input: ctx.createGain(), output: ctx.createGain(), insert: null, limiter: null, taps: new Set(), dips: 0, decks: {},
      deckDips: 0, sink: null, meter: null, spectrum: null, wave: null };
    bus.input.connect(bus.output);
    bus.output.connect(ctx.destination);
    buses.set(ctx, bus);
    addSafetyLimiter(ctx, bus);
  }
  return bus;
}

/**
 * Loads the deck limiter's worklet (5 ms look-ahead, -1 dBFS sample-peak ceiling) as the bus's safety limiter, so the speakers
 * and every tap hear two summed decks limited instead of clipped. It acts only on what is already on the bus: a single deck
 * that plays natively stays off it (deliberately outside the gate in prepare()). Its 5 ms delay reaches both decks alike and is
 * compensated nowhere (nor is the Maximizer's). No worklet or a failed load: no safety limiter and in → out as before; never the
 * ScriptProcessor fallback (~21 ms more). The URL is the AppShell marker, so tests without a document never load it.
 */
function addSafetyLimiter(ctx: BaseAudioContext, bus: Bus) {
  const url = globalThis.document?.querySelector<HTMLMetaElement>('meta[name="cratemind-audio-worklet"]')?.content;
  if (!url || !ctx.audioWorklet || !globalThis.AudioWorkletNode) return;
  ctx.audioWorklet.addModule(url).then(() => {
    const node = new AudioWorkletNode(ctx, "cratemind-peak-limiter", {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      channelCount: 2, channelCountMode: "clamped-max", channelInterpretation: "speakers",
    });
    // A faulted processor outputs silence: take it off the bus.
    node.onprocessorerror = () => { void withMasterDip(ctx, () => rewire(bus, bus.insert, null)).catch(() => {}); };
    return withMasterDip(ctx, () => rewire(bus, bus.insert, node));
  }).catch(() => { /* no safety limiter this session */ });
}

/** Where a deck connects when it has no deck input yet; built on first use. */
export function masterInput(ctx: BaseAudioContext): AudioNode {
  return busFor(ctx).input;
}

function connectDeck(bus: Bus, deck: BusDeck, node: GainNode) {
  if (bus.sink) node.connect(bus.sink, 0, TAP_INPUT[deck]);
  else node.connect(bus.input);
}

/** A deck's own unity gain into the bus (or into the host's tap while sunk); built on first use. */
export function deckInput(ctx: BaseAudioContext, deck: BusDeck): AudioNode {
  const bus = busFor(ctx);
  let node = bus.decks[deck];
  if (!node) {
    node = bus.decks[deck] = ctx.createGain();
    connectDeck(bus, deck, node);
  }
  return node;
}

/** `in → stage → out` with the insert as the stage, else the limiter, else `in → out`. */
function rewire(bus: Bus, insert: AudioNode | null, limiter: AudioNode | null) {
  bus.input.disconnect();
  if (bus.meter) bus.input.connect(bus.meter.pre); // the meter's edge went with the others
  for (const node of [bus.insert, bus.limiter]) {
    // Only our own edge: the insert's owner may keep other outputs (meters), or may have disconnected it already.
    if (node) try { node.disconnect(bus.output); } catch { /* not connected to the bus any more */ }
  }
  bus.insert = insert;
  bus.limiter = limiter;
  const stage = insert ?? limiter;
  bus.input.connect(stage ?? bus.output);
  stage?.connect(bus.output);
}

/**
 * `in → node → out` (the safety limiter steps aside, so the two never stack their delay), or back to the limiter (else
 * `in → out`) for null. Rewires at once; wrap in withMasterDip for a click-free change.
 */
export function setMasterInsert(ctx: BaseAudioContext, node: AudioNode | null): void {
  const bus = busFor(ctx);
  rewire(bus, node, bus.limiter);
}

/**
 * A tap: deck A → its input 0, deck B → its input 1, and `out` off the speakers. Null: the decks back into `in` and
 * `out → destination`. Only the destination edge of `out` is cut and restored, so the taps keep theirs. Rewires at once.
 */
export function setDeckSink(ctx: BaseAudioContext, tap: AudioNode | null): void {
  const bus = busFor(ctx);
  if (bus.sink === tap) return;
  const wasSunk = bus.sink !== null;
  bus.sink = tap;
  for (const deck of Object.keys(bus.decks) as BusDeck[]) {
    const node = bus.decks[deck]!;
    node.disconnect(); // a deck input's only edge is the one made here
    connectDeck(bus, deck, node);
  }
  if (tap && !wasSunk) {
    try { bus.output.disconnect(ctx.destination); } catch { /* not connected */ }
  } else if (!tap) {
    bus.output.connect(ctx.destination);
  }
}

/** Adds `out → node` beside the speakers: it hears exactly what goes to them. */
export function addMasterTap(ctx: BaseAudioContext, node: AudioNode): void {
  const bus = busFor(ctx);
  if (bus.taps.has(node)) return;
  bus.taps.add(node);
  bus.output.connect(node);
}

export function removeMasterTap(ctx: BaseAudioContext, node: AudioNode): void {
  const bus = busFor(ctx);
  if (!bus.taps.delete(node)) return;
  try { bus.output.disconnect(node); } catch { /* already disconnected */ }
}

/** Whether the context has a bus yet. It never builds one. */
export function hasMasterBus(ctx: BaseAudioContext): boolean {
  return buses.has(ctx);
}

/**
 * Makes `out` always stereo (on) or puts it back to its default max mode (off). Only for a 4-channel `discrete` destination,
 * which does not up-mix: there a mono `out` would play on the left speaker alone. It never builds a bus.
 */
export function setMasterStereo(ctx: BaseAudioContext, on: boolean): void {
  const output = buses.get(ctx)?.output;
  if (!output) return;
  output.channelCount = 2;
  output.channelCountMode = on ? "explicit" : "max";
}

/** The safety limiter's sample-peak ceiling (-1 dBFS, peak-limiter-core.js), linear. */
const LIMITER_CEILING = Math.pow(10, -1 / 20);
const METER_FRAMES = 2048;

export interface MasterLevels {
  /** Sample peaks of `out` (full scale = 1): what the speakers and the taps hear. */
  left: number;
  right: number;
  /** The safety limiter is in the path and what reaches it is above its ceiling, so it is turning the sound down. */
  limiting: boolean;
  /** Sample peaks of what reaches the safety limiter, per channel, while it is in the path (else `out`'s): the meter's
   *  LEDs, which so run past the ceiling into the red exactly while the limiter works (the owner, 2026-12-04: the
   *  output never passes the ceiling, so the red never lit). Never under the output's level. */
  drive: [number, number];
  /** The decks feed the VST3 host's tap: the bus carries nothing to read. */
  sunk: boolean;
}

export interface MasterMeter {
  read(): MasterLevels;
  close(): void;
}

/**
 * A read-only level meter on the context's bus; null while there is no bus (it never builds one, so a single deck that plays
 * natively stays off it). Its analysers hang off `in` and `out` like the taps, so they survive setDeckSink; they exist only
 * while a meter is open and are dropped when the last one closes.
 */
export function openMasterMeter(ctx: BaseAudioContext): MasterMeter | null {
  const bus = buses.get(ctx);
  if (!bus) return null;
  if (!bus.meter) {
    const analysers = Array.from({ length: 4 }, () => {
      const node = ctx.createAnalyser();
      node.fftSize = METER_FRAMES;
      return node;
    });
    const made: Meter = { pre: ctx.createChannelSplitter(2), post: ctx.createChannelSplitter(2), analysers,
      buf: new Float32Array(METER_FRAMES), users: 0 };
    analysers.forEach((node, i) => (i < 2 ? made.pre : made.post).connect(node, i % 2));
    bus.input.connect(made.pre);
    bus.output.connect(made.post);
    bus.meter = made;
  }
  const meter = bus.meter;
  meter.users++;
  let open = true;
  const peak = (i: number) => {
    meter.analysers[i].getFloatTimeDomainData(meter.buf);
    let max = 0;
    for (const sample of meter.buf) max = Math.max(max, Math.abs(sample));
    return max;
  };
  return {
    read() {
      const sunk = bus.sink !== null;
      if (!open || sunk || ctx.state !== "running") return { left: 0, right: 0, limiting: false, sunk, drive: [0, 0] };
      const onPath = bus.limiter !== null && bus.insert === null;
      const [left, right] = [peak(2), peak(3)];
      const drive: [number, number] = onPath ? [Math.max(left, peak(0)), Math.max(right, peak(1))] : [left, right];
      return { left, right, limiting: onPath && Math.max(drive[0], drive[1]) > LIMITER_CEILING, sunk, drive };
    },
    close() {
      if (!open) return;
      open = false;
      if (--meter.users > 0) return;
      try { bus.input.disconnect(meter.pre); } catch { /* already gone */ }
      try { bus.output.disconnect(meter.post); } catch { /* already gone */ }
      meter.pre.disconnect();
      meter.post.disconnect();
      if (bus.meter === meter) bus.meter = null;
    },
  };
}

function ramp(ctx: BaseAudioContext, parameter: AudioParam, value: number) {
  parameter.cancelAndHoldAtTime(ctx.currentTime);
  parameter.linearRampToValueAtTime(value, ctx.currentTime + DIP_S);
}

function rampDecks(ctx: BaseAudioContext, bus: Bus, value: number) {
  for (const node of Object.values(bus.decks)) ramp(ctx, node!.gain, value);
}

export interface DipOptions {
  /** Also fade the deck inputs: only for the VST3 host's own switch and stop drain, so no other dip cuts the plugin path. */
  decks?: boolean;
}

/** Fades the bus out (~15 ms), runs fn (waiting at most 2 s), and always fades back in. Errors from fn propagate. */
export async function withMasterDip(ctx: BaseAudioContext, fn: () => void | Promise<void>, options: DipOptions = {}): Promise<void> {
  if (ctx.state !== "running") { await fn(); return; }
  const bus = busFor(ctx);
  const decks = options.decks === true;
  bus.dips++;
  if (decks) bus.deckDips++;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    ramp(ctx, bus.output.gain, 0);
    if (decks) rampDecks(ctx, bus, 0);
    await new Promise(resolve => setTimeout(resolve, DIP_S * 1000));
    const work = Promise.resolve().then(fn);
    work.catch(() => {}); // a late failure after the max wait must not go unhandled
    await Promise.race([work, new Promise<void>(resolve => { timer = setTimeout(resolve, DIP_MAX_WAIT_MS); })]);
  } finally {
    clearTimeout(timer);
    if (--bus.dips === 0) ramp(ctx, bus.output.gain, 1);
    if (decks && --bus.deckDips === 0) rampDecks(ctx, bus, 1);
  }
}

/** The most an analyser holds: 0.68 s at 48 kHz, longer than the 0.5 s between two reads, so no echo falls between them. */
const EAR_FRAMES = 32768;

export interface MasterEar {
  /** The loudest sample of `out` on either channel over the last EAR_FRAMES. */
  peak(): number;
  close(): void;
}

/**
 * Listens to `out` for the engine's sleep (audioSleep.ts), so ringing effects are heard out; null while there is no bus (it
 * never builds one). Two analysers behind a splitter (one would cancel opposite channels), connected onward to nothing.
 */
export function openMasterEar(ctx: BaseAudioContext): MasterEar | null {
  const bus = buses.get(ctx);
  if (!bus) return null;
  const splitter = ctx.createChannelSplitter(2);
  const analysers = [0, 1].map(channel => {
    const node = ctx.createAnalyser();
    node.fftSize = EAR_FRAMES;
    splitter.connect(node, channel);
    return node;
  });
  const buf = new Float32Array(EAR_FRAMES);
  bus.output.connect(splitter);
  return {
    peak() {
      let max = 0;
      for (const node of analysers) {
        node.getFloatTimeDomainData(buf);
        for (const sample of buf) max = Math.max(max, Math.abs(sample));
      }
      return max;
    },
    close() {
      try { bus.output.disconnect(splitter); } catch { /* already gone */ }
      splitter.disconnect();
    },
  };
}

/** The FFT size of «Οπτικά»'s spectrum tap: 1,024 bins, about 21 Hz each at 44.1 kHz, enough to keep a kick apart from the bass. */
export const SPECTRUM_FFT = 2048;

export interface MasterSpectrum {
  /** The bins of `out` in dB (getFloatFrequencyData), into `into` (SPECTRUM_FFT / 2 long); false while there is nothing to
   *  read (the decks feed the VST3 host's tap, or the context is not running), and then `into` is left as it was. */
  read(into: Float32Array<ArrayBuffer>): boolean;
  readonly sampleRate: number;
  close(): void;
}

/**
 * A read-only spectrum of what the speakers hear, for «Οπτικά» (components/visuals/VisualsMode.tsx); null while there is no bus
 * (it never builds one). One analyser hangs off `out` like a tap, connected onward to nothing, so the audio path never
 * changes; rewire and setDeckSink leave `out`'s edges to it alone. It exists only while a spectrum is open, and the last
 * close takes it off.
 */
export function openMasterSpectrum(ctx: BaseAudioContext): MasterSpectrum | null {
  const bus = buses.get(ctx);
  if (!bus) return null;
  if (!bus.spectrum) {
    const analyser = ctx.createAnalyser();
    analyser.fftSize = SPECTRUM_FFT;
    analyser.smoothingTimeConstant = 0; // the visuals smooth per band themselves (lib/visualsAudio.ts)
    bus.output.connect(analyser);
    bus.spectrum = { analyser, users: 0 };
  }
  const spectrum = bus.spectrum;
  spectrum.users++;
  let open = true;
  return {
    sampleRate: ctx.sampleRate,
    read(into) {
      if (!open || bus.sink !== null || ctx.state !== "running") return false;
      spectrum.analyser.getFloatFrequencyData(into);
      return true;
    },
    close() {
      if (!open) return;
      open = false;
      if (--spectrum.users > 0) return;
      try { bus.output.disconnect(spectrum.analyser); } catch { /* already gone */ }
      if (bus.spectrum === spectrum) bus.spectrum = null;
    },
  };
}

/** The waveform tap's frames per read: the samples the MilkDrop scene hands projectM each frame (PCM_SAMPLES in
 *  lib/projectm.ts; projectM keeps its own 576-sample ring and reads its newest 480). */
export const WAVE_FRAMES = 1024;

export interface MasterWave {
  /** The time-domain bytes of `out`'s left and right channels (getByteTimeDomainData, 128 = silence), into `left` and
   *  `right` (WAVE_FRAMES long); false while there is nothing to read (the decks feed the VST3 host's tap, or the context
   *  is not running), and then both arrays are left as they were. */
  read(left: Uint8Array<ArrayBuffer>, right: Uint8Array<ArrayBuffer>): boolean;
  close(): void;
}

/**
 * A read-only waveform of what the speakers hear, for «Οπτικά»'s MilkDrop scene (components/visuals/MilkDropScene.tsx); null
 * while there is no bus (it never builds one). One channel splitter hangs off `out` like a tap, with an analyser on each of its
 * two outputs, connected onward to nothing, so the audio path never changes; rewire and setDeckSink leave `out`'s edges to it
 * alone. It exists only while a waveform is open, and the last close takes it off.
 */
export function openMasterWave(ctx: BaseAudioContext): MasterWave | null {
  const bus = buses.get(ctx);
  if (!bus) return null;
  if (!bus.wave) {
    const splitter = ctx.createChannelSplitter(2);
    const [left, right] = [0, 1].map(() => {
      const node = ctx.createAnalyser();
      node.fftSize = WAVE_FRAMES;
      return node;
    });
    bus.output.connect(splitter);
    splitter.connect(left, 0);
    splitter.connect(right, 1);
    bus.wave = { splitter, left, right, users: 0 };
  }
  const wave = bus.wave;
  wave.users++;
  let open = true;
  return {
    read(left, right) {
      if (!open || bus.sink !== null || ctx.state !== "running") return false;
      wave.left.getByteTimeDomainData(left);
      wave.right.getByteTimeDomainData(right);
      return true;
    },
    close() {
      if (!open) return;
      open = false;
      if (--wave.users > 0) return;
      try { bus.output.disconnect(wave.splitter); } catch { /* already gone */ }
      wave.splitter.disconnect();
      if (bus.wave === wave) bus.wave = null;
    },
  };
}
