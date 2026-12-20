import { afterAll, describe, expect, jest, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { LOW_KILL_Q_DB } from "../src/lib/mixer";
// Bun tests the DSP/graph directly; Vite supplies this emitted module URL in-app.
mock.module("../src/lib/audio/peak-limiter.worklet.js?worker&url", () => ({ default: "/test/peak-limiter.worklet.js" }));
const {
  configurePlayback, deckGraphLevel, disposePlayback, hasPlaybackGraph, preparePlayback,
  playbackContext, playbackProcessingStatus, resetLimiter, setPlaybackTone, setPlaybackVolume,
  sleepPlaybackAudio, soundRequests, unlockPlaybackAudio,
} = await import("../src/lib/playbackAudio");

import { PeakLimiterDSP } from "../src/lib/audio/peak-limiter-core.js";

const worklet = readFileSync(new URL("../src/lib/audio/peak-limiter.worklet.js", import.meta.url), "utf8");
const ceiling = 10 ** (-1 / 20);

function processor(rate: number): any {
  let Constructor: any;
  class Base { port = { onmessage: (_: unknown) => {}, postMessage: (_: unknown) => {} }; }
  new Function("PeakLimiterDSP", "AudioWorkletProcessor", "sampleRate", "registerProcessor", worklet.replace(/^import[^\n]*\n/, ""))(
    PeakLimiterDSP, Base, rate, (_name: string, implementation: any) => { Constructor = implementation; },
  );
  return new Constructor();
}

function render(processor: any, left: Float32Array, right: Float32Array, block = 128) {
  const outputL = new Float32Array(left.length);
  const outputR = new Float32Array(left.length);
  for (let start = 0; start < left.length; start += block) {
    const end = Math.min(left.length, start + block);
    processor.process([[left.subarray(start, end), right.subarray(start, end)]],
      [[outputL.subarray(start, end), outputR.subarray(start, end)]]);
  }
  return [outputL, outputR];
}

describe("sample peak limiter", () => {
  test.each([44100, 48000, 96000])("preserves quiet stereo after exactly 5ms lookahead at %i Hz", rate => {
    const limiter = processor(rate);
    const left = Float32Array.from({ length: 1600 }, (_, i) => Math.sin(i * 0.12) * 0.2);
    const right = Float32Array.from(left, x => -x * 0.5);
    const [outL, outR] = render(limiter, left, right, 73);
    for (let i = 0; i < left.length; i++) {
      expect(outL[i]).toBe(i < limiter.dsp.delay ? 0 : left[i - limiter.dsp.delay]);
      expect(outR[i]).toBe(i < limiter.dsp.delay ? 0 : right[i - limiter.dsp.delay]);
    }
  });

  test.each([44100, 48000, 96000])("bounds impulses and asymmetric stereo without changing stereo ratios at %i Hz", rate => {
    const limiter = processor(rate);
    const left = Float32Array.from({ length: 10000 }, (_, i) => i % 503 === 0 ? 8 : 1.7 * Math.sin(i * 0.23));
    const right = Float32Array.from(left, x => x * -0.25);
    const [outL, outR] = render(limiter, left, right);
    let peak = 0;
    for (let i = 0; i < outL.length; i++) {
      peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
      expect(Math.abs(outR[i] + outL[i] * 0.25)).toBeLessThan(1e-7);
    }
    expect(peak).toBeGreaterThan(0.8);
    expect(peak).toBeLessThanOrEqual(ceiling + 1e-7);
    expect(limiter.dsp.count).toBeLessThanOrEqual(limiter.dsp.delay + 1);
  });

  test("resets stale buffered audio, tolerates disconnected input and nonfinite samples", () => {
    const limiter = processor(48000);
    render(limiter, new Float32Array(128).fill(4), new Float32Array(128).fill(2));
    limiter.port.onmessage({ data: { type: "reset" } });
    const empty = [new Float32Array(513), new Float32Array(513)];
    limiter.process([[]], [empty]);
    expect(empty.every(channel => channel.every(x => x === 0))).toBe(true);
    const [outL, outR] = render(limiter,
      new Float32Array([NaN, Infinity, -Infinity, ...new Array(1000).fill(0)]),
      new Float32Array(1003));
    expect(outL.every(Number.isFinite)).toBe(true);
    expect(outR.every(Number.isFinite)).toBe(true);
  });

  test("recovers toward unity smoothly after a peak", () => {
    const limiter = processor(48000);
    const input = new Float32Array(48000).fill(0.1);
    input[1000] = 8;
    const [out] = render(limiter, input, input);
    expect(out[2000]).toBeLessThan(0.08);
    expect(out[47999]).toBeCloseTo(0.1, 5);
  });

  test("handles mono and a full monotonic peak queue with bounded storage", () => {
    const limiter = processor(48000);
    const mono = Float32Array.from({ length: 3000 }, (_, i) => 0.5 - i / 10000);
    const output = [new Float32Array(3000), new Float32Array(3000)];
    limiter.process([[mono]], [output]);
    expect(limiter.dsp.count).toBe(limiter.dsp.delay + 1);
    expect(output[0]).toEqual(output[1]);
    for (let i = limiter.dsp.delay; i < mono.length; i++) expect(output[0][i]).toBe(mono[i - limiter.dsp.delay]);
  });
});

class Parameter {
  value = 1;
  mode = "initial";
  cancelAndHoldAtTime() {}
  setValueAtTime(value: number, time = 0) { if (time > 0) this.events.push(["snap", value, time]); else { this.value = value; this.mode = "immediate"; } }
  rampAt = 0;
  linearRampToValueAtTime(value: number, time: number) { this.value = value; this.mode = "ramp"; this.rampAt = time; }
  cancelScheduledValues() { this.events = []; }
  setTargetAtTime(value: number, _time: number, constant: number) { this.events.push(["target", value, constant]); }
  events: unknown[][] = [];
}
class Biquad extends Node {
  type = "";
  frequency = new Parameter();
  Q = new Parameter();
}
class Node {
  connections: unknown[] = [];
  disconnects = 0;
  gain = new Parameter();
  connect(node: unknown) { this.connections.push(node); return node; }
  // As WebAudio: a bare disconnect() drops every edge; disconnect(target) only that one, and throws when it is not there.
  disconnect(target?: unknown) {
    this.disconnects++;
    if (target === undefined) { this.connections = []; return; }
    if (!this.connections.includes(target)) throw new Error("InvalidAccessError");
    this.connections = this.connections.filter(node => node !== target);
  }
}
class Context {
  state = "suspended";
  resumeAllowed = true;
  currentTime = 0;
  sampleRate = 48000;
  scripts: ScriptProcessor[] = [];
  scriptUnsupported = false;
  destination = {};
  sources = 0;
  gains: Node[] = [];
  filters: Biquad[] = [];
  listeners = new Map<string, () => void>();
  pendingModule: (() => void) | null = null;
  rejectModule: ((error: Error) => void) | null = null;
  audioWorklet = { addModule: (_url: string) => new Promise<void>((resolve, reject) => {
    this.pendingModule = resolve; this.rejectModule = reject;
  }) };
  constructor() { contexts.push(this); }
  async resume() { if (this.resumeAllowed) this.setState("running"); }
  async suspend() { this.setState("suspended"); }
  setState(state: string) { this.state = state; this.listeners.get("statechange")?.(); }
  addEventListener(type: string, listener: () => void) { this.listeners.set(type, listener); }
  createBiquadFilter() { const node = new Biquad(); this.filters.push(node); return node; }
  createScriptProcessor(bufferSize: number, inputChannels: number, outputChannels: number) {
    if (this.scriptUnsupported) throw new Error("No compatible processor");
    expect([bufferSize, inputChannels, outputChannels]).toEqual([1024, 2, 2]);
    const node = new ScriptProcessor(); this.scripts.push(node); return node;
  }
  createGain() { const node = new Node(); this.gains.push(node); return node; }
  analysers: Analyser[] = [];
  createAnalyser() { const node = new Analyser(); this.analysers.push(node); return node; }
  createMediaElementSource() { this.sources++; return new Node(); }
}
class Analyser extends Node {
  fftSize = 2048;
  fill = 0; // constant sample value the next read returns
  reads: Float32Array[] = [];
  getFloatTimeDomainData(buf: Float32Array) { buf.fill(this.fill); this.reads.push(buf); }
}
class ScriptProcessor extends Node {
  onaudioprocess: ((event: any) => void) | null = null;
  render(left: Float32Array, right = left) {
    const output = [new Float32Array(left.length), new Float32Array(left.length)];
    this.onaudioprocess?.({
      inputBuffer: { numberOfChannels: 2, getChannelData: (channel: number) => [left, right][channel] },
      outputBuffer: { numberOfChannels: 2, getChannelData: (channel: number) => output[channel] },
    });
    return output;
  }
}
const contexts: Context[] = [];
const worklets: Worklet[] = [];
class Worklet extends Node {
  onprocessorerror?: () => void;
  resets = 0;
  port = { postMessage: () => { this.resets++; }, onmessage: null as null | ((event: any) => void) };
  constructor() { super(); worklets.push(this); }
}
const originalContext = globalThis.AudioContext;
const originalWorklet = globalThis.AudioWorkletNode;
afterAll(() => {
  globalThis.AudioContext = originalContext;
  globalThis.AudioWorkletNode = originalWorklet;
});

test("graph lifecycle keeps one source, ignores stale loads, replaces failed worklets and preserves master", async () => {
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = Worklet as unknown as typeof AudioWorkletNode;
  const audio = Object.assign(new EventTarget(), { volume: 0.4, muted: false }) as HTMLAudioElement;
  await configurePlayback(audio, { gainDb: -6, limiterEnabled: false });
  expect(hasPlaybackGraph(audio)).toBe(false);
  await unlockPlaybackAudio();
  await preparePlayback(audio);
  const context = contexts[0];
  const [gain, master] = context.gains;
  const [lo, , , , lp] = context.filters;
  expect(master.gain.value).toBe(0.4);
  expect(gain.gain.value).toBeCloseTo(10 ** (-6 / 20));
  expect(gain.gain.mode).toBe("ramp");
  expect(audio.volume).toBe(1);
  setPlaybackVolume(audio, 0);
  expect(master.gain.value).toBe(0);
  expect(audio.volume).toBe(1);

  const stale = configurePlayback(audio, { gainDb: 12, limiterEnabled: true });
  await configurePlayback(audio, { gainDb: 0, limiterEnabled: false, immediate: true });
  context.pendingModule?.();
  expect(await stale).toBe(false);
  expect(worklets.length).toBe(0);
  expect(gain.gain.value).toBe(1);
  expect(gain.gain.mode).toBe("immediate");
  expect(gain.connections).toEqual([lo]);
  expect(lp.connections).toEqual([master]);

  let processingUpdates = 0;
  audio.addEventListener("cratemind-processing-change", () => { processingUpdates++; });
  expect(await configurePlayback(audio, { gainDb: 3, limiterEnabled: true })).toBe(true);
  expect(processingUpdates).toBe(1);
  expect(lp.connections).toEqual([worklets[0]]);
  expect(worklets[0].connections).toEqual([master]);
  expect(playbackProcessingStatus(audio).limiterReady).toBe(false);
  worklets[0].port.onmessage?.({ data: { type: "ready" } });
  expect(playbackProcessingStatus(audio).limiterReady).toBe(true);
  resetLimiter(audio);
  expect(worklets[0].resets).toBe(1);
  worklets[0].onprocessorerror?.();
  expect(processingUpdates).toBe(3);
  expect(lp.connections).toEqual([context.scripts[0]]);
  expect(playbackProcessingStatus(audio).limiterReady).toBe(false);
  context.scripts[0].render(new Float32Array(1024));
  expect(playbackProcessingStatus(audio)).toEqual({ active: true, limiterReady: true,
    limiterUnavailable: false, limiterEngine: "compatibility" });
  expect(await configurePlayback(audio, { gainDb: 0, limiterEnabled: true })).toBe(true);

  disposePlayback(audio);
  await preparePlayback(audio);
  expect(context.sources).toBe(1);
  expect(lp.connections).toEqual([context.scripts[0]]);
  expect(master.gain.value).toBe(0);
  expect(hasPlaybackGraph(audio)).toBe(true);

  const detached = { volume: 0.2, muted: false } as HTMLAudioElement;
  const pendingPrepare = preparePlayback(detached);
  disposePlayback(detached);
  await pendingPrepare;
  expect(hasPlaybackGraph(detached)).toBe(false);
  expect(context.sources).toBe(1);

  const blocked = { volume: 0.7, muted: false } as HTMLAudioElement;
  context.state = "suspended";
  context.resumeAllowed = false;
  await preparePlayback(blocked);
  expect(hasPlaybackGraph(blocked)).toBe(false);
  expect(blocked.volume).toBe(0.7);
  context.resumeAllowed = true;
  await preparePlayback(blocked);
  expect(hasPlaybackGraph(blocked)).toBe(true);
  expect(context.sources).toBe(2);
});

test("a stalled worklet load starts compatible processing after 1.5 seconds and preserves gain/master", async () => {
  const playback = await import("../src/lib/playbackAudio.ts?loading-timeout");
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = Worklet as unknown as typeof AudioWorkletNode;
  const audio = Object.assign(new EventTarget(), { volume: 0.4, muted: false }) as HTMLAudioElement;
  await playback.configurePlayback(audio, { gainDb: -72, limiterEnabled: false });
  await playback.preparePlayback(audio);
  const context = contexts.at(-1)!;
  const [gain, master] = context.gains;
  const workletCount = worklets.length;
  let updates = 0;
  audio.addEventListener("cratemind-processing-change", () => { updates++; });
  jest.useFakeTimers();
  try {
    const pending = playback.configurePlayback(audio, { gainDb: -6, limiterEnabled: true });
    let settled = false;
    void pending.then(() => { settled = true; });
    jest.advanceTimersByTime(1499);
    await Promise.resolve();
    expect(settled).toBe(false);
    jest.advanceTimersByTime(1);
    expect(await pending).toBe(true);
    expect(playback.playbackProcessingStatus(audio)).toEqual({ active: true, limiterReady: false,
      limiterUnavailable: false, limiterEngine: "compatibility" });
    expect(context.filters[4].connections).toEqual([context.scripts[0]]);
    expect(context.scripts[0].connections).toEqual([master]);
    const [busIn, busOut] = context.gains.slice(2);
    expect(master.connections).toEqual([busIn, context.analysers[0]]);
    expect(busIn.connections).toEqual([busOut]);
    expect(busOut.connections).toEqual([context.destination]);
    expect(gain.gain.value).toBeCloseTo(10 ** (-6 / 20));
    expect(master.gain.value).toBe(0.4);
    expect(updates).toBe(1);
    const input = new Float32Array(1024).fill(4);
    const [limited] = context.scripts[0].render(input);
    expect(Math.max(...limited.map(Math.abs))).toBeLessThanOrEqual(ceiling + 1e-7);
    expect(limited.some(x => x > 0.8)).toBe(true);
    expect(playback.playbackProcessingStatus(audio).limiterReady).toBe(true);
    // A later browser completion cannot attach processing after the bounded load failed.
    context.pendingModule?.();
    await Promise.resolve();
    expect(jest.getTimerCount()).toBe(0);
    expect(worklets.length).toBe(workletCount);
    await playback.preparePlayback(audio);
    expect(context.sources).toBe(1);
  } finally { jest.useRealTimers(); }
});

test("a stale rejected worklet load cannot reroute or notify a newer disabled configuration", async () => {
  const playback = await import("../src/lib/playbackAudio.ts?stale-loading-error");
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = Worklet as unknown as typeof AudioWorkletNode;
  const audio = Object.assign(new EventTarget(), { volume: 0.3, muted: false }) as HTMLAudioElement;
  await playback.preparePlayback(audio);
  const context = contexts.at(-1)!;
  const [gain, master] = context.gains;
  let updates = 0;
  audio.addEventListener("cratemind-processing-change", () => { updates++; });
  const stale = playback.configurePlayback(audio, { gainDb: 12, limiterEnabled: true });
  await playback.configurePlayback(audio, { gainDb: -72, limiterEnabled: false, immediate: true });
  const disconnects = gain.disconnects;
  context.rejectModule?.(new Error("Late worklet fetch failure"));
  expect(await stale).toBe(false);
  expect(gain.disconnects).toBe(disconnects);
  expect(context.filters[4].connections).toEqual([master]);
  expect(gain.gain.value).toBe(10 ** (-72 / 20));
  expect(updates).toBe(0);
});

test.each([44100, 48000, 96000])("compatible callback processes quiet audio, limits stereo peaks, resets and bypasses at %i Hz", async rate => {
  const playback = await import(`../src/lib/playbackAudio.ts?compatible-${rate}`);
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = undefined as unknown as typeof AudioWorkletNode;
  const audio = Object.assign(new EventTarget(), { volume: 0.7, muted: false }) as HTMLAudioElement;
  await playback.preparePlayback(audio);
  const context = contexts.at(-1)!;
  context.sampleRate = rate;
  expect(await playback.configurePlayback(audio, { gainDb: 12, limiterEnabled: true })).toBe(true);
  const compatible = context.scripts[0];
  const [gain, master] = context.gains;
  const delay = Math.round(rate * 0.005);
  expect(playback.playbackProcessingStatus(audio).limiterReady).toBe(false);
  expect(context.filters[4].connections).toEqual([compatible]);
  expect(compatible.connections).toEqual([master]);
  const quietL = Float32Array.from({ length: 1024 }, (_, i) => 0.2 * Math.sin(i * 0.1));
  const quietR = Float32Array.from(quietL, x => -0.5 * x);
  const quiet = compatible.render(quietL, quietR);
  for (let i = 0; i < quietL.length; i++) {
    expect(quiet[0][i]).toBe(i < delay ? 0 : quietL[i - delay]);
    expect(quiet[1][i]).toBe(i < delay ? 0 : quietR[i - delay]);
  }
  expect(playback.playbackProcessingStatus(audio).limiterReady).toBe(true);
  playback.resetLimiter(audio);
  // The exact same core output is used in the worklet and compatibility callbacks.
  const reference = processor(rate);
  let peak = 0;
  for (let block = 0; block < 8; block++) {
    const left = Float32Array.from({ length: 1024 }, (_, i) => i % 503 === 0 ? 8 : Math.sin(i * 0.37) * 2);
    const right = Float32Array.from(left, x => x * -0.25);
    const output = compatible.render(left, right);
    expect(output).toEqual(render(reference, left, right, 1024));
    for (let i = 0; i < left.length; i++) {
      peak = Math.max(peak, Math.abs(output[0][i]), Math.abs(output[1][i]));
      expect(Math.abs(output[1][i] + output[0][i] * 0.25)).toBeLessThan(1e-7);
    }
  }
  expect(peak).toBeGreaterThan(0.8);
  expect(peak).toBeLessThanOrEqual(ceiling + 1e-7);
  playback.resetLimiter(audio);
  expect(compatible.render(new Float32Array(1024)).every(channel => channel.every(x => x === 0))).toBe(true);
  await playback.configurePlayback(audio, { gainDb: 0, limiterEnabled: false, immediate: true });
  expect(context.filters[4].connections).toEqual([master]);
  expect(gain.gain.value).toBe(1);
  expect(compatible.connections).toEqual([]);
  expect(playback.playbackProcessingStatus(audio).limiterReady).toBe(false);
  // Even a previously queued main-thread callback cannot replay buffered audio after bypass.
  expect(compatible.render(new Float32Array(1024).fill(8)).every(channel => channel.every(x => x === 0))).toBe(true);
  await playback.configurePlayback(audio, { gainDb: 0, limiterEnabled: true });
  expect(compatible.render(new Float32Array(1024)).every(channel => channel.every(x => x === 0))).toBe(true);
  playback.disposePlayback(audio);
});

test.each(["disable", "dispose"])("a stalled worklet cannot install a compatible node after %s", async operation => {
  const playback = await import(`../src/lib/playbackAudio.ts?compatible-race-${operation}`);
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = Worklet as unknown as typeof AudioWorkletNode;
  const audio = Object.assign(new EventTarget(), { volume: 0.5, muted: false }) as HTMLAudioElement;
  await playback.preparePlayback(audio);
  const context = contexts.at(-1)!;
  const [gain, master] = context.gains;
  let updates = 0;
  audio.addEventListener("cratemind-processing-change", () => { updates++; });
  jest.useFakeTimers();
  try {
    const pending = playback.configurePlayback(audio, { gainDb: 12, limiterEnabled: true });
    if (operation === "disable") await playback.configurePlayback(audio, { gainDb: 0, limiterEnabled: false });
    else playback.disposePlayback(audio);
    const disconnects = gain.disconnects;
    jest.advanceTimersByTime(1500);
    expect(await pending).toBe(false);
    expect(context.scripts).toHaveLength(0);
    expect(gain.disconnects).toBe(disconnects);
    expect(context.filters[4].connections).toEqual(operation === "disable" ? [master] : []);
    expect(updates).toBe(0);
    context.pendingModule?.();
    await Promise.resolve();
    expect(context.scripts).toHaveLength(0);
    // A deliberate new configuration is allowed to use the fallback after the stale request.
    if (operation === "dispose") await playback.preparePlayback(audio);
    else await playback.configurePlayback(audio, { gainDb: 0, limiterEnabled: true });
    expect(context.scripts).toHaveLength(1);
    expect(context.filters[4].connections).toEqual([context.scripts[0]]);
  } finally { jest.useRealTimers(); }
});

test("both unavailable engines retain an audible normalization bypass and report no limiter", async () => {
  const playback = await import("../src/lib/playbackAudio.ts?no-engines");
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = undefined as unknown as typeof AudioWorkletNode;
  const audio = Object.assign(new EventTarget(), { volume: 0.8, muted: false }) as HTMLAudioElement;
  await playback.preparePlayback(audio);
  const context = contexts.at(-1)!;
  context.scriptUnsupported = true;
  expect(await playback.configurePlayback(audio, { gainDb: -6, limiterEnabled: true })).toBe(false);
  const [gain, master] = context.gains;
  expect(context.filters[4].connections).toEqual([master]);
  const [busIn, busOut] = context.gains.slice(2);
  expect(master.connections).toEqual([busIn, context.analysers[0]]);
  expect(busIn.connections).toEqual([busOut]);
  expect(busOut.connections).toEqual([context.destination]);
  expect(gain.gain.value).toBeCloseTo(10 ** (-6 / 20));
  expect(playback.playbackProcessingStatus(audio)).toEqual({ active: true, limiterReady: false,
    limiterUnavailable: true, limiterEngine: null });
});

// Filters are indexed from the context's list: [lo, mid, hi, hp, lp, kill1, kill2] per graph.
test.each([["worklet", Worklet], ["compatibility", undefined], ["bypass", null]])("route puts gain -> lo -> kill1 -> kill2 -> mid -> hi -> hp -> lp before the limiter (%s)", async (mode, engine) => {
  const playback = await import(`../src/lib/playbackAudio.ts?route-${mode}`);
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = (engine ?? undefined) as unknown as typeof AudioWorkletNode;
  const audio = Object.assign(new EventTarget(), { volume: 0.5, muted: false }) as HTMLAudioElement;
  await playback.preparePlayback(audio);
  const context = contexts.at(-1)!;
  const [gain, master] = context.gains;
  const [lo, mid, hi, hp, lp, k1, k2] = context.filters;
  const limited = mode !== "bypass";
  if (limited) {
    const loading = playback.configurePlayback(audio, { gainDb: 0, limiterEnabled: true });
    context.pendingModule?.();
    await loading;
  }
  expect(gain.connections).toEqual([lo]);
  expect(lo.connections).toEqual([k1]);
  expect(k1.connections).toEqual([k2]);
  expect(k2.connections).toEqual([mid]);
  expect(mid.connections).toEqual([hi]);
  expect(hi.connections).toEqual([hp]);
  expect(hp.connections).toEqual([lp]);
  const limiter = mode === "worklet" ? worklets.at(-1)! : context.scripts.at(-1)!;
  expect(lp.connections).toEqual(limited ? [limiter] : [master]);
  if (limited) expect(limiter.connections).toEqual([master]);
  expect([lo.type, mid.type, hi.type, hp.type, lp.type]).toEqual(["lowshelf", "peaking", "highshelf", "highpass", "lowpass"]);
  expect([mid.Q.value, hp.Q.value, lp.Q.value]).toEqual([0.7, -3.0103, -3.0103]);
  expect([k1.type, k1.frequency.value, k1.Q.value, k2.type, k2.frequency.value, k2.Q.value]).toEqual(["highpass", 0, LOW_KILL_Q_DB[0], "highpass", 0, LOW_KILL_Q_DB[1]]);
  playback.disposePlayback(audio);
  for (const node of [gain, lo, k1, k2, mid, hi, hp, lp]) expect(node.connections).toEqual([]);
});

test("a tone set before the graph exists is applied when it is created; later changes ramp, neutral filter snaps", async () => {
  const playback = await import("../src/lib/playbackAudio.ts?tone");
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = undefined as unknown as typeof AudioWorkletNode;
  const audio = Object.assign(new EventTarget(), { volume: 0.5, muted: false }) as HTMLAudioElement;
  expect(playback.setPlaybackTone(audio, { eq: { hi: 1, mid: -1, lo: -1 }, filter: -1 })).toBe(false);
  await playback.preparePlayback(audio);
  const context = contexts.at(-1)!;
  const [lo, mid, hi, hp, lp, k1, k2] = context.filters;
  expect([hi.gain.value, mid.gain.value, lo.gain.value]).toEqual([6, -26, -26]);
  expect([k1.frequency.value, k2.frequency.value]).toEqual([200, 200]);
  expect(lp.frequency.value).toBeCloseTo(60);
  expect(hp.frequency.value).toBe(0);
  expect(playback.setPlaybackTone(audio, { eq: { hi: 0, mid: 0, lo: -0.5 }, filter: 0 })).toBe(true);
  expect(lo.gain.events).toEqual([["target", -13, 0.015]]);
  // Out of the kill zone the two high-passes glide back and snap to 0 Hz (flat), like the FILTER's parked high-pass.
  for (const k of [k1, k2]) expect(k.frequency.events).toEqual([["target", 0, 0.015], ["snap", 0, 0.1]]);
  expect(lp.frequency.events).toEqual([["target", 24000, 0.015], ["snap", 24000, 0.1]]);
  expect(hp.frequency.events).toEqual([["target", 0, 0.015], ["snap", 0, 0.1]]);
  expect(hi.gain.events).toEqual([["target", 0, 0.015]]);
});

test("a context that suspends is resumed on statechange", async () => {
  const playback = await import("../src/lib/playbackAudio.ts?statechange");
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = undefined as unknown as typeof AudioWorkletNode;
  const audio = Object.assign(new EventTarget(), { volume: 0.5, muted: false }) as HTMLAudioElement;
  await playback.preparePlayback(audio);
  const context = contexts.at(-1)!;
  expect(context.state).toBe("running");
  context.setState("suspended");
  await Promise.resolve();
  expect(context.state).toBe("running");
  // A pending (never-settling) resume must not throw or loop.
  context.resume = () => new Promise<void>(() => {});
  context.setState("suspended");
  expect(context.state).toBe("suspended");
  expect(playback.hasPlaybackGraph(audio)).toBe(true);
});

test("resume decision: only a stopped context that has played; statechange retries are capped, an outside event starts again", async () => {
  const { nextResumeAttempt, MAX_STATECHANGE_RESUMES } = await import("../src/lib/playbackAudio.ts?resume-decision");
  expect(nextResumeAttempt("interrupted", true, 0, "statechange")).toBe(1);
  expect(nextResumeAttempt("suspended", true, MAX_STATECHANGE_RESUMES - 1, "statechange")).toBe(MAX_STATECHANGE_RESUMES);
  expect(nextResumeAttempt("suspended", true, MAX_STATECHANGE_RESUMES, "statechange")).toBeNull();
  expect(nextResumeAttempt("interrupted", true, MAX_STATECHANGE_RESUMES, "external")).toBe(1);
  // Never before the first play (the play gesture starts it), never a running or closed context.
  expect(nextResumeAttempt("suspended", false, 0, "external")).toBeNull();
  expect(nextResumeAttempt("running", true, 0, "external")).toBeNull();
  expect(nextResumeAttempt("closed", true, 0, "statechange")).toBeNull();
});

test("an interrupted context is retried on focus, gestures, visibility and device changes, without looping", async () => {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const devices = new EventTarget();
  const saved = { window: globalThis.window, document: globalThis.document, navigator: globalThis.navigator };
  Object.assign(globalThis, { window: win, document: doc });
  Object.defineProperty(globalThis, "navigator", { value: { mediaDevices: devices }, configurable: true, writable: true });
  try {
    const playback = await import("../src/lib/playbackAudio.ts?recovery");
    globalThis.AudioContext = Context as unknown as typeof AudioContext;
    const context = playback.playbackContext() as unknown as Context;
    let resumes = 0;
    context.resume = async () => { resumes++; };
    // Before the first play nothing resumes it.
    win.dispatchEvent(new Event("pointerdown"));
    expect(resumes).toBe(0);
    context.setState("running");
    // A lost device: each statechange retries, up to the cap.
    for (let i = 0; i < 6; i++) context.setState("interrupted");
    expect(resumes).toBe(playback.MAX_STATECHANGE_RESUMES);
    for (const [target, type] of [[win, "focus"], [win, "pointerdown"], [win, "keydown"], [doc, "visibilitychange"], [devices, "devicechange"]] as const)
      target.dispatchEvent(new Event(type));
    expect(resumes).toBe(playback.MAX_STATECHANGE_RESUMES + 5);
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(resumes).toBe(playback.MAX_STATECHANGE_RESUMES + 5);
    // Back to running: outside events do nothing.
    context.setState("running");
    win.dispatchEvent(new Event("focus"));
    expect(resumes).toBe(playback.MAX_STATECHANGE_RESUMES + 5);
  } finally {
    Object.assign(globalThis, { window: saved.window, document: saved.document });
    Object.defineProperty(globalThis, "navigator", { value: saved.navigator, configurable: true, writable: true });
  }
});

describe("asleep on purpose", () => {
  /** The hard case: "running" until the suspend lands, and a resume() before that resolves at once and does nothing. */
  class SleepyContext extends Context {
    suspends = 0;
    resumes = 0;
    land: (() => void) | null = null;
    suspend() {
      this.suspends++;
      return new Promise<void>(resolve => { this.land = () => { this.land = null; this.setState("suspended"); resolve(); }; });
    }
    override async resume() { this.resumes++; await super.resume(); }
  }
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  let n = 0;
  async function withWindow(fn: (h: { playback: typeof import("../src/lib/playbackAudio"); context: SleepyContext; events: () => void }) => Promise<void>) {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { hidden: false, querySelector: () => null });
    const devices = new EventTarget();
    const saved = { window: globalThis.window, document: globalThis.document, navigator: globalThis.navigator, AudioContext: globalThis.AudioContext };
    Object.assign(globalThis, { window: win, document: doc, AudioContext: SleepyContext });
    Object.defineProperty(globalThis, "navigator", { value: { mediaDevices: devices }, configurable: true, writable: true });
    try {
      const playback = await import(`../src/lib/playbackAudio.ts?sleep-${n++}`);
      await playback.unlockPlaybackAudio();
      const context = playback.playbackContext() as unknown as SleepyContext;
      expect(context.state).toBe("running");
      context.resumes = 0;
      await fn({ playback, context, events: () => {
        for (const [target, type] of [[win, "focus"], [win, "pointerdown"], [win, "keydown"], [doc, "visibilitychange"], [devices, "devicechange"]] as const)
          target.dispatchEvent(new Event(type));
      } });
    } finally {
      Object.assign(globalThis, { window: saved.window, document: saved.document, AudioContext: saved.AudioContext });
      Object.defineProperty(globalThis, "navigator", { value: saved.navigator, configurable: true, writable: true });
    }
  }

  test("no recovery path wakes it: the statechange, focus, a press, a key, visibility or a new device", () => withWindow(async ({ playback, context, events }) => {
    playback.sleepPlaybackAudio();
    events(); // while the suspend is pending
    context.land!();
    await flush();
    events();
    expect([context.state, context.resumes, playback.playbackAsleep()]).toEqual(["suspended", 0, true]);
    playback.sleepPlaybackAudio();
    expect(context.suspends).toBe(1);
  }));

  test("wanting sound wakes it, and from then on a stop is a lost device again", () => withWindow(async ({ playback, context, events }) => {
    playback.sleepPlaybackAudio();
    context.land!();
    await flush();
    const before = playback.soundRequests();
    await playback.unlockPlaybackAudio();
    expect([context.state, playback.playbackAsleep(), playback.soundRequests()]).toEqual(["running", false, before + 1]);
    context.resumeAllowed = false;
    context.setState("interrupted");
    expect(context.resumes).toBe(2);
    events();
    expect(context.resumes).toBe(7);
  }));

  test("a device lost while asleep is left alone, and recovered once sound is wanted", () => withWindow(async ({ playback, context, events }) => {
    playback.sleepPlaybackAudio();
    context.land!();
    await flush();
    context.resumeAllowed = false;
    context.setState("interrupted");
    events();
    expect(context.resumes).toBe(0);
    await playback.unlockPlaybackAudio(); // the device is still gone
    expect(context.state).toBe("interrupted");
    context.resumeAllowed = true;
    events();
    await flush();
    expect(context.state).toBe("running");
  }));

  test.each([true, false])("a wake while the suspend is pending ends awake (statechange heard: %p)", heard => withWindow(async ({ playback, context }) => {
    playback.sleepPlaybackAudio();
    await playback.unlockPlaybackAudio();
    if (!heard) context.listeners.delete("statechange");
    context.land!();
    await flush();
    expect([context.state, playback.playbackAsleep()]).toEqual(["running", false]);
  }));

  test("a suspend racing a deck's play: the engine starts and the context ends running", () => withWindow(async ({ playback, context }) => {
    const { StretchDeck } = await import("../src/lib/audio/stretchDeck");
    const { Ctx, Node: EngineNode, settle } = await import("./stretchDeckFakes");
    // The engine's own fake context, whose state is this one's.
    const ctx = new Ctx();
    Object.defineProperty(ctx, "state", { get: () => context.state });
    ctx.resume = () => context.resume();
    const tell = context.setState.bind(context);
    context.setState = state => { tell(state); ctx.listeners.forEach(l => l()); };
    const savedFetch = globalThis.fetch;
    globalThis.fetch = (async () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) })) as unknown as typeof fetch;
    Object.defineProperty(globalThis, "location", { value: { href: "http://app.test/play" }, configurable: true, writable: true });
    const node = new EngineNode();
    const deck = new StretchDeck(ctx as unknown as AudioContext, (async () => node) as never);
    try {
      deck.src = "/api/tracks/1/audio";
      deck.load();
      await settle();
      for (const landsFirst of [true, false]) {
        playback.sleepPlaybackAudio();
        if (landsFirst) context.land!();
        const unlocked = playback.unlockPlaybackAudio(); // MiniPlayer's prepare(), then play()
        const started = deck.play();
        context.land?.();
        await Promise.all([unlocked, started]);
        await flush();
        expect([context.state, playback.playbackAsleep(), deck.paused, node.last().active]).toEqual(["running", false, false, true]);
        deck.pause();
      }
    } finally {
      deck.dispose();
      globalThis.fetch = savedFetch;
    }
  }));

  test("a context that comes back by itself counts as awake", () => withWindow(async ({ playback, context }) => {
    playback.sleepPlaybackAudio();
    context.land!();
    await flush();
    await context.resume(); // StretchDeck.tryStart resumes the context itself
    expect(playback.playbackAsleep()).toBe(false);
  }));

  test("a suspend that fails leaves it awake", () => withWindow(async ({ playback, context }) => {
    context.suspend = () => Promise.reject(new Error("InvalidStateError"));
    playback.sleepPlaybackAudio();
    await flush();
    expect([context.state, playback.playbackAsleep()]).toEqual(["running", false]);
  }));

  test("a deck's processing still reads as active while asleep, so «Πάτησε αναπαραγωγή…» does not show", () => withWindow(async ({ playback, context }) => {
    const audio = Object.assign(new EventTarget(), { volume: 1, muted: false }) as HTMLAudioElement;
    await playback.preparePlayback(audio);
    expect(playback.playbackProcessingStatus(audio).active).toBe(true);
    playback.sleepPlaybackAudio();
    context.land!();
    await flush();
    expect(playback.playbackProcessingStatus(audio).active).toBe(true);
    context.resumeAllowed = false;
    await playback.unlockPlaybackAudio(); // a real stop says so
    expect(playback.playbackProcessingStatus(audio).active).toBe(false);
  }));
});

test("an engine's own output node feeds the unchanged filter chain without createMediaElementSource", async () => {
  const playback = await import("../src/lib/playbackAudio.ts?engine-output");
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = Worklet as unknown as typeof AudioWorkletNode;
  expect(playback.playbackContext()).toBe(playback.playbackContext());
  expect(contexts.at(-1)!.state).toBe("suspended");
  const output = new Node();
  const media = Object.assign(new EventTarget(), { volume: 0.5, muted: false, output }) as unknown as import("../src/lib/media").MediaLike;
  await playback.preparePlayback(media);
  const context = contexts.at(-1)!;
  const [gain, master] = context.gains;
  const [lo, mid, hi, hp, lp, k1, k2] = context.filters;
  expect(context.sources).toBe(0);
  expect(playback.hasPlaybackGraph(media)).toBe(true);
  expect(output.connections).toEqual([gain]);
  expect([gain, lo, k1, k2, mid, hi, hp, lp].map(node => node.connections)).toEqual([[lo], [k1], [k2], [mid], [hi], [hp], [lp], [master]]);
  expect(master.gain.value).toBe(0.5);
  expect(media.volume).toBe(1);
});

test("engine media is routed even while the context stays suspended; elements are not", async () => {
  const playback = await import("../src/lib/playbackAudio.ts?engine-suspended");
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = undefined as unknown as typeof AudioWorkletNode;
  const output = new Node();
  const media = Object.assign(new EventTarget(), { volume: 1, muted: false, output }) as unknown as import("../src/lib/media").MediaLike;
  const element = Object.assign(new EventTarget(), { volume: 1, muted: false }) as unknown as import("../src/lib/media").MediaLike;
  const ctx = playback.playbackContext() as unknown as Context;
  ctx.resumeAllowed = false;
  await playback.preparePlayback(media);
  await playback.preparePlayback(element);
  expect(ctx.state).toBe("suspended");
  expect(playback.hasPlaybackGraph(media)).toBe(true);
  expect(output.connections.length).toBe(1);
  expect(playback.hasPlaybackGraph(element)).toBe(false);
});

test("trim adds to auto-gain in the pre-EQ dB stage, survives configurePlayback, and applies once the graph exists", async () => {
  const playback = await import("../src/lib/playbackAudio.ts?trim");
  globalThis.AudioContext = Context as unknown as typeof AudioContext;
  globalThis.AudioWorkletNode = Worklet as unknown as typeof AudioWorkletNode;
  expect(playback.preEqDb({ gainDb: 3, trimDb: 6 })).toBe(9);
  expect(playback.preEqDb({ gainDb: 3 })).toBe(3);
  const audio = Object.assign(new EventTarget(), { volume: 1, muted: false }) as HTMLAudioElement;
  playback.setPlaybackTrim(audio, 6); // before any graph
  await playback.configurePlayback(audio, { gainDb: -3, limiterEnabled: false });
  await playback.preparePlayback(audio);
  const context = contexts.at(-1)!;
  const [gain] = context.gains;
  expect(gain.gain.value).toBeCloseTo(10 ** (3 / 20)); // -3 + 6 dB
  playback.setPlaybackTrim(audio, -12);
  expect(gain.gain.value).toBeCloseTo(10 ** (-15 / 20));
  expect(gain.gain.mode).toBe("ramp");
  await playback.configurePlayback(audio, { gainDb: 0, limiterEnabled: false, immediate: true }); // e.g. resetSource on a new track
  expect(gain.gain.value).toBeCloseTo(10 ** (-12 / 20));
  playback.setPlaybackTrim(audio, NaN);
  expect(gain.gain.value).toBe(1);
  // The limiter still sits after the trim stage: positive trim can't bypass it.
  expect(context.filters[4].connections).toEqual([context.gains[1]]);
});

describe("deckGraphLevel (post-fader VU tap)", () => {
  async function graph() {
    globalThis.AudioContext = Context as unknown as typeof AudioContext;
    globalThis.AudioWorkletNode = Worklet as unknown as typeof AudioWorkletNode;
    const audio = Object.assign(new EventTarget(), { volume: 1, muted: false }) as HTMLAudioElement;
    await unlockPlaybackAudio();
    const context = contexts[0];
    // The deck's gains are [pre-EQ, master]; the shared master bus may add its own after them.
    const first = context.gains.length;
    await preparePlayback(audio);
    context.setState("running");
    return { audio, context, analyser: context.analysers[context.analysers.length - 1], master: context.gains[first + 1] };
  }

  test("is null without a graph, so the waveform estimate stays the fallback", () => {
    expect(deckGraphLevel(Object.assign(new EventTarget(), { volume: 1, muted: false }) as HTMLAudioElement)).toBeNull();
  });

  test("taps master as a side branch (512 bins), maps rms on the -40 dB meter scale and reuses one buffer", async () => {
    const { audio, analyser, master } = await graph();
    expect(analyser.fftSize).toBe(512);
    expect(master.connections).toContain(analyser);
    expect(analyser.connections).toEqual([]);
    analyser.fill = 0.1; // -20 dBFS -> half scale
    expect(deckGraphLevel(audio)).toBeCloseTo(0.5);
    analyser.fill = -1; expect(deckGraphLevel(audio)).toBe(1);
    analyser.fill = 0.001; expect(deckGraphLevel(audio)).toBe(0); // -60 dB: below the floor
    analyser.fill = 0; expect(deckGraphLevel(audio)).toBe(0);
    expect(new Set(analyser.reads).size).toBe(1);
  });

  test("follows the gain chain: a silent path reads 0", async () => {
    const { audio, analyser, master } = await graph();
    // The fake analyser sees the source scaled by the master gain, as the real one does after the fader.
    const read = () => { analyser.fill = 0.4 * master.gain.value; return deckGraphLevel(audio); };
    setPlaybackVolume(audio, 1);
    const loud = read()!;
    setPlaybackVolume(audio, 0.25);
    const quiet = read()!;
    setPlaybackVolume(audio, 0);
    expect(loud).toBeGreaterThan(quiet);
    expect(quiet).toBeGreaterThan(0);
    expect(read()).toBe(0);
  });

  test("dispose disconnects the analyser", async () => {
    const { audio, analyser } = await graph();
    const before = analyser.disconnects;
    disposePlayback(audio);
    expect(analyser.disconnects).toBeGreaterThan(before);
  });
});

describe("deck FX insert", () => {
  async function deck(name: string, engine?: typeof Worklet) {
    const playback = await import(`../src/lib/playbackAudio.ts?insert-${name}`);
    globalThis.AudioContext = Context as unknown as typeof AudioContext;
    globalThis.AudioWorkletNode = engine as unknown as typeof AudioWorkletNode;
    const audio = Object.assign(new EventTarget(), { volume: 0.6, muted: false }) as HTMLAudioElement;
    return { playback, audio };
  }
  // The host's own edge (output → bus) is made up front, as fxRackHost does when it builds the unit.
  const insertInto = (bus: Node) => {
    const insert = { input: new Node(), output: new Node(), fader: new Parameter() };
    insert.output.connect(bus);
    return insert;
  };
  const asInsert = (insert: ReturnType<typeof insertInto>) => insert as unknown as import("../src/lib/playbackAudio").PlaybackInsert;

  test("master feeds the insert, the analyser taps its output once, and null restores today's wiring", async () => {
    const { playback, audio } = await deck("route");
    await playback.preparePlayback(audio);
    const context = contexts.at(-1)!;
    const [, master, busIn, busOut] = context.gains;
    const analyser = context.analysers[0];
    const insert = insertInto(busIn);
    playback.setPlaybackInsert(audio, asInsert(insert));
    expect(master.connections).toEqual([insert.input]);
    expect(insert.output.connections).toEqual([busIn, analyser]);
    expect(busIn.connections).toEqual([busOut]);
    expect(insert.fader.value).toBe(0.6);
    // route() runs again on every play: the tap is not doubled.
    await playback.configurePlayback(audio, { gainDb: 0, limiterEnabled: false });
    expect(master.connections).toEqual([insert.input]);
    expect(insert.output.connections).toEqual([busIn, analyser]);
    const disconnects = master.disconnects;
    playback.setPlaybackInsert(audio, asInsert(insert));
    expect(master.disconnects).toBe(disconnects);
    playback.setPlaybackInsert(audio, null);
    expect(master.connections).toEqual([busIn, analyser]);
    expect(insert.output.connections).toEqual([busIn]);
    expect(insert.input.connections).toEqual([]);
  });

  test("rebinding and dispose drop only this graph's tap; the deck's other media keeps its own", async () => {
    const { playback, audio } = await deck("rebind");
    await playback.preparePlayback(audio);
    const context = contexts.at(-1)!;
    const [, master, busIn] = context.gains;
    const analyser = context.analysers[0];
    const first = insertInto(busIn);
    const second = insertInto(busIn);
    playback.setPlaybackInsert(audio, asInsert(first));
    playback.setPlaybackInsert(audio, asInsert(second));
    expect(first.output.connections).toEqual([busIn]);
    expect(master.connections).toEqual([second.input]);
    expect(second.output.connections).toEqual([busIn, analyser]);
    // The deck's engine shares the unit while the element is still bound (a swap unbinds the element right after).
    const engine = Object.assign(new EventTarget(), { volume: 1, muted: false, output: new Node() }) as unknown as import("../src/lib/media").MediaLike;
    await playback.preparePlayback(engine);
    const engineAnalyser = context.analysers[1];
    playback.setPlaybackInsert(engine, asInsert(second));
    expect(second.output.connections).toEqual([busIn, analyser, engineAnalyser]);
    playback.disposePlayback(audio);
    expect(second.output.connections).toEqual([busIn, engineAnalyser]);
    expect(master.connections).toEqual([]);
    await playback.preparePlayback(audio);
    expect(master.connections).toEqual([second.input]);
    expect(second.output.connections).toEqual([busIn, engineAnalyser, analyser]);
    playback.setPlaybackInsert(engine, null);
    expect(second.output.connections).toEqual([busIn, analyser]);
    // A tap that is already gone (the owner tore it down) does not throw.
    second.output.disconnect(analyser);
    playback.setPlaybackInsert(audio, null);
    expect(master.connections).toEqual([busIn, analyser]);
  });

  test("fader mirrors master.gain: bound before the first play, and on every volume write", async () => {
    const { playback, audio } = await deck("fader");
    const bus = new Node();
    const insert = insertInto(bus);
    playback.setPlaybackInsert(audio, asInsert(insert));
    expect(insert.fader.value).toBe(1); // no graph yet: nothing to copy
    playback.setPlaybackVolume(audio, 0.3);
    await playback.preparePlayback(audio);
    const context = contexts.at(-1)!;
    const [, master] = context.gains;
    expect(master.gain.value).toBe(0.3);
    expect(insert.fader.value).toBe(0.3);
    expect(master.connections).toEqual([insert.input]);
    playback.setPlaybackVolume(audio, 0.8);
    expect([master.gain.value, insert.fader.value]).toEqual([0.8, 0.8]);
    playback.setPlaybackVolume(audio, 0);
    expect([master.gain.value, insert.fader.value]).toEqual([0, 0]);
  });

  test("a deck's bus input is sticky: a connected graph moves at once, and it survives an unbind and dispose/re-attach", async () => {
    const { playback, audio } = await deck("bus");
    await playback.preparePlayback(audio);
    const context = contexts.at(-1)!;
    const [, master, busIn] = context.gains;
    const analyser = context.analysers[0];
    expect(master.connections).toEqual([busIn, analyser]); // attached before the first poll: the shared input
    const deckIn = new Node();
    playback.setPlaybackBus(audio, deckIn);
    expect(master.connections).toEqual([deckIn, analyser]); // moved without any insert (a faulted FX unit)
    const disconnects = master.disconnects;
    playback.setPlaybackBus(audio, deckIn); // every poll sets it again: no rewiring
    expect(master.disconnects).toBe(disconnects);
    const insert = insertInto(deckIn);
    playback.setPlaybackInsert(audio, asInsert(insert));
    expect(master.connections).toEqual([insert.input]);
    playback.setPlaybackInsert(audio, null);
    expect(master.connections).toEqual([deckIn, analyser]);
    playback.disposePlayback(audio);
    expect(master.connections).toEqual([]);
    await playback.preparePlayback(audio);
    expect(master.connections).toEqual([deckIn, analyser]);
    // Set before any graph exists: the first attach already goes to it.
    const engine = Object.assign(new EventTarget(), { volume: 1, muted: false, output: new Node() }) as unknown as import("../src/lib/media").MediaLike;
    playback.setPlaybackBus(engine, deckIn);
    await playback.preparePlayback(engine);
    const engineMaster = context.gains.at(-1)!;
    expect(engineMaster.connections).toEqual([deckIn, context.analysers[1]]);
  });

  test.each([44100, 48000, 96000])("playbackLatency per limiter path at %i Hz", async rate => {
    const worklet = await deck(`latency-worklet-${rate}`, Worklet);
    expect(worklet.playback.playbackLatency(worklet.audio)).toBe(0);
    await worklet.playback.preparePlayback(worklet.audio);
    const context = contexts.at(-1)!;
    context.sampleRate = rate;
    expect(worklet.playback.playbackLatency(worklet.audio)).toBe(0); // limiter off
    const lookahead = Math.round(rate * 0.005);
    const loading = worklet.playback.configurePlayback(worklet.audio, { gainDb: 0, limiterEnabled: true });
    context.pendingModule?.();
    expect(await loading).toBe(true);
    expect(worklet.playback.playbackLatency(worklet.audio)).toBe(lookahead / rate);
    await worklet.playback.configurePlayback(worklet.audio, { gainDb: 0, limiterEnabled: false });
    expect(worklet.playback.playbackLatency(worklet.audio)).toBe(0);

    const compatible = await deck(`latency-compatible-${rate}`);
    await compatible.playback.preparePlayback(compatible.audio);
    contexts.at(-1)!.sampleRate = rate;
    expect(await compatible.playback.configurePlayback(compatible.audio, { gainDb: 0, limiterEnabled: true })).toBe(true);
    expect(compatible.playback.playbackLatency(compatible.audio)).toBe(lookahead / rate + 1024 / rate);

    const none = await deck(`latency-none-${rate}`);
    await none.playback.preparePlayback(none.audio);
    contexts.at(-1)!.scriptUnsupported = true;
    expect(await none.playback.configurePlayback(none.audio, { gainDb: 0, limiterEnabled: true })).toBe(false);
    expect(none.playback.playbackLatency(none.audio)).toBe(0);
  });
});

test("changing the Auto Gain target retunes the loaded track without waking, rerouting or refetching", async () => {
  const { usePlaybackProcessing } = await import("../src/lib/usePlaybackProcessing");
  const { applyRemotePrefs, getPrefs } = await import("../src/lib/prefs");
  const contextType = Context as unknown as typeof AudioContext;
  const document = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null });
  const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {} });
  const globals = { document, window, IS_REACT_ACT_ENVIRONMENT: true, AudioContext: contextType, AudioWorkletNode: undefined };
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }

  const container = Object.assign(new EventTarget(), {
    nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document,
  });
  const root = createRoot(container as unknown as Element);
  const oldPrefs = getPrefs();
  applyRemotePrefs({ autoGain: true, autoGainTargetLufs: -18, audioLimiter: true, maximizer: false });
  const originalFetch = globalThis.fetch;
  const loudTrack = { status: "ready", gain_db: -10.7, target_lufs: -18, integrated_lufs: -7.3, true_peak_dbfs: -0.5 };
  const late = Promise.withResolvers<Response>();
  const fetchCalls: AbortSignal[] = [];
  globalThis.fetch = (async (_url, init) => {
    fetchCalls.push(init?.signal as AbortSignal);
    if (fetchCalls.length === 2) return late.promise;
    return Response.json(loudTrack);
  }) as typeof fetch;

  const audio = Object.assign(new EventTarget(), { volume: 1, muted: false }) as HTMLAudioElement;
  const { elementMedia } = await import("../src/lib/media");
  const audioRef = { current: elementMedia(audio) };
  let processing!: ReturnType<typeof usePlaybackProcessing>;
  function Probe({ id }: { id: number }) {
    processing = usePlaybackProcessing(audioRef, id, true, audioRef.current);
    return null;
  }
  const draw = (id: number) => act(async () => root.render(createElement(Probe, { id })));

  try {
    // Inside the try: a context another file made has no `gains`, and the fake document must still go back
    // (2026-12-20: it stayed for the next file, whose keyboard checks then called its missing querySelector).
    const context = playbackContext() as unknown as Context;
    const gainIndex = context.gains.length;
    await draw(17);
    const gain = context.gains[gainIndex];
    const limiter = context.scripts.at(-1)!;
    await act(async () => limiter.render(new Float32Array(1024)));
    expect(processing.status).toContain("Auto Gain: -10.7 dB");
    expect(processing.status).toContain("Limiter ενεργό");

    const disconnects = gain.disconnects;
    sleepPlaybackAudio();
    const requests = soundRequests();
    await act(async () => applyRemotePrefs({ autoGainTargetLufs: -12 }));
    expect(fetchCalls).toHaveLength(1);
    expect(gain.gain.value).toBeCloseTo(10 ** (-4.7 / 20));
    expect(gain.gain.rampAt).toBe(context.currentTime + 0.1);
    expect(gain.disconnects).toBe(disconnects);
    expect(context.scripts.at(-1)).toBe(limiter);
    expect(context.state).toBe("suspended");
    expect(soundRequests()).toBe(requests);
    expect(processing.status).toContain("Auto Gain: -4.7 dB");
    expect(processing.status).toContain("Limiter ενεργό");

    await act(async () => {
      applyRemotePrefs({ autoGainTargetLufs: -18 });
      processing.resetSource();
      expect(gain.gain.value).toBeCloseTo(10 ** (-10.7 / 20));
      expect(gain.gain.mode).toBe("immediate");
    });
    await draw(18);
    expect(gain.gain.value).toBe(1);
    expect(processing.status).toContain("μέτρηση έντασης");
    await act(async () => applyRemotePrefs({ autoGain: false }));
    expect(fetchCalls[1].aborted).toBe(true);
    await act(async () => late.resolve(Response.json(loudTrack)));
    expect(gain.gain.value).toBe(1);
    expect(processing.status).not.toContain("Auto Gain");
    expect(processing.status).toContain("Limiter ενεργό");
  } finally {
    try {
      await act(async () => root.unmount());
      disposePlayback(audio);
      await unlockPlaybackAudio();
      applyRemotePrefs(oldPrefs);
    } finally {
      globalThis.fetch = originalFetch;
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  }
});
