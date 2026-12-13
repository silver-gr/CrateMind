// «Βοηθός σημείου μίξης»: when to press play on the paused deck so its drop lands on a phrase line of the playing deck.
// The maths on hand-built grids and structures, the countdown words, «Cue για drop», and the facts row with the switch off and on.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { renderToString } from "react-dom/server";
mock.module("../src/lib/audio/peak-limiter.worklet.js?worker&url", () => ({ default: "/test/peak-limiter.worklet.js" }));
mock.module("../src/lib/audio/master-tap.worklet.js?worker&url", () => ({ default: "/test/master-tap.worklet.js" }));
mock.module("../src/lib/audio/masterTap.worker.ts?worker&url", () => ({ default: "/test/masterTap.worker.js" }));
(globalThis as { __MAXIMIZER__?: boolean }).__MAXIMIZER__ = true;
mock.module("virtual:maximizer-engine", () => ({ loadMaximizer: async () => new ArrayBuffer(8), createMaximizer: () => { throw new Error("not stubbed"); } }));
const { DeckFacts } = await import("../src/components/DeckFacts");
const { MixPointView, pressBassReturn, pressCue, pressMixTarget } = await import("../src/components/MixPointChip");
const { MixExitsSetting } = await import("../src/components/MixExitsSetting");
import { api } from "../src/lib/api";
import { buildBeatGrid, beatPosition, type BeatGrid } from "../src/lib/beatGrid";
import { planSync, registerSyncSource } from "../src/lib/deckSync";
import { NEUTRAL_FX } from "../src/lib/mixer";
import { registerDeckTransport, setTransportOwner, type DeckTransport } from "../src/lib/mix/deckTransport";
import { bassReturnCues, countdown, cueForDrop, incomingDrop, mixExitOf, mixPlan, mixPointWhyText, outgoingTargets, planTitle, type MixDeck, type MixPlan } from "../src/lib/mixPoint";
import { DEFAULT_PREFS, setPref } from "../src/lib/prefs";
import { forgetStructures, peekTrackStructure } from "../src/lib/trackStructureStore";
import { getDeckClocks, publishDeckClock } from "../src/lib/deckFacts";
import { readFileSync } from "node:fs";
import type { ReactElement, ReactNode } from "react";
import type { StructureSection, TrackStructure } from "../src/lib/trackStructure";
import type { Track } from "../src/lib/types";

const steady = (bpm: number, anchor = 0): BeatGrid => buildBeatGrid({ bpm, straight: true, anchor_s: anchor, first_downbeat_index: 0, beats: null }, null, null)!;
const section = (bar: number, startBar: number, bars: number, bass: boolean, kind?: string): StructureSection =>
  ({ start_s: startBar * bar, beats: bars * 4, bass, level: bass ? 0.8 : 0.3, ...(kind ? { kind } : {}) });
const phrases = (bar: number, from: number, to: number) => Array.from({ length: Math.floor((to - from) / 8) + 1 }, (_, i) => (from + 8 * i) * bar);

// The playing track: 150 BPM (a bar is 1.6 s). Only a short pause in the bass, so its lone structural exit is the closing part.
const OUT_BAR = 1.6;
const outGrid = steady(150);
const outStructure: TrackStructure = {
  track_id: 1, version: 4, quality: 0.9,
  sections: [section(OUT_BAR, 0, 16, false), section(OUT_BAR, 16, 46, true), section(OUT_BAR, 62, 2, false), section(OUT_BAR, 64, 32, true), section(OUT_BAR, 96, 16, false)],
  anchors: [16 * OUT_BAR, 64 * OUT_BAR], phrases: phrases(OUT_BAR, 0, 104),
};
const out = (bar: number, over: Partial<MixDeck> = {}): MixDeck => ({ grid: outGrid, bpm: 150, position: bar * OUT_BAR, duration: 112 * OUT_BAR, structure: outStructure, ...over });

// The incoming track: 150 BPM with its first beat at 0.5 s. Intro 32 bars, build-up 8, then the drop at bar 40.
const IN_BAR = 1.6, IN_ANCHOR = 0.5;
const inGrid = steady(150, IN_ANCHOR);
const at = (bar: number) => IN_ANCHOR + bar * IN_BAR;
const inStructure: TrackStructure = {
  track_id: 2, version: 4, quality: 0.85,
  sections: [{ ...section(IN_BAR, 0, 32, false), start_s: IN_ANCHOR }, { ...section(IN_BAR, 32, 8, true, "buildup"), start_s: at(32) }, { ...section(IN_BAR, 40, 64, true), start_s: at(40) + 0.012 }, { ...section(IN_BAR, 104, 16, false), start_s: at(104) }],
  anchors: [at(32)], phrases: [at(32), at(40), at(48)],
};
const inc = (position = IN_ANCHOR, over: Partial<MixDeck> = {}): MixDeck => ({ grid: inGrid, bpm: 150, position, duration: at(120), structure: inStructure, ...over });

// The same playing track with no closing part: its last main section runs to the end.
const noOutro: TrackStructure = { ...outStructure, sections: [...outStructure.sections.slice(0, 3), section(OUT_BAR, 64, 48, true)] };

const midStructure: TrackStructure = {
  ...outStructure,
  sections: [
    section(OUT_BAR, 0, 16, false), section(OUT_BAR, 16, 24, true), section(OUT_BAR, 40, 8, false),
    section(OUT_BAR, 48, 40, true), section(OUT_BAR, 88, 2, false), section(OUT_BAR, 90, 14, true),
    section(OUT_BAR, 104, 8, false), section(OUT_BAR, 112, 32, true), section(OUT_BAR, 144, 16, false),
  ],
  anchors: [16, 48, 90, 112].map(bar => bar * OUT_BAR),
  phrases: [48, 72, 96, 120, 136, 152].map(bar => bar * OUT_BAR),
};
const midOut = (bar: number) => out(bar, { structure: midStructure, duration: 160 * OUT_BAR });
const closeEntries = {
  ...inStructure,
  sections: [
    { ...section(IN_BAR, 0, 8, false), start_s: at(0) },
    { ...section(IN_BAR, 8, 4, true), start_s: at(8) },
    { ...section(IN_BAR, 12, 4, true, "buildup"), start_s: at(12) },
    { ...section(IN_BAR, 16, 64, true), start_s: at(16) },
  ],
  anchors: [at(8), at(16)], phrases: [],
};

const plan = (p: ReturnType<typeof mixPlan>): MixPlan => { if (typeof p === "string") throw new Error(`no plan: ${p}`); return p; };

describe("the incoming deck's drop and the playing deck's lines", () => {
  test("the first main section after a build-up is the «Drop», on the nearest bar line", () => {
    expect(incomingDrop(inStructure, inGrid)).toEqual({ time: at(40), kind: "drop" });
  });
  test("without a build-up it is the first bass; with no bass section, the first anchor; else the first phrase line", () => {
    const plain = { ...inStructure, sections: [{ ...section(IN_BAR, 0, 16, false), start_s: IN_ANCHOR }, { ...section(IN_BAR, 16, 64, true), start_s: at(16) }] };
    expect(incomingDrop(plain, inGrid)).toEqual({ time: at(16), kind: "bass" });
    const bassless = { ...inStructure, sections: [{ ...section(IN_BAR, 0, 64, false), start_s: IN_ANCHOR }] };
    expect(incomingDrop(bassless, inGrid)).toEqual({ time: at(32), kind: "bass" });
    expect(incomingDrop({ ...bassless, anchors: [] }, inGrid)).toEqual({ time: at(32), kind: "phrase" });
    expect(incomingDrop({ ...bassless, anchors: [], phrases: [] }, inGrid)).toBeNull();
  });
  test("the closing part comes first, then the phrase lines from a beat behind the playhead, all before the end", () => {
    const targets = outgoingTargets(outStructure, outGrid, 50 * OUT_BAR, 112 * OUT_BAR);
    expect(targets).toEqual(outgoingTargets(outStructure, outGrid, 50 * OUT_BAR, 112 * OUT_BAR, "outro"));
    expect(targets[0]).toEqual({ time: 96 * OUT_BAR, kind: "outro" });
    expect(targets.slice(1).map(t => Math.round(t.time / OUT_BAR))).toEqual([56, 64, 72, 80, 88, 96, 104]);
    // A line a quarter bar behind is kept (its «τώρα» beat), one a bar and a half behind is not.
    expect(outgoingTargets(outStructure, outGrid, 56.25 * OUT_BAR, 112 * OUT_BAR).map(t => Math.round(t.time / OUT_BAR))).toContain(56);
    expect(outgoingTargets(outStructure, outGrid, 57.5 * OUT_BAR, 112 * OUT_BAR).map(t => Math.round(t.time / OUT_BAR))).not.toContain(56);
  });
  test("the first bass and real drops are entries from the current position, including inside the lead-in", () => {
    const entry = (bar: number) => incomingDrop(midStructure, outGrid, bar * OUT_BAR);
    expect(entry(0)).toEqual({ time: 16 * OUT_BAR, kind: "bass" });
    expect(entry(25)).toEqual({ time: 48 * OUT_BAR, kind: "drop" });
    expect(entry(44)).toEqual({ time: 48 * OUT_BAR, kind: "drop" });
    expect(entry(48.25)).toEqual({ time: 48 * OUT_BAR, kind: "drop" });
    expect(entry(48.5)).toEqual({ time: 112 * OUT_BAR, kind: "drop" });
    // The short-stop return at bar 90 is passed over even though it has an anchor.
    expect(entry(89)).toEqual({ time: 112 * OUT_BAR, kind: "drop" });
    expect(entry(113)).toEqual({ time: 120 * OUT_BAR, kind: "phrase" });
    expect(entry(153)).toBeNull();
  });
  test("falling back takes the first anchor ahead before looking at phrase lines", () => {
    const fallbacks = { ...midStructure, anchors: [...midStructure.anchors, 136 * OUT_BAR] };
    expect(incomingDrop(fallbacks, outGrid, 113 * OUT_BAR)).toEqual({ time: 136 * OUT_BAR, kind: "bass" });
    expect(incomingDrop(fallbacks, outGrid, 137 * OUT_BAR)).toEqual({ time: 152 * OUT_BAR, kind: "phrase" });
    const empty = { ...inStructure, sections: [], anchors: [], phrases: [] };
    expect(mixPlan(out(50), inc(at(3), { structure: empty }), 1)).toBe("no-drop");
  });
  test("each preferred exit comes first, then other exits in order and the phrase fallback", () => {
    const exits = [[40, "break"], [64, "drop16"], [80, "drop32"], [104, "break"], [128, "drop16"], [144, "outro"]] as const;
    for (const first of ["break", "drop16", "drop32", "outro"] as const) {
      const { position, duration } = midOut(36);
      const targets = outgoingTargets(midStructure, outGrid, position, duration, first);
      expect(targets.map(t => [Math.round(t.time / OUT_BAR), t.kind])).toEqual([
        ...exits.filter(([, kind]) => kind === first), ...exits.filter(([, kind]) => kind !== first),
        ...[48, 72, 96, 120, 136, 152].map(bar => [bar, "phrase"]),
      ]);
      expect(plan(mixPlan(midOut(36), inc(at(40)), 1, null, first)).target.kind).toBe(first);
    }
    expect(plan(mixPlan(midOut(81), inc(at(40)), 1, null, "drop32")).target).toEqual({ time: 104 * OUT_BAR, kind: "break" });
    expect(plan(mixPlan(midOut(146), inc(at(40)), 1, null, "drop32")).target).toEqual({ time: 152 * OUT_BAR, kind: "phrase" });
    expect(outgoingTargets(midStructure, outGrid, 40.25 * OUT_BAR, 64 * OUT_BAR, "drop16")
      .map(t => t.kind)).toEqual(["break", "phrase"]);
  });
  test("a drop with a pickup before bar 1 keeps its own beat, and never snaps before 0:00", () => {
    const pickup = steady(150, 1.4);   // a beat is 0.4 s, bar 1 at 1.4 s; the bass comes in at 0.2 s, three beats before it
    const early = { ...inStructure, sections: [{ start_s: 0.2, beats: 256, bass: true, level: 0.8 }], anchors: [0.2], phrases: [] };
    expect(incomingDrop(early, pickup)).toMatchObject({ kind: "bass" });
    expect(incomingDrop(early, pickup)!.time).toBeCloseTo(0.2);
    const cue = cueForDrop(out(90), inc(0, { grid: pickup, structure: early }), 1);
    expect(cue).toMatchObject({ leadBars: 0 });
    if (typeof cue !== "string") expect(cue.cue).toBeCloseTo(0.2);
    // Within half a beat of a bar line before 0:00 (bar 1 at -0.1 s), it takes the beat at or after it.
    const before = steady(150, -0.1);
    expect(incomingDrop({ ...early, sections: [{ start_s: 0.05, beats: 256, bass: true, level: 0.8 }] }, before).time).toBeCloseTo(0.3);
  });
  test("a bar line that is a guess moves nothing: a point off the bar lines keeps its measured beat", () => {
    // The same beats with the bar line 1, 2 or 3 beats off (Sync trusts the beats, not which one is the 1).
    const base = plan(mixPlan(out(50), inc(), 1));
    for (const k of [1, 2, 3]) {
      const offIn = steady(150, IN_ANCHOR + k * 0.4);
      expect(incomingDrop(inStructure, offIn)!.time).toBeCloseTo(at(40));
      const p = plan(mixPlan(out(50), inc(IN_ANCHOR, { grid: offIn }), 1));
      expect(p.pressAt).toBeCloseTo(base.pressAt);
      expect(p.target.time).toBeCloseTo(base.target.time);
      const offOut = steady(150, k * 0.4);
      const targets = outgoingTargets(outStructure, offOut, 50 * OUT_BAR, 112 * OUT_BAR);
      // The closing part and every phrase line ahead stay where they were measured; none is dropped.
      expect(targets.map(t => Math.round(t.time / OUT_BAR * 100) / 100)).toEqual([96, 56, 64, 72, 80, 88, 96, 104]);
      const q = plan(mixPlan(out(50, { grid: offOut }), inc(), 1));
      expect(q.target).toMatchObject({ kind: "outro" });
      expect(q.target.time).toBeCloseTo(96 * OUT_BAR);
      expect(q.pressAt).toBeCloseTo(base.pressAt);
    }
  });
});

describe("when to press play", () => {
  test("steady grids: the drop 40 bars after the cue lands on the closing part, so play goes 40 bars before it", () => {
    const p = plan(mixPlan(out(50), inc(), 1));
    expect(p.target.kind).toBe("outro");
    expect(p.leadBeats).toBeCloseTo(160);
    expect(p.pressAt).toBeCloseTo(56 * OUT_BAR);
    expect(p.beatsToPress).toBeCloseTo(24);
    expect(countdown(p.beatsToPress)).toEqual({ lead: "Ξεκίνα σε", count: "6", unit: "bars", tone: "plain" });
    expect(planTitle(p, "A", "B")).toContain("το Drop του πέφτει στο Κλείσιμο του Deck A");
  });
  test("too late for the closing part: the first phrase line whose press is still ahead", () => {
    const p = plan(mixPlan(out(60), inc(), 1));
    expect(p.target).toEqual({ time: 104 * OUT_BAR, kind: "phrase" });
    expect(p.beatsToPress).toBeCloseTo(16);
    expect(countdown(p.beatsToPress).tone).toBe("soon");
  });
  test("up to a beat after the press moment it still says «τώρα»; later it moves on", () => {
    expect(plan(mixPlan(out(56.2), inc(), 1)).target.kind).toBe("outro");
    expect(countdown(plan(mixPlan(out(56.2), inc(), 1)).beatsToPress)).toMatchObject({ count: "τώρα", tone: "now" });
    expect(plan(mixPlan(out(56.5), inc(), 1)).target.kind).toBe("phrase");
  });
  test("a short lead-in (8 bars, from «Cue για drop») counts all the way down to «τώρα» on a phrase line", () => {
    // Cued 8 bars before the drop; past the closing part's press (bar 88), so the target is the phrase line at 104, press at 96.
    const cued = inc(at(32));
    let seen = false;
    for (let bar = 89; bar <= 96.2 + 1e-9; bar += 0.05) {
      const p = plan(mixPlan(out(bar), cued, 1));
      expect(p.target).toEqual({ time: 104 * OUT_BAR, kind: "phrase" });
      expect(p.beatsToPress).toBeCloseTo((96 - bar) * 4);
      if (countdown(p.beatsToPress).count === "τώρα") seen = true;
    }
    expect(seen).toBe(true);
    expect(countdown(plan(mixPlan(out(95.7), cued, 1)).beatsToPress)).toMatchObject({ count: "2", unit: "beats", tone: "now" });
    expect(countdown(plan(mixPlan(out(95.8), cued, 1)).beatsToPress)).toMatchObject({ count: "τώρα", tone: "now" });
    // More than a beat late: no line left before the end.
    expect(mixPlan(out(96.3), cued, 1)).toBe("no-target");
  });
  test("a deck cued on its drop (no lead-in) reads «τώρα» on the line itself, for the beat after it", () => {
    const onDrop = inc(at(40));
    expect(plan(mixPlan(out(95.95), onDrop, 1))).toMatchObject({ target: { kind: "outro" }, leadBeats: 0 });
    for (const bar of [96, 96.1, 96.2]) {
      const p = plan(mixPlan(out(bar), onDrop, 1));
      expect(p.target.kind).toBe("outro");
      expect(countdown(p.beatsToPress)).toMatchObject({ count: "τώρα", tone: "now" });
    }
    expect(plan(mixPlan(out(96.3), onDrop, 1)).target).toEqual({ time: 104 * OUT_BAR, kind: "phrase" });
  });
  test("a drop that would land past the playing track's end gives no plan", () => {
    expect(mixPlan(out(70), inc(), 1)).toBe("no-target");
  });
  test("an octave fold: an incoming grid counted at half tempo is counted in the playing deck's beats", () => {
    const half = steady(75, IN_ANCHOR);   // a bar is 3.2 s
    const halfStructure = { ...inStructure, sections: [{ ...section(3.2, 0, 16, false), start_s: IN_ANCHOR }, { ...section(3.2, 16, 64, true), start_s: IN_ANCHOR + 16 * 3.2 }], anchors: [IN_ANCHOR + 16 * 3.2], phrases: [] };
    const sync = planSync({ bpm: 75, engine: true, fx: NEUTRAL_FX }, { bpm: 150, engine: true, fx: NEUTRAL_FX });
    expect(sync).toMatchObject({ ok: true, fold: 2 });
    const fold = sync.ok ? sync.fold : 1;
    // 16 of its bars before the drop are 32 bars of the playing deck.
    const p = plan(mixPlan(out(50), inc(IN_ANCHOR, { grid: half, bpm: 75, structure: halfStructure }), fold));
    expect(p.leadBeats).toBeCloseTo(128);
    expect(p.pressAt).toBeCloseTo(64 * OUT_BAR);
    const cue = cueForDrop(out(50), inc(IN_ANCHOR, { grid: half, bpm: 75, structure: halfStructure }), fold);
    // 32 bars of lead-in are 16 of its own bars: the cue sits at its bar 0, its first beat.
    expect(cue).toMatchObject({ leadBars: 32, target: { kind: "outro" } });
    if (typeof cue !== "string") expect(cue.cue).toBeCloseTo(IN_ANCHOR);
  });
  test("a beat list with a tempo change: bars are counted on the list's own beats", () => {
    // 0.4 s beats (150 BPM) for 256 beats, then 0.375 s (160 BPM): bar 64 onwards is shorter.
    const times = Array.from({ length: 449 }, (_, i) => (i <= 256 ? i * 0.4 : 256 * 0.4 + (i - 256) * 0.375));
    const list: BeatGrid = { kind: "list", times, downIndex: 0, estimated: false, overridden: false, source: "cratemind" };
    const barAt = (b: number) => (b <= 64 ? b * 1.6 : 64 * 1.6 + (b - 64) * 1.5);
    const listStructure = { ...outStructure, sections: outStructure.sections.map(s => ({ ...s, start_s: barAt(s.start_s / OUT_BAR) })), phrases: outStructure.phrases.map(p => barAt(p / OUT_BAR)) };
    const p = plan(mixPlan(out(0, { grid: list, bpm: null, position: barAt(50), duration: barAt(112), structure: listStructure }), inc(), 1));
    expect(p.target).toEqual({ time: barAt(96), kind: "outro" });
    expect(p.pressAt).toBeCloseTo(barAt(56));
    expect(p.beatsToPress).toBeCloseTo(24);
    expect(beatPosition(list, p.pressAt)).toBeCloseTo(224);
  });
});

describe("nothing to count, and why", () => {
  test("grids Sync does not trust", () => {
    expect(mixPlan(out(50, { grid: { ...outGrid, estimated: true } }), inc(), 1)).toBe("grid-out");
    expect(mixPlan(out(50), inc(IN_ANCHOR, { grid: null }), 1)).toBe("grid-in");
    // A steady grid the deck's tempo contradicts (a hand BPM won) is not trusted either.
    expect(mixPlan(out(50, { bpm: 140 }), inc(), 1)).toBe("grid-out");
  });
  test("a track without a structure, or with one that is not sure; loading says nothing", () => {
    expect(mixPlan(out(50, { structure: null }), inc(), 1)).toBe("structure-out");
    expect(mixPlan(out(50), inc(IN_ANCHOR, { structure: null }), 1)).toBe("structure-in");
    expect(mixPlan(out(50), inc(IN_ANCHOR, { structure: { ...inStructure, quality: 0.5 } }), 1)).toBe("structure-in");
    expect(mixPlan(out(50, { structure: undefined }), inc(), 1)).toBe("loading");
  });
  test("a paused deck already past its drop", () => {
    expect(plan(mixPlan(out(50), inc(at(44)), 1)).drop).toEqual({ time: at(48), kind: "phrase" });
    expect(mixPlan(out(50), inc(at(49)), 1)).toBe("past-drop");
    expect(mixPointWhyText("past-drop", "A", "B")).toContain("Δεν υπάρχει επόμενο σημείο εισόδου");
  });
  test("every reason has Greek words naming the decks", () => {
    for (const why of ["grid-out", "grid-in", "structure-out", "structure-in", "loading", "sync", "out-fallback", "loop", "transition", "no-drop", "past-drop", "no-target"] as const) {
      const text = mixPointWhyText(why, "A", "B");
      expect(text).toMatch(/[α-ωά-ώ]/);
      expect(text).not.toMatch(/grid-|structure-|no-|past-/);
    }
  });
});

describe("«Cue για drop»", () => {
  test("the longest whole-phrase lead-in that fits: 32 bars before the drop, play 32 bars before the closing part", () => {
    const cue = cueForDrop(out(50), inc(), 1);
    expect(cue).toMatchObject({ leadBars: 32, target: { kind: "outro" } });
    if (typeof cue === "string") throw new Error(cue);
    expect(cue.cue).toBeCloseTo(at(8));
    expect(cue.pressAt).toBeCloseTo(64 * OUT_BAR);
    // From that cue, play on the phrase line at bar 64 lands the drop on the closing part.
    const p = plan(mixPlan(out(50), inc(cue.cue), 1));
    expect(p.target.kind).toBe("outro");
    expect(p.pressAt).toBeCloseTo(64 * OUT_BAR);
    expect(outStructure.phrases.some(line => Math.abs(line - p.pressAt) < 1e-6)).toBe(true);
  });
  test("a short intro takes a shorter lead-in, and a deck after its last point has no placement", () => {
    const short = { ...inStructure, sections: [{ ...section(IN_BAR, 0, 20, false), start_s: IN_ANCHOR }, { ...section(IN_BAR, 20, 64, true), start_s: at(20) }] };
    expect(cueForDrop(out(50), inc(IN_ANCHOR, { structure: short }), 1)).toMatchObject({ leadBars: 16 });
    expect(cueForDrop(out(50), inc(at(49)), 1)).toBe("past-drop");
  });
  test("near the closing part it leaves at least a bar before the press, then shortens the lead-in", () => {
    // At bar 63 the press for 32 bars (bar 64) is a bar away: kept. At bar 63.5 it is not; 16 bars (press at 80) is.
    expect(cueForDrop(out(63), inc(), 1)).toMatchObject({ leadBars: 32 });
    expect(cueForDrop(out(63.5), inc(), 1)).toMatchObject({ leadBars: 16, target: { kind: "outro" } });
    // At bar 90 only the drop itself, pressed on the closing part's line, still reaches it; at 95.5 nothing does.
    expect(cueForDrop(out(90), inc(), 1)).toMatchObject({ leadBars: 0, target: { kind: "outro" } });
    if (typeof cueForDrop(out(90), inc(), 1) !== "string") expect((cueForDrop(out(90), inc(), 1) as { cue: number }).cue).toBeCloseTo(at(40));
    expect(cueForDrop(out(95.5), inc(), 1)).toBe("no-target");
  });
  test("the countdown keeps to the line the cue was placed for, while the deck stands on that cue", () => {
    // On a phrase line with no closing part ahead: the cue skips the lines under 16 bars ahead and places 8 bars before the
    // drop for the line at 88 (press on the line at 80). Without the aim the countdown would take the line at 80 (press now).
    const cue = cueForDrop(out(72, { structure: noOutro }), inc(), 1);
    expect(cue).toMatchObject({ leadBars: 8, target: { time: 88 * OUT_BAR, kind: "phrase" } });
    if (typeof cue === "string") throw new Error(cue);
    const free = plan(mixPlan(out(72, { structure: noOutro }), inc(cue.cue), 1));
    expect(countdown(free.beatsToPress).count).toBe("τώρα");
    const aim = cue;
    const kept = plan(mixPlan(out(72, { structure: noOutro }), inc(cue.cue), 1, aim));
    expect(kept.target.time).toBeCloseTo(88 * OUT_BAR);
    expect(kept.pressAt).toBeCloseTo(cue.pressAt);
    expect(countdown(kept.beatsToPress)).toMatchObject({ count: "8", unit: "bars" });
    // Moved off the cue, the aim no longer holds.
    expect(plan(mixPlan(out(72, { structure: noOutro }), inc(cue.cue + 0.4), 1, aim)).target.time).toBeCloseTo(80 * OUT_BAR);
    // Once its press has passed, the aimed line gives way to the next one that can still be reached, as before an aim.
    expect(plan(mixPlan(out(81, { structure: noOutro }), inc(cue.cue), 1, aim)).target.time).toBeCloseTo(96 * OUT_BAR);
  });
  test("the aim keeps the chosen drop even if an earlier bass entry lies between the cue and that drop", () => {
    const incoming = inc(IN_ANCHOR, { structure: closeEntries });
    const first = cueForDrop(out(50), incoming, 1);
    if (typeof first === "string") throw new Error(first);
    expect(first.drop).toEqual({ time: at(8), kind: "bass" });
    const second = cueForDrop(out(50), { ...incoming, position: first.cue }, 1, first, "outro", 16);
    if (typeof second === "string") throw new Error(second);
    expect(second.drop).toEqual({ time: at(16), kind: "drop" });
    expect(second.cue).toBeCloseTo(IN_ANCHOR);
    expect(second.pressAt).toBeCloseTo(80 * OUT_BAR);
    expect(plan(mixPlan(out(50), incoming, 1, second)).drop).toEqual(second.drop);
    expect(plan(mixPlan(out(50), incoming, 1)).drop).toEqual(first.drop);
    expect(cueForDrop(out(50), incoming, 1, second)).toBe("past-drop");
  });
  test("a later drop uses the selected number of bars on its own grid across a Sync fold", () => {
    const incoming = inc(at(12), { structure: closeEntries });
    const cue = cueForDrop(out(50), incoming, 2);
    if (typeof cue === "string") throw new Error(cue);
    expect(cue.drop.time).toBeCloseTo(at(16));
    expect(cue.cue).toBeCloseTo(at(8));
    expect(cue.pressAt).toBeCloseTo(80 * OUT_BAR);
    const shorter = cueForDrop(out(50), incoming, 2, null, "outro", 4);
    if (typeof shorter === "string") throw new Error(shorter);
    expect(shorter.cue).toBeCloseTo(at(12));
    expect(shorter.pressAt).toBeCloseTo(88 * OUT_BAR);
  });
  test("placing the cue after a target step keeps the selected exit when the press still fits", () => {
    const paused = inc(at(40));
    const playing = midOut(36);
    const original = plan(mixPlan(playing, paused, 1, null, "break"));
    const stepped = plan(mixPlan(playing, paused, 1, null, "break", original.target));
    const aim = { cue: paused.position, drop: stepped.drop, target: stepped.target };
    expect(stepped.target.kind).toBe("drop16");
    expect(cueForDrop(playing, paused, 1, aim, "break")).toMatchObject({ drop: stepped.drop, target: stepped.target });
  });
});

describe("the countdown's words", () => {
  test("bars, amber from 4 bars, then beats and «τώρα» in cyan", () => {
    expect(countdown(64)).toEqual({ lead: "Ξεκίνα σε", count: "16", unit: "bars", tone: "plain" });
    expect(countdown(17)).toMatchObject({ count: "5", tone: "plain" });
    expect(countdown(16)).toMatchObject({ count: "4", unit: "bars", tone: "soon" });
    expect(countdown(5)).toMatchObject({ count: "2", unit: "bars", tone: "soon" });
    expect(countdown(4)).toEqual({ lead: "Ξεκίνα σε", count: "4", unit: "beats", tone: "now" });
    expect(countdown(1.2)).toEqual({ lead: "Ξεκίνα σε", count: "2", unit: "beats", tone: "now" });
    // «τώρα» a beat early: it reaches the screen late and a press takes a reaction, and Sync snaps the start to the beat.
    expect(countdown(1)).toEqual({ lead: "Ξεκίνα", count: "τώρα", unit: "", tone: "now" });
    expect(countdown(0.3)).toMatchObject({ count: "τώρα" });
    expect(countdown(0)).toEqual({ lead: "Ξεκίνα", count: "τώρα", unit: "", tone: "now" });
    expect(countdown(-0.9)).toMatchObject({ count: "τώρα" });
    // Just over 4 beats is 2 bars, never «1 bars».
    expect(countdown(4.000002)).toMatchObject({ count: "2", unit: "bars" });
  });
  test("the tooltip gives each point its article", () => {
    const base = plan(mixPlan(out(50), inc(), 1));
    expect(planTitle({ ...base, drop: { ...base.drop, kind: "phrase" } }, "A", "B")).toContain("η Πρώτη φράση του πέφτει");
    expect(planTitle({ ...base, drop: { ...base.drop, kind: "bass" } }, "A", "B")).toContain("το Πρώτο μπάσο του πέφτει");
    for (const [kind, where] of [["break", "στην αρχή του Break"], ["drop16", "16 bars μέσα στο Drop"], ["drop32", "32 bars μέσα στο Drop"], ["phrase", "σε γραμμή φράσης"]] as const) {
      expect(planTitle({ ...base, target: { ...base.target, kind } }, "A", "B")).toContain(`πέφτει ${where} του Deck A`);
    }
  });
  test("a Control-click on «Cue για drop» never seeks (it is the deck menu's)", () => {
    let pressed = 0;
    const view = MixPointView({ deck: "B", state: { count: countdown(14), title: "x" }, cue: { title: "Cue για drop", onCue: () => { pressed++; } } });
    const find = (node: ReactNode): ReactElement<{ onClick?: (e: { ctrlKey: boolean }) => void }> | null => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) { for (const n of node) { const f = find(n); if (f) return f; } return null; }
      const el = node as ReactElement<{ children?: ReactNode; onClick?: (e: { ctrlKey: boolean }) => void; "data-mix-point-cue"?: boolean }>;
      if (el.props?.["data-mix-point-cue"] !== undefined) return el;
      return find(el.props?.children);
    };
    const button = find(view);
    button?.props.onClick?.({ ctrlKey: true });
    expect(pressed).toBe(0);
    button?.props.onClick?.({ ctrlKey: false });
    expect(pressed).toBe(1);
  });
  test("the chip draws the tone, and a dash with its reason", () => {
    const counting = renderToString(<MixPointView deck="B" state={{ count: countdown(14), title: "x" }} cue={{ title: "Cue για drop", onCue: () => {} }} />);
    expect(counting).toContain('data-mix-point-count="soon"');
    expect(counting).toContain("text-cm-amber");
    expect(counting).toContain("Ξεκίνα σε");
    expect(counting).not.toContain("disabled");
    const none = renderToString(<MixPointView deck="B" state={{ why: "λόγος" }} cue={{ title: "λόγος", onCue: null }} />);
    expect(none).toContain("data-mix-point-why");
    expect(none).toContain("disabled");
    expect(none).toContain('title="λόγος"');
  });
});

// The facts row with live decks: B is paused at its first beat, A plays at bar 50.
const track = (id: number) => ({ id, title: "T", artist: "", file_name: "t.mp3", bpm: 150 }) as unknown as Track;
const transport = (id: number, grid: BeatGrid, position: number, playing: boolean, duration: number, over: Partial<DeckTransport> = {}): DeckTransport => ({
  trackId: id, engine: null, media: null, onEngine: true, ready: true, playing, rate: 1, position: () => position, duration, grid, cues: [], bpm: 150, trackBpm: 150,
  play: () => {}, pause: () => {}, seekTo: () => {}, ...over,
});
const undo: (() => void)[] = [];
afterEach(() => {
  undo.splice(0).forEach(fn => fn());
  forgetStructures([901, 902, 903, 904, 905, 906, 907, 908, 909, 910]);
  publishDeckClock("A", null); publishDeckClock("B", null);
  setPref("mixPointHelper", DEFAULT_PREFS.mixPointHelper);
  setPref("mixExits", DEFAULT_PREFS.mixExits);
  setPref("cuePreDrop", DEFAULT_PREFS.cuePreDrop);
  setTransportOwner("A", null); setTransportOwner("B", null);
});
const facts = (deck: "A" | "B", t: Track, time: number, grid: BeatGrid, duration: number) => renderToString(
  <DeckFacts deck={deck} track={t} time={time} duration={duration} tempo={150} pitch="0.0%" grid={grid} loop={{ beats: 4, on: false }} keyFormat="camelot" />,
);

async function liveDecks(a: Partial<DeckTransport> = {}, b: Partial<DeckTransport> = {}, playingStructure: TrackStructure = outStructure, pausedStructure: TrackStructure = inStructure) {
  undo.push(registerDeckTransport("A", () => transport(901, outGrid, 50 * OUT_BAR, true, 112 * OUT_BAR, a)));
  undo.push(registerDeckTransport("B", () => transport(902, inGrid, IN_ANCHOR, false, at(120), b)));
  undo.push(registerSyncSource("A", () => ({ bpm: 150, engine: true, fx: NEUTRAL_FX })));
  undo.push(registerSyncSource("B", () => ({ bpm: 150, engine: true, fx: NEUTRAL_FX })));
  const original = api.getTrackStructure;
  const outId = a.trackId ?? 901;
  (api as { getTrackStructure: typeof api.getTrackStructure }).getTrackStructure = async (id: number) => ({ ...(id === outId ? playingStructure : pausedStructure), track_id: id });
  undo.push(() => { (api as { getTrackStructure: typeof api.getTrackStructure }).getTrackStructure = original; });
  peekTrackStructure(outId); peekTrackStructure(b.trackId ?? 902);
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe("the facts row", () => {
  test("the switch is off by default, and off the row has no trace of the helper even with live decks", async () => {
    expect(DEFAULT_PREFS.mixPointHelper).toBe(false);
    await liveDecks();
    expect(facts("B", track(902), IN_ANCHOR, inGrid, at(120))).not.toContain("data-mix-point");
  });
  test("on: the paused deck counts down, the playing deck shows nothing", async () => {
    await liveDecks();
    setPref("mixPointHelper", true);
    const paused = facts("B", track(902), IN_ANCHOR, inGrid, at(120));
    expect(paused).toContain('data-mix-point-count="plain"');
    expect(paused).toMatch(/>6<\/span>/);
    expect(paused).toContain("data-mix-point-cue");
    expect(facts("A", track(901), 50 * OUT_BAR, outGrid, 112 * OUT_BAR)).not.toContain('data-mix-point="');
  });
  test("on, while a transition owns a deck: a dash that says why", async () => {
    await liveDecks();
    setPref("mixPointHelper", true);
    setTransportOwner("A", "test");
    const paused = facts("B", track(902), IN_ANCHOR, inGrid, at(120));
    expect(paused).toContain("data-mix-point-why");
    expect(paused).not.toContain('data-mix-point-count="');
  });
  test("on, with the playing deck not ready (a track switch, a decode): nothing", async () => {
    await liveDecks({ ready: false, duration: 0 });
    setPref("mixPointHelper", true);
    expect(facts("B", track(902), IN_ANCHOR, inGrid, at(120))).not.toContain('data-mix-point="');
  });
  test("on, with the paused deck on the <audio> fallback: it cannot Sync, so a dash with the Sync reason", async () => {
    await liveDecks({}, { onEngine: false });
    setPref("mixPointHelper", true);
    const paused = facts("B", track(902), IN_ANCHOR, inGrid, at(120));
    expect(paused).toContain("data-mix-point-why");
    expect(paused).not.toContain('data-mix-point-count="');
  });
  test("«Cue για drop» at the click reads both decks again and seeks only while nothing changed", async () => {
    const seeks: number[] = [];
    await liveDecks({}, { seekTo: (t: number) => { seeks.push(t); } });
    const structures = [inStructure, outStructure] as const;
    expect(pressCue("B", 902, 901, inGrid, at(120), ...structures)).toBe(true);
    expect(seeks).toHaveLength(1);
    expect(seeks[0]).toBeCloseTo(at(8));
    // Another track on the playing deck, a wrong paused track, a transition: nothing moves.
    expect(pressCue("B", 902, 903, inGrid, at(120), ...structures)).toBe(false);
    expect(pressCue("B", 904, 901, inGrid, at(120), ...structures)).toBe(false);
    setTransportOwner("A", "test");
    expect(pressCue("B", 902, 901, inGrid, at(120), ...structures)).toBe(false);
    setTransportOwner("A", null);
    expect(seeks).toHaveLength(1);
  });
  test("«Cue για drop» does nothing once the other deck has stopped or is not ready", async () => {
    const seeks: number[] = [];
    await liveDecks({ playing: false }, { seekTo: (t: number) => { seeks.push(t); } });
    expect(pressCue("B", 902, 901, inGrid, at(120), inStructure, outStructure)).toBe(false);
    undo.splice(0).forEach(fn => fn());
    await liveDecks({ ready: false }, { seekTo: (t: number) => { seeks.push(t); } });
    expect(pressCue("B", 902, 901, inGrid, at(120), inStructure, outStructure)).toBe(false);
    expect(seeks).toHaveLength(0);
  });
  test("on, with the playing deck on the <audio> fallback or looping: a dash that says why, and no cue", async () => {
    setPref("mixPointHelper", true);
    const seeks: number[] = [];
    await liveDecks({ onEngine: false }, { seekTo: (t: number) => { seeks.push(t); } });
    let paused = facts("B", track(902), IN_ANCHOR, inGrid, at(120));
    expect(paused).toContain("data-mix-point-why");
    expect(paused).toContain("χωρίς τη μηχανή tempo");
    expect(pressCue("B", 902, 901, inGrid, at(120), inStructure, outStructure)).toBe(false);
    undo.splice(0).forEach(fn => fn());
    setPref("mixPointHelper", true);
    await liveDecks({ engine: { loop: { start: 0, end: 1 } } as unknown as DeckTransport["engine"] }, { seekTo: (t: number) => { seeks.push(t); } });
    paused = facts("B", track(902), IN_ANCHOR, inGrid, at(120));
    expect(paused).toContain("παίζει loop");
    expect(pressCue("B", 902, 901, inGrid, at(120), inStructure, outStructure)).toBe(false);
    expect(seeks).toHaveLength(0);
  });
  test("after «Cue για drop» the chip counts to the line the cue was placed for", async () => {
    const seeks: number[] = [];
    await liveDecks({ position: () => 72 * OUT_BAR }, { seekTo: (t: number) => { seeks.push(t); } }, noOutro);
    setPref("mixPointHelper", true);
    expect(facts("B", track(902), at(32), inGrid, at(120))).toMatch(/>τώρα<\/span>/);   // no aim yet: the line at 80
    expect(pressCue("B", 902, 901, inGrid, at(120), inStructure, noOutro)).toBe(true);
    expect(seeks[0]).toBeCloseTo(at(32));
    const after = facts("B", track(902), at(32), inGrid, at(120));
    expect(after).toMatch(/>8<\/span>/);
    expect(after).not.toMatch(/>τώρα<\/span>/);
  });
  test("a second «Cue για drop» advances the entry and the chip explains when no further entry exists", async () => {
    let position = IN_ANCHOR;
    const seeks: number[] = [];
    await liveDecks({ trackId: 903 }, {
      trackId: 904, position: () => position, seekTo: time => { position = time; seeks.push(time); },
    }, outStructure, closeEntries);
    setPref("mixPointHelper", true);
    setPref("cuePreDrop", "16");
    const press = () => pressCue("B", 904, 903, inGrid, at(120), closeEntries, outStructure);
    expect(press()).toBe(true);
    expect(facts("B", track(904), position, inGrid, at(120))).toMatch(/>38<\/span>/);
    expect(press()).toBe(true);
    expect(seeks).toEqual([IN_ANCHOR, IN_ANCHOR]);
    const after = facts("B", track(904), position, inGrid, at(120));
    expect(after).toMatch(/>30<\/span>/);
    expect(after).toContain("Δεν υπάρχει επόμενο σημείο εισόδου για το Deck B");
    expect(press()).toBe(false);
    expect(seeks).toHaveLength(2);
  });
  test("target steps count to later exits before phrases, keep the choice and never seek", async () => {
    let playingBar = 36;
    const seeks: number[] = [];
    await liveDecks({ trackId: 905, position: () => playingBar * OUT_BAR, duration: 160 * OUT_BAR }, {
      trackId: 906, position: () => at(40), seekTo: time => seeks.push(time),
    }, midStructure);
    setPref("mixPointHelper", true);
    const show = () => facts("B", track(906), at(40), inGrid, at(120));
    const click = (bar: number, kind: Parameters<typeof pressMixTarget>[0]["kind"]) =>
      pressMixTarget({ time: bar * OUT_BAR, kind }, "B", 906, 905, inGrid, at(120), inStructure, midStructure);
    expect(show()).toMatch(/>Break<\/button>/);
    setPref("mixExits", "drop16");
    expect(show()).toMatch(/>16 bars μέσα στο Drop<\/button>/);
    setPref("mixExits", "break");
    expect(click(40, "break")).toBe(true);
    expect(show()).toMatch(/>16 bars μέσα στο Drop<\/button>/);
    playingBar = 37;
    expect(show()).toMatch(/>27<\/span>/);
    for (const [bar, kind, label] of [
      [64, "drop16", "32 bars μέσα στο Drop"], [80, "drop32", "Break"],
      [104, "break", "16 bars μέσα στο Drop"], [128, "drop16", "Κλείσιμο"], [144, "outro", "γραμμή φράσης"],
    ] as const) {
      expect(click(bar, kind)).toBe(true);
      expect(show()).toContain(`>${label}</button>`);
    }
    expect(show()).toContain("Δεν υπάρχει επόμενη έξοδος");
    expect(click(152, "phrase")).toBe(false);
    expect(seeks).toEqual([]);
  });
  test("choosing a Groove seeks only the paused deck, holds its return across exit steps and leaves the next automatic Drop intact", async () => {
    let pos = 0;
    const seeks: number[] = [];
    const forbidden = () => { throw Error("automatic playback or playing deck seek"); };
    const saved = [{ id: 33, position_ms: 1000 }];
    await liveDecks({ trackId: 907, duration: 160 * OUT_BAR, position: () => 10 * OUT_BAR, seekTo: forbidden, play: forbidden }, {
      trackId: 908, duration: 160 * OUT_BAR, grid: outGrid, position: () => pos, play: forbidden,
      cues: saved as DeckTransport["cues"], seekTo: t => { seeks.push(t); pos = t; },
    }, midStructure, midStructure);
    const show = () => facts("B", track(908), pos, outGrid, 160 * OUT_BAR);
    const choices = bassReturnCues(midOut(10), midOut(0), 1, null, "break", 8);
    if (typeof choices === "string") throw Error(choices);
    const chosen = choices.find(c => c.drop.kind === "return")!;
    expect(show()).not.toContain("data-bass-returns");
    expect(pressBassReturn("B", 908, 907, chosen)).toBe(false);
    setPref("mixPointHelper", true);
    expect(show()).toContain("Επιστροφές μπάσου, Deck B");
    expect(pressBassReturn("B", 908, 907, chosen)).toBe(true);
    expect(seeks).toEqual([82 * OUT_BAR]);
    expect(show()).toContain("η Επιστροφή μπάσου του πέφτει");
    expect(pressMixTarget(chosen.target, "B", 908, 907, outGrid, 160 * OUT_BAR, midStructure, midStructure)).toBe(true);
    expect(show()).toContain("η Επιστροφή μπάσου του πέφτει");
    expect(show()).toContain("16 bars μέσα στο Drop");
    expect(seeks).toHaveLength(1);
    expect(pressCue("B", 908, 907, outGrid, 160 * OUT_BAR, midStructure, midStructure)).toBe(true);
    expect(seeks[1]).toBeCloseTo(104 * OUT_BAR);
    expect(saved).toEqual([{ id: 33, position_ms: 1000 }]);
  });
  test("a stale return cannot silently select another cue, track or exit", async () => {
    let playingBar = 10;
    const seeks: number[] = [];
    await liveDecks({ trackId: 909, position: () => playingBar * OUT_BAR, duration: 160 * OUT_BAR }, {
      trackId: 910, grid: outGrid, duration: 160 * OUT_BAR, seekTo: t => seeks.push(t),
    }, midStructure, midStructure);
    setPref("mixPointHelper", true);
    const choices = bassReturnCues(midOut(10), midOut(0), 1, null, "break", 8);
    if (typeof choices === "string") throw Error(choices);
    const pick = () => pressBassReturn("B", 910, 909, choices[0]);
    expect(pressBassReturn("B", 910, 905, choices[0])).toBe(false);
    expect(pressBassReturn("B", 908, 909, choices[0])).toBe(false);
    setTransportOwner("B", "mix");
    expect(pick()).toBe(false);
    setTransportOwner("B", null);
    setPref("cuePreDrop", "4");
    expect(pick()).toBe(false);
    setPref("cuePreDrop", "8");
    playingBar = 39;
    expect(pick()).toBe(false);
    playingBar = 10;
    forgetStructures([910]);
    expect(pick()).toBe(false);
    expect(seeks).toEqual([]);
  });
  test("on, with no deck playing: nothing", () => {
    setPref("mixPointHelper", true);
    undo.push(registerDeckTransport("A", () => transport(901, outGrid, 50 * OUT_BAR, false, 112 * OUT_BAR)));
    undo.push(registerDeckTransport("B", () => transport(902, inGrid, IN_ANCHOR, false, at(120))));
    expect(facts("B", track(902), IN_ANCHOR, inGrid, at(120))).not.toContain('data-mix-point="');
  });
});

describe("the preferred exit setting", () => {
  test("Break is selected by default and the choices follow the helper switch", () => {
    expect(DEFAULT_PREFS.mixExits).toBe("break");
    const off = renderToString(<MixExitsSetting />);
    expect(off).toContain('aria-label="Έξοδος του deck που παίζει"');
    expect(off).toContain("Πάτησε το όνομα της εξόδου για να περάσεις στην επόμενη.");
    expect(off).toContain("βέλος δίπλα στο «Cue για drop»");
    expect(off.match(/ disabled=""/g)).toHaveLength(4);
    expect(off).toMatch(/aria-pressed="true"[^>]*>Break<\/button>/);
    setPref("mixPointHelper", true);
    setPref("mixExits", "drop32");
    const on = renderToString(<MixExitsSetting />);
    expect(on).not.toContain(' disabled=""');
    expect(on).toMatch(/aria-pressed="true"[^>]*>32 bars στο Drop<\/button>/);
    expect(on).toContain("16 bars στο Drop");
    expect(on).toContain("Κλείσιμο");
    expect(["break", "drop16", "drop32", "outro", "unknown", null].map(mixExitOf)).toEqual(["break", "drop16", "drop32", "outro", "break", "break"]);
  });
});

describe("the decks' clocks", () => {
  test("a publish that changes nothing is dropped, and a removed clock reads null", () => {
    publishDeckClock("A", { time: 10, playing: true });
    const first = getDeckClocks();
    publishDeckClock("A", { time: 10, playing: true });
    expect(getDeckClocks()).toBe(first);
    publishDeckClock("A", { time: 10.25, playing: true });
    expect(getDeckClocks()).not.toBe(first);
    expect(getDeckClocks().A).toEqual({ time: 10.25, playing: true });
    publishDeckClock("A", null);
    expect(getDeckClocks().A).toBeNull();
  });
  test("a paused half publishes no playhead, and a chip follows only the other deck's clock", () => {
    // DeckFacts' effects do not run under renderToString, so the two wiring lines are read from the source.
    expect(readFileSync(new URL("../src/components/DeckFacts.tsx", import.meta.url), "utf8")).toContain("publishDeckClock(deck, { time: clockPlaying ? time : 0, playing: clockPlaying })");
    const chip = readFileSync(new URL("../src/components/MixPointChip.tsx", import.meta.url), "utf8");
    expect(chip).toContain("useDeckClock(outId)");
    expect(chip).not.toContain("useDeckClocks");
  });
});
