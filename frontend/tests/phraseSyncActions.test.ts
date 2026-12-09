// «Sync φράσης» and the ±1 bar move against fake decks: what a press turns on, what it moves and how, and every refusal.
import { describe, expect, test } from "bun:test";
import type { BeatGrid } from "../src/lib/beatGrid";
import type { SyncSource } from "../src/lib/deckSync";
import type { DeckTransport } from "../src/lib/mix/deckTransport";
import { NEUTRAL_FX } from "../src/lib/mixer";
import { phraseWhyText } from "../src/lib/phraseSync";
import {
  PHRASE_NUDGE_REFUSED, nudgePhrase, phraseNudgePress, phraseNudgeWhy, phraseSyncPress, pressPhraseSync, readPhraseSync, type PhraseIo,
} from "../src/lib/phraseSyncActions";
import type { DeckId } from "../src/lib/player";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";

const BAR = 1.6;
const steady = (period: number): BeatGrid => ({ kind: "straight", anchor: 0, period, estimated: false, overridden: false });
const sec = (startBar: number, bass: boolean): StructureSection => ({ start_s: startBar * BAR, beats: 64, bass, level: bass ? 0.8 : 0.3 });
/** Eight 16-bar parts: a part change every 25.6 s. */
const PARTS: TrackStructure = { track_id: 1, version: 4, quality: 0.9, sections: Array.from({ length: 8 }, (_, i) => sec(16 * i, i % 2 === 1)), anchors: [], phrases: [] };
const DUR = 128 * BAR + 1;

type Calls = { nudge: number[]; seek: number[] };
type Loop = { start: number; end: number } | null;
function fakeDeck(id: number, position: number, calls: Calls, over: { playing?: boolean; onEngine?: boolean; loop?: Loop; grid?: BeatGrid | null; bpm?: number | null; nudgeOk?: boolean; ready?: boolean } = {}): DeckTransport {
  const engine = {
    positionAt: () => position, landsAt: () => 5, loop: over.loop ?? null,
    nudge: (d: number) => { calls.nudge.push(d); return over.nudgeOk ?? true; },
  };
  return {
    trackId: id, engine: engine as unknown as DeckTransport["engine"], media: null, onEngine: over.onEngine ?? true, ready: over.ready ?? true,
    playing: over.playing ?? true, rate: 1, position: () => position, duration: DUR,
    grid: over.grid === undefined ? steady(0.4) : over.grid, cues: [], bpm: over.bpm === undefined ? 150 : over.bpm, trackBpm: 150,
    play: () => {}, pause: () => {}, seekTo: s => { calls.seek.push(s); },
  };
}

type World = {
  A: DeckTransport | null; B: DeckTransport | null; owners: Partial<Record<DeckId, string>>; mixIdle: boolean; lock: DeckId | null;
  sources: Partial<Record<DeckId, SyncSource | null>>; structure: TrackStructure | null | undefined; lockOnSync: boolean;
  syncs: DeckId[]; toasts: string[]; calls: Record<DeckId, Calls>;
};
function world(posA = 32, posB = 96 * 0.4, over: Partial<World> = {}): World & { io: PhraseIo } {
  const calls = { A: { nudge: [], seek: [] }, B: { nudge: [], seek: [] } };
  const w: World = {
    A: fakeDeck(1, posA, calls.A), B: fakeDeck(2, posB, calls.B), owners: {}, mixIdle: true, lock: null,
    sources: { A: { bpm: 150, engine: true, fx: NEUTRAL_FX }, B: { bpm: 150, engine: true, fx: NEUTRAL_FX } },
    structure: PARTS, lockOnSync: true, syncs: [], toasts: [], calls, ...over,
  };
  const io: PhraseIo = {
    transport: d => w[d], owner: d => w.owners[d] ?? null, mixIdle: () => w.mixIdle, locked: () => w.lock,
    source: d => w.sources[d] ?? null, structure: () => w.structure,
    sync: d => { w.syncs.push(d); if (w.lockOnSync) w.lock = d; }, toast: t => { w.toasts.push(t); },
  };
  return Object.assign(w, { io });
}
const moves = (w: World) => [...w.calls.A.nudge, ...w.calls.A.seek, ...w.calls.B.nudge, ...w.calls.B.seek];

describe("pressPhraseSync", () => {
  test("both playing, lock off: Sync once, then one nudge from the playhead where it lands; never a seek", () => {
    const w = world();
    const r = pressPhraseSync("A", w.io);
    expect(r.ok).toBe(true);
    expect(w.syncs).toEqual(["A"]);
    expect(w.calls.A.nudge.length).toBe(1);
    expect(w.calls.A.nudge[0]).toBeCloseTo(38.4 - 32, 9);
    expect(w.calls.A.seek).toEqual([]);
  });

  test("the lock already on this deck: Sync is never pressed (it would turn the lock off)", () => {
    const w = world(32, 96 * 0.4, { lock: "A" });
    expect(pressPhraseSync("A", w.io).ok).toBe(true);
    expect(w.syncs).toEqual([]);
    expect(w.calls.A.nudge.length).toBe(1);
  });

  test("Sync refused: nothing moves, and the press says nothing more (the deck said why)", () => {
    const w = world(32, 96 * 0.4, { lockOnSync: false });
    expect(pressPhraseSync("A", w.io)).toEqual({ ok: false, why: "sync", toasted: true });
    expect(moves(w)).toEqual([]);
    const v = world(32, 96 * 0.4, { lockOnSync: false });
    phraseSyncPress("A", undefined, v.io);
    expect(v.toasts).toEqual([]);
  });

  test("both paused: one seek to the target, no nudge", () => {
    const calls = { A: { nudge: [], seek: [] }, B: { nudge: [], seek: [] } } as Record<DeckId, Calls>;
    const w = world(32, 96 * 0.4, { calls, A: fakeDeck(1, 32, calls.A, { playing: false }), B: fakeDeck(2, 96 * 0.4, calls.B, { playing: false }) });
    expect(pressPhraseSync("A", w.io).ok).toBe(true);
    expect(w.calls.A.seek.length).toBe(1);
    expect(w.calls.A.seek[0]).toBeCloseTo(38.4, 9);
    expect(w.calls.A.nudge).toEqual([]);
  });

  test("already aligned: with the lock off, Sync once and no move; with it on, «aligned» and nothing called", () => {
    const w = world(38.4, 96 * 0.4);
    const r = pressPhraseSync("A", w.io);
    expect(r.ok && r.aligned).toBe(true);
    expect(w.syncs).toEqual(["A"]);
    expect(moves(w)).toEqual([]);
    const v = world(38.4, 96 * 0.4, { lock: "A" });
    expect(pressPhraseSync("A", v.io)).toEqual({ ok: false, why: "aligned" });
    expect(v.syncs).toEqual([]);
    expect(moves(v)).toEqual([]);
  });

  test("a nudge the engine refuses: no room", () => {
    const calls = { A: { nudge: [], seek: [] }, B: { nudge: [], seek: [] } } as Record<DeckId, Calls>;
    const w = world(32, 96 * 0.4, { calls, A: fakeDeck(1, 32, calls.A, { nudgeOk: false }), B: fakeDeck(2, 96 * 0.4, calls.B) });
    expect(pressPhraseSync("A", w.io)).toEqual({ ok: false, why: "no-room" });
  });

  test("every refusal: its reason, no Sync, no move", () => {
    const cases: [string, (calls: Record<DeckId, Calls>) => Partial<World>][] = [
      ["own-paused", c => ({ A: fakeDeck(1, 32, c.A, { playing: false }) })],
      ["ref-paused", c => ({ B: fakeDeck(2, 38.4, c.B, { playing: false }) })],
      ["transition", () => ({ owners: { A: "mix" } })],
      ["transition", () => ({ owners: { B: "mix" } })],
      ["mix", () => ({ mixIdle: false })],
      ["loop-own", c => ({ A: fakeDeck(1, 32, c.A, { loop: { start: 30, end: 34 } }) })],
      ["loop-ref", c => ({ B: fakeDeck(2, 38.4, c.B, { loop: { start: 37, end: 39 } }) })],
      ["fallback-own", c => ({ A: fakeDeck(1, 32, c.A, { onEngine: false }) })],
      ["fallback-ref", c => ({ B: fakeDeck(2, 38.4, c.B, { onEngine: false }) })],
      ["loading", () => ({ structure: undefined })],
      ["loading", c => ({ B: fakeDeck(2, 38.4, c.B, { ready: false }) })],
      // A deck on the element fallback that never became ready says what the deck menu's other entries say.
      ["fallback-own", c => ({ A: fakeDeck(1, 32, c.A, { onEngine: false, ready: false }) })],
      ["transition", c => ({ owners: { A: "mix" }, A: fakeDeck(1, 32, c.A, { ready: false }) })],
      ["empty-own", () => ({ A: null })],
      ["empty-ref", () => ({ B: null })],
      ["sync", () => ({ sources: { A: { bpm: null, engine: true, fx: NEUTRAL_FX }, B: { bpm: 150, engine: true, fx: NEUTRAL_FX } } })],
      ["grid-own", c => ({ A: fakeDeck(1, 32, c.A, { grid: null }) })],
    ];
    for (const [why, make] of cases) {
      const calls = { A: { nudge: [], seek: [] }, B: { nudge: [], seek: [] } } as Record<DeckId, Calls>;
      const w = world(32, 38.4, { calls, A: fakeDeck(1, 32, calls.A), B: fakeDeck(2, 38.4, calls.B), ...make(calls) });
      expect({ why, read: readPhraseSync("A", w.io) }).toMatchObject({ why, read: { ok: false, why } });
      expect(pressPhraseSync("A", w.io)).toMatchObject({ ok: false, why });
      expect(w.syncs).toEqual([]);
      expect(moves(w)).toEqual([]);
    }
  });
});

describe("phraseSyncPress", () => {
  test("a success says so, unless asked to stay quiet; a refusal always says why", () => {
    const w = world();
    phraseSyncPress("A", undefined, w.io);
    expect(w.toasts).toEqual(["Sync φράσης: το Deck A αλλάζει μέρος μαζί με το Deck B σε 8 bars."]);
    const q = world();
    phraseSyncPress("A", { quietSuccess: true }, q.io);
    expect(q.toasts).toEqual([]);
    for (const quietSuccess of [false, true]) {
      const r = world(32, 38.4, { mixIdle: false });
      phraseSyncPress("A", { quietSuccess }, r.io);
      expect(r.toasts).toEqual([phraseWhyText("mix", "A", "B")]);
    }
  });
});

describe("the ±1 bar move", () => {
  const paused = (pos: number, over: Parameters<typeof fakeDeck>[3] = {}, w: Partial<World> = {}) => {
    const calls = { A: { nudge: [], seek: [] }, B: { nudge: [], seek: [] } } as Record<DeckId, Calls>;
    return world(pos, 38.4, { calls, A: fakeDeck(1, pos, calls.A, { playing: false, ...over }), B: fakeDeck(2, 38.4, calls.B, { playing: false }), ...w });
  };

  test("a paused deck: +1 seeks one bar forward, −1 one bar back", () => {
    const up = paused(10 * BAR);
    expect(nudgePhrase("A", 1, up.io)).toBe(true);
    expect(up.calls.A.seek[0]).toBeCloseTo(11 * BAR, 9);
    const down = paused(10 * BAR);
    expect(nudgePhrase("A", -1, down.io)).toBe(true);
    expect(down.calls.A.seek[0]).toBeCloseTo(9 * BAR, 9);
    expect(up.syncs).toEqual([]);
  });

  test("a playing engine deck: one nudge of exactly one bar from where it lands, no seek", () => {
    for (const bars of [1, -1] as const) {
      const w = world(10 * BAR, 38.4);
      expect(nudgePhrase("A", bars, w.io)).toBe(true);
      expect(w.calls.A.nudge.length).toBe(1);
      expect(w.calls.A.nudge[0]).toBeCloseTo(bars * BAR, 9);
      expect(w.calls.A.seek).toEqual([]);
    }
  });

  test("a folded pair moves a bar of the other deck's tempo: 8 own beats at fold 0.5, 2 at fold 2", () => {
    for (const [bpm, period, beats] of [[300, 0.2, 8], [75, 0.8, 2]] as const) {
      const w = paused(20, { grid: steady(period), bpm }, {});
      w.sources.A = { bpm, engine: true, fx: NEUTRAL_FX };
      expect(nudgePhrase("A", 1, w.io)).toBe(true);
      expect(w.calls.A.seek[0]).toBeCloseTo(20 + beats * period, 9);
    }
  });

  test("no grid Sync trusts but a BPM: one bar by the BPM", () => {
    const w = paused(20, { grid: null });
    expect(nudgePhrase("A", 1, w.io)).toBe(true);
    expect(w.calls.A.seek[0]).toBeCloseTo(20 + 240 / 150, 9);
    const other = paused(20, { grid: null }, { B: null });
    expect(nudgePhrase("A", -1, other.io)).toBe(true);
    expect(other.calls.A.seek[0]).toBeCloseTo(20 - 240 / 150, 9);
  });

  test("a bar outside the track is refused", () => {
    const start = paused(0);
    expect(nudgePhrase("A", -1, start.io)).toBe(false);
    const end = paused(DUR - 1);
    expect(nudgePhrase("A", 1, end.io)).toBe(false);
    expect([...start.calls.A.seek, ...end.calls.A.seek]).toEqual([]);
  });

  test("looping, owned, a set mix, no tempo: the reason, false, nothing called; the press toasts only a refusal", () => {
    const cases: [string, ReturnType<typeof paused>][] = [
      ["loop-own", paused(20, { loop: { start: 19, end: 21 } })],
      ["transition", paused(20, {}, { owners: { A: "mix" } })],
      ["mix", paused(20, {}, { mixIdle: false })],
      ["no-tempo", paused(20, { grid: null, bpm: null })],
      ["loading", paused(20, { ready: false })],
    ];
    for (const [why, w] of cases) {
      expect(phraseNudgeWhy("A", w.io)).toBe(why as ReturnType<typeof phraseNudgeWhy>);
      expect(nudgePhrase("A", 1, w.io)).toBe(false);
      expect(moves(w)).toEqual([]);
      phraseNudgePress("A", 1, w.io);
      expect(w.toasts).toEqual([PHRASE_NUDGE_REFUSED]);
    }
    const ok = paused(20);
    expect(phraseNudgeWhy("A", ok.io)).toBeNull();
    phraseNudgePress("A", 1, ok.io);
    expect(ok.toasts).toEqual([]);
  });
});
