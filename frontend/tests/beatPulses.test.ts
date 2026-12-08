// The Line Spiral background bursts on each beat of the playing deck, from a point that wanders (the owner, 2026-12-09).
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { BAR_POWER, BEAT_POWER, beatOrigin, beatStep, playingBeat } from "../src/components/backgrounds/beatPulses";
import { noteDeckPlaying, resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import { registerDeckTransport, type DeckTransport } from "../src/lib/mix/deckTransport";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const transport = (over: Partial<DeckTransport>): DeckTransport => ({
  trackId: 1, engine: null, media: null, onEngine: true, ready: true, playing: true, rate: 1, position: () => 10,
  duration: 300, grid: null, cues: [], bpm: 120, trackBpm: 120, play() {}, pause() {}, seekTo() {}, ...over,
});

const undo: (() => void)[] = [];
afterEach(() => { undo.splice(0).forEach(fn => fn()); resetLastPlayingDeck(); });

test("a beat bursts when the whole beat moves on, never on the first frame of a play or while nothing plays", () => {
  expect(beatStep(null, { beat: 3.2, bars: true })).toEqual({ index: 3, fire: false, power: BEAT_POWER });
  expect(beatStep(3, { beat: 3.9, bars: true }).fire).toBe(false);
  expect(beatStep(3, { beat: 4.01, bars: true })).toEqual({ index: 4, fire: true, power: BAR_POWER });
  expect(beatStep(4, { beat: 5.0, bars: true })).toEqual({ index: 5, fire: true, power: BEAT_POWER });
  // The bar line counts only on a trusted grid.
  expect(beatStep(7, { beat: 8.1, bars: false }).power).toBe(BEAT_POWER);
  // A loop's wrap or a cue jump lands on a beat: it bursts too. Before the first beat (negative counts) too.
  expect(beatStep(15, { beat: 12.0, bars: true }).fire).toBe(true);
  expect(beatStep(-2, { beat: -0.5, bars: true })).toEqual({ index: -1, fire: true, power: BEAT_POWER });
  expect(beatStep(5, null)).toEqual({ index: null, fire: false, power: 0 });
  expect(beatStep(5, { beat: Number.NaN, bars: true }).index).toBe(null);
});

test("the bursts start from a point that wanders over the middle of the screen", () => {
  const aspect = 16 / 9;
  const points = Array.from({ length: 400 }, (_, n) => beatOrigin(n, aspect));
  for (const p of points) {
    expect(Math.abs(p.x)).toBeLessThanOrEqual(0.3 * aspect + 1e-9);
    expect(Math.abs(p.y)).toBeLessThanOrEqual(0.28 + 1e-9);
  }
  for (let n = 1; n < points.length; n++) {
    const step = Math.hypot(points[n].x - points[n - 1].x, points[n].y - points[n - 1].y);
    expect(step).toBeGreaterThan(0.002); // never twice at one point
    expect(step).toBeLessThan(0.2); // a little way, not across the screen
  }
  // It reaches all four quarters of the screen.
  const quarters = new Set(points.filter(p => p.x && p.y).map(p => `${Math.sign(p.x)}${Math.sign(p.y)}`));
  expect(quarters.size).toBe(4);
});

test("the beat is the deck that plays: on its grid, else by the track's BPM, and none while paused or without a tempo", () => {
  expect(playingBeat()).toBe(null);
  let a = transport({ grid: { kind: "straight", anchor: 0.5, period: 0.5 } as DeckTransport["grid"], position: () => 4.6 });
  undo.push(registerDeckTransport("A", () => a));
  noteDeckPlaying("A", true);
  const onGrid = playingBeat();
  expect(onGrid?.beat).toBeCloseTo(8.2, 6);
  expect(typeof onGrid?.bars).toBe("boolean");
  a = transport({ grid: null, trackBpm: 150, position: () => 2 });
  expect(playingBeat()).toEqual({ beat: 5, bars: false });
  a = transport({ grid: null, trackBpm: null });
  expect(playingBeat()).toBe(null);
  a = transport({ playing: false });
  expect(playingBeat()).toBe(null);
});

test("only the Line Spiral reads the beat, inside its frame loop and only while it moves", () => {
  const host = read("../src/components/layout/SoftAuroraBackground.tsx");
  expect(host.match(/beat=\{playingBeat\}/g)?.length).toBe(1);
  expect(host).toMatch(/case "line-spiral": return <LineSpiral [^\n]*beat=\{playingBeat\}/);
  const spiral = read("../src/components/backgrounds/LineSpiral.tsx");
  const moving = spiral.slice(spiral.indexOf("if (moving) {"), spiral.indexOf("} else if (state.intro < INTRO_SECONDS)"));
  expect(moving).toContain("beatStep(state.beatIndex, s.beat?.() ?? null)");
  expect(spiral.match(/s\.beat\?\.\(\)/g)?.length).toBe(1);
  // A beat's burst starts at its own point; a click's stays at the centre.
  expect(spiral).toContain("float at = pulse.z > 0.5 ? log(radius * uFocal / max(length(screen - uPulseAt[k]), 1e-3)) : lz;");
  expect(spiral).toContain("state.pulses.push({ start: state.clock });");
});
