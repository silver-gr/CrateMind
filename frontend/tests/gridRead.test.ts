import { afterEach, expect, test } from "bun:test";
import { api } from "../src/lib/api";
import { clearBeatGridCache, readBeatGrid } from "../src/lib/beatGrid";
import type { BeatGridDto } from "../src/lib/types";

const original = api.getBeatGrid;
afterEach(() => {
  api.getBeatGrid = original;
  clearBeatGridCache();
});

const grid = (anchor_s: number): BeatGridDto => ({ bpm: 160, straight: true, anchor_s, first_downbeat_index: 0, beats: null });

test("a late pre-analysis grid cannot replace a grid already refreshed for the preview", async () => {
  let release!: (dto: BeatGridDto) => void;
  let reads = 0;
  api.getBeatGrid = () => ++reads === 1 ? new Promise(resolve => { release = resolve; }) : Promise.resolve(grid(0.25));
  const first = readBeatGrid(12);
  const simultaneous = readBeatGrid(12);
  expect(reads).toBe(1);
  clearBeatGridCache();
  expect(await readBeatGrid(12)).toEqual(grid(0.25));
  release(grid(0.75));
  expect(await first).toBeUndefined();
  expect(await simultaneous).toBeUndefined();
  expect(await readBeatGrid(12)).toEqual(grid(0.25));
  expect(reads).toBe(2);
});

test("a failed read or absent grid is retried on a subsequent load", async () => {
  api.getBeatGrid = async () => { throw new Error("offline"); };
  expect(await readBeatGrid(4)).toBeNull();
  api.getBeatGrid = async () => null;
  expect(await readBeatGrid(4)).toBeNull();
  api.getBeatGrid = async () => grid(0.5);
  expect(await readBeatGrid(4)).toEqual(grid(0.5));
});
