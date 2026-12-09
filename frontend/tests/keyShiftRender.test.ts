// «Μετατόπιση τονικότητας» in the engine: what StretchDeck schedules, and what the vendored Signalsmith Stretch worklet
// (run here as it is, never edited) makes of it. With no shift every schedule, and so every sample, is what it was before
// the shift existed; a shift of n semitones with key lock moves a tone by 2^(n/12).
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { stretchParams } from "../src/lib/audio/stretchDeck";
import { installLocation, setup, settle, teardown } from "./stretchDeckFakes";

installLocation();
afterEach(teardown);

/** stretchParams as it was before the key shift (2809963), kept here to pin that nothing moved. */
const before = (rate: number, keylock: boolean) => ({ rate, semitones: keylock ? 0 : 12 * Math.log2(rate) });

// ---- The vendored worklet, outside a browser: its processor class, driven block by block at a fake clock. ----
const SR = 48000;
const BLOCK = 128;
const clock = { t: 0 };
type Proc = { port: { sent: unknown[][]; onmessage: (e: { data: unknown[] }) => void }; process(i: unknown, o: Float32Array[][], p: unknown): boolean };
let Processor: (new (options: unknown) => Proc) | null = null;

beforeAll(() => {
  const src = readFileSync(new URL("../src/lib/audio/vendor/SignalsmithStretch.mjs", import.meta.url), "utf8");
  const body = src.replace(/let _export=SignalsmithStretch;export default _export;\s*$/, "");
  if (body === src) throw new Error("the vendored module's last line changed: this harness needs a look");
  (globalThis as { sampleRate?: number }).sampleRate = SR;
  Object.defineProperty(globalThis, "currentTime", { configurable: true, get: () => clock.t });
  class FakeWorkletProcessor {
    port = { sent: [] as unknown[][], onmessage: null as unknown, postMessage(message: unknown[]) { this.sent.push(message); } };
  }
  // The module registers its processor when it finds the worklet globals; they are handed in, not left on globalThis.
  new Function("AudioWorkletProcessor", "registerProcessor", body)(FakeWorkletProcessor, (_name: string, cls: typeof Processor) => { Processor = cls; });
});
afterAll(() => {
  delete (globalThis as { sampleRate?: number }).sampleRate;
  delete (globalThis as { currentTime?: number }).currentTime;
});

async function processor() {
  if (!Processor) throw new Error("the vendored module registered no processor");
  const p = new Processor({ numberOfOutputs: 1, outputChannelCount: [2] });
  for (let i = 0; i < 400 && !p.port.sent.some(m => m[0] === "ready"); i++) await new Promise(r => setTimeout(r, 5));
  if (!p.port.sent.some(m => m[0] === "ready")) throw new Error("the worklet's wasm never got ready");
  let id = 0;
  const call = (method: string, ...args: unknown[]) => { p.port.onmessage({ data: [id++, method, ...args] }); return p.port.sent.at(-1)?.[1]; };
  return { p, call };
}

const sine = (hz: number, seconds: number) => Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => 0.5 * Math.sin(2 * Math.PI * hz * i / SR));

/** `seconds` of the left channel from a fresh processor playing `audio` from 0 under one schedule. */
async function render(audio: Float32Array, schedule: { rate: number; semitones: number }, seconds = 1.5): Promise<Float32Array> {
  const { p, call } = await processor();
  call("addBuffers", [audio, audio.slice()]);
  clock.t = 0;
  call("schedule", { active: true, input: 0, outputTime: 0, loopStart: 0, loopEnd: 0, ...schedule });
  const out = new Float32Array(Math.ceil(seconds * SR / BLOCK) * BLOCK);
  for (let at = 0; at < out.length; at += BLOCK) {
    const left = new Float32Array(BLOCK), right = new Float32Array(BLOCK);
    p.process([[]], [[left, right]], {});
    out.set(left, at);
    clock.t += BLOCK / SR;
  }
  return out;
}

/** Frequency from the upward zero crossings after the first half second (the stretcher's latency and fade-in). */
function frequency(x: Float32Array): number {
  let first = -1, last = -1, count = 0;
  for (let i = Math.floor(0.5 * SR); i < x.length - 1; i++) {
    if (x[i] <= 0 && x[i + 1] > 0) {
      const t = i + x[i] / (x[i] - x[i + 1]);
      if (first < 0) first = t;
      last = t;
      count++;
    }
  }
  return count > 1 ? (count - 1) / ((last - first) / SR) : NaN;
}

describe("no shift: exactly what the engine did before", () => {
  test("stretchParams with no shift (or 0) equals the old function, with and without key lock", () => {
    for (const rate of [0.92, 1, 1.0375, 1.5]) {
      for (const keylock of [true, false]) {
        expect(stretchParams(rate, keylock)).toEqual(before(rate, keylock));
        expect(stretchParams(rate, keylock, 0)).toEqual(before(rate, keylock));
        expect(Object.is(stretchParams(rate, keylock, -0).semitones, before(rate, keylock).semitones)).toBe(true);
      }
    }
  });

  test("a deck that never got a shift and one set to 0 schedule the same events, each the old stretchParams of its moment", async () => {
    // Each event is checked against the old function under the key lock that held when it was sent: a deck that sent the
    // vinyl transpose under key lock, or 0 without it, fails here.
    const run = async (touch: boolean) => {
      const { deck, node, load } = setup();
      const lock: boolean[] = [];
      const step = async (act: () => unknown) => { await act(); while (lock.length < node.scheduled.length) lock.push(deck.preservesPitch); };
      if (touch) deck.keyShift = 0;
      await step(load);
      await step(async () => { await deck.play(); await settle(); });
      await step(() => { deck.playbackRate = 1.04; });
      await step(() => { deck.preservesPitch = false; });
      await step(() => { deck.playbackRate = 0.97; });
      await step(() => { deck.preservesPitch = true; });
      await step(() => { deck.currentTime = 30; });
      await step(() => deck.setLoop(30, 32));
      await step(() => deck.clearLoop());
      await step(() => deck.nudge(0.01));
      await step(() => deck.pause());
      return node.scheduled.map((e, i) => ({ ...e, keylock: lock[i] }));
    };
    const plain = await run(false);
    await teardown();
    const zero = await run(true);
    expect(zero).toEqual(plain);
    const withPitch = plain.filter(e => "semitones" in e);
    expect(withPitch.length).toBeGreaterThan(4);
    expect(withPitch.some(e => e.keylock) && withPitch.some(e => !e.keylock)).toBe(true);
    for (const e of withPitch) expect(Object.is(e.semitones, before(e.rate, e.keylock).semitones), JSON.stringify(e)).toBe(true);
    expect(withPitch.some(e => e.semitones !== 0)).toBe(true);
  });
});

describe("a shift with key lock", () => {
  test("+1 raises a 440 Hz sine by a semitone (about 5.95 %), at the track's tempo and with the pitch fader moved", async () => {
    const audio = sine(440, 3);
    for (const rate of [1, 1.04]) {
      const base = frequency(await render(audio, stretchParams(rate, true, 0)));
      const up = frequency(await render(audio, stretchParams(rate, true, 1)));
      // Key lock holds the key whatever the rate (the stretcher's steady tones run a few tenths of a Hz sharp).
      expect(Math.abs(base / 440 - 1)).toBeLessThan(0.003);
      expect(Math.abs(up / base / 2 ** (1 / 12) - 1), `rate ${rate}: ${base.toFixed(2)} → ${up.toFixed(2)} Hz`).toBeLessThan(0.003);
    }
  });

  test("−1, +2 and −2 move it by their own semitones", async () => {
    const audio = sine(440, 3);
    const base = frequency(await render(audio, stretchParams(1, true, 0)));
    for (const n of [-1, 2, -2]) {
      const f = frequency(await render(audio, stretchParams(1, true, n)));
      expect(Math.abs(f / base / 2 ** (n / 12) - 1), `${n}`).toBeLessThan(0.003);
    }
  });

  test("the deck sends the shift with key lock only, and a change reschedules a playing deck at once", async () => {
    const { deck, node, load } = setup();
    await load();
    await deck.play(); await settle();
    const count = node.scheduled.length;
    deck.keyShift = 1;
    expect(node.scheduled.length).toBe(count + 1);
    expect(node.last()).toMatchObject({ rate: 1, semitones: 1 });
    deck.playbackRate = 1.03;
    expect(node.last()).toMatchObject({ rate: 1.03, semitones: 1 });
    deck.keyShift = 1; // the same value: nothing new
    expect(node.scheduled.length).toBe(count + 2);
    // Without key lock the pitch follows the rate like vinyl; the shift waits and plays no part.
    deck.preservesPitch = false;
    expect(node.last().semitones).toBeCloseTo(12 * Math.log2(1.03));
    const n = node.scheduled.length;
    deck.keyShift = 2;
    expect(node.scheduled.length).toBe(n);
    deck.preservesPitch = true;
    expect(node.last()).toMatchObject({ semitones: 2 });
    deck.keyShift = 0;
    expect(node.last()).toMatchObject({ semitones: 0 });
    expect(deck.keyShift).toBe(0);
  });
});
