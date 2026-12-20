import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { api } from "../src/lib/api";
import type { BeatGrid } from "../src/lib/beatGrid";
import type { MediaLike } from "../src/lib/media";
import { registerDeckTransport, setTransportOwner, transportOwnershipVersionOf, type DeckTransport } from "../src/lib/mix/deckTransport";
import { dispatchMix, getMixSession } from "../src/lib/mix/mixSession";
import { NEUTRAL_FX, setSyncLock } from "../src/lib/mixer";
import type { NextUpAnchor } from "../src/lib/nextUp";
import { readNextUpCandidate, type NextUpCandidate } from "../src/lib/nextUpData";
import { planNextUpEntry } from "../src/lib/nextUpEntry";
import { applyNextUpEntry, placedNextUpEntry, readNextUpTarget, type NextUpSource } from "../src/lib/nextUpPlacement";
import { loadIntoSlots, type DeckId, type DeckSlots, type LoadOptions } from "../src/lib/player";
import { forgetTrackCues, trackCueAccess } from "../src/lib/trackCues";
import { registerLoadInfo } from "../src/lib/transitionNote";
import type { Track } from "../src/lib/types";

const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.375, estimated: false, overridden: false };
const section = (start_s: number, bars: number, bass: boolean) => ({ start_s, beats: bars * 4, bass, level: bass ? 0.8 : 0.25 });
const track = (id: number, duration: number) => ({ id, duration, missing: false } as Track);
const map = (id: number, sections: ReturnType<typeof section>[]) => ({ track_id: id, quality: 0.95, version: 5, sections, anchors: [], phrases: [] });
const original = track(9003, 160);
const a: NextUpCandidate = {
  track: track(9001, 180),
  deck: { grid, bpm: 160, position: 108, duration: 180, entryCue: null, exitCue: null, structure: map(9001, [section(0, 96, true), section(144, 24, false)]) },
};
const b: NextUpCandidate = {
  track: track(9002, 200),
  deck: { grid, bpm: 160, position: 0, duration: 200, entryCue: null, exitCue: null, structure: map(9002, [
    section(0, 16, false), section(24, 32, true), section(72, 16, false), section(96, 64, true), section(192, 5, false),
  ]) },
};
const anchor: NextUpAnchor = { from: "A", target: "B", trackId: a.track.id };
const entry = planNextUpEntry(a.deck, b.deck, { fold: 1, exit: "outro", preDropBars: 16 });
if (typeof entry === "string") throw new Error(entry);
let unbind: (() => void) | undefined;

// The target is refused while a mix session runs, a deck is owned or Sync is locked, which another file can leave behind:
// the files run in the file system's order, which differs between machines (2026-12-20: CI failed here, this Mac passed).
beforeEach(() => {
  if (getMixSession().status !== "idle") { dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" }); }
  setTransportOwner("A", null);
  setTransportOwner("B", null);
  setSyncLock(null);
});
afterEach(() => {
  unbind?.();
  unbind = undefined;
  setTransportOwner("A", null);
  setTransportOwner("B", null);
  setSyncLock(null);
  forgetTrackCues([b.track.id]);
});

async function harness() {
  const cueFetch = spyOn(api, "getTrackCues").mockResolvedValue([]);
  try { await trackCueAccess(b.track.id).load(); }
  finally { cueFetch.mockRestore(); }

  const source: NextUpSource = {
    deck: { ...a.deck, position: 108 },
    sync: { bpm: 160, engine: true, fx: NEUTRAL_FX },
    media: null, clock: {}, ownership: transportOwnershipVersionOf("A"),
  };
  let slots: DeckSlots = { A: { track: a.track, token: 3, autoPlay: true }, B: { track: original, token: 4, autoPlay: false } };
  const media = new EventTarget() as MediaLike;
  const state = { pos: 45, play: false, ready: true, enabled: true, moved: false, scrubbing: false, startedAt: null as number | null };
  const seeks: number[] = [];
  const loads: LoadOptions[] = [];
  const clockAnchor = { input: 0, output: 0, rate: 1, active: false };
  const unbindPlayback = registerLoadInfo("B", () => slots.B.track && ({ trackId: slots.B.track.id, startedAt: state.startedAt }));
  const unbindTransport = registerDeckTransport("B", () => ({
    trackId: slots.B.track?.id ?? null,
    engine: { clock: { anchor: clockAnchor }, loop: null } as DeckTransport["engine"],
    media, onEngine: true, ready: state.ready, playing: state.play, scrubbing: state.scrubbing, rate: 1,
    position: () => state.pos, duration: slots.B.track?.duration ?? 0, grid, cues: [], bpm: 160, trackBpm: 160,
    play: () => { throw new Error("Timed cue must not play"); },
    pause: () => { throw new Error("Timed cue must not pause"); },
    seekTo: pos => { seeks.push(pos); if (!state.moved) state.pos = pos; },
  }));
  unbind = () => { unbindTransport(); unbindPlayback(); };

  const abort = new AbortController();
  const targetBefore = readNextUpTarget(anchor, slots);
  if (!targetBefore) throw new Error("Test target was not available");
  const originalSource = { ...source, deck: { ...source.deck } };
  const request = { anchor, fromToken: 3, targetBefore, trackId: b.track.id, entry, source: originalSource };
  const io = {
    slots: () => slots,
    load: (deck: DeckId, value: Track, options: LoadOptions) => {
      loads.push(options);
      slots = loadIntoSlots(slots, deck, value, options, false)!;
      state.pos = 0;
      state.ready = false;
      return true;
    },
    current: () => state.enabled,
    signal: abort.signal,
    read: async (id: number) => id === a.track.id ? a : b,
    readSource: () => source,
    plan: () => entry,
    wait: async () => { state.ready = true; },
  };
  const replace = (value: Track) => { slots = loadIntoSlots(slots, "B", value, { play: false }, false)!; };
  return { request, io, source, state, clockAnchor, loads, seeks, replace, abort, media };
}

describe("timed Next Up placement", () => {
  test("replaces the paused target only by explicit request and verifies one paused seek", async () => {
    const h = await harness();
    const result = await applyNextUpEntry(h.request, h.io);
    expect(h.loads).toEqual([{ play: false, ifIdle: true, placed: "seek" }]);
    expect(h.seeks).toEqual([72]);
    if (result.kind !== "placed") throw new Error(result.kind);
    expect(placedNextUpEntry(result.value, h.source, h.io.slots())).toMatchObject({ beatsToPress: 32, placement: { pressAt: 120 } });
    h.state.pos = 72.5;
    expect(placedNextUpEntry(result.value, h.source, h.io.slots())).toBeNull();
  });

  test("plans with the stored «Έξοδος του deck που παίζει», which is one word and never a list", () => {
    // A break of 16 bars comes before the outro: the preferred exit wins when both leave the same bass run.
    const out = { ...a.deck, duration: 260, structure: map(9001, [section(0, 96, true), section(144, 16, false), section(168, 32, true), section(216, 24, false)]) };
    const kind = (exit: "outro" | "break") => {
      const planned = planNextUpEntry(out, b.deck, { fold: 1, exit, preDropBars: 16 });
      return typeof planned === "string" ? planned : planned.placement.target.kind;
    };
    expect([kind("outro"), kind("break")]).toEqual(["outro", "break"]);
    // `getPref("mixExits")[0]` is the word's first letter, which mixExitOf reads as "break" for every choice.
    for (const file of ["lib/nextUpPlacement.ts", "components/NextUpStrip.tsx"]) {
      const source = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
      expect([file, source.includes('getPref("mixExits")'), source.includes('getPref("mixExits")[')]).toEqual([file, true, false]);
    }
  });

  test("discards a response for a stale click, changed target, same-ID reload, movement or ownership handoff", async () => {
    for (const change of [
      (h: Awaited<ReturnType<typeof harness>>) => { h.state.enabled = false; },
      (h: Awaited<ReturnType<typeof harness>>) => { h.abort.abort(); },
      (h: Awaited<ReturnType<typeof harness>>) => { h.replace(b.track); },
      (h: Awaited<ReturnType<typeof harness>>) => { h.replace(original); },
      (h: Awaited<ReturnType<typeof harness>>) => { h.media.dispatchEvent(new Event("seeking")); },
      (h: Awaited<ReturnType<typeof harness>>) => { h.source.clock = {}; },
      () => { setTransportOwner("B", "transition"); setTransportOwner("B", null); },
    ]) {
      const h = await harness();
      const pending = applyNextUpEntry(h.request, h.io);
      change(h);
      expect(await pending).toEqual({ kind: "stale" });
      expect(h.loads).toEqual([]);
      expect(h.seeks).toEqual([]);
      unbind?.();
    }
  });

  test("leaves a loaded deck alone when the launch passes, someone moves or plays it, or it is reloaded during decode", async () => {
    for (const change of [
      (h: Awaited<ReturnType<typeof harness>>) => { h.source.deck.position = 120.01; },
      (h: Awaited<ReturnType<typeof harness>>) => { h.state.pos = 3; },
      (h: Awaited<ReturnType<typeof harness>>) => { h.state.scrubbing = true; },
      (h: Awaited<ReturnType<typeof harness>>) => { h.clockAnchor.output = 7; },
      (h: Awaited<ReturnType<typeof harness>>) => { h.state.play = true; },
      (h: Awaited<ReturnType<typeof harness>>) => { h.state.startedAt = 7; },
      (h: Awaited<ReturnType<typeof harness>>) => { h.replace(b.track); },
      (h: Awaited<ReturnType<typeof harness>>) => { h.abort.abort(); },
      () => { setTransportOwner("A", "other"); setTransportOwner("A", null); },
    ]) {
      const h = await harness();
      const result = await applyNextUpEntry(h.request, { ...h.io, wait: async () => { h.state.ready = true; change(h); } });
      expect(result).toEqual({ kind: "loaded" });
      expect(h.loads).toHaveLength(1);
      expect(h.seeks).toEqual([]);
      unbind?.();
    }
  });

  test("a failed read-back does not retry the seek or report a cue", async () => {
    const h = await harness();
    h.state.moved = true;
    expect(await applyNextUpEntry(h.request, h.io)).toEqual({ kind: "loaded" });
    expect(h.seeks).toEqual([72]);
  });

  test("a queued controller seek and a brief controller play both invalidate the wait", async () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
    const bus = new EventTarget();
    Object.defineProperty(globalThis, "window", { configurable: true, value: bus });
    try {
      for (const cmd of ["seek", "toggle"]) {
        const h = await harness();
        const result = await applyNextUpEntry(h.request, { ...h.io, wait: async () => {
          bus.dispatchEvent(new CustomEvent("cratemind:deck", { detail: { deck: "B", cmd, value: 0.1 } }));
          h.state.ready = true;
        } });
        expect(result).toEqual({ kind: "loaded" });
        expect(h.loads).toHaveLength(1);
        expect(h.seeks).toEqual([]);
        unbind?.();
      }
    } finally {
      if (saved) Object.defineProperty(globalThis, "window", saved);
      else Reflect.deleteProperty(globalThis, "window");
    }
  });

  test("will not replace the live deck's Sync reference", async () => {
    const h = await harness();
    setSyncLock("A");
    expect(await applyNextUpEntry(h.request, h.io)).toEqual({ kind: "stale" });
    expect(h.loads).toEqual([]);
  });

  test("ignores the replaced track's play history before the new source attaches", async () => {
    const h = await harness();
    h.state.startedAt = 42;
    const result = await applyNextUpEntry(h.request, { ...h.io, wait: async () => {
      h.state.startedAt = null;
      h.state.ready = true;
    } });
    expect(result.kind).toBe("placed");
    expect(h.seeks).toEqual([72]);
  });

  test("a partial metadata failure returns no candidate", async () => {
    expect(await readNextUpCandidate(b.track.id, {
      getTrack: async () => ({ track: b.track, profile: null, tags: [], soundcloud: null, soundcloud_candidates: [] }),
      getTrackStructure: async () => b.deck.structure as Awaited<ReturnType<typeof api.getTrackStructure>>,
      getTrackCues: async () => [],
      getBeatGrid: async () => null,
      getTrackDownbeat: async () => { throw new Error("Synthetic request error"); },
    })).toBeNull();
  });
});
