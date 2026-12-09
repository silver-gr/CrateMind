// «Καθαρή αναπαραγωγή στο 0%» (src/lib/audio/purePlay.ts): the real vendored Signalsmith processor, run quantum by
// quantum in a fake worklet scope (tests/purePlayHarness.ts), plain and wrapped. With the switch on and the rate exactly 1
// the output is the decoded samples bit for bit on the anchor; a rate change and back crossfades with a bounded step and
// keeps time; loops, seeks and a stop work on the direct path; with the switch off the output is the plain processor's.
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { HANDOVER_S, HOLD_S, JUMP_S, mappedIndex } from "../src/lib/audio/purePlay";
import { QUANTUM, addBuffers, makeProcessor, render, schedule, send, testTrack, type Proc } from "./purePlayHarness";

const VENDOR_SHA = "10b88bddd671f7e95ec09ab629b6d0a62a86ec4ec56c11e9d78de3675da720db";
const SECONDS = 24;
const tracks = new Map<number, [Float32Array, Float32Array]>();
const track = (sr: number) => { if (!tracks.has(sr)) tracks.set(sr, testTrack(sr, SECONDS)); return tracks.get(sr)!; };
const seg = (input: number, outputTime: number, rate = 1, extra: Record<string, unknown> = {}) =>
  ({ active: true, input, outputTime, rate, semitones: 0, loopStart: 0, loopEnd: 0, ...extra });

/** A processor holding the test track (copies: the plain and the wrapped run side by side). */
async function deck(sr: number, pure: boolean, mono = false): Promise<Proc> {
  const p = await makeProcessor(sr, pure);
  const [l, r] = track(sr);
  addBuffers(p, mono ? [l.slice()] : [l.slice(), r.slice()]);
  return p;
}
/** Schedules each event before the quantum that holds its frame (as the main thread's port messages arrive between quanta). */
const at = (p: Proc, events: [number, Record<string, unknown>][]) => (frame: number) => {
  for (const [f, e] of events) if (f >= frame && f < frame + QUANTUM) schedule(p, e);
};
const startFrame = (sr: number, t: number) => Math.ceil(t * sr - 1e-6);
const offset = (sr: number, input: number, output: number) => Math.round(input * sr - output * sr);
/** Frames in [from, to) where out differs from the source read at frame + off (zero outside the track). */
function mismatches(out: Float32Array, src: Float32Array, from: number, to: number, off: number) {
  let bad = 0;
  for (let f = from; f < to; f++) { const i = f + off; if (out[f] !== (i >= 0 && i < src.length ? src[i] : 0)) bad++; }
  return bad;
}
const maxStep = (a: Float32Array, from = 0, to = a.length) => {
  let m = 0;
  for (let i = Math.max(1, from); i < to; i++) m = Math.max(m, Math.abs(a[i] - a[i - 1]));
  return m;
};

describe("the vendored stretcher stays the one measured", () => {
  test("its file is unchanged (a new vendor version needs these tests and the CPU and timing measurements again)", () => {
    const bytes = readFileSync(new URL("../src/lib/audio/vendor/SignalsmithStretch.mjs", import.meta.url));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(VENDOR_SHA);
  });
  test("it is not a pass-through at rate 1: why the direct path exists", async () => {
    const sr = 48000, p = await deck(sr, false);
    schedule(p, seg(2, 0.25));
    const [l] = render(p, sr, 0, sr * 3);
    expect(mismatches(l, track(sr)[0], startFrame(sr, 0.5), sr * 3, offset(sr, 2, 0.25))).toBeGreaterThan(sr);
  });
});

describe("switch on, rate exactly 1: the decoded samples, bit for bit, on the anchor", () => {
  for (const sr of [48000, 44100]) {
    test(`${sr} Hz, a start at an anchor between samples`, async () => {
      const p = await deck(sr, true);
      const input = 3.2109876, output = 0.4321;
      schedule(p, seg(input, output));
      const frames = Math.ceil(sr * 4 / QUANTUM) * QUANTUM;
      const [l, r] = render(p, sr, 0, frames, { pure: () => 1 });
      const [sl, srr] = track(sr), off = offset(sr, input, output), from = startFrame(sr, output);
      expect(mismatches(l, sl, from, frames, off)).toBe(0);
      expect(mismatches(r, srr, from, frames, off)).toBe(0);
      expect(p.purePath!.directFrames).toBeGreaterThanOrEqual(frames - from - QUANTUM);
    });
  }
  test("a mono track plays its one channel on both sides", async () => {
    const sr = 48000, p = await deck(sr, true, true);
    schedule(p, seg(1, 0.2));
    const [l, r] = render(p, sr, 0, sr * 2, { pure: () => 1 });
    const off = offset(sr, 1, 0.2), from = startFrame(sr, 0.2);
    expect(mismatches(l, track(sr)[0], from, sr * 2, off)).toBe(0);
    expect(mismatches(r, track(sr)[0], from, sr * 2, off)).toBe(0);
  });
  test("past the end of the track the output is silence", async () => {
    const sr = 48000, p = await deck(sr, true);
    schedule(p, seg(SECONDS - 0.5, 0.2));
    const [l] = render(p, sr, 0, sr * 2, { pure: () => 1 });
    const end = startFrame(sr, 0.2) + Math.round(0.5 * sr);
    expect(l.subarray(end + 10).every(v => v === 0)).toBe(true);
  });
});

describe("a rate change and back", () => {
  const sr = 48000;
  const pos = (t: number) => t < 2 ? 1 + (t - 0.2) : t < 4 ? 2.8 + (t - 2) * 1.03 : 2.8 + 2.06 + (t - 4);
  const events = (): [number, Record<string, unknown>][] => [
    [2 * sr, seg(pos(2), 2, 1.03)], [4 * sr, seg(pos(4), 4, 1)],
  ];
  test("hands over to the stretcher at once, comes back after the hold, and is exact again after the crossfade", async () => {
    const p = await deck(sr, true);
    schedule(p, seg(1, 0.2));
    const mixes: number[] = [];
    const before = at(p, events());
    const [l] = render(p, sr, 0, sr * 6, { pure: () => 1, before: f => { before(f); mixes.push((p.purePath as any).mix); } });
    const src = track(sr)[0];
    // Exact before the change, and again from the hold plus the hand-over on.
    expect(mismatches(l, src, startFrame(sr, 0.2), 2 * sr, offset(sr, 1, 0.2))).toBe(0);
    const back = 4 * sr + Math.round((HOLD_S + HANDOVER_S) * sr) + QUANTUM;
    expect(mismatches(l, src, back, 6 * sr, offset(sr, pos(4), 4))).toBe(0);
    // The stretcher plays the change (no direct frame at rate 1.03), and the hold keeps it a while after the rate is back.
    const q = (t: number) => mixes[Math.floor(t * sr / QUANTUM)];
    expect(q(2 + HANDOVER_S + 0.01)).toBe(0);
    expect(q(3.5)).toBe(0);
    expect(q(4 + HOLD_S - 0.02)).toBe(0);
    expect(q(4 + HOLD_S + HANDOVER_S + 0.01)).toBe(1);
    // No click: the largest sample step across each hand-over stays below the track's own largest step.
    const limit = maxStep(src);
    expect(maxStep(l, 2 * sr - 256, 2 * sr + Math.round(HANDOVER_S * sr) + 256)).toBeLessThan(limit);
    expect(maxStep(l, 4 * sr + Math.round(HOLD_S * sr) - 256, back)).toBeLessThan(limit);
  });
  test("keeps time: kicks land on the anchor before and after the change (the stretcher's do not)", async () => {
    const plain = await deck(sr, false), pure = await deck(sr, true);
    for (const p of [plain, pure]) schedule(p, seg(1, 0.2));
    const [a] = render(plain, sr, 0, sr * 6, { before: at(plain, events()) });
    const [b] = render(pure, sr, 0, sr * 6, { pure: () => 1, before: at(pure, events()) });
    const src = track(sr)[0];
    const lagOf = (out: Float32Array, n: number, expected: number) => {
      let best = -Infinity, lag = 0;
      for (let d = -240; d <= 240; d++) {
        let s = 0;
        for (let i = 0; i < 480; i++) s += out[expected + d + i] * src[n + i];
        if (s > best) { best = s; lag = d; }
      }
      return lag;
    };
    // The kicks start every 0.5 s of track time; take those played at rate 1 (before 2 s, and after the return).
    const stretcher: number[] = [], direct: number[] = [];
    for (let k = 3; k < 14; k++) {
      const x = k * 0.5;
      const t = x < pos(2) ? 0.2 + (x - 1) : x >= pos(4) + HOLD_S + HANDOVER_S ? 4 + (x - pos(4)) : null;
      if (t === null || t > 5.9) continue;
      const expected = Math.round(t * sr);
      stretcher.push(lagOf(a, x * sr, expected));
      direct.push(lagOf(b, x * sr, expected));
    }
    expect(direct.length).toBeGreaterThanOrEqual(5);
    for (const lag of direct) expect(lag).toBe(0);
    // The stretcher smears these kicks (its own timing on clicks is in the report's measurements): some land off the anchor.
    expect(stretcher.some(lag => lag !== 0)).toBe(true);
  });
  test("Sync-like trims that never leave the rate at 1 for the hold keep the deck on the stretcher", async () => {
    const p = await deck(sr, true);
    schedule(p, seg(1, 0.2, 1.0001));
    const evs: [number, Record<string, unknown>][] = [];
    let input = 1 + 0.8 * 1.0001;
    for (let t = 1; t < 4; t += 0.2) {
      const rate = Math.round(t * 5) % 2 ? 1 : 1.0001;
      evs.push([Math.round(t * sr), seg(input, t, rate)]);
      input += 0.2 * rate;
    }
    let direct = 0;
    const before = at(p, evs);
    render(p, sr, 0, sr * 4, { pure: () => 1, before: f => { before(f); if ((p.purePath as any).mix > 0) direct++; } });
    expect(direct).toBe(0);
  });
});

describe("loops, cue jumps and a stop on the direct path", () => {
  const sr = 48000;
  test("a loop plays its samples exactly, wrap after wrap, with a short fade at each wrap and no click", async () => {
    const p = await deck(sr, true);
    schedule(p, seg(5, 0.2));
    const loopStart = 5.9871, loopEnd = 6.2345;
    // Set while playing, from 1 s: the main thread re-anchors at the playhead with the loop.
    const [l] = render(p, sr, 0, sr * 4, { pure: () => 1, before: at(p, [[sr, seg(5.8, 1, 1, { loopStart, loopEnd })]]) });
    const src = track(sr)[0];
    const map = { off: offset(sr, 5, 0.2), loopS: loopStart * sr, loopE: loopEnd * sr };
    const jump = Math.round(JUMP_S * sr);
    let bad = 0, wraps = 0, inFade = 0;
    let lastIdx = -1, sinceWrap = Infinity;
    for (let f = sr + QUANTUM; f < 4 * sr; f++) {
      const idx = mappedIndex(map, f);
      if (lastIdx >= 0 && idx !== lastIdx + 1) { wraps++; sinceWrap = 0; } else sinceWrap++;
      lastIdx = idx;
      if (sinceWrap < jump) { inFade++; continue; }
      if (l[f] !== src[idx]) bad++;
    }
    expect(wraps).toBeGreaterThanOrEqual(11);
    expect(bad).toBe(0);
    expect(inFade).toBe(wraps * jump);
    expect(maxStep(l, sr, 4 * sr)).toBeLessThan(maxStep(src));
  });
  test("a loop set on the playhead keeps the sample line even when the re-anchor rounds the other way (no fade)", async () => {
    const p = await deck(sr, true);
    // The first anchor's offset is x.49 samples, the loop's re-anchor (main-thread float) x.51: one line, not a jump.
    const out1 = 0.2, in1 = 3 + 0.49 / sr, out2 = 1, in2 = in1 + 0.8 + 0.02 / sr;
    schedule(p, seg(in1, out1));
    const [l] = render(p, sr, 0, sr * 2, { pure: () => 1, before: at(p, [[sr, seg(in2, out2, 1, { loopStart: 3.5, loopEnd: 4.5 })]]) });
    const off = offset(sr, in1, out1);
    expect(off).not.toBe(offset(sr, in2, out2));
    // Exact on the first line from the start up to the wrap (at 4.5 s of track, output 1.7 s).
    expect(mismatches(l, track(sr)[0], startFrame(sr, out1), Math.floor(1.69 * sr), off)).toBe(0);
  });
  test("a cue jump lands at its anchor exactly, after a short fade from the old place", async () => {
    const p = await deck(sr, true);
    schedule(p, seg(3, 0.2));
    // The cue jump is scheduled 160 ms ahead (the engine's lead), as the main thread does.
    const [l] = render(p, sr, 0, sr * 3, { pure: () => 1, before: at(p, [[Math.round(1.5 * sr), seg(11.111, 1.66)]]) });
    const src = track(sr)[0];
    const land = startFrame(sr, 1.66), jump = Math.round(JUMP_S * sr);
    expect(mismatches(l, src, startFrame(sr, 0.2), land, offset(sr, 3, 0.2))).toBe(0);
    expect(mismatches(l, src, land + jump, 3 * sr, offset(sr, 11.111, 1.66))).toBe(0);
    expect(maxStep(l, land - 4, land + jump + 4)).toBeLessThan(maxStep(src));
  });
  test("a nudge (a jump of a few ms at the same rate) fades and is exact after it", async () => {
    const p = await deck(sr, true);
    schedule(p, seg(3, 0.2));
    const [l] = render(p, sr, 0, sr * 2, { pure: () => 1, before: at(p, [[sr, seg(3 + 0.96 + 0.004, 1.16)]]) });
    const land = startFrame(sr, 1.16), jump = Math.round(JUMP_S * sr);
    expect(mismatches(l, track(sr)[0], land + jump, 2 * sr, offset(sr, 3.964, 1.16))).toBe(0);
  });
  test("a stop fades the direct path out over a few ms, then silence", async () => {
    const p = await deck(sr, true);
    schedule(p, seg(3, 0.2));
    const stopAt = 1.015;
    const [l] = render(p, sr, 0, sr * 2, { pure: () => 1, before: at(p, [[sr, { active: false, input: 3.815, outputTime: stopAt, loopStart: 0, loopEnd: 0 }]]) });
    const stop = startFrame(sr, stopAt), jump = Math.round(JUMP_S * sr);
    expect(l.subarray(stop + jump).every(v => v === 0)).toBe(true);
    expect(maxStep(l, stop - 4, stop + jump + 4)).toBeLessThan(maxStep(track(sr)[0]));
  });
  test("a cue jump that lands inside a loop wrap's fade fades out what is heard, with no click", async () => {
    const src = track(sr)[0], limit = maxStep(src), jump = Math.round(JUMP_S * sr);
    const loopStart = 5.9871, loopEnd = 6.2345;
    const map = { off: offset(sr, 5.8, 1), loopS: loopStart * sr, loopE: loopEnd * sr };
    // The first wrap after 1.3 s of output.
    let wrap = Math.round(1.3 * sr);
    while (mappedIndex(map, wrap) === mappedIndex(map, wrap - 1) + 1) wrap++;
    for (const after of [8, 24, 48, 96]) {
      const p = await deck(sr, true);
      schedule(p, seg(5, 0.2));
      const land = wrap + after;
      const [l] = render(p, sr, 0, sr * 2, {
        pure: () => 1,
        before: at(p, [[sr, seg(5.8, 1, 1, { loopStart, loopEnd })], [land - 8000, seg(11.111, (land - 0.5) / sr)]]),
      });
      expect(maxStep(l, wrap - 4, land + jump + 4)).toBeLessThan(limit);
      // Exact on the cue's line once its fade is over.
      expect(mismatches(l, src, land + jump, 2 * sr, offset(sr, 11.111, (land - 0.5) / sr))).toBe(0);
    }
  });
  test("buffers dropped while the deck plays (a load or an eject) decay from the last sample, never step to 0", async () => {
    const src = track(sr)[0], off = offset(sr, 3, 0.2), jump = Math.round(JUMP_S * sr);
    // The quantum boundary between 1 and 1.5 s where the sample just before it is loudest: the worst case.
    let drop = sr;
    for (let f = sr; f < 1.5 * sr; f += QUANTUM) if (Math.abs(src[f - 1 + off]) > Math.abs(src[drop - 1 + off])) drop = f;
    expect(Math.abs(src[drop - 1 + off])).toBeGreaterThan(0.2);
    const p = await deck(sr, true);
    schedule(p, seg(3, 0.2));
    // As StretchDeck.load(): halt (an inactive segment 15 ms ahead), then dropBuffers, both before the next quantum.
    const [l] = render(p, sr, 0, sr * 2, {
      pure: () => 1,
      before: f => {
        if (f !== drop) return;
        schedule(p, { active: false, input: (drop + off) / sr + 0.015, outputTime: drop / sr + 0.015, loopStart: 0, loopEnd: 0 });
        send(p, "dropBuffers");
      },
    });
    expect(mismatches(l, src, startFrame(sr, 0.2), drop, off)).toBe(0);
    // From the drop on, a slow decay (largest step 0.004 here); the old path stepped from the last sample straight to 0.
    expect(maxStep(l, drop, drop + jump + 4)).toBeLessThan(0.01);
    expect(l.subarray(drop + jump).every(v => v === 0)).toBe(true);
  });
  test("pause, then play again at rate 1: exact from the new anchor's first frame", async () => {
    const p = await deck(sr, true);
    schedule(p, seg(3, 0.2));
    const [l] = render(p, sr, 0, sr * 3, {
      pure: () => 1,
      before: at(p, [[sr, { active: false, input: 3.815, outputTime: 1.015, loopStart: 0, loopEnd: 0 }], [Math.round(1.5 * sr), seg(3.815, 1.7)]]),
    });
    expect(mismatches(l, track(sr)[0], startFrame(sr, 1.7), 3 * sr, offset(sr, 3.815, 1.7))).toBe(0);
  });
});

describe("switch off: the stretcher's own output, bit for bit", () => {
  const sr = 48000;
  /** Start, a rate change, a seek, a loop, a pause and a start: the engine's whole schedule vocabulary. */
  const scenario = (): [number, Record<string, unknown>][] => [
    [0, seg(2, 0.16)],
    [sr, seg(2.84, 1, 1.05)],
    [Math.round(1.6 * sr), seg(9.5, 1.76, 1.05)],
    [Math.round(2.2 * sr), seg(9.92, 2.2, 1.05, { loopStart: 9.9, loopEnd: 10.4 })],
    [Math.round(3.4 * sr), { active: false, input: 9.95, outputTime: 3.415, loopStart: 0, loopEnd: 0 }],
    [Math.round(3.6 * sr), seg(9.95, 3.76, 0.97)],
  ];
  test("the wrapped processor with the switch off, or with no parameter at all, renders the plain one's bits", async () => {
    const plain = await deck(sr, false), off = await deck(sr, true), none = await deck(sr, true);
    const a = render(plain, sr, 0, sr * 5, { before: at(plain, scenario()) });
    const b = render(off, sr, 0, sr * 5, { pure: () => 0, before: at(off, scenario()) });
    const c = render(none, sr, 0, sr * 5, { before: at(none, scenario()) });
    for (const ch of [0, 1]) {
      expect(Buffer.from(b[ch].buffer).equals(Buffer.from(a[ch].buffer))).toBe(true);
      expect(Buffer.from(c[ch].buffer).equals(Buffer.from(a[ch].buffer))).toBe(true);
    }
    expect(a[0].some(v => v !== 0)).toBe(true);
  });
  test("turned on and off again while playing: outside the direct stretch and its fades, the plain processor's bits", async () => {
    const plain = await deck(sr, false), wrapped = await deck(sr, true);
    schedule(plain, seg(2, 0.16));
    schedule(wrapped, seg(2, 0.16));
    const onFrom = sr, onTo = 3 * sr;
    const a = render(plain, sr, 0, sr * 5);
    const b = render(wrapped, sr, 0, sr * 5, { pure: f => f >= onFrom && f < onTo ? 1 : 0 });
    const differs = (from: number, to: number) => { let d = 0; for (let f = from; f < to; f++) if (a[0][f] !== b[0][f] || a[1][f] !== b[1][f]) d++; return d; };
    expect(differs(0, onFrom)).toBe(0);
    expect(differs(onTo + Math.round(HANDOVER_S * sr) + QUANTUM, sr * 5)).toBe(0);
    // In between it went direct after the hold, exactly.
    const off = offset(sr, 2, 0.16);
    expect(mismatches(b[0], track(sr)[0], onFrom + Math.round((HOLD_S + HANDOVER_S) * sr) + QUANTUM, onTo, off)).toBe(0);
  });
});
