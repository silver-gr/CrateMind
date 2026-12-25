import { describe, expect, mock, spyOn, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { toast } from "sonner";
import type { StripBracket } from "../src/components/structure/PartStrip";
import type { StretchDeck } from "../src/lib/audio/stretchDeck";
import type { BeatGrid } from "../src/lib/beatGrid";
import { registerDeckTransport, type DeckTransport } from "../src/lib/mix/deckTransport";
import {
  LIVE_COPY, LIVE_EDGE_LEAD_S, LIVE_READ_MS, liveMark, liveSession, moveLiveBracket, readLiveDeck, useLiveMark,
  useLiveSample, useLiveSaving, useStableBrackets, type LiveDeck,
} from "../src/lib/mix/liveBrackets";
import {
  dispatchMix, getMixSession, laneOf, nextStep, pairParams, type MixEvent, type MixSession, type PlannedWindow, type StartInput,
} from "../src/lib/mix/mixSession";
import * as mixSession from "../src/lib/mix/mixSession";
import { partChips } from "../src/lib/partStrip";
import type { DeckId } from "../src/lib/player";
import type { TrackStructure } from "../src/lib/trackStructure";
import { bracketEdges, PAIR_COPY } from "../src/lib/transitions/brackets";
import { MIX_COPY } from "../src/lib/transitions/copy";
import * as planner from "../src/lib/transitions/planner";
import { applyPreset, PRESETS } from "../src/lib/transitions/presets";
import type { SetTransition } from "../src/lib/transitions/types";
import type { Track } from "../src/lib/types";

const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.5, estimated: false, overridden: false, source: "cratemind" };
const duration = 224;
const structure: TrackStructure = {
  track_id: 1, version: 5, quality: 0.8, anchors: [], phrases: [],
  sections: [{ start_s: 0, beats: 448, bass: true, level: 0.8 }],
};
const chips = partChips(structure, grid, duration);
const bounds = { grid, duration, rate: 1 };
const tracks = [1, 2, 3].map(id => ({ id, title: `Track ${id}`, file_name: `track-${id}.wav` }) as Track);
const row: SetTransition = {
  ...PRESETS.fade, id: null, set_id: 7, from_track_id: 1, to_track_id: 2, preset: "auto", resolved_preset: "fade",
  bars: 8, out_anchor_s: null, in_anchor_s: null, tempo_match: true, persisted: false, updated_at: null, reasons: [],
};
const planned: PlannedWindow = {
  kind: "mix", outStartS: 64, outEndS: 80, inStartS: 0, inEndS: 16,
  bars: 8, windowAudioS: 16, rateIn: 1, provisional: false,
};
const seen = { session: 11, from: 1, to: 2 };

function session(options: Partial<StartInput> = {}, w: PlannedWindow = planned): MixSession {
  let s = nextStep({ ...getMixSession(), status: "idle" }, {
    type: "start", id: seen.session, mode: "set", setId: null, setTitle: "Mix",
    tracks, transitions: [], startIndex: 0, restore: null, ...options,
  });
  s = nextStep(nextStep(s, { type: "ready", deck: "A" }), { type: "ready", deck: "B" });
  return nextStep(s, { type: "tick", now: 0, t0: 20, outEnd: 20 + w.windowAudioS, window: w });
}

const playing: LiveDeck = { ...bounds, trackId: 1, ready: true, playing: true, positionS: 44 };
const next: LiveDeck = { ...bounds, trackId: 2, ready: true, playing: false, positionS: 0 };

const mark = (options: Partial<Parameters<typeof liveMark>[0]> = {}) => liveMark({
  s: session(), now: 0, deck: "A", trackId: 1, chips, decks: { A: playing, B: next }, saving: false, ...options,
});
const lock = (options: Parameters<typeof mark>[0]) => mark(options)?.bracket?.locked;

describe("liveMark roles and geometry", () => {
  test("a session started on B uses the playing and next queue IDs, with a mark and band in each track's seconds", () => {
    const s = session({ deck: "B" });
    const decks = { A: next, B: playing };
    expect(s.currentDeck).toBe("B");
    const end = mark({ s, deck: "B", decks });
    const start = mark({ s, deck: "A", trackId: 2, decks });
    expect(end).toMatchObject({ kind: "end", atS: 80, band: { startS: 64, endS: 80 }, bracket: { label: PAIR_COPY.outEnd } });
    expect(start).toMatchObject({ kind: "start", atS: 0, band: { startS: 0, endS: 16 }, bracket: { label: PAIR_COPY.inStart } });

    const armed = nextStep(s, { type: "tick", now: 16, t0: 20, outEnd: 36, window: planned });
    const passed = nextStep(armed, { type: "transitionDone", result: "completed", reason: null });
    expect(passed.currentDeck).toBe("A");
    expect(mark({ s: { ...passed, window: planned }, deck: "B", decks })).toBeNull();
    expect(mark({ s, deck: "A", trackId: 3, decks })).toBeNull();
  });

  test("preview, idle, stopping, no window and provisional incoming have no mark", () => {
    const s = session();
    for (const hidden of [{ ...s, mode: "preview" }, { ...s, status: "idle" }, { ...s, status: "stopping" }] as const) {
      expect(liveSession(hidden)).toBe(false);
      expect(mark({ s: hidden })).toBeNull();
    }
    expect(liveSession(s)).toBe(true);
    expect(mark({ s: { ...s, window: null } })).toBeNull();
    expect(mark({ s: { ...s, window: { ...planned, provisional: true } }, deck: "B", trackId: 2 })).toBeNull();
  });

  test("a cut has no positive-width band and empty or measured section chips give no bracket", () => {
    const s = session();
    const cut = { ...s, window: { ...planned, kind: "cut", outStartS: 80, inEndS: 0 } } as const;
    expect(mark({ s: cut })).toMatchObject({ atS: 80, band: null, bracket: { locked: LIVE_COPY.cut } });
    expect(mark({ s: cut, deck: "B", trackId: 2 })).toMatchObject({ atS: 0, band: null });
    expect(mark({ chips: [] })).toMatchObject({ band: { startS: 64, endS: 80 }, bracket: null });
    expect(mark({ chips: partChips(structure, { ...grid, estimated: true }, duration) })?.bracket).toBeNull();
    expect(mark({ chips: [{ ...chips[0], bars: 0 }, ...chips.slice(1)] })?.bracket).toBeNull();
  });
});

describe("liveMark lock order", () => {
  test("mixing wins over an armed skip, then a real skip wins over plain, cut and loading", () => {
    const skipped = nextStep(session(), { type: "skip", now: 0, outPlaying: true });
    expect(skipped).toMatchObject({ status: "armed", skipped: true });
    const s = { ...skipped, plain: true, forceCut: true, window: { ...planned, provisional: true } };
    expect(lock({ s, now: 20, saving: true })).toBe(LIVE_COPY.mixing);
    expect(lock({ s, now: 19, saving: true })).toBe(LIVE_COPY.skipped);
    expect(lock({ s: { ...s, status: "transitioning" }, now: 0 })).toBe(LIVE_COPY.mixing);
    expect(lock({ s: { ...s, skipped: false } })).toBe(LIVE_COPY.plain);
    expect(lock({ s: { ...s, skipped: false, plain: false } })).toBe(LIVE_COPY.cut);
    expect(lock({ s: { ...session(), window: { ...planned, kind: "cut" } }, decks: { A: null, B: null } })).toBe(LIVE_COPY.cut);
  });

  test.each([
    ["missing", null], ["unready", { ...next, ready: false }], ["wrong track", { ...next, trackId: 3 }],
    ["no grid", { ...next, grid: null }], ["duration 0", { ...next, duration: 0 }],
  ] as const)("loading wins over later locks with the incoming deck %s", (_label, B) => {
    expect(lock({ decks: { A: { ...playing, playing: false }, B }, saving: true })).toBe(LIVE_COPY.loading);
  });

  test("provisional and not-ready outgoing decks also lock, before listening", () => {
    const B = { ...next, playing: true };
    expect(lock({ s: { ...session(), window: { ...planned, provisional: true } }, decks: { A: playing, B } })).toBe(LIVE_COPY.loading);
    expect(lock({ decks: { A: { ...playing, ready: false }, B } })).toBe(LIVE_COPY.loading);
  });

  test("listening wins over pause or loop, which win over soon and saving", () => {
    const s = { ...session(), status: "armed", transitionAt: null } as const;
    const A = { ...playing, playing: false };
    expect(lock({ s, decks: { A, B: { ...next, playing: true } }, saving: true })).toBe(LIVE_COPY.listening);
    expect(lock({ s: { ...session(), transitionAt: 8 }, decks: { A, B: next }, saving: true })).toBe(LIVE_COPY.paused);
    expect(lock({ s, decks: { A: playing, B: next }, saving: true })).toBe(LIVE_COPY.paused);
  });

  test("armed and both exact 10-second deadlines win over saving, with 10.01 seconds movable", () => {
    const s = session();
    expect(lock({ s: { ...s, status: "armed" }, saving: true })).toBe(LIVE_COPY.soon);
    expect(lock({ s: { ...s, transitionAt: 10 }, saving: true })).toBe(LIVE_COPY.soon);
    expect(lock({ s: { ...s, transitionAt: 10.01 }, saving: true })).toBe(LIVE_COPY.saving);
    expect(mark({ s: { ...s, transitionAt: 10.01 } })?.bracket?.edges?.length).toBeGreaterThan(1);
    expect(lock({ decks: { A: { ...playing, positionS: 54 }, B: next }, saving: true })).toBe(LIVE_COPY.soon);
    expect(mark({ decks: { A: { ...playing, positionS: 53.99 }, B: next } })?.bracket?.edges?.length).toBeGreaterThan(1);
  });

  test("saving precedes noRoom, including when the only edge is the current one within 1 ms", () => {
    const onlyCurrent = [{ ...chips[0], start_s: 0, end_s: 80.0005 }];
    expect(lock({ chips: onlyCurrent, saving: true })).toBe(LIVE_COPY.saving);
    expect(lock({ chips: onlyCurrent })).toBe(LIVE_COPY.noRoom);
    expect(lock({ chips: [{ ...chips[0], start_s: 0, end_s: 1 }] })).toBe(LIVE_COPY.noRoom);
  });

  test.each([1, 1.06, 0])("uses bracketEdges and a rate-adjusted lead at rate %s (with 0 treated as 1)", rate => {
    const A = { ...playing, positionS: 37.8, rate };
    const normal = rate || 1;
    for (const kind of ["end", "start"] as const) {
      const options = kind === "end" ? {} : { deck: "B" as const, trackId: 2 };
      expect(mark({ ...options, decks: { A, B: next } })?.bracket?.edges)
        .toEqual(bracketEdges(kind, chips, planned, { ...bounds, rate: normal }, bounds, 37.8 + LIVE_EDGE_LEAD_S * normal));
    }
    expect(lock({ decks: { A: { ...A, positionS: 54 }, B: next } })).toBe(LIVE_COPY.soon);
  });

  test("uses the window's incoming rate for edge room, defaulting to 1", () => {
    const B = { ...next, duration: 111.1 };
    const options = { deck: "B" as const, trackId: 2, decks: { A: playing, B } };
    expect(mark({ ...options, s: { ...session(), window: { ...planned, rateIn: 0.94 } } })?.bracket?.edges).toContain(96);
    expect(mark({ ...options, s: { ...session(), window: { ...planned, rateIn: null } } })?.bracket?.edges).not.toContain(96);
  });
});

describe("windows a recipe placed off the beats", () => {
  const at = (bpm: number, anchor = 0): BeatGrid => ({ kind: "straight", anchor, period: 60 / bpm, estimated: false, overridden: false, source: "cratemind",
    phrases: Array.from({ length: 28 }, (_, i) => anchor + (i * 32 * 60) / bpm) });
  /** 32 bars of intro, then bass; with `stop` it ends there and 40 bars follow. */
  const track = (bpm: number, stop?: number, anchor = 0) => {
    const bar = 240 / bpm, grid = at(bpm, anchor), bars = stop ? stop + 40 : 200;
    const s: TrackStructure = { ...structure, phrases: [...grid.phrases!], anchors: [grid.phrases![0]], sections: [
      { start_s: 0, beats: 128, bass: false, level: 0.2 }, { start_s: anchor + 32 * bar, beats: 4 * ((stop ?? bars) - 32), bass: true, level: 0.8 },
      ...(stop ? [{ start_s: anchor + stop * bar, beats: 160, bass: false, level: 0.2 }] : []) ] };
    return { grid, duration: bars * bar + 0.5, structure: s };
  };
  /** The live marks of the window the planner gives `recipe`, saved or not: the same numbers. */
  const marks = (recipe: "bass_swap" | "echo_tail", outBpm: number, inBpm: number, anchor = 0) => {
    const a = track(outBpm, 128, 0), b = track(inBpm, undefined, anchor);
    const lane = (t: typeof a, trackId: number) => ({ trackId, grid: t.grid, duration: t.duration, cues: [], rate: 1, onEngine: true, structure: t.structure });
    const params = applyPreset(recipe, row, outBpm), plan = planner.planTransition(lane(a, 1), lane(b, 2), params);
    const w: PlannedWindow = { ...plan, kind: "mix", provisional: false };
    const s = { ...session({}, w), transitionAt: 100 };
    const decks = { A: { ...playing, ...a, positionS: 10 }, B: { ...next, ...b } };
    const edges = (deck: DeckId, t: typeof a) => liveMark({ s, now: 0, deck, trackId: deck === "A" ? 1 : 2, chips: partChips(t.structure, t.grid, t.duration), decks, saving: false })!.bracket!;
    return { plan, end: edges("A", a), start: edges("B", b) };
  };

  test("«Έξοδος με echo» between two tempos: `]` moves, and the entry stays where the bass was put on the cut", () => {
    for (const [outBpm, inBpm] of [[128, 170], [140, 150], [145, 130], [150, 174]]) {
      const { plan, end, start } = marks("echo_tail", outBpm, inBpm);
      const offBeat = (plan.inStartS * inBpm) / 60;
      expect(Math.abs(offBeat - Math.round(offBeat))).toBeGreaterThan(0.1);
      expect([outBpm, end.locked, start.locked]).toEqual([outBpm, undefined, undefined]);
      expect(end.edges!.length).toBeGreaterThan(5);
    }
  });

  test("a next track that starts on 0:00 with its first bar line a few ms before it: both brackets move, and `[` can come back", () => {
    const { plan, end, start } = marks("bass_swap", 138, 140, -0.004);
    expect([plan.bars, plan.inStartS]).toEqual([48, 0]);
    expect([end.locked, start.locked]).toEqual([undefined, undefined]);
    expect(end.edges!.length).toBeGreaterThan(2);
    expect(start.edges!.length).toBeGreaterThan(2);
    expect(start.edges).toContain(0);
    // The window ends the same few ms after its chip edge; the slider stands on the edge, so a step or a snap back moves nothing.
    expect(plan.outEndS - end.atS).toBeCloseTo(0.004, 2);
    expect(end.edges).toContain(end.atS);
    // A track whose first beat comes 0.2 s in: its beginning is an edge of the strip and of no beat, so `[` is not offered it.
    const late = marks("bass_swap", 138, 140, 0.2).start;
    expect(late.edges!.length).toBeGreaterThan(2);
    expect(late.edges).not.toContain(0);
  });

  test("dropping `]` keeps an entry between two beats as it was, in the plan and in what is saved", async () => {
    const w = { ...planned, inStartS: 0.2, inEndS: 16.2 };
    const saved = { ...row, preset: "fade" as const, persisted: true, out_anchor_s: 64, in_anchor_s: 0.2 };
    const f = fixture(session({ setId: 7, transitions: [saved] }, w));
    f.io.read.mockResolvedValue([saved]);
    expect(moveLiveBracket("end", 96, seen, f.io)).toBeNull();
    expect(f.io.dispatch).toHaveBeenCalledWith({ ...endOverride, inStartS: 0.2 });
    await flush();
    f.saveResult.resolve({ ...saved, out_anchor_s: 80 });
    await f.saveResult.promise;
    await flush();
    expect(f.io.save).toHaveBeenCalledWith(7, expect.objectContaining({ out_anchor_s: 80, in_anchor_s: 0.2, bars: 8 }));
    expect(f.io.toast.success).toHaveBeenCalledWith(MIX_COPY.saved);
  });
});

type TestIO = NonNullable<Parameters<typeof moveLiveBracket>[3]>;
type SaveBody = Parameters<TestIO["save"]>[1];

function fixture(initial = session()) {
  let s = initial;
  const timeOf = mock((atS: number): number | null => atS - 44);
  const deck = ({ positionS, ...snap }: LiveDeck): DeckTransport => ({
    ...snap, position: () => positionS, engine: { timeOf } as unknown as StretchDeck, onEngine: true, media: null,
    bpm: 120, trackBpm: 120, cues: [], play: mock(), pause: mock(), seekTo: mock(),
  });
  const out = deck(playing), inn = deck(next);
  const saveResult = Promise.withResolvers<SetTransition>();
  const io = {
    session: () => s, now: () => 0, transport: (d: DeckId) => d === s.currentDeck ? out : inn,
    structure: mock((id: number): TrackStructure | null | undefined => ({ ...structure, track_id: id })),
    dispatch: mock((e: MixEvent) => { s = nextStep(s, e); }),
    read: mock((_id: number): Promise<SetTransition[]> => Promise.resolve([])),
    save: mock((_id: number, _body: SaveBody) => saveResult.promise), emitRow: mock((_row: SetTransition) => {}),
    toast: { success: mock((_message: string) => 1), error: mock((_message: string) => 1), info: mock((_message: string) => 1) },
  } satisfies TestIO;
  return { io, out, inn, timeOf, saveResult, setSession: (replacement: MixSession) => { s = replacement; } };
}

const endOverride = { type: "override", ...seen, now: 0, outStartS: 80, inStartS: 0, bars: 8 };

describe("moveLiveBracket release checks", () => {
  test.each([
    ["session", { ...seen, session: 12 }], ["outgoing ID", { ...seen, from: 2 }], ["incoming ID", { ...seen, to: 3 }],
  ] as const)("1 refuses a stale %s before reading the decks or structure", (_label, stale) => {
    const f = fixture();
    const transport = spyOn(f.io, "transport");
    expect(moveLiveBracket("end", 96, stale, f.io)).toBe(LIVE_COPY.refused);
    expect(transport).not.toHaveBeenCalled();
    expect(f.io.structure).not.toHaveBeenCalled();
    expect(f.io.dispatch).not.toHaveBeenCalled();
  });

  test.each([
    ["seek into its last 10 seconds", (f: ReturnType<typeof fixture>) => { f.out.position = () => 55; }, LIVE_COPY.soon],
    ["pause", (f: ReturnType<typeof fixture>) => { f.out.playing = false; }, LIVE_COPY.paused],
    ["next deck pre-listening", (f: ReturnType<typeof fixture>) => { f.inn.playing = true; }, LIVE_COPY.listening],
    ["pending structure", (f: ReturnType<typeof fixture>) => { f.io.structure.mockReturnValue(undefined); }, LIVE_COPY.loading],
    ["missing bracket", (f: ReturnType<typeof fixture>) => { f.io.structure.mockReturnValue(null); }, LIVE_COPY.refused],
  ] as const)("1 rereads the drag after %s", (_label, change, reason) => {
    const f = fixture();
    change(f);
    expect(moveLiveBracket("end", 96, seen, f.io)).toBe(reason);
    expect(f.timeOf).not.toHaveBeenCalled();
    expect(f.io.dispatch).not.toHaveBeenCalled();
  });

  test.each([
    ["incoming off engine", (f: ReturnType<typeof fixture>) => { f.inn.onEngine = false; }],
    ["incoming without engine", (f: ReturnType<typeof fixture>) => { f.inn.engine = null; }],
    ["outgoing off engine", (f: ReturnType<typeof fixture>) => { f.out.onEngine = false; }],
    ["outgoing without engine", (f: ReturnType<typeof fixture>) => { f.out.engine = null; }],
  ] as const)("2 needs both live engines (%s)", (_label, change) => {
    const f = fixture();
    change(f);
    expect(moveLiveBracket("end", 96.002, seen, f.io)).toBe(LIVE_COPY.soon);
    expect(f.timeOf).not.toHaveBeenCalled();
    expect(f.io.dispatch).not.toHaveBeenCalled();
  });

  test.each([
    [null, LIVE_COPY.paused], [10, LIVE_COPY.soon],
  ] as const)("2 rejects a loop or deadline at the limit (%s) before checking the drop edge", (currentTime, reason) => {
    const f = fixture();
    f.timeOf.mockReturnValueOnce(currentTime);
    expect(moveLiveBracket("end", 96.002, seen, f.io)).toBe(reason);
    expect(f.timeOf.mock.calls).toEqual([[64]]);
    expect(f.io.dispatch).not.toHaveBeenCalled();
  });

  test("3 refuses a landing 0.002 seconds off an edge", () => {
    const f = fixture();
    expect(moveLiveBracket("end", 96.002, seen, f.io)).toBe(LIVE_COPY.refused);
    expect(f.timeOf.mock.calls).toEqual([[64]]);
    expect(f.io.dispatch).not.toHaveBeenCalled();
  });

  test("3 refuses a now-too-early edge after pitch changes during a drag", () => {
    const f = fixture();
    f.out.position = () => 37.8;
    f.out.rate = 1.06;
    expect(mark({ decks: { A: { ...playing, positionS: 37.8 }, B: next } })?.bracket?.edges).toContain(64);
    expect(moveLiveBracket("end", 64, seen, f.io)).toBe(LIVE_COPY.refused);
    expect(f.io.dispatch).not.toHaveBeenCalled();
  });

  test("3 refuses an edge removed by a structure refresh during a drag", () => {
    const f = fixture();
    f.io.structure.mockReturnValue({ ...structure, sections: [
      { start_s: 0, beats: 32, bass: false, level: 0.2 }, { start_s: 16, beats: 416, bass: true, level: 0.8 },
    ] });
    expect(mark()?.bracket?.edges).toContain(96);
    expect(moveLiveBracket("end", 96, seen, f.io)).toBe(LIVE_COPY.refused);
    expect(f.io.structure).toHaveBeenCalledWith(1);
    expect(f.io.dispatch).not.toHaveBeenCalled();
  });

  test("4 an incoming bracket snaps to its fresh edge and keeps an outgoing start on a beat", () => {
    const w = { ...planned, outStartS: 64.5, outEndS: 80.5 };
    const f = fixture(session({}, w));
    expect(moveLiveBracket("start", 32.0009, seen, f.io)).toBeNull();
    expect(f.io.structure).toHaveBeenCalledWith(2);
    expect(f.io.dispatch).toHaveBeenCalledWith({ ...endOverride, outStartS: 64.5, inStartS: 32 });
  });

  test("5 refuses when the real planner halves the bars with a variable grid's new entry rate", () => {
    const f = fixture();
    const times = Array.from({ length: 129 }, (_, i) => i <= 64 ? i * 0.5 : 32 + (i - 64) * 0.55);
    f.inn.grid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false, source: "cratemind" };
    f.inn.duration = 49;
    const plan = planner.planTransition(laneOf(f.out), laneOf(f.inn), {
      ...pairParams(f.io.session()), out_anchor_s: 64, in_anchor_s: 32, bars: 8,
    });
    expect(plan).toMatchObject({ kind: "mix", bars: 4, inStartS: 32 });
    expect(moveLiveBracket("start", 32, seen, f.io)).toBe(LIVE_COPY.refused);
    expect(f.timeOf.mock.calls).toEqual([[64]]);
    expect(f.io.dispatch).not.toHaveBeenCalled();
  });

  test("5 refuses a cut from the dry run", () => {
    const f = fixture(session({ transitions: [{ ...row, preset: "none", bars: 0 }] }));
    expect(moveLiveBracket("end", 96, seen, f.io)).toBe(LIVE_COPY.refused);
    expect(f.timeOf.mock.calls).toEqual([[64]]);
    expect(f.io.dispatch).not.toHaveBeenCalled();
  });

  test.each([
    ["outgoing anchor", { outStartS: 80.002 }], ["incoming anchor", { inStartS: 0.002 }], ["outgoing end", { outEndS: 96.002 }],
  ] as const)("5 refuses a dry run that moves the %s", (_label, patch) => {
    const f = fixture();
    const realPlan = planner.planTransition;
    const dryRun = spyOn(planner, "planTransition").mockImplementation((...args) => ({ ...realPlan(...args), ...patch }));
    try {
      expect(moveLiveBracket("end", 96, seen, f.io)).toBe(LIVE_COPY.refused);
      expect(dryRun).toHaveBeenCalledTimes(1);
      expect(f.timeOf.mock.calls).toEqual([[64]]);
      expect(f.io.dispatch).not.toHaveBeenCalled();
    } finally { dryRun.mockRestore(); }
  });

  test.each([
    [null, LIVE_COPY.paused, [[64], [80]]], [9.99, LIVE_COPY.soon, [[64], [80], [96]]],
  ] as const)("6 rejects a loop or new deadline below the lead (%s)", (newTime, reason, calls) => {
    const f = fixture();
    f.timeOf.mockReturnValueOnce(20).mockReturnValueOnce(newTime);
    expect(moveLiveBracket("end", 96, seen, f.io)).toBe(reason);
    expect(f.timeOf.mock.calls).toEqual(calls);
    expect(f.io.dispatch).not.toHaveBeenCalled();
  });

  test("6 refuses a drop whose new end a loop holds back, though its start is timed", () => {
    const f = fixture();
    f.timeOf.mockReturnValueOnce(20).mockReturnValueOnce(36).mockReturnValueOnce(null);
    expect(moveLiveBracket("end", 96, seen, f.io)).toBe(LIVE_COPY.paused);
    expect(f.timeOf.mock.calls).toEqual([[64], [80], [96]]);
    expect(f.io.dispatch).not.toHaveBeenCalled();
  });

  test("3 a release on the edge the bracket stands on moves nothing, even a few ulps off the planner's end", () => {
    const twin = session({ setId: 7, transitions: [row] }, { ...planned, outStartS: 80, outEndS: 96 + 1e-12 });
    expect(mark({ s: twin })).toMatchObject({ atS: 96 + 1e-12, bracket: { atS: 96 } });
    const f = fixture(twin);
    expect(moveLiveBracket("end", 96, seen, f.io)).toBeNull();
    expect(f.io.dispatch).not.toHaveBeenCalled();
    expect(f.io.save).not.toHaveBeenCalled();
    expect(readSaving()).toBe(false);
  });

  test("7 accepts a new start exactly 10 seconds ahead and dispatches the planner's window once", () => {
    const f = fixture();
    f.timeOf.mockReturnValueOnce(20).mockReturnValueOnce(10);
    expect(moveLiveBracket("end", 96, seen, f.io)).toBeNull();
    expect(f.io.dispatch.mock.calls).toEqual([[endOverride]]);
    expect(f.io.session().override).toEqual({ from: 1, to: 2, outStartS: 80, inStartS: 0, bars: 8 });
    expect(f.io.save).not.toHaveBeenCalled();
    expect(f.io.emitRow).not.toHaveBeenCalled();
  });

  test("7 refuses when the reducer keeps the old state and starts no save", () => {
    const f = fixture({ ...session({ setId: 7, transitions: [row] }), status: "loading" });
    const before = f.io.session();
    expect(moveLiveBracket("end", 96, seen, f.io)).toBe(LIVE_COPY.refused);
    expect(f.io.dispatch).toHaveBeenCalledWith(endOverride);
    expect(f.io.session()).toBe(before);
    expect(f.io.save).not.toHaveBeenCalled();
  });

  test.each([
    ["outgoing ID", { from: 3 }], ["incoming ID", { to: 3 }], ["outgoing anchor", { outStartS: 80.001 }],
    ["incoming anchor", { inStartS: 0.001 }], ["length", { bars: 4 }],
  ] as const)("7 refuses an existing override with a different %s", (_label, patch) => {
    const f = fixture({ ...session({ setId: 7, transitions: [row] }), status: "loading",
      override: { from: 1, to: 2, outStartS: 80, inStartS: 0, bars: 8, ...patch },
    });
    expect(moveLiveBracket("end", 96, seen, f.io)).toBe(LIVE_COPY.refused);
    expect(f.io.dispatch).toHaveBeenCalledWith(endOverride);
    expect(f.io.save).not.toHaveBeenCalled();
  });

  test("7 a row-less set pair reports this play only and starts no save", () => {
    const f = fixture(session({ setId: 7 }));
    expect(moveLiveBracket("end", 96, seen, f.io)).toBe(LIVE_COPY.thisPlay);
    expect(f.io.dispatch).toHaveBeenCalledWith(endOverride);
    expect(f.io.save).not.toHaveBeenCalled();
    expect(f.io.emitRow).not.toHaveBeenCalled();
  });
});

function readSaving(): boolean {
  let saving = false;
  function Probe() { saving = useLiveSaving(); return null; }
  renderToString(createElement(Probe));
  return saving;
}

const shorter = { ...planned, bars: 2, outEndS: 68, inEndS: 4, windowAudioS: 4 };
const saved: SetTransition = { ...row, id: 8, persisted: true, bars: 2, out_anchor_s: 92, in_anchor_s: 0 };
// The save waits for its server read: let every pending promise step run.
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe("live saves", () => {
  const points = { volume: { out: [[0, 1], [0.5, 0.4], [1, 0]] } } satisfies SetTransition["curve_points"];
  test.each([
    ["shrinks a 16-beat loop to 8 and keeps curve points", { preset: "custom", loop_beats: 16, curve_points: points },
      { preset: "custom", loop_beats: 8, curve_points: points }],
    // A bracket moves the window and never its length, so fewer bars than the row's are the planner's own choice (as in the editor).
    ["keeps «Αυτόματο» at the length the planner fitted", {}, { preset: "auto", loop_beats: null }],
  ] as const)("%s", async (_label, original, expected) => {
    const f = fixture(session({ setId: 7, transitions: [{ ...row, ...original }] }, shorter));
    try {
      expect(readSaving()).toBe(false);
      expect(moveLiveBracket("end", 96, seen, f.io)).toBeNull();
      expect(readSaving()).toBe(true);
      expect(moveLiveBracket("start", 32, seen, f.io)).toBe(LIVE_COPY.saving);
      await flush();
      expect(f.io.read).toHaveBeenCalledWith(7);
      expect(f.io.save).toHaveBeenCalledTimes(1);
      expect(f.io.save).toHaveBeenCalledWith(7, expect.objectContaining({
        ...expected, from_track_id: 1, to_track_id: 2, bars: 2, out_anchor_s: 92, in_anchor_s: 0,
      }));
    } finally {
      f.saveResult.resolve(saved);
      await f.saveResult.promise;
      await flush();
    }
    expect(readSaving()).toBe(false);
    expect(f.io.dispatch.mock.calls).toEqual([
      [{ ...endOverride, outStartS: 92, bars: 2 }], [{ type: "pairSaved", transition: saved }],
    ]);
    expect(f.io.emitRow.mock.calls).toEqual([[saved]]);
    expect(f.io.toast.success).toHaveBeenCalledWith(MIX_COPY.saved);
    expect(f.io.session().queue[0].transition).toBe(saved);
    expect(f.io.session().override?.outStartS).toBe(92);
  });

  test("a failed save toasts the error, keeps the override and clears the saving flag", async () => {
    const f = fixture(session({ setId: 7, transitions: [row] }, shorter));
    try {
      expect(moveLiveBracket("end", 96, seen, f.io)).toBeNull();
      expect(readSaving()).toBe(true);
    } finally {
      f.saveResult.reject(new Error("offline"));
      await f.saveResult.promise.catch(() => {});
      await flush();
    }
    expect(f.io.toast.error).toHaveBeenCalledWith(LIVE_COPY.saveFailed);
    expect(f.io.toast.success).not.toHaveBeenCalled();
    expect(f.io.emitRow).not.toHaveBeenCalled();
    expect(f.io.dispatch.mock.calls).toEqual([[{ ...endOverride, outStartS: 92, bars: 2 }]]);
    expect(f.io.session().override?.outStartS).toBe(92);
    expect(f.io.session().queue[0].transition).toBe(row);
    expect(readSaving()).toBe(false);
  });

  test("a newer session of the same set receives the saved row without receiving the old override", async () => {
    const f = fixture(session({ setId: 7, transitions: [row] }, shorter));
    try {
      expect(moveLiveBracket("end", 96, seen, f.io)).toBeNull();
      f.setSession({ ...session({ setId: 7, transitions: [row] }), id: 12 });
    } finally {
      f.saveResult.resolve(saved);
      await f.saveResult.promise;
      await flush();
    }
    expect(f.io.session()).toMatchObject({ id: 12, override: null });
    expect(f.io.session().queue[0].transition).toBe(saved);
    expect(f.io.emitRow).toHaveBeenCalledWith(saved);
    expect(readSaving()).toBe(false);
  });

  test("the save starts from the server's row, so a lagging queue copy never undoes an editor save; a failed read falls back", async () => {
    const points = { volume: { out: [[0, 1], [0.5, 0.4], [1, 0]] } } satisfies SetTransition["curve_points"];
    const server: SetTransition = { ...row, id: 9, persisted: true, preset: "custom", curve_points: points };
    const f = fixture(session({ setId: 7, transitions: [row] }, shorter));
    f.io.read.mockResolvedValueOnce([{ ...row, from_track_id: 2, to_track_id: 3 }, server]);
    try {
      expect(moveLiveBracket("end", 96, seen, f.io)).toBeNull();
      await flush();
      expect(f.io.save).toHaveBeenCalledWith(7, expect.objectContaining({
        preset: "custom", curve_points: points, from_track_id: 1, to_track_id: 2, bars: 2, out_anchor_s: 92,
      }));
    } finally {
      f.saveResult.resolve(saved);
      await f.saveResult.promise;
      await flush();
    }
    const g = fixture(session({ setId: 7, transitions: [row] }, shorter));
    g.io.read.mockRejectedValueOnce(new Error("offline"));
    try {
      expect(moveLiveBracket("end", 96, seen, g.io)).toBeNull();
      await flush();
      expect(g.io.save).toHaveBeenCalledWith(7, expect.objectContaining({ preset: "auto", from_track_id: 1, out_anchor_s: 92 }));
    } finally {
      g.saveResult.resolve(saved);
      await g.saveResult.promise;
      await flush();
    }
    expect(readSaving()).toBe(false);
  });
});

describe("live bracket hooks", () => {
  // Mount real effects with a React root that renders no DOM, as in playHistoryBody.test.
  async function withRoot(run: (root: ReturnType<typeof createRoot>, controls: {
    document: EventTarget & { hidden: boolean }; timers: Map<number, () => void>; setInterval: ReturnType<typeof mock>;
  }) => Promise<void>) {
    const document = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null, hidden: false });
    const timers = new Map<number, () => void>();
    let timerId = 0;
    const setInterval = mock((read: () => void, _ms: number) => { timers.set(++timerId, read); return timerId; });
    const window = Object.assign(new EventTarget(), {
      document, HTMLIFrameElement: class {}, setInterval, clearInterval: (id: number) => timers.delete(id),
    });
    const globals = { document, window, IS_REACT_ACT_ENVIRONMENT: true };
    const previous = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    const container = Object.assign(new EventTarget(), {
      nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document,
    });
    const root = createRoot(container as unknown as Element);
    try { await run(root, { document, timers, setInterval }); }
    finally {
      try { await act(async () => root.unmount()); }
      finally {
        for (const [key, descriptor] of previous) {
          if (descriptor) Object.defineProperty(globalThis, key, descriptor);
          else Reflect.deleteProperty(globalThis, key);
        }
      }
    }
  }

  test("samples once for both readers, picks up rate changes, pauses when hidden and returns EMPTY_SAMPLE when inactive", async () => {
    const f = fixture();
    const unregister = registerDeckTransport("A", () => f.out);
    let now = 10;
    const clock = spyOn(mixSession, "mixClock").mockImplementation(() => now);
    try {
      await withRoot(async (root, { document, timers, setInterval }) => {
        const samples: Record<string, ReturnType<typeof useLiveSample>> = {};
        function Probe({ id, active }: { id: string; active: boolean }) { samples[id] = useLiveSample(active); return null; }
        const renderPair = (active: boolean) => root.render(createElement(Fragment, null,
          createElement(Probe, { id: "one", active }), createElement(Probe, { id: "two", active })));
        await act(async () => renderPair(false));
        const empty = samples.one;
        expect(empty).toEqual({ decks: { A: null, B: null }, now: 0, outPlaying: false });
        expect(setInterval).not.toHaveBeenCalled();
        await act(async () => renderPair(true));
        expect(timers.size).toBe(1);
        expect(setInterval).toHaveBeenCalledWith(expect.any(Function), LIVE_READ_MS);
        expect(samples.one).toBe(samples.two);
        expect(samples.one.decks.A?.rate).toBe(1);
        expect(samples.one.now).toBe(10);
        f.out.rate = 1.06;
        const read = [...timers.values()][0];
        await act(async () => read());
        expect(samples.two.decks.A?.rate).toBe(1.06);
        now = 10.25;
        await act(async () => read());
        expect(samples.two.now).toBe(10.25);

        await act(async () => { document.hidden = true; document.dispatchEvent(new Event("visibilitychange")); });
        expect(timers.size).toBe(0);
        await act(async () => renderPair(false));
        expect(samples.one).toBe(empty);
        await act(async () => renderPair(true));
        expect(samples.one).toBe(empty);
        await act(async () => { document.hidden = false; document.dispatchEvent(new Event("visibilitychange")); });
        expect(timers.size).toBe(1);
        expect(samples.one.decks.A?.rate).toBe(1.06);
        await act(async () => renderPair(false));
        expect(timers.size).toBe(0);
      });
    } finally { clock.mockRestore(); unregister(); }
  });

  test("uses the transport read seam and provides undefined bracket props when inactive", () => {
    const f = fixture();
    expect(readLiveDeck("A", f.io.transport)).toEqual(playing);
    expect(readLiveDeck("B", () => null)).toBeNull();
    function Probe() {
      expect(useLiveMark("A", 1, chips)).toEqual({ mark: null, brackets: undefined, onBracket: undefined });
      return null;
    }
    const useSession = spyOn(mixSession, "useMixSession").mockReturnValue({ ...session(), status: "idle" });
    try { renderToString(createElement(Probe)); }
    finally { useSession.mockRestore(); }
  });

  test("useStableBrackets keeps one array for equal values and makes a new one when edges change", async () => {
    await withRoot(async root => {
      let brackets: ReturnType<typeof useStableBrackets>;
      function Probe({ bracket }: { bracket: StripBracket | null }) { brackets = useStableBrackets(bracket); return null; }
      const bracket: StripBracket = { kind: "end", atS: 80, edges: [64, 96], label: PAIR_COPY.outEnd };
      const renderBracket = (value: StripBracket | null) => act(async () => root.render(createElement(Probe, { bracket: value })));
      await renderBracket(bracket);
      const first = brackets!;
      expect(first).toEqual([bracket]);
      await renderBracket({ ...bracket, edges: [64, 96] });
      expect(brackets!).toBe(first);
      await renderBracket({ ...bracket, edges: [64, 128] });
      expect(brackets!).not.toBe(first);
      expect(brackets![0].edges).toEqual([64, 128]);
      // Each part of the key redraws: a moved bracket, then a lock, then another lock.
      let previous = brackets!;
      for (const value of [
        { ...bracket, atS: 96, edges: [64, 128] },
        { kind: "end", atS: 96, label: PAIR_COPY.outEnd, locked: LIVE_COPY.soon },
        { kind: "end", atS: 96, label: PAIR_COPY.outEnd, locked: LIVE_COPY.mixing },
      ] satisfies StripBracket[]) {
        await renderBracket(value);
        expect(brackets!).not.toBe(previous);
        expect(brackets![0]).toEqual(value);
        previous = brackets!;
      }
      await renderBracket(null);
      expect(brackets!).toBeUndefined();
    });
  });

  test("useLiveMark offers onBracket with the bracket, while it is locked too, and toasts what the release returns", async () => {
    if (getMixSession().status !== "idle") { dispatchMix({ type: "stop", reason: "test" }); dispatchMix({ type: "stopped" }); }
    const f = fixture();
    const unregister = [registerDeckTransport("A", () => f.out), registerDeckTransport("B", () => f.inn)];
    let now = 0;
    const clock = spyOn(mixSession, "mixClock").mockImplementation(() => now);
    const useSession = spyOn(mixSession, "useMixSession").mockReturnValue(session());
    const info = spyOn(toast, "info").mockImplementation(() => 1);
    try {
      await withRoot(async (root, { timers }) => {
        let live: ReturnType<typeof useLiveMark> | undefined;
        function Probe() { live = useLiveMark("A", 1, chips); return null; }
        await act(async () => root.render(createElement(Probe)));
        expect(live?.brackets?.[0]).toMatchObject({ kind: "end", atS: 80 });
        expect(live?.brackets?.[0].edges?.length).toBeGreaterThan(1);
        expect(typeof live?.onBracket).toBe("function");
        // The store holds no such session, so the release refuses at its first check and the hook says so.
        live?.onBracket?.("end", 96);
        expect(info.mock.calls).toEqual([[LIVE_COPY.refused]]);
        now = 12;
        await act(async () => [...timers.values()][0]());
        expect(live?.brackets?.[0]).toMatchObject({ kind: "end", locked: LIVE_COPY.soon });
        expect(typeof live?.onBracket).toBe("function");
      });
    } finally {
      info.mockRestore(); useSession.mockRestore(); clock.mockRestore();
      for (const off of unregister) off();
    }
  });
});

test("the sampler keeps its visibility and cleanup pins, and the sole override sender only reads transports", () => {
  const source = readFileSync(new URL("../src/lib/mix/liveBrackets.ts", import.meta.url), "utf8");
  for (const pin of [
    "window.setInterval(read, LIVE_READ_MS)", "if (document.hidden) return;", "window.clearInterval(timer)",
    'document.removeEventListener("visibilitychange", onVisibilityChange)',
    'new CustomEvent("cratemind:set-transition-row", { detail: row })',
  ]) expect(source).toContain(pin);
  // One sender in the whole app, so a view can never dispatch an override from values it rendered with.
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const senders = [...new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: src })].flatMap(file =>
    (readFileSync(`${src}${file}`, "utf8").match(/\{\s*type:\s*"override",/g) ?? []).map(() => file));
  expect(senders).toEqual(["lib/mix/liveBrackets.ts"]);
  expect(source).not.toMatch(/\.(?:seekTo|play|pause|load)\s*\(|\brequestAnimationFrame\s*\(/);
  expect(source).not.toContain('"cratemind:set-transition"');
});
