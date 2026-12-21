import { afterEach, expect, spyOn, test } from "bun:test";
import { api } from "../src/lib/api";
import { attachMixHost, enableMixCapture, sampleQueue } from "../src/lib/mixCapture";
import { automationAt, cancelObserved, observeAutomation, scheduleObserved } from "../src/lib/mixObservation";
import { sampleReader, type Frame, type Load, type SampleBatch } from "../src/lib/mixSamples";
import type { StretchDeck } from "../src/lib/audio/stretchDeck";
import * as play from "../src/lib/lastPlayingDeck";
import { emptySlots } from "../src/lib/player";
import { DEFAULT_PREFS } from "../src/lib/prefs";

afterEach(() => observeAutomation(false));

const frame = (t: number): Frame => ({ t, clock: t / 1000, sync: null, fold: null, master: 1,
  cross: 0, curve: "smooth", a: null, b: null, gap: false });
const drain = () => new Promise(resolve => setTimeout(resolve, 0));

test("disabled at boot and after playing: no deck listener, timer or sample POST", () => {
  play.resetLastPlayingDeck();
  const subscribe = spyOn(play, "subscribeDeckPlayState"), timer = spyOn(globalThis, "setInterval");
  const post = spyOn(api, "mixSamples").mockResolvedValue({ log: "f".repeat(32), next: 1 });
  enableMixCapture(DEFAULT_PREFS.mixDebrief);
  const detach = attachMixHost({ slots: emptySlots, open: () => undefined });
  try {
    play.noteDeckPlaying("A", true);
    expect(subscribe).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
    enableMixCapture(true);
    expect(timer).toHaveBeenCalledTimes(1);
    enableMixCapture(false);
    play.noteDeckPlaying("A", false);
    play.noteDeckPlaying("B", true);
    expect(timer).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
  } finally {
    detach(); enableMixCapture(false); play.resetLastPlayingDeck();
    subscribe.mockRestore(); timer.mockRestore(); post.mockRestore();
  }
});

test("dropped samples stay dropped, their load definition accompanies the next observation", async () => {
  const calls: SampleBatch[] = [];
  const writer = sampleQueue(async batch => {
    calls.push(batch);
    if (calls.length === 1) throw Error("offline");
    return { log: batch.run, next: 2 };
  }, () => {});
  const load = { ref: 1 } as Load;
  writer.add({ ...frame(0), a: { ref: 1 } as Frame["a"] }, [load]);
  writer.flush(); await drain();
  writer.add({ ...frame(50), a: { ref: 1 } as Frame["a"] }, [load]);
  writer.close(); await drain();
  expect(calls.map(b => b.frames.map(f => f.t))).toEqual([[0], [50]]);
  expect(calls[1]).toMatchObject({ first: 1, lost: "post", contexts: [load], closed: true });
});

test("slow POST bounds the backlog, cancellation never drains queued work", async () => {
  let finish!: () => void;
  const calls: SampleBatch[] = [];
  const writer = sampleQueue(async batch => {
    calls.push(batch);
    await new Promise<void>(resolve => { finish = resolve; });
    return { log: batch.run, next: 1 };
  }, () => {});
  writer.add(frame(0), []); writer.flush();
  for (let i = 1; i < 80; i++) writer.add(frame(i * 50), []);
  finish(); await drain();
  expect(calls[1].frames.length).toBeLessThanOrEqual(20);
  expect(calls[1].lost).toBe("queue");
  writer.add(frame(4000), []); writer.flush();
  writer.cancel(); finish(); await drain();
  expect(calls.length).toBe(2);
});

test("an abort holds before the glide, and a delayed reset never invents neutral EQ", () => {
  const engine = { currentSrc: "fixture", scheduleAutomation: () => true, cancelAutomation: () => {} } as unknown as StretchDeck;
  scheduleObserved(engine, { at: 1, duration: 2, volume: Float32Array.of(0, 1) });
  expect(automationAt(engine, 2, true)).toBeNull(); // capture enabled only after a mix was armed
  observeAutomation(true);
  scheduleObserved(engine, { at: 1, duration: 2, volume: Float32Array.of(0, 1), eq: { lo: Float32Array.of(-1, 0) } });
  cancelObserved(engine, "hold", 2);
  scheduleObserved(engine, { at: 2.1, duration: 1, volume: Float32Array.of(0.5, 1) });
  expect(automationAt(engine, 2.05)).toEqual([0.5, -13, 0, 0, 0]);
  expect(automationAt(engine, 2.6)).toEqual([0.75, -13, 0, 0, 0]);
  cancelObserved(engine, "neutral", 2.6, 2.7);
  expect(automationAt(engine, 2.8 - 0.05)).toBeNull();
  expect(automationAt(engine, 3)).toEqual([1, 0, 0, 0, 0]);
});

test("a reading says the window was hidden at it or at the one before, so a slowed timer's hole has its cause", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "document");
  let hidden = false;
  Object.defineProperty(globalThis, "document", { configurable: true, value: { get hidden() { return hidden; } } });
  try {
    const reader = sampleReader();
    const read = (now: boolean, t: number) => { hidden = now; return reader.read(emptySlots(), t).frame.hidden; };
    expect([read(false, 0), read(true, 1000), read(true, 2000), read(false, 2300), read(false, 2350)]).toEqual([false, true, true, true, false]);
  } finally {
    if (before) Object.defineProperty(globalThis, "document", before); else delete (globalThis as { document?: unknown }).document;
  }
});
