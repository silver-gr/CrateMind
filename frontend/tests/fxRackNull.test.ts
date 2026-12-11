// The FX rack's sound is pinned to a frozen copy of its engine: tests/fxRackBase/ holds lib/fxRack's types, presets,
// clock, blocks, slicer and core byte for byte as they were at commit e592d776. Every preset is rendered through that
// copy and through the live engine with the same input and the same events, and the two outputs must have the same bits.
// A stored digest would not do: the engine calls Math.sin, exp, pow and tan, whose last bit may differ between
// platforms, and both engines here run in one process. A change meant to alter how a preset or a block sounds replaces
// the six copied files and their hashes below, in the same commit. Rows appended after the copy's 66 are not in it: only
// the table's first 66 are compared here, and tests/fxRackNewPresets.test.ts measures the others. Appending needs no new
// copy while no older preset or block changes its bits.
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FxRackEngine } from "../src/lib/fxRack/core";
import { FX_PRESETS } from "../src/lib/fxRack/presets";
import { createSlicer } from "../src/lib/fxRack/slicer";
import { FxRackEngine as BaseEngine } from "./fxRackBase/core";
import { FX_PRESETS as BASE_PRESETS } from "./fxRackBase/presets";
import { createSlicer as baseCreateSlicer } from "./fxRackBase/slicer";
import { TRACK, WALK_SECONDS, kicks, onQ, pink, render, sameBits, straightClock, wetWalk, type RigEvent } from "./fxRackRig";

/** SHA-256 of each file of the copy (`git show e592d776:frontend/src/lib/fxRack/<name>.ts`). */
const BASE_SHA256: Record<string, string> = {
  types: "8b18950bb034f2ded44ae74f94b5b77920698250d38ecb156d1e5dbc49bc1cf1",
  presets: "10e4163cd09afa8c74a034d628ddecb65948d13f4d7bdbc6d73ebdf207c29330",
  clock: "4dea7ec93672bdb259cdc95d4646ed97d44a1c39be41d8ed471180192e86d2d9",
  blocks: "5d77da5a86a70f91468f98b91d6aa110803a8358949e422649a0c3ca66232a58",
  slicer: "a107c8de02cc7a5b02ba3c30c5c91fc0c6e5c446e3311ddb671002fac84ba684",
  core: "ad3f4c7907750b4e3bd878d4f84475cb91ac386052d0ce15a8dc295fdf25e703",
};

/** The walk's length of pink noise with a kick on every beat, different noise on each side. */
const inputs = new Map<number, [Float32Array, Float32Array]>();
function input(fs: number): [Float32Array, Float32Array] {
  let x = inputs.get(fs);
  if (!x) {
    const frames = onQ(WALK_SECONDS * fs), k = kicks(fs, frames);
    x = [pink(frames, 11).map((v, i) => v + k[i]), pink(frames, 12).map((v, i) => v + k[i])];
    inputs.set(fs, x);
  }
  return x;
}

/** Every BEATS index of a preset ([0] without BEATS). */
const beatsCases = (p: (typeof FX_PRESETS)[number]) => (p.beats ? p.beats.options.map((_, i) => i) : [0]);
const FROZEN = FX_PRESETS.slice(0, BASE_PRESETS.length);

describe("the frozen engine copy", () => {
  test("tests/fxRackBase is e592d776's engine, byte for byte", () => {
    for (const [name, sha] of Object.entries(BASE_SHA256)) {
      const bytes = readFileSync(join(import.meta.dir, "fxRackBase", `${name}.ts`));
      expect({ name, sha: createHash("sha256").update(bytes).digest("hex") }).toEqual({ name, sha });
    }
  });

  test("the live table starts with the copy's presets, in its order; the rows added since follow", () => {
    expect(FROZEN.map(p => p.id)).toEqual(BASE_PRESETS.map(p => p.id));
    expect(FROZEN.map(p => p.beats)).toEqual(BASE_PRESETS.map(p => p.beats));
    expect(FX_PRESETS.slice(BASE_PRESETS.length).map(p => p.id)).toEqual(["shepard-tone", "elastic-echo"]);
  });
});

describe("the rack sounds as on e592d776", () => {
  test("every preset renders bit for bit as on e592d776", () => {
    let cases = 0;
    const differing: unknown[] = [];
    for (const fs of [48000, 44100]) {
      const [xl, xr] = input(fs);
      for (const p of FROZEN) {
        for (const beats of fs === 48000 ? beatsCases(p) : [p.beats?.def ?? 0]) {
          const events = wetWalk(fs, { id: p.id, beats });
          const live = render(FxRackEngine, createSlicer, fs, xl, xr, events);
          const base = render(BaseEngine, baseCreateSlicer, fs, xl, xr, events);
          const frame = Math.max(sameBits(live.l, base.l), sameBits(live.r, base.r));
          if (frame !== -1) differing.push({ fs, id: p.id, beats, frame });
          // The render did something: an effect that never sounded would compare two dry copies.
          if (sameBits(live.l, xl) === -1 && sameBits(live.r, xr) === -1) differing.push({ fs, id: p.id, beats, dry: true });
          cases++;
        }
      }
    }
    expect(differing).toEqual([]);
    expect(cases).toBe(FROZEN.reduce((n, p) => n + beatsCases(p).length, 0) + FROZEN.length);
  }, 120000);

  test("the comparison bites: one WET step a millionth higher gives other bits", () => {
    const fs = 48000, [xl, xr] = input(fs);
    const walk = wetWalk(fs, { id: "lowpass", beats: 0 });
    const nudged = walk.map(e => (e.amount === 0.7 ? { ...e, amount: 0.700001 } : e));
    const live = render(FxRackEngine, createSlicer, fs, xl, xr, nudged);
    const base = render(BaseEngine, baseCreateSlicer, fs, xl, xr, walk);
    const frame = sameBits(live.l, base.l);
    expect(frame).toBeGreaterThanOrEqual(onQ(1.25 * fs));
    expect(frame).toBeLessThan(onQ(1.25 * fs) + 128);
  });
});

describe("a slider at its mark", () => {
  const withSlider = FX_PRESETS.filter(p => p.slider);

  test("the new messages at the mark change nothing", () => {
    const fs = 48000, [xl, xr] = input(fs);
    const differing: unknown[] = [];
    for (const p of withSlider) {
      const beats = p.beats?.def ?? 0;
      const live = render(FxRackEngine, createSlicer, fs, xl, xr,
        wetWalk(fs, { id: p.id, beats, slider: 0 }, [{ at: onQ(1 * fs), msg: { t: "slider", value: 0 } }]));
      const base = render(BaseEngine, baseCreateSlicer, fs, xl, xr, wetWalk(fs, { id: p.id, beats }));
      const frame = Math.max(sameBits(live.l, base.l), sameBits(live.r, base.r));
      if (frame !== -1) differing.push({ id: p.id, frame });
    }
    expect(withSlider).toHaveLength(17);
    expect(differing).toEqual([]);
  });

  test("the comparison bites: a slider a millionth off its mark gives other bits", () => {
    const fs = 48000, [xl, xr] = input(fs);
    const live = render(FxRackEngine, createSlicer, fs, xl, xr, wetWalk(fs, { id: "lowpass", beats: 0, slider: 1e-6 }));
    const base = render(BaseEngine, baseCreateSlicer, fs, xl, xr, wetWalk(fs, { id: "lowpass", beats: 0 }));
    expect(sameBits(live.l, base.l)).toBeGreaterThanOrEqual(onQ(0.75 * fs));
  });

  test("a slider message does nothing to an effect without a slider", () => {
    const fs = 48000, [xl, xr] = input(fs);
    for (const id of ["flanger", "reverse", "roll", "euphoria", "pulse-verb", "noise-gate"]) {
      const beats = FX_PRESETS.find(p => p.id === id)!.beats?.def ?? 0;
      const live = render(FxRackEngine, createSlicer, fs, xl, xr,
        wetWalk(fs, { id, beats, slider: 0.7 }, [{ at: onQ(1 * fs), msg: { t: "slider", value: -1 } }]));
      const base = render(BaseEngine, baseCreateSlicer, fs, xl, xr, wetWalk(fs, { id, beats }));
      expect({ id, frame: Math.max(sameBits(live.l, base.l), sameBits(live.r, base.r)) }).toEqual({ id, frame: -1 });
    }
  });

  // A voice slot is reused: whatever a moved slider left in its blocks must be gone when the next effect starts there.
  // Effect A plays with its slider at an end and is released; by 15.4 s its tail is asleep (the tail cap is 32 beats);
  // effect B then plays at its mark and must equal e592d776's engine, which played A at its mark.
  // Left out on purpose: reverb → reverb and bit-crusher → bit-crusher differ for some tens of milliseconds, because
  // e592d776's engine already carries history from one voice to the next in a slot (the plate's modulation phase runs on
  // with every frame a reverb voice lived, and Bit Crusher's post low-pass starts its 15 ms glide from where the slot's
  // last crusher left it). A moved slider changes how long the earlier voice rang or where it left that filter, exactly
  // as another WET amount does today.
  test("a moved slider leaves nothing behind in its voice slot", () => {
    const fs = 48000, frames = onQ(17 * fs), at = (s: number) => onQ(s * fs);
    const k = kicks(fs, frames), xl = pink(frames, 21).map((v, i) => v + k[i]), xr = pink(frames, 22).map((v, i) => v + k[i]);
    const def = (id: string) => FX_PRESETS.find(p => p.id === id)!.beats?.def ?? 0;
    const pairs: [string, number, string][] = [
      ["gate", -1, "simple-gate"], ["lowpass", 1, "highpass"], ["echo", -1, "echo"], ["noise-sweep", 1, "noise-sweep"],
      ["grinder", 1, "gate"],
    ];
    for (const [a, s, b] of pairs) {
      const stream = (slider: number | undefined, back: boolean): RigEvent[] => [
        { at: 0, msg: straightClock(fs) },
        { at: 0, msg: TRACK },
        { at: 0, msg: { t: "preset", id: a, beats: def(a), ...(slider === undefined ? {} : { slider }) }, amount: 1 },
        { at: at(0.1), msg: { t: "engage", lag: 0 } },
        { at: at(0.9), msg: { t: "release", atBeat: null } },
        ...(back ? [{ at: at(1), msg: { t: "slider", value: 0 } }] : []),
        { at: at(15.4), msg: { t: "preset", id: b, beats: def(b) } },
        { at: at(15.5), msg: { t: "engage", lag: 0 } },
      ];
      const live = render(FxRackEngine, createSlicer, fs, xl, xr, stream(s, true));
      const base = render(BaseEngine, baseCreateSlicer, fs, xl, xr, stream(undefined, false));
      const from = at(15.4);
      // The slider did move A, and nothing of A sounds when B starts.
      expect({ a, moved: sameBits(live.l.subarray(0, at(1)), base.l.subarray(0, at(1))) !== -1 }).toEqual({ a, moved: true });
      expect({ a, silent: sameBits(live.l.subarray(at(15.3), from), xl.subarray(at(15.3), from)) }).toEqual({ a, silent: -1 });
      const frame = Math.max(sameBits(live.l.subarray(from), base.l.subarray(from)), sameBits(live.r.subarray(from), base.r.subarray(from)));
      expect({ a, b, frame }).toEqual({ a, b, frame: -1 });
      expect({ b, sounded: sameBits(live.l.subarray(from), xl.subarray(from)) !== -1 }).toEqual({ b, sounded: true });
    }
  }, 120000);
});
