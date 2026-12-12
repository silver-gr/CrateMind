// «Ενέργειες στο τέλος του μέρους» against real StretchDecks (the worklet faked, tests/stretchDeckFakes.ts) on one audio clock,
// with the store's timers run by hand: what fires when, what each fire schedules, and what clears a queue.
import { afterEach, describe, expect, test } from "bun:test";
import type { StretchDeck } from "../src/lib/audio/stretchDeck";
import type { BeatGrid } from "../src/lib/beatGrid";
import { saveCuePadSlots } from "../src/lib/cuePads";
import type { DeckCommand } from "../src/lib/midi";
import { registerDeckTransport, setTransportOwner } from "../src/lib/mix/deckTransport";
import { dispatchMix, getMixSession, startMixSession, stopMixSession } from "../src/lib/mix/mixSession";
import { DECK_REASONS } from "../src/lib/menus/deckMenu";
import { MENU_REASONS } from "../src/lib/menus/trackMenu";
import type { DeckId } from "../src/lib/player";
import { resetPrefs, setPref } from "../src/lib/prefs";
import { FIRE_S, LOOP_FIRE_S, PAUSE_AIM_S, PAUSE_FIRE_S, SECTION_END_REASONS, landing, refusalText } from "../src/lib/preTrigger";
import { createPreTriggerStore } from "../src/lib/preTriggerStore";
import { cueJump } from "../src/lib/quantize";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";
import type { Track, TrackCue } from "../src/lib/types";
import { Ctx, Node, decoded, installLocation, settle, setup, teardown } from "./stretchDeckFakes";

const BAR = 1.6; // 150 BPM: a beat is 0.4 s
const DUR = 180;
const LEAD = 0.16;
const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.4, estimated: false, overridden: false };
const sec = (startBar: number, bars: number, bass: boolean): StructureSection => ({ start_s: startBar * BAR, beats: bars * 4, bass, level: bass ? 0.8 : 0.3 });
// Intro, main from bar 16 (25.6 s), break from 48 (76.8 s), main from 64 (102.4 s), closing from 96 (153.6 s).
const sections = [sec(0, 16, false), sec(16, 32, true), sec(48, 16, false), sec(64, 32, true), sec(96, 16, false)];
const STRUCTURE: TrackStructure = { track_id: 1, version: 4, quality: 0.9, sections, anchors: [16 * BAR, 64 * BAR], phrases: [] };
const B1 = 16 * BAR, X = 64 * BAR;

/** setTimeout by hand: each entry runs only when a test runs it. */
class Timers {
  private next = 1;
  pending = new Map<number, { fn: () => void; ms: number }>();
  set = (fn: () => void, ms: number) => { const id = this.next++; this.pending.set(id, { fn, ms }); return id; };
  clear = (h: unknown) => { this.pending.delete(h as number); };
  soonest() {
    let best: { id: number; ms: number } | null = null;
    for (const [id, e] of this.pending) if (!best || e.ms < best.ms) best = { id, ms: e.ms };
    return best;
  }
  run(id: number) { const e = this.pending.get(id); if (!e) throw new Error("no such timer"); this.pending.delete(id); e.fn(); }
}

type Cfg = { trackId: number | null; grid: BeatGrid | null; bpm: number | null; ready: boolean; onEngine: boolean; cues: TrackCue[] };
const undo: (() => void)[] = [];
afterEach(async () => {
  undo.splice(0).forEach(fn => fn());
  setTransportOwner("A", null); setTransportOwner("B", null);
  if (getMixSession().status !== "idle") { stopMixSession("test"); dispatchMix({ type: "stopped" }); }
  resetPrefs();
  await teardown();
});

async function world() {
  installLocation();
  setPref("preTrigger", true);
  const ctx = new Ctx();
  ctx.buffer = () => decoded(DUR);
  const a = setup({ ctx, node: new Node() });
  const b = setup({ ctx, node: new Node() });
  await a.load("/api/tracks/1/audio");
  await b.load("/api/tracks/2/audio");
  const cfg: Record<DeckId, Cfg> = {
    A: { trackId: 1, grid, bpm: 150, ready: true, onEngine: true, cues: [] },
    B: { trackId: 2, grid, bpm: 150, ready: true, onEngine: true, cues: [] },
  };
  const decks: Record<DeckId, StretchDeck> = { A: a.deck, B: b.deck };
  const logs: Record<DeckId, string[]> = { A: a.log, B: b.log };
  for (const id of ["A", "B"] as const) {
    const deck = decks[id];
    undo.push(registerDeckTransport(id, () => ({
      trackId: cfg[id].trackId, engine: deck, media: deck, onEngine: cfg[id].onEngine, ready: cfg[id].ready, playing: !deck.paused,
      rate: deck.playbackRate, position: () => deck.currentTime, duration: deck.duration, grid: cfg[id].grid, cues: cfg[id].cues,
      bpm: cfg[id].bpm, trackBpm: cfg[id].bpm,
      play: () => { void deck.play().catch(() => {}); }, pause: () => deck.pause(),
      seekTo: s => { if (s !== deck.currentTime) deck.currentTime = s; },
    })));
  }
  const timers = new Timers();
  const toasts: string[] = [];
  const sent: DeckCommand[] = [];
  const structures = new Map<number, TrackStructure | null | undefined>([[1, { ...STRUCTURE, track_id: 1 }], [2, { ...STRUCTURE, track_id: 2 }]]);
  const pads = new Map<string, string>();
  const padStorage = { getItem: (k: string) => pads.get(k) ?? null, setItem: (k: string, v: string) => { pads.set(k, v); } };
  const store = createPreTriggerStore({
    timers, toast: m => { toasts.push(m); }, send: c => { sent.push(c); }, structureOf: id => structures.get(id), padStorage,
  });
  /** Puts a deck at `pos` and starts it; the clock moves past its start, so nothing is pending. */
  async function play(id: DeckId, pos: number, rate = 1) {
    const deck = decks[id];
    deck.playbackRate = rate;
    deck.currentTime = pos;
    await deck.play();
    ctx.currentTime += 0.2;
    await settle();
    logs[id].length = 0;
  }
  async function park(id: DeckId, pos: number) {
    decks[id].currentTime = pos;
    await settle();
    logs[id].length = 0;
  }
  const advance = (s: number) => { ctx.currentTime += s; };
  /** Runs the soonest timer after moving the clock by its delay (an on-time wake). */
  function tick() {
    const e = timers.soonest();
    if (!e) throw new Error("no timer pending");
    advance(e.ms / 1000);
    timers.run(e.id);
    return e.ms;
  }
  /** The real time until the deck's landing position reaches `b`. */
  const rtOf = (id: DeckId, b: number) => (b - decks[id].positionAt(decks[id].landsAt())) / decks[id].playbackRate;
  /** On-time wakes until the next wake would come at `rt` or less from `b`; then that wake comes exactly at `rt`. */
  function steer(id: DeckId, b: number, rt: number) {
    for (let i = 0; i < 5000; i++) {
      const e = timers.soonest();
      if (!e) throw new Error("no timer pending");
      const r = rtOf(id, b);
      if (r - e.ms / 1000 <= rt + 1e-9) { advance(r - rt); timers.run(e.id); return; }
      advance(e.ms / 1000);
      timers.run(e.id);
    }
    throw new Error("never reached");
  }
  return { ctx, a, b, decks, cfg, timers, toasts, sent, structures, padStorage, store, play, park, advance, tick, rtOf, steer };
}

describe("the switch off", () => {
  test("every queue function returns false and stores nothing, with no toast and no timer", async () => {
    const w = await world();
    await w.play("A", 20);
    setPref("preTrigger", false);
    const s = w.store;
    expect([
      s.queueJump("A", { time: X, label: "x" }), s.queuePause("A"), s.queueLoopNext("A"), s.queuePad("A", 0), s.queueToggle("A"),
      s.queueStart("B"), s.preAlign("B", X, "x"), s.runSectionEnd("A", "drop"),
    ]).toEqual([false, false, false, false, false, false, false, false]);
    expect(s.getPreTrigger("A").items).toEqual([]);
    expect(s.getPreTrigger("B").items).toEqual([]);
    expect(w.toasts).toEqual([]);
    expect(w.timers.pending.size).toBe(0);
  });
});

describe("a jump on a playing deck that does not loop", () => {
  async function fire(rate: number, changeTo?: number) {
    const w = await world();
    await w.play("A", 20, rate);
    expect(w.store.queueJump("A", { time: X, label: "Κύριο μέρος 1:42", source: X })).toBe(true);
    for (let i = 0; i < 4; i++) w.tick();
    if (changeTo) w.decks.A.playbackRate = changeTo;
    const node = w.a.node;
    const before = node.scheduled.length;
    let at: { lands: number; pos: number } | null = null;
    for (let i = 0; i < 2000 && node.scheduled.length === before; i++) {
      const e = w.timers.soonest()!;
      w.advance(e.ms / 1000);
      const lands = w.decks.A.landsAt();
      at = { lands, pos: w.decks.A.positionAt(lands) };
      w.timers.run(e.id);
    }
    return { w, node, before, at: at! };
  }
  for (const [rate, change] of [[1, undefined], [1.04, undefined], [1, 1.03]] as const) {
    test(`fires once by the engine's nudge on the beat (rate ${rate}${change ? `, then ${change}` : ""})`, async () => {
      const { w, node, before, at } = await fire(rate, change);
      expect(node.scheduled.length).toBe(before + 1);
      const s = node.last();
      expect(s.outputTime).toBe(at.lands);
      expect(Math.abs((s.input - X) - (at.pos - B1))).toBeLessThan(1e-9);
      const r = w.decks.A.playbackRate;
      expect((B1 - at.pos) / r).toBeLessThanOrEqual(FIRE_S + 1e-9);
      expect((B1 - at.pos) / r).toBeGreaterThan(0);
      await settle();
      expect(w.a.log).not.toContain("seeking");
      expect(w.store.getPreTrigger("A").items).toEqual([]);
      expect(w.toasts).toEqual([]);
    });
  }

  test("with an anchor pending, the fire lands on that anchor's time, not on now + lead", async () => {
    const w = await world();
    await w.play("A", 20);
    w.store.queueJump("A", { time: X, label: "x" });
    w.steer("A", B1, 0.2);          // the last approach is pending
    const e = w.timers.soonest()!;
    w.advance(e.ms / 1000 - 0.05);
    w.decks.A.nudge(0.05);          // an anchor lands 0.16 s from here
    const pending = w.decks.A.landsAt();
    w.advance(0.05);
    expect(w.decks.A.startsAt).not.toBeNull();
    const before = w.a.node.scheduled.length;
    const pos = w.decks.A.positionAt(w.decks.A.landsAt());
    w.timers.run(e.id);
    expect(w.a.node.scheduled.length).toBe(before + 1);
    const s = w.a.node.last();
    expect(s.outputTime).toBe(pending);
    expect(s.outputTime).toBeLessThan(w.ctx.currentTime + LEAD - 0.01);
    expect(Math.abs(s.input - (X + pos - B1))).toBeLessThan(1e-9);
  });

  test("0.2 s late it lands 0.2 s after the target; more than a beat late it is dropped", async () => {
    for (const rate of [1, 1.04]) {
      const w = await world();
      await w.play("A", 20, rate);
      w.store.queueJump("A", { time: X, label: "x" });
      w.steer("A", B1, 0.1);
      const e = w.timers.soonest()!;
      w.advance(e.ms / 1000);
      w.advance(w.rtOf("A", B1) + 0.2);
      w.timers.run(e.id);
      expect(Math.abs(w.a.node.last().input - (X + 0.2 * rate))).toBeLessThan(1e-9);
      await teardown();
    }
    const w = await world();
    await w.play("A", 20);
    w.store.queueJump("A", { time: X, label: "x" });
    w.store.queuePause("A");
    w.steer("A", B1, 0.1);
    const e = w.timers.soonest()!;
    w.advance(e.ms / 1000 + 0.6);
    const before = w.a.node.scheduled.length;
    w.timers.run(e.id);
    expect(w.a.node.scheduled.length).toBe(before);
    expect(w.store.getPreTrigger("A").items).toEqual([]);
    expect(w.toasts).toEqual([refusalText("late", "B")]);
    expect(w.decks.A.paused).toBe(false);
  });
});

describe("a jump on a looping deck", () => {
  async function looping(start: number, end: number, pos: number) {
    const w = await world();
    w.decks.A.setLoop(start, end);
    w.decks.A.currentTime = pos;
    await settle();
    await w.decks.A.play();
    return w;
  }

  test("waits while a start is pending, then fires by one seek at the loop's end, ending the loop and keeping the next item", async () => {
    for (const quantize of [false, true]) {
      setPref("quantize", quantize);
      const w = await looping(19.2, 20.8, 19.5);
      setPref("quantize", quantize);
      w.store.queueJump("A", { time: X, label: "x" });
      w.store.queuePause("A");
      const before = w.a.node.scheduled.length;
      w.timers.run(w.timers.soonest()!.id);  // the first step, at once: the start is pending
      expect(w.decks.A.startsAt).not.toBeNull();
      expect(w.timers.soonest()!.ms).toBe(10);
      expect(w.a.node.scheduled.length).toBe(before);
      w.advance(0.2);
      let pos = 0, now = 0;
      for (let i = 0; i < 200 && w.a.node.scheduled.length === before; i++) {
        const e = w.timers.soonest()!;
        w.advance(e.ms / 1000);
        now = w.ctx.currentTime;
        pos = w.decks.A.positionAt(w.decks.A.landsAt());
        w.timers.run(e.id);
      }
      expect(w.a.node.scheduled.length).toBe(before + 1);
      const s = w.a.node.last();
      expect(s.outputTime).toBe(now + LEAD);
      expect(20.8 - pos).toBeLessThanOrEqual(FIRE_S + 1e-9);
      expect(Math.abs(s.input - (quantize ? cueJump(grid, pos, X, DUR) : landing(X, 20.8, pos, grid, DUR, false)))).toBeLessThan(1e-9);
      expect(w.decks.A.loop).toBeNull();
      await settle();
      expect(w.a.log).toContain("seeking");
      expect(w.a.log).toContain("seeked");
      expect(w.store.getPreTrigger("A").items.map(i => i.kind)).toEqual(["pause"]);
      expect(w.toasts).toEqual([]);
      await teardown();
    }
  });

  test("a wake that comes after the wrap still fires at once, landing as late as it came", async () => {
    const w = await looping(19.2, 20.8, 19.5);
    w.advance(0.2);
    w.store.queueJump("A", { time: X, label: "x" });
    w.steer("A", 20.8, 0.2);        // the final approach: near
    const e = w.timers.soonest()!;
    w.advance(e.ms / 1000 + 0.04);  // 40 ms late: the landing position has wrapped
    const now = w.ctx.currentTime;
    const pos = w.decks.A.positionAt(w.decks.A.landsAt());
    expect(pos).toBeLessThan(19.3);
    const before = w.a.node.scheduled.length;
    w.timers.run(e.id);
    expect(w.a.node.scheduled.length).toBe(before + 1);
    expect(w.a.node.last().outputTime).toBe(now + LEAD);
    expect(Math.abs(w.a.node.last().input - landing(X, 19.2, pos, grid, DUR, false))).toBeLessThan(1e-9);
  });

  test("a jump queued just after a wrap waits for the loop's end", async () => {
    const w = await looping(19.2, 20.8, 19.2);
    w.advance(0.2);
    const before = w.a.node.scheduled.length;
    w.store.queueJump("A", { time: X, label: "x" });
    w.tick();
    expect(w.a.node.scheduled.length).toBe(before);
    expect(w.timers.soonest()!.ms).toBe(250);
  });

  test("in a one-beat loop an on-time wake lands as far before the target as it fired before the end", async () => {
    const w = await looping(20, 20.4, 20.05);
    w.advance(0.2);
    w.store.queueJump("A", { time: X, label: "x" });
    const before = w.a.node.scheduled.length;
    let pos = 0;
    for (let i = 0; i < 50 && w.a.node.scheduled.length === before; i++) {
      const e = w.timers.soonest()!;
      w.advance(e.ms / 1000);
      pos = w.decks.A.positionAt(w.decks.A.landsAt());
      w.timers.run(e.id);
    }
    expect(Math.abs(w.a.node.last().input - (X + (pos - 20.4)))).toBeLessThan(1e-9);
    expect(w.a.node.last().input).toBeLessThan(X);
  });
});

describe("a pause", () => {
  test("waits while a start is pending, fires aimed 30 ms before the line, and leaves the deck paused on it", async () => {
    const w = await world();
    w.decks.A.currentTime = 20;
    await settle();
    await w.decks.A.play();
    expect(w.store.queuePause("A")).toBe(true);
    w.timers.run(w.timers.soonest()!.id);
    expect(w.timers.soonest()!.ms).toBe(10);
    w.advance(0.2);
    const rtNow = () => (B1 - w.decks.A.currentTime) / w.decks.A.playbackRate;
    for (let i = 0; i < 100 && rtNow() - w.timers.soonest()!.ms / 1000 > 0.05; i++) w.tick();
    const e = w.timers.soonest()!;
    w.advance(rtNow() - 0.05);
    w.timers.run(e.id);              // 50 ms before the line: not yet
    expect(w.decks.A.paused).toBe(false);
    expect(Math.round(w.timers.soonest()!.ms)).toBe(Math.round((0.05 - PAUSE_AIM_S) * 1000));
    const last = w.timers.soonest()!;
    w.advance(last.ms / 1000);
    expect(rtNow()).toBeLessThanOrEqual(PAUSE_FIRE_S);
    w.timers.run(last.id);
    expect(w.decks.A.paused).toBe(true);
    expect(w.store.getPreTrigger("A").items).toEqual([]);
    expect(w.timers.pending.size).toBe(0);
    await settle();
    expect(w.decks.A.currentTime).toBe(B1);
    expect(w.toasts).toEqual([]);
  });

  test("nothing goes after a pause, and a second pause removes it", async () => {
    const w = await world();
    await w.play("A", 20);
    w.store.queuePause("A");
    expect(w.store.queueJump("A", { time: X, label: "x" })).toBe(false);
    expect(w.toasts).toEqual([refusalText("after-pause")]);
    expect(w.store.queuePause("A")).toBe(true);
    expect(w.store.getPreTrigger("A").items).toEqual([]);
    expect(w.timers.pending.size).toBe(0);
  });
});

describe("what clears a queue", () => {
  const cases: [string, (w: Awaited<ReturnType<typeof world>>) => void | Promise<void>][] = [
    ["a seek by hand", w => { w.decks.A.currentTime = 30; }],
    ["a pause by hand", w => { w.decks.A.pause(); }],
    ["a transition taking the deck", w => { setTransportOwner("A", "transition"); w.tick(); }],
    ["another track", w => { w.cfg.A.trackId = 9; w.tick(); }],
    ["the switch turned off", w => { setPref("preTrigger", false); w.tick(); }],
    ["a new load", w => { w.decks.A.dispatchEvent(new Event("loadedmetadata")); }],
  ];
  for (const [name, act] of cases) {
    test(name, async () => {
      const w = await world();
      await w.play("A", 20);
      w.store.queueJump("A", { time: X, label: "x" });
      w.tick();
      await act(w);
      await settle();
      expect(w.store.getPreTrigger("A").items).toEqual([]);
      expect(w.toasts).toEqual([]);
    });
  }
  test("a nudge and a rate change do not", async () => {
    const w = await world();
    await w.play("A", 20);
    w.store.queueJump("A", { time: X, label: "x" });
    w.tick();
    expect(w.decks.A.nudge(0.01)).toBe(true);
    w.decks.A.playbackRate = 1.02;
    await settle();
    w.tick();
    expect(w.store.getPreTrigger("A").items.length).toBe(1);
  });
});

describe("a chain", () => {
  test("after the first jump, the next item waits for the end of the section the jump landed in", async () => {
    const w = await world();
    await w.play("A", 20);
    w.store.queueJump("A", { time: X, label: "x" });
    w.store.queueJump("A", { time: 40, label: "y" });
    const node = w.a.node;
    const fired: { pos: number; input: number }[] = [];
    for (let i = 0; i < 4000 && fired.length < 2; i++) {
      const before = node.scheduled.length;
      const e = w.timers.soonest()!;
      w.advance(e.ms / 1000);
      const pos = w.decks.A.positionAt(w.decks.A.landsAt());
      w.timers.run(e.id);
      if (node.scheduled.length > before) fired.push({ pos, input: node.last().input });
    }
    expect(fired.length).toBe(2);
    // The second fire's boundary: where it fired, less how far after 40 it landed.
    expect(fired[1].pos - (fired[1].input - 40)).toBeCloseTo(96 * BAR, 9);
  });
});

describe("a section loop", () => {
  test("refused while looping, without sections, in the last part", async () => {
    const w = await world();
    await w.play("A", 20);
    w.decks.A.setLoop(19.2, 20.8);
    expect(w.store.queueLoopNext("A")).toBe(false);
    w.decks.A.clearLoop();
    w.structures.set(1, { ...STRUCTURE, sections: [sections[0]] });
    expect(w.store.queueLoopNext("A")).toBe(false);
    w.structures.set(1, STRUCTURE);
    await w.park("A", 160);
    expect(w.store.queueLoopNext("A")).toBe(false);
    expect(w.toasts).toEqual([refusalText("looping"), refusalText("no-sections"), refusalText("last-part")]);
    expect(w.store.getPreTrigger("A").items).toEqual([]);
  });

  test("resolved when it becomes head, sent once inside 0.3 s of its part, never set by the store", async () => {
    const w = await world();
    await w.play("A", 20);
    w.store.queueLoopNext("A");
    w.tick();
    expect(w.store.getPreTrigger("A").items[0].label).toBe("Κύριο μέρος");
    let rt = 0;
    for (let i = 0; i < 200 && w.sent.length === 0; i++) {
      const e = w.timers.soonest()!;
      w.advance(e.ms / 1000);
      rt = w.rtOf("A", B1);
      w.timers.run(e.id);
    }
    expect(w.sent.length).toBe(1);
    expect(w.sent[0].deck).toBe("A");
    expect(w.sent[0].cmd).toBe("loop-section");
    expect(Math.abs(w.sent[0].value - (B1 + 0.01))).toBeLessThan(1e-9);
    expect(rt).toBeLessThanOrEqual(LOOP_FIRE_S);
    expect(rt).toBeGreaterThan(0);
    expect(w.decks.A.loop).toBeNull();
    expect(w.store.getPreTrigger("A").items).toEqual([]);
  });

  test("behind a jump it takes the part after the jump's target part", async () => {
    const w = await world();
    await w.play("A", 20);
    w.store.queueJump("A", { time: X, label: "x" });
    w.store.queueLoopNext("A");
    expect(w.store.getPreTrigger("A").items[1].label).toBe("");
    for (let i = 0; i < 4000 && w.sent.length === 0; i++) w.tick();
    expect(w.sent.length).toBe(1);
    expect(Math.abs(w.sent[0].value - (96 * BAR + 0.01))).toBeLessThan(1e-9);
  });
});

describe("queuePad", () => {
  const cue = (id: number, ms: number, label: string | null = null): TrackCue => ({ id, track_id: 1, position_ms: ms, kind: "cue", label, created_at: "", updated_at: "" });
  test("a pad's cue, snapped to the beat with Quantize on", async () => {
    for (const quantize of [false, true]) {
      const w = await world();
      setPref("quantize", quantize);
      w.cfg.A.cues = [cue(7, 102_500, "Drop")];
      saveCuePadSlots(w.padStorage, 1, [null, null, 7, null, null, null, null, null]);
      await w.play("A", 20);
      expect(w.store.queuePad("A", 2)).toBe(true);
      const item = w.store.getPreTrigger("A").items[0];
      expect(item).toMatchObject({ kind: "jump", pad: 2, label: "Drop 1:43", target: quantize ? 102.4 : 102.5 });
      await teardown();
    }
  });
  test("a suggested cue only with the suggestions on, following the cue rules", async () => {
    const w = await world();
    await w.play("A", 20);
    setPref("cueSuggestions", false);
    expect(w.store.queuePad("A", 4)).toBe(false);
    setPref("cueSuggestions", true);
    expect(w.store.queuePad("A", 4)).toBe(true);
    expect(w.store.getPreTrigger("A").items[0]).toMatchObject({ pad: 4, target: B1, label: "Πρώτο μπάσο 0:26" });
    w.store.cancelAll("A");
    setPref("cuePointsOff", ["first-bass"]);
    expect(w.store.queuePad("A", 4)).toBe(false);
    expect(w.store.queuePad("A", 6)).toBe(true);
    expect(w.store.getPreTrigger("A").items[0].target).toBeCloseTo(X - 8 * BAR, 9);
    w.store.cancelAll("A");
    setPref("cuePreDrop", "4");
    expect(w.store.queuePad("A", 6)).toBe(true);
    expect(w.store.getPreTrigger("A").items[0].target).toBeCloseTo(X - 4 * BAR, 9);
    expect(w.toasts).toEqual([refusalText("empty-pad"), refusalText("empty-pad")]);
  });
  test("an empty pad and a paused deck", async () => {
    const w = await world();
    await w.play("A", 20);
    setPref("cueSuggestions", false);
    expect(w.store.queuePad("A", 0)).toBe(false);
    w.decks.A.pause();
    expect(w.store.queuePad("A", 0)).toBe(false);
    expect(w.toasts).toEqual([refusalText("empty-pad"), refusalText("paused")]);
    expect(w.store.getPreTrigger("A").items).toEqual([]);
  });
});

describe("the deck menu's state", () => {
  test("labels, checks and every row reason", async () => {
    const w = await world();
    await w.park("A", 20);
    const s = w.store;
    let st = s.sectionEndState("A");
    expect(st.reason).toBeNull();
    // «Επόμενο drop» is the next real drop (after the break), not the first bass at 0:26.
    expect(st.rows.map(r => r.label)).toEqual(["Παύση", "Επόμενο drop · 1:42", "Επόμενο break · 1:17", "Πρώτο μπάσο · 0:26", "Loop στο επόμενο μέρος"]);
    expect(st.rows.every(r => r.reason === SECTION_END_REASONS.paused)).toBe(true);
    await w.play("A", 20);
    st = s.sectionEndState("A");
    expect(st.rows.map(r => r.reason)).toEqual([null, null, null, null, null]);
    expect(s.runSectionEnd("A", "break")).toBe(true);
    st = s.sectionEndState("A");
    expect(st.pending).toBe(1);
    expect(st.rows.map(r => r.checked)).toEqual([false, false, true, false, false]);
    expect(s.getPreTrigger("A").items[0]).toMatchObject({ label: "Break 1:17", source: sections[2].start_s });
    expect(s.getPreTrigger("A").items[0].target).toBeCloseTo(76.8, 9);
    s.runSectionEnd("A", "drop");
    s.runSectionEnd("A", "loop");
    s.queueJump("A", { time: 150, label: "z" });
    st = s.sectionEndState("A");
    expect(st.pending).toBe(4);
    // «Πρώτο μπάσο» is no longer queued under «Επόμενο drop»'s time, so the full queue refuses it too.
    expect(st.rows.map(r => r.reason)).toEqual([SECTION_END_REASONS.full, null, null, SECTION_END_REASONS.full, null]);
    s.runSectionEnd("A", "loop");
    s.runSectionEnd("A", "pause");
    st = s.sectionEndState("A");
    expect(st.rows.find(r => r.id === "pause")).toMatchObject({ checked: true, reason: null });
    expect(st.rows.find(r => r.id === "loop")!.reason).toBe(SECTION_END_REASONS.afterPause);
    s.cancelAll("A");
    w.decks.A.setLoop(19.2, 20.8);
    expect(s.sectionEndState("A").rows.find(r => r.id === "loop")!.reason).toBe(SECTION_END_REASONS.looping);
    w.decks.A.clearLoop();
    w.structures.set(1, { ...STRUCTURE, sections: [sections[0]] });
    st = s.sectionEndState("A");
    expect(st.rows.map(r => r.reason)).toEqual([SECTION_END_REASONS.lastPart, SECTION_END_REASONS.none, SECTION_END_REASONS.none, SECTION_END_REASONS.none, SECTION_END_REASONS.noSections]);
    w.structures.set(1, STRUCTURE);
    await w.park("A", 160);
    st = s.sectionEndState("A");
    expect(st.rows.map(r => r.reason)).toEqual([SECTION_END_REASONS.lastPart, SECTION_END_REASONS.none, SECTION_END_REASONS.none, SECTION_END_REASONS.lastPart, SECTION_END_REASONS.lastPart]);
  });

  test("the submenu's own reason: a transition, the fallback, loading, a set mix", async () => {
    const w = await world();
    await w.play("A", 20);
    setTransportOwner("A", "transition");
    expect(w.store.sectionEndState("A")).toMatchObject({ reason: DECK_REASONS.transition, pending: 0 });
    setTransportOwner("A", null);
    w.cfg.A.onEngine = false;
    expect(w.store.sectionEndState("A").reason).toBe(DECK_REASONS.reload);
    w.cfg.A.onEngine = true;
    w.cfg.A.ready = false;
    expect(w.store.sectionEndState("A").reason).toBe(DECK_REASONS.loading);
    w.cfg.A.ready = true;
    startMixSession({ mode: "set", setId: 1, setTitle: "x", tracks: [{ id: 1 } as Track], transitions: [], startIndex: 0, restore: null as never });
    expect(getMixSession().status).not.toBe("idle");
    const st = w.store.sectionEndState("A");
    expect(st.reason).toBe(MENU_REASONS.mix);
    expect(st.rows.every(r => !r.checked && r.reason === null)).toBe(true);
  });
});

describe("Pre-Align", () => {
  async function aligned(rate = 1) {
    const w = await world();
    await w.play("A", 20, rate);
    await w.park("B", 0);
    w.a.log.length = 0; w.b.log.length = 0;
    return w;
  }

  for (const [rate, change] of [[1, undefined], [1.03, undefined], [1, 1.03]] as const) {
    test(`seeks the paused deck once and starts it on the other deck's boundary (A at ${rate}${change ? `, then ${change}` : ""})`, async () => {
      const w = await aligned(rate);
      expect(w.store.preAlign("B", 76.8, "Break")).toBe(true);
      await settle();
      expect(w.b.log.filter(e => e === "seeking").length).toBe(1);
      expect(w.decks.B.currentTime).toBeCloseTo(76.8, 9);
      expect(w.store.getPreTrigger("B").items[0]).toMatchObject({ kind: "start", source: 76.8, label: "Break" });
      expect(w.store.getPreTrigger("B").items[0].target).toBeCloseTo(76.8, 9);
      w.tick();
      if (change) w.decks.A.playbackRate = change;
      const node = w.b.node;
      expect(node.scheduled.filter((s: { active: boolean }) => s.active).length).toBe(0);
      let tB = 0;
      for (let i = 0; i < 400 && w.decks.B.paused; i++) {
        const e = w.timers.soonest()!;
        w.advance(e.ms / 1000);
        tB = w.decks.A.timeOf(B1)!;
        w.timers.run(e.id);
      }
      expect(w.decks.B.paused).toBe(false);
      const s = node.last();
      expect(s.active).toBe(true);
      expect(s.input).toBeCloseTo(76.8, 9);
      expect(Math.abs(s.outputTime - tB)).toBeLessThan(1e-9);
      await settle();
      expect(w.toasts).toEqual([]);
      expect(w.store.getPreTrigger("B").items).toEqual([]);
    });
  }

  test("under a beat late it plays and catches up; later it does not start", async () => {
    for (const late of [0.1, 0.5]) {
      const w = await aligned();
      w.store.preAlign("B", 76.8, "Break");
      await settle();
      w.tick();
      const ahead = () => w.decks.A.timeOf(B1)! - w.decks.B.landsAt();
      for (let i = 0; i < 400 && ahead() - w.timers.soonest()!.ms / 1000 > 0.2; i++) w.tick();
      const e = w.timers.soonest()!;
      w.advance(ahead() + late);
      const tB = w.decks.A.timeOf(B1)!;
      w.timers.run(e.id);
      if (late < 0.4) {
        expect(w.decks.B.paused).toBe(false);
        const s = w.decks.B.startsAt!;
        expect(Math.abs(w.decks.B.positionAt(s) - (s - tB) * w.decks.B.playbackRate - 76.8)).toBeLessThan(1e-9);
        expect(w.toasts).toEqual([]);
      } else {
        expect(w.decks.B.paused).toBe(true);
        expect(w.toasts).toEqual([refusalText("start-late", "A")]);
      }
      await teardown();
    }
  });

  test("a seek or a play on the paused deck clears it with no toast", async () => {
    for (const act of [(d: StretchDeck) => { d.currentTime = 40; }, (d: StretchDeck) => { void d.play(); }]) {
      const w = await aligned();
      w.store.preAlign("B", 76.8, "Break");
      await settle();
      act(w.decks.B);
      await settle();
      expect(w.store.getPreTrigger("B").items).toEqual([]);
      expect(w.toasts).toEqual([]);
      await teardown();
    }
  });

  test("the other deck seeking, pausing, ending or reloading cancels it with the toast", async () => {
    const acts: ((d: StretchDeck) => void)[] = [
      d => { d.currentTime = 40; }, d => { d.pause(); }, d => { d.dispatchEvent(new Event("ended")); }, d => { d.dispatchEvent(new Event("loadedmetadata")); },
    ];
    for (const act of acts) {
      const w = await aligned();
      w.store.preAlign("B", 76.8, "Break");
      await settle();
      act(w.decks.A);
      await settle();
      expect(w.store.getPreTrigger("B").items).toEqual([]);
      expect(w.toasts).toEqual([refusalText("start-cancelled", "A")]);
      await teardown();
    }
  });

  test("every refusal, and none of them seeks", async () => {
    type W = Awaited<ReturnType<typeof aligned>>;
    const cases: [string, (w: W) => void | Promise<void>][] = [
      [refusalText("start-playing"), async w => { await w.play("B", 3); }],
      [refusalText("start-own-loop"), w => { w.decks.B.setLoop(1, 3); }],
      [refusalText("start-none"), w => { w.decks.A.pause(); }],
      [refusalText("start-other-fallback", "A"), w => { w.cfg.A.onEngine = false; }],
      [refusalText("start-other-loop", "A"), w => { w.decks.A.setLoop(19.2, 20.8); }],
      [refusalText("transition"), () => { setTransportOwner("A", "transition"); }],
      [refusalText("start-other-grid", "A"), w => { w.cfg.A.grid = { ...grid, estimated: true }; }],
      [refusalText("loading"), w => { w.structures.set(1, undefined); }],
      [refusalText("start-other-last", "A"), async w => { await w.play("A", 160); }],
    ];
    for (const [text, prepare] of cases) {
      const w = await aligned();
      await prepare(w);
      await settle();
      const at = w.decks.B.currentTime;
      w.b.log.length = 0;
      expect(w.store.preAlign("B", 76.8, "Break")).toBe(false);
      await settle();
      expect(w.toasts).toEqual([text]);
      expect(w.b.log).not.toContain("seeking");
      expect(w.decks.B.currentTime).toBe(at);
      setTransportOwner("A", null);
      await teardown();
    }
  });

  test("the same section twice toggles it off with no second seek; another section replaces it", async () => {
    const w = await aligned();
    w.store.preAlign("B", 76.8, "Break");
    await settle();
    expect(w.store.preAlign("B", 76.8, "Break")).toBe(true);
    await settle();
    expect(w.store.getPreTrigger("B").items).toEqual([]);
    expect(w.b.log.filter(e => e === "seeking").length).toBe(1);
    w.store.preAlign("B", 76.8, "Break");
    await settle();
    w.store.preAlign("B", 102.4, "Κύριο μέρος");
    await settle();
    expect(w.store.getPreTrigger("B").items.map(i => i.target)).toEqual([102.4]);
  });

  test("queueToggle: a pause on a playing deck, a start from where a paused one stands, none when nothing plays", async () => {
    const w = await aligned();
    await w.park("B", 33);
    w.store.queueToggle("A");
    expect(w.store.getPreTrigger("A").items.map(i => i.kind)).toEqual(["pause"]);
    w.store.queueToggle("B");
    expect(w.store.getPreTrigger("B").items[0]).toMatchObject({ kind: "start", target: 33, source: null, label: "" });
    w.store.cancelAll("A"); w.store.cancelAll("B");
    w.decks.A.pause();
    expect(w.store.queueToggle("B")).toBe(false);
    expect(w.toasts).toEqual([refusalText("start-none")]);
  });
});

describe("two decks on one boundary", () => {
  test("a waiting start fires before the other deck's jump; one that cannot fire is cancelled with the toast", async () => {
    for (const sameBoundary of [true, false]) {
      const w = await world();
      await w.play("A", 20);
      await w.park("B", 0);
      w.store.preAlign("B", 76.8, "Break");
      await settle();
      if (sameBoundary) w.tick();                 // B's first step fixes its boundary at A's next part
      w.timers.pending.clear();                    // from here B's own timer never comes
      const order: string[] = [];
      for (const [id, node] of [["A", w.a.node], ["B", w.b.node]] as const) {
        const schedule = node.schedule.bind(node);
        node.schedule = (e: unknown) => { order.push(id); schedule(e); };
      }
      w.store.queueJump("A", { time: X, label: "x" });
      for (let i = 0; i < 400 && !order.includes("A"); i++) w.tick();
      if (sameBoundary) {
        expect(order).toEqual(["B", "A"]);
        expect(w.decks.B.paused).toBe(false);
        expect(w.toasts).toEqual([]);
      } else {
        expect(order).toEqual(["A"]);
        expect(w.decks.B.paused).toBe(true);
        expect(w.toasts).toEqual([refusalText("start-cancelled", "A")]);
      }
      expect(w.store.getPreTrigger("B").items).toEqual([]);
      await teardown();
    }
  });
});
