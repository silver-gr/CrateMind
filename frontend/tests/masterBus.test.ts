import { afterAll, beforeAll, expect, jest, test } from "bun:test";
import { addMasterTap, deckInput, masterInput, openMasterEar, openMasterMeter, openMasterSpectrum, openMasterWave, removeMasterTap, setDeckSink, setMasterInsert, SPECTRUM_FFT, WAVE_FRAMES, withMasterDip } from "../src/lib/audio/masterBus";
import { createBusListener, createWaveListener, setVisualsWave } from "../src/lib/visualsAudio";

class Parameter {
  value = 1;
  events: unknown[][] = [];
  cancelAndHoldAtTime(time: number) { this.events.push(["hold", time]); }
  linearRampToValueAtTime(value: number, time: number) { this.value = value; this.events.push(["ramp", value, time]); }
}
class Node {
  connections: unknown[] = [];
  /** The input index of each edge, beside `connections`. */
  inputs: number[] = [];
  /** The output index of each edge (connect's second argument), beside `connections`. */
  outputs: number[] = [];
  gain = new Parameter();
  connect(node: unknown, output = 0, input = 0) { this.connections.push(node); this.outputs.push(output); this.inputs.push(input); return node; }
  disconnect(node?: unknown) {
    if (node === undefined) { this.connections = []; this.inputs = []; this.outputs = []; return; }
    if (!this.connections.includes(node)) throw new Error("InvalidAccessError");
    this.inputs = this.inputs.filter((_, i) => this.connections[i] !== node);
    this.outputs = this.outputs.filter((_, i) => this.connections[i] !== node);
    this.connections = this.connections.filter(other => other !== node);
  }
}
class Context {
  state = "running";
  currentTime = 2;
  sampleRate = 48000;
  destination = new Node();
  gains: Node[] = [];
  createGain() { const node = new Node(); this.gains.push(node); return node; }
  analysers: Analyser[] = [];
  createAnalyser() { const node = new Analyser(); this.analysers.push(node); return node; }
  splitters: Node[] = [];
  createChannelSplitter() { const node = new Node(); this.splitters.push(node); return node; }
}
/** Reports `peak` as its loudest sample. */
class Analyser extends Node {
  fftSize = 0;
  peak = 0;
  getFloatTimeDomainData(buf: Float32Array) { buf.fill(0); buf[1] = -this.peak; }
  smoothingTimeConstant = 0.8;
  getFloatFrequencyData(buf: Float32Array) { buf.fill(-30); }
  /** The byte every time-domain read fills. */
  byte = 128;
  getByteTimeDomainData(buf: Uint8Array) { buf.fill(this.byte); }
}

function bus(state = "running") {
  const context = Object.assign(new Context(), { state });
  const ctx = context as unknown as BaseAudioContext;
  const input = masterInput(ctx) as unknown as Node;
  const [, output] = context.gains;
  return { context, ctx, input, output };
}
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

test("the bus is built once per context: in → out → destination", () => {
  const { context, ctx, input, output } = bus();
  expect(masterInput(ctx)).toBe(input as unknown as AudioNode);
  expect(context.gains).toEqual([input, output]);
  expect(input.connections).toEqual([output]);
  expect(output.connections).toEqual([context.destination]);
  expect(masterInput(new Context() as unknown as BaseAudioContext)).not.toBe(input as unknown as AudioNode);
});

test("an insert sits between in and out, is replaced cleanly and keeps its owner's other outputs", () => {
  const { ctx, input, output } = bus();
  const meter = new Node();
  const first = new Node();
  first.connect(meter);
  setMasterInsert(ctx, first as unknown as AudioNode);
  expect(input.connections).toEqual([first]);
  expect(first.connections).toEqual([meter, output]);
  const second = new Node();
  setMasterInsert(ctx, second as unknown as AudioNode);
  expect(input.connections).toEqual([second]);
  expect(first.connections).toEqual([meter]);
  expect(second.connections).toEqual([output]);
  second.disconnect(); // its owner already tore it down
  setMasterInsert(ctx, null);
  expect(input.connections).toEqual([output]);
});

test("each deck gets one lazy unity input into the bus", () => {
  const { context, ctx, input } = bus();
  const a = deckInput(ctx, "A") as unknown as Node;
  expect(deckInput(ctx, "A")).toBe(a as unknown as AudioNode);
  const b = deckInput(ctx, "B") as unknown as Node;
  expect(context.gains.slice(2)).toEqual([a, b]);
  expect(a.gain.value).toBe(1);
  expect(a.connections).toEqual([input]);
  expect(b.connections).toEqual([input]);
});

test("a deck sink feeds A to tap input 0 and B to input 1, takes out off the speakers, keeps the taps; null restores", () => {
  const { context, ctx, input, output } = bus();
  const a = deckInput(ctx, "A") as unknown as Node;
  const recorder = new Node();
  addMasterTap(ctx, recorder as unknown as AudioNode);
  const tap = new Node();
  const insert = new Node();
  setMasterInsert(ctx, insert as unknown as AudioNode);
  setDeckSink(ctx, tap as unknown as AudioNode);
  expect(a.connections).toEqual([tap]);
  expect(a.inputs).toEqual([0]);
  // A deck input built while sunk goes straight to the tap too.
  const b = deckInput(ctx, "B") as unknown as Node;
  expect(b.connections).toEqual([tap]);
  expect(b.inputs).toEqual([1]);
  expect(output.connections).toEqual([recorder]); // the recorder's edge stays
  expect(input.connections).toEqual([insert]);
  setDeckSink(ctx, tap as unknown as AudioNode); // the same sink again changes nothing
  expect(a.connections).toEqual([tap]);
  setDeckSink(ctx, null);
  expect(a.connections).toEqual([input]);
  expect(b.connections).toEqual([input]);
  expect(output.connections).toEqual([recorder, context.destination]);
  setDeckSink(ctx, null);
  expect(output.connections).toEqual([recorder, context.destination]);
  setMasterInsert(ctx, null);
  expect(input.connections).toEqual([output]);
  removeMasterTap(ctx, recorder as unknown as AudioNode);
  expect(output.connections).toEqual([context.destination]);
});

test("a dip fades out over ~15 ms, runs fn, then fades back in", async () => {
  const { ctx, output } = bus();
  const insert = new Node();
  const order: string[] = [];
  jest.useFakeTimers();
  try {
    const done = withMasterDip(ctx, () => { order.push(`fn at gain ${output.gain.value}`); setMasterInsert(ctx, insert as unknown as AudioNode); })
      .then(() => { order.push("done"); });
    await flush();
    expect(output.gain.events).toEqual([["hold", 2], ["ramp", 0, 2.015]]);
    expect(order).toEqual([]);
    jest.advanceTimersByTime(15);
    await flush();
    await done;
    expect(order).toEqual(["fn at gain 0", "done"]);
    expect(output.gain.events.slice(2)).toEqual([["hold", 2], ["ramp", 1, 2.015]]);
    expect(insert.connections).toEqual([output]);
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});

test("without a running context the dip just runs fn", async () => {
  const { ctx, output } = bus("suspended");
  let ran = false;
  await withMasterDip(ctx, async () => { ran = true; });
  expect(ran).toBe(true);
  expect(output.gain.events).toEqual([]);
});

test("a failing fn still fades back in and its error reaches the caller", async () => {
  const { ctx, output } = bus();
  jest.useFakeTimers();
  try {
    const failed = withMasterDip(ctx, () => { throw new Error("boom"); }).then(() => null, (error: Error) => error.message);
    await flush();
    jest.advanceTimersByTime(15);
    expect(await failed).toBe("boom");
    expect(output.gain.value).toBe(1);
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});

test("a stuck fn releases the dip after 2 s, and its late failure stays handled", async () => {
  const { ctx, output } = bus();
  let fail!: (error: Error) => void;
  jest.useFakeTimers();
  try {
    let settled = false;
    const done = withMasterDip(ctx, () => new Promise<void>((_, reject) => { fail = reject; })).then(() => { settled = true; });
    await flush();
    jest.advanceTimersByTime(15);
    await flush();
    jest.advanceTimersByTime(1999);
    await flush();
    expect(settled).toBe(false);
    expect(output.gain.value).toBe(0);
    jest.advanceTimersByTime(1);
    await done;
    expect(output.gain.value).toBe(1);
    fail(new Error("late"));
    await flush();
  } finally { jest.useRealTimers(); }
});

test("an older dip that finishes first does not bring the bus back while a newer one is still working", async () => {
  const { ctx, output } = bus();
  let finishNewer!: () => void;
  jest.useFakeTimers();
  try {
    const older = withMasterDip(ctx, () => {});
    const newer = withMasterDip(ctx, () => new Promise<void>(resolve => { finishNewer = resolve; }));
    await flush();
    jest.advanceTimersByTime(15);
    await older;
    expect(output.gain.value).toBe(0);
    finishNewer();
    await newer;
    expect(output.gain.value).toBe(1);
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});

async function dip(ctx: BaseAudioContext, fn: () => void | Promise<void>, decks: boolean) {
  const done = withMasterDip(ctx, fn, { decks });
  await flush();
  jest.advanceTimersByTime(15);
  await flush();
  return done;
}

test("only a {decks: true} dip ramps the deck inputs; every dip ramps out", async () => {
  const { ctx, output } = bus();
  const a = deckInput(ctx, "A") as unknown as Node;
  const b = deckInput(ctx, "B") as unknown as Node;
  jest.useFakeTimers();
  try {
    let seen: number[] = [];
    await dip(ctx, () => { seen = [output.gain.value, a.gain.value, b.gain.value]; }, false);
    expect(seen).toEqual([0, 1, 1]);
    expect(a.gain.events).toEqual([]);
    await dip(ctx, () => { seen = [output.gain.value, a.gain.value, b.gain.value]; }, true);
    expect(seen).toEqual([0, 0, 0]);
    expect([output.gain.value, a.gain.value, b.gain.value]).toEqual([1, 1, 1]);
    expect(a.gain.events).toEqual([["hold", 2], ["ramp", 0, 2.015], ["hold", 2], ["ramp", 1, 2.015]]);
  } finally { jest.useRealTimers(); }
});

test("an output-only dip opened inside a {decks: true} dip (release() in the stop drain) leaves everything at 1", async () => {
  const { ctx, output } = bus();
  const a = deckInput(ctx, "A") as unknown as Node;
  const b = deckInput(ctx, "B") as unknown as Node;
  let finishInner!: () => void;
  let inner: Promise<void> | null = null;
  jest.useFakeTimers();
  try {
    const outer = dip(ctx, () => {
      // As syncMaximizer(): its dip opens synchronously inside the drain and outlives it.
      inner = withMasterDip(ctx, () => new Promise<void>(resolve => { finishInner = resolve; }));
    }, true);
    await outer;
    // The drain's dip ended: the deck inputs come back although the inner dip still holds out at 0.
    expect([a.gain.value, b.gain.value]).toEqual([1, 1]);
    expect(output.gain.value).toBe(0);
    jest.advanceTimersByTime(15);
    await flush();
    finishInner();
    await inner;
    expect([output.gain.value, a.gain.value, b.gain.value]).toEqual([1, 1, 1]);
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});

test("a failing {decks: true} dip still brings the deck inputs back", async () => {
  const { ctx } = bus();
  const a = deckInput(ctx, "A") as unknown as Node;
  jest.useFakeTimers();
  try {
    const failed = dip(ctx, () => { throw new Error("boom"); }, true).then(() => null, (error: Error) => error.message);
    expect(await failed).toBe("boom");
    expect(a.gain.value).toBe(1);
  } finally { jest.useRealTimers(); }
});

// The safety limiter: its worklet URL comes from AppShell's marker, so a fake document and worklet stand in for it.
class Worklet extends Node {
  static made: { name: string; options: unknown }[] = [];
  onprocessorerror: (() => void) | null = null;
  constructor(_ctx: unknown, name: string, options: unknown) { super(); Worklet.made.push({ name, options }); }
}
const saved = { document: globalThis.document, AudioWorkletNode: globalThis.AudioWorkletNode };
beforeAll(() => {
  globalThis.document = { querySelector: (selector: string) =>
    selector === 'meta[name="cratemind-audio-worklet"]' ? { content: "/assets/peak-limiter.js" } : null } as unknown as Document;
  globalThis.AudioWorkletNode = Worklet as unknown as typeof AudioWorkletNode;
});
afterAll(() => { Object.assign(globalThis, saved); });
function limitedBus(state: string, load: "ok" | "fail") {
  const context = Object.assign(new Context(), { state, modules: [] as string[] });
  Object.assign(context, { audioWorklet: { addModule: async (url: string) => {
    context.modules.push(url);
    if (load === "fail") throw new Error("no module");
  } } });
  Worklet.made = [];
  const ctx = context as unknown as BaseAudioContext;
  const input = masterInput(ctx) as unknown as Node;
  const [, output] = context.gains;
  return { context, ctx, input, output };
}

test("the safety limiter goes in between in and out behind a dip, and the speakers and taps hear it", async () => {
  jest.useFakeTimers();
  try {
    const { context, ctx, input, output } = limitedBus("running", "ok");
    const recorder = new Node();
    addMasterTap(ctx, recorder as unknown as AudioNode);
    await flush();
    expect(context.modules).toEqual(["/assets/peak-limiter.js"]);
    expect(Worklet.made).toEqual([{ name: "cratemind-peak-limiter", options: {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      channelCount: 2, channelCountMode: "clamped-max", channelInterpretation: "speakers",
    } }]);
    expect(output.gain.events).toEqual([["hold", 2], ["ramp", 0, 2.015]]);
    expect(input.connections).toEqual([output]); // not rewired before the bus is silent
    jest.advanceTimersByTime(15);
    await flush();
    const limiter = input.connections[0] as Node;
    expect(limiter).toBeInstanceOf(Worklet);
    expect(limiter.connections).toEqual([output]);
    expect(output.connections).toEqual([context.destination, recorder]);
    expect(output.gain.value).toBe(1);
  } finally { jest.useRealTimers(); }
});

test("the Maximizer's insert takes the safety limiter's place and the limiter comes back after it; a fault removes it", async () => {
  const { ctx, input, output } = limitedBus("suspended", "ok");
  await flush();
  const limiter = input.connections[0] as Worklet;
  expect(limiter).toBeInstanceOf(Worklet);
  const insert = new Node();
  setMasterInsert(ctx, insert as unknown as AudioNode);
  expect(input.connections).toEqual([insert]);
  expect(insert.connections).toEqual([output]);
  expect(limiter.connections).toEqual([]); // never both: their delays would stack
  setMasterInsert(ctx, null);
  expect(input.connections).toEqual([limiter]);
  expect(limiter.connections).toEqual([output]);
  expect(insert.connections).toEqual([]);
  limiter.onprocessorerror!();
  await flush();
  expect(input.connections).toEqual([output]);
  expect(limiter.connections).toEqual([]);
});

test("a failed worklet load, or none to load, leaves the bus in → out", async () => {
  const failed = limitedBus("running", "fail");
  await flush();
  expect(failed.context.modules).toEqual(["/assets/peak-limiter.js"]);
  expect(Worklet.made).toEqual([]);
  expect(failed.input.connections).toEqual([failed.output]);
  expect(failed.output.gain.events).toEqual([]);
  // The plain bus() has no audioWorklet: nothing is loaded at all.
  const { context, input, output } = bus();
  await flush();
  expect(context.gains).toEqual([input, output]);
  expect(input.connections).toEqual([output]);
});

test("a master meter never builds a bus: with none it is null", () => {
  const context = new Context();
  expect(openMasterMeter(context as unknown as BaseAudioContext)).toBeNull();
  expect(context.gains).toEqual([]);
  expect(context.analysers).toEqual([]);
});

test("the meter's taps hang off in and out, survive a sink, an insert and a second meter, and leave with the last close", () => {
  const { context, ctx, input, output } = bus();
  const first = openMasterMeter(ctx)!;
  const second = openMasterMeter(ctx)!;
  expect(context.analysers.length).toBe(4); // shared, built once
  const [pre, post] = [input.connections[1], output.connections[1]] as Node[];
  expect(input.connections).toEqual([output, pre]);
  expect(output.connections).toEqual([context.destination, post]);
  expect(pre.connections).toEqual(context.analysers.slice(0, 2));
  expect(post.connections).toEqual(context.analysers.slice(2));
  expect(context.analysers.every(node => node.fftSize === 2048 && node.connections.length === 0)).toBe(true);
  context.analysers[2].peak = 0.5;
  context.analysers[3].peak = 0.25;
  expect(first.read()).toEqual({ left: 0.5, right: 0.25, limiting: false, sunk: false, drive: [0.5, 0.25] });
  const insert = new Node();
  setMasterInsert(ctx, insert as unknown as AudioNode);
  expect(input.connections).toEqual([pre, insert]);
  setMasterInsert(ctx, null);
  expect(input.connections).toEqual([pre, output]);
  const tap = new Node();
  setDeckSink(ctx, tap as unknown as AudioNode);
  expect(output.connections).toEqual([post]);
  expect(second.read()).toEqual({ left: 0, right: 0, limiting: false, sunk: true, drive: [0, 0] }); // the bus carries nothing
  setDeckSink(ctx, null);
  first.close();
  first.close(); // a second close of the same meter changes nothing
  expect(output.connections).toEqual([post, context.destination]);
  second.close();
  expect(input.connections).toEqual([output]);
  expect(output.connections).toEqual([context.destination]);
  expect(pre.connections).toEqual([]);
});

test("the meter reads silence while the context is not running", () => {
  const { context, ctx } = bus("suspended");
  const meter = openMasterMeter(ctx)!;
  context.analysers.forEach(node => { node.peak = 0.9; });
  expect(meter.read()).toEqual({ left: 0, right: 0, limiting: false, sunk: false, drive: [0, 0] });
  meter.close();
});

test("«LIM» lights only while the safety limiter is in the path and what reaches it is above -1 dBFS", async () => {
  const { context, ctx } = limitedBus("suspended", "ok");
  await flush();
  context.state = "running";
  const meter = openMasterMeter(ctx)!;
  const [preL, preR] = context.analysers;
  preR.peak = 0.95; // above the ceiling (~0.891)
  expect(meter.read().limiting).toBe(true);
  preR.peak = 0.88;
  preL.peak = 0.5;
  expect(meter.read().limiting).toBe(false);
  preL.peak = 1.4;
  setMasterInsert(ctx, new Node() as unknown as AudioNode); // the Maximizer: the safety limiter steps aside
  expect(meter.read().limiting).toBe(false);
  // The LEDs' level is the output's then, whatever reaches the insert.
  expect(meter.read().drive).toEqual([0, 0]);
  setMasterInsert(ctx, null);
  expect(meter.read().limiting).toBe(true);
  // With the limiter in the path the LEDs show what reaches it, so they pass the ceiling into the red while it works
  // (the owner, 2026-12-04: the output stops at the ceiling, so the red never lit); never under the output's level.
  const [, , postL, postR] = context.analysers;
  postL.peak = 0.75;
  postR.peak = 0.890625;
  expect(meter.read()).toMatchObject({ left: 0.75, right: 0.890625, drive: [Math.fround(1.4), 0.890625] });
  meter.close();
  // No limiter at all (none to load): never lit.
  const plain = bus();
  const unlimited = openMasterMeter(plain.ctx)!;
  plain.context.analysers[0].peak = 2;
  expect(unlimited.read().limiting).toBe(false);
  unlimited.close();
});

test("«Οπτικά»'s spectrum: none without a bus, one analyser off out (onward to nothing), and gone with the last close", () => {
  const context = new Context();
  expect(openMasterSpectrum(context as unknown as BaseAudioContext)).toBeNull();
  expect(context.analysers).toEqual([]);
  const { context: ctx2, ctx, input, output } = bus();
  const first = openMasterSpectrum(ctx)!;
  const second = openMasterSpectrum(ctx)!;
  expect(ctx2.analysers.length).toBe(1);
  const [analyser] = ctx2.analysers;
  expect(analyser.fftSize).toBe(SPECTRUM_FFT);
  expect(analyser.smoothingTimeConstant).toBe(0);
  expect(analyser.connections).toEqual([]);
  expect(input.connections).toEqual([output]); // the path is untouched
  expect(output.connections).toEqual([ctx2.destination, analyser]);
  const bins = new Float32Array(SPECTRUM_FFT / 2);
  expect(first.read(bins)).toBe(true);
  expect(bins[3]).toBe(-30);
  setMasterInsert(ctx, new Node() as unknown as AudioNode); // an insert leaves it on out
  expect(output.connections).toContain(analyser);
  setDeckSink(ctx, new Node() as unknown as AudioNode); // the decks go to the VST3 host: nothing to read
  expect(second.read(bins)).toBe(false);
  setDeckSink(ctx, null);
  setMasterInsert(ctx, null);
  first.close();
  first.close();
  expect(output.connections).toContain(analyser); // the other user still reads
  second.close();
  expect(output.connections).toEqual([ctx2.destination]);
  expect(input.connections).toEqual([output]);
});

test("the visuals' listener: opening the mode connects nothing until a frame reads, and closing leaves no analyser", () => {
  const { context, ctx, input, output } = bus();
  const listener = createBusListener(() => openMasterSpectrum(ctx));
  expect(context.analysers).toEqual([]);
  expect(listener.read(1000)).not.toBeNull();
  expect(output.connections).toEqual([context.destination, context.analysers[0]]);
  // The tap's -30 dB in every bin is heard: each band rises off silence on the next frame.
  const heard = listener.read(1100);
  expect(heard!.bass).toBeGreaterThan(0);
  expect(heard!.mid).toBeGreaterThan(0);
  expect(heard!.high).toBeGreaterThan(0);
  listener.close();
  expect(output.connections).toEqual([context.destination]);
  expect(input.connections).toEqual([output]);
  // Open and close again: a new analyser, and again none left.
  const again = createBusListener(() => openMasterSpectrum(ctx));
  again.read(2000);
  again.close();
  expect(output.connections).toEqual([context.destination]);
});

test("«Οπτικά»'s waveform: none without a bus, one splitter and two analysers off out (onward to nothing), gone with the last close", () => {
  const empty = new Context();
  expect(openMasterWave(empty as unknown as BaseAudioContext)).toBeNull();
  expect(empty.splitters).toEqual([]);
  expect(empty.analysers).toEqual([]);
  const { context, ctx, input, output } = bus();
  const first = openMasterWave(ctx)!;
  const second = openMasterWave(ctx)!;
  expect(context.splitters.length).toBe(1);
  expect(context.analysers.length).toBe(2);
  const [splitter] = context.splitters;
  const [left, right] = context.analysers;
  expect(left.fftSize).toBe(WAVE_FRAMES);
  expect(right.fftSize).toBe(WAVE_FRAMES);
  expect(splitter.connections).toEqual([left, right]);
  expect(splitter.outputs).toEqual([0, 1]);
  expect(left.connections).toEqual([]);
  expect(right.connections).toEqual([]);
  expect(input.connections).toEqual([output]); // the path is untouched
  expect(output.connections).toEqual([context.destination, splitter]); // the destination edge kept
  left.byte = 200;
  right.byte = 60;
  const l = new Uint8Array(WAVE_FRAMES), r = new Uint8Array(WAVE_FRAMES);
  expect(first.read(l, r)).toBe(true);
  expect([l[0], r[WAVE_FRAMES - 1]]).toEqual([200, 60]);
  setMasterInsert(ctx, new Node() as unknown as AudioNode); // an insert leaves it on out
  expect(output.connections).toContain(splitter);
  setDeckSink(ctx, new Node() as unknown as AudioNode); // the decks go to the VST3 host: nothing to read
  l.fill(1);
  expect(second.read(l, r)).toBe(false);
  expect(l[0]).toBe(1); // untouched
  expect(output.connections).toEqual([splitter]);
  setDeckSink(ctx, null);
  setMasterInsert(ctx, null);
  context.state = "suspended";
  expect(first.read(l, r)).toBe(false);
  context.state = "running";
  first.close();
  first.close();
  expect(output.connections).toContain(splitter); // the other user still reads
  expect(first.read(l, r)).toBe(false); // a closed one reads nothing
  second.close();
  expect(output.connections).toEqual([context.destination]);
  expect(splitter.connections).toEqual([]);
  expect(input.connections).toEqual([output]);
});

test("the waveform listener: silence without a bus, the tap on the first read, mono the rounded mean, a stand-in opens nothing", () => {
  const none = createWaveListener(() => null);
  const quiet = none.read(1);
  expect(quiet.timeByteArray.length).toBe(WAVE_FRAMES);
  expect([quiet.timeByteArray[0], quiet.timeByteArrayL[5], quiet.timeByteArrayR[9]]).toEqual([128, 128, 128]);
  none.close();

  const { context, ctx, output } = bus();
  const listener = createWaveListener(() => openMasterWave(ctx));
  expect(context.splitters).toEqual([]); // nothing before a frame reads
  context.analysers.length = 0;
  const frame = listener.read(1000);
  const [left, right] = context.analysers;
  expect(output.connections).toEqual([context.destination, context.splitters[0]]);
  left.byte = 200;
  right.byte = 61;
  listener.read(1033);
  expect([frame.timeByteArrayL[0], frame.timeByteArrayR[0], frame.timeByteArray[0]]).toEqual([200, 61, 131]); // (200 + 61 + 1) >> 1
  context.state = "suspended";
  expect(listener.read(1066).timeByteArray[0]).toBe(128); // nothing to hear: silence
  context.state = "running";
  listener.close();
  expect(output.connections).toEqual([context.destination]);
  expect(listener.read(1100).timeByteArrayL[0]).toBe(128);

  // The harness's stand-in fills the frame and never opens the tap.
  const fresh = bus();
  setVisualsWave((_now, into) => { into.timeByteArray.fill(7); into.timeByteArrayL.fill(8); into.timeByteArrayR.fill(9); });
  try {
    const stand = createWaveListener(() => openMasterWave(fresh.ctx));
    const got = stand.read(5);
    expect([got.timeByteArray[0], got.timeByteArrayL[0], got.timeByteArrayR[0]]).toEqual([7, 8, 9]);
    expect(fresh.context.splitters).toEqual([]);
    stand.close();
  } finally { setVisualsWave(null); }
});

test("the sleep policy's ear reads the louder channel of `out`, never builds a bus, and leaves `out` as it was", () => {
  expect(openMasterEar(new Context() as unknown as BaseAudioContext)).toBeNull();
  const { context, ctx, output } = bus();
  const ear = openMasterEar(ctx)!;
  const [splitter] = context.splitters;
  expect(output.connections).toEqual([context.destination, splitter]);
  expect(splitter.connections).toEqual(context.analysers);
  expect(splitter.outputs).toEqual([0, 1]);
  // Longer than the half second between two reads, at any usual rate up to 48 kHz.
  expect(context.analysers.every(node => node.fftSize / 48000 > 0.5)).toBe(true);
  expect(ear.peak()).toBe(0);
  context.analysers[1].peak = 0.25;
  expect(ear.peak()).toBe(0.25);
  ear.close();
  expect(output.connections).toEqual([context.destination]);
});

test("a dip cut by a sleep does not hang and still brings the bus back up", async () => {
  const { context, ctx, output } = bus();
  let ran = false;
  const dip = withMasterDip(ctx, () => { ran = true; });
  context.state = "suspended"; // the clock stands still from here
  await dip;
  expect(ran).toBe(true);
  expect(output.gain.value).toBe(1);
  expect(output.gain.events.at(-1)).toEqual(["ramp", 1, 2 + 0.015]);
});
