// «Loop στο μέρος»: the loop over the measured part at the playhead (or at an explicit place), on the grid's beats.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { BeatGrid } from "../src/lib/beatGrid";
import { loopKeepsBeats } from "../src/lib/deckSync";
import { describeMidiOutput } from "../src/lib/midiDiagnostics";
import { sectionLoop } from "../src/lib/sectionLoop";
import type { StructureSection } from "../src/lib/trackStructure";

// 150 BPM: a beat is 0.4 s, a bar 1.6 s. Intro 16 bars, main 32, break 16, main 32, closing 16: the last part ends at bar 112.
const BAR = 1.6;
const steady = (period: number, anchor = 0): BeatGrid => ({ kind: "straight", anchor, period, estimated: false, overridden: false });
const grid = steady(0.4);
const section = (startBar: number, bars: number, bass: boolean, start_s = startBar * BAR): StructureSection => ({ start_s, beats: bars * 4, bass, level: bass ? 0.8 : 0.3 });
const sections = [section(0, 16, false), section(16, 32, true), section(48, 16, false), section(64, 32, true), section(96, 16, false)];
const DURATION = 112 * BAR + 0.5;

describe("sectionLoop", () => {
  test("mid-break: the loop runs from the break's start to the next part's start", () => {
    const part = sectionLoop(sections, grid, 56 * BAR, DURATION);
    expect(part).not.toBeNull();
    expect(part!.loop.start).toBeCloseTo(48 * BAR, 9);
    expect(part!.loop.end).toBeCloseTo(64 * BAR, 9);
    expect(part!.beats).toBe(64);
    expect(part!.name).toBe("Break");
    expect(part!.label).toBe("Break · 16 bars");
  });

  test("a start 0.4 beat off a bar line lands on the bar line; one a whole beat off keeps its own beat", () => {
    const near = [...sections.slice(0, 2), section(48, 16, false, 48 * BAR + 0.16), ...sections.slice(3)];
    expect(sectionLoop(near, grid, 56 * BAR, DURATION)!.loop.start).toBeCloseTo(48 * BAR, 9);
    const off = [...sections.slice(0, 2), section(48, 16, false, 48 * BAR + 0.4), ...sections.slice(3)];
    const part = sectionLoop(off, grid, 56 * BAR, DURATION)!;
    expect(part.loop.start).toBeCloseTo(48 * BAR + 0.4, 9);
    expect(part.beats).toBe(63);
  });

  test("the playhead takes a part that starts just after it; an explicit place is taken as it is", () => {
    const start = 48 * BAR;
    expect(sectionLoop(sections, grid, start - 0.3, DURATION)!.name).toBe("Break");
    expect(sectionLoop(sections, grid, start - 1, DURATION)!.name).toBe("Κύριο μέρος");
    expect(sectionLoop(sections, grid, start - 0.3, DURATION, true)!.name).toBe("Κύριο μέρος");
    expect(sectionLoop(sections, grid, start, DURATION, true)!.name).toBe("Break");
  });

  test("the last part ends on a bar line before the track's end", () => {
    const part = sectionLoop(sections, grid, 100 * BAR, DURATION)!;
    expect(part.name).toBe("Κλείσιμο");
    expect(part.loop.end).toBeLessThanOrEqual(DURATION - 0.05);
    expect(Math.abs(part.loop.end / BAR - Math.round(part.loop.end / BAR))).toBeLessThan(1e-9);
    expect(part.loop.end).toBeCloseTo(112 * BAR, 9);
  });

  test("a bar line just before 0:00 gives the next one, so the loop stays whole beats", () => {
    const early = steady(0.4, -0.02);
    const part = sectionLoop(sections, early, 5, DURATION)!;
    expect(part.loop.start).toBeGreaterThanOrEqual(0);
    expect(part.loop.start).toBeCloseTo(-0.02 + 4 * 0.4, 9);
    expect(part.beats % 4).toBe(0);
    expect(loopKeepsBeats(early, part.loop)).toBe(true);
  });

  test("without a grid: the raw times and the section's own beats; the last part ends just before the track's end", () => {
    const part = sectionLoop(sections, null, 56 * BAR, DURATION)!;
    expect(part.loop).toEqual({ start: 48 * BAR, end: 64 * BAR });
    expect(part.beats).toBe(64);
    const last = sectionLoop(sections, null, 100 * BAR, DURATION)!;
    expect(last.loop).toEqual({ start: 96 * BAR, end: DURATION - 0.05 });
    expect(last.beats).toBe(64);
  });

  test("null without sections, a position, a duration, or room for a loop", () => {
    expect(sectionLoop([], grid, 10, DURATION)).toBeNull();
    expect(sectionLoop(null, grid, 10, DURATION)).toBeNull();
    expect(sectionLoop(undefined, grid, 10, DURATION)).toBeNull();
    expect(sectionLoop(sections, grid, Number.NaN, DURATION)).toBeNull();
    expect(sectionLoop(sections, grid, 10, 0)).toBeNull();
    const tiny = [{ start_s: 0, beats: 2, bass: false, level: 0.3 }, { start_s: 0.8, beats: 64, bass: true, level: 0.8 }];
    expect(sectionLoop(tiny, grid, 0.2, DURATION, true)).toBeNull();
    const short = [{ start_s: 0, beats: 2, bass: false, level: 0.3 }, { start_s: 0.9, beats: 64, bass: true, level: 0.8 }];
    expect(sectionLoop(short, null, 0.2, DURATION, true)).toBeNull();
  });

  test("MiniPlayer makes a section loop before planning an ordinary one, and leaves the next loop's length alone", () => {
    const player = readFileSync(new URL("../src/components/MiniPlayer.tsx", import.meta.url), "utf8");
    const from = player.indexOf("function loopCommand(");
    const to = player.indexOf("function pitchEngineReady(");
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    const command = player.slice(from, to);
    const branch = command.indexOf('if (op === "section")');
    const plan = command.indexOf("planLoop(");
    expect(branch).toBeGreaterThan(-1);
    expect(branch).toBeLessThan(plan);
    const between = command.slice(branch, plan);
    expect(between).toContain("setLooping(");
    expect(between).toContain("deckDrawRef.current?.();");
    expect(between).not.toContain("loopBeatsRef");
    expect(player).toContain('loopCommand(cmd.slice(5) as LoopOp | "section", value);');
  });

  test("the raw MIDI log names the command in Greek", () => {
    expect(describeMidiOutput({ kind: "deck", deck: "A", cmd: "loop-section", value: 0 })).toBe("Deck A · Loop μέρους");
  });
});
