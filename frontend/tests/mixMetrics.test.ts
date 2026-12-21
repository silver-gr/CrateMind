import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import examples from "../../backend/tests/fixtures/twins/mix_debrief.json";
import { phaseOffset } from "../src/lib/deckSync";
import { shiftedCode } from "../src/lib/keyShift";
import { addBuffers, makeProcessor, render, schedule } from "./purePlayHarness";

const scope = { sampleRate: (globalThis as any).sampleRate, currentFrame: (globalThis as any).currentFrame, currentTime: (globalThis as any).currentTime };
afterAll(() => Object.assign(globalThis, scope));

test("positive means a late B beat, including a double-counted grid, with the deck's shifted keys", () => {
  for (const x of examples) {
    const deck = (position: number, bpm: number) => ({
      grid: { kind: "straight" as const, period: 60 / bpm, anchor: 0, estimated: false, overridden: false }, position,
    });
    const phase = phaseOffset(deck(x.a, 120), deck(x.b, x.bpmB), x.foldA);
    expect(phase).not.toBeNull();
    expect(phase! * 500).toBeCloseTo(x.lateMs, 6);
    expect(shiftedCode(x.key, x.shift)).toBe(x.played);
  }
});

// `mix_score.py` shows a beat offset only on the paths whose onsets were measured against the deck's own clock. The
// stretcher was measured in WebKit through the master tap at 44.1 and 48 kHz (2026-12-20). The direct path of «Καθαρή
// αναπαραγωγή στο 0%» was measured there at 48 kHz only, so a set at 44.1 kHz had no offset at all: here the same
// processors play the same pulses, read by the same rule (the first sample over 22% of the peak), at both rates.
const pulses = (hz: number, seconds: number) => {
  const x = new Float32Array(hz * seconds);
  for (let i = 0; i < x.length; i += hz / 2) for (let j = 0; j < hz / 60; j++) {
    const k = j * 48000 / hz;
    x[i + j] = 0.5 * Math.exp(-k / 100) * Math.sin(k * 0.5);
  }
  return x;
};
const onsets = (x: Float32Array, hz: number) => {
  const floor = 0.22 * x.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0), found: number[] = [];
  let last = -Infinity;
  x.forEach((v, i) => { if (Math.abs(v) > floor) { if (i - last > 0.2 * hz) found.push(i / hz); last = i; } });
  return found;
};
/** How far each heard pulse is from where the deck's clock says it is (ms). */
async function errors(hz: number, pure: boolean, rate: number, start: number) {
  const p = await makeProcessor(hz, true), x = pulses(hz, 7), from = 1.75;
  addBuffers(p, [x, x]);
  schedule(p, { active: true, input: from, output: start, outputTime: start, rate, semitones: 0, loopStart: 0, loopEnd: 0 });
  const heard = onsets(render(p, hz, 0, Math.ceil(4 * hz / 128) * 128, { pure: () => pure ? 1 : 0 })[0], hz);
  const own = onsets(x.slice(hz, 2 * hz), hz)[0];
  return Array.from({ length: 6 }, (_, k) => start + ((k + 4) * 0.5 - from + own) / rate)
    .map(at => 1000 * (heard.reduce((a, b) => Math.abs(b - at) < Math.abs(a - at) ? b : a, Infinity) - at));
}

for (const hz of [44100, 48000]) test(`the direct path and the stretcher keep to the deck's clock at ${hz} Hz, alone and beside each other`, async () => {
  const source = readFileSync(new URL("../../backend/app/services/mix_score.py", import.meta.url), "utf8");
  const noise = Number(/^NOISE_P95_MS = ([\d.]+)/m.exec(source)?.[1]);
  expect(source).toContain(`frame.get("hz") not in (44100, 48000)`);
  const direct: number[] = [], stretched: number[] = [];
  for (const [i, start] of [0.2, 0.2137, 0.2411].entries()) {
    direct.push(...await errors(hz, true, 1, start));
    stretched.push(...await errors(hz, false, [0.96, 1, 1.04][i], start));
  }
  // Sample for sample: never more than one sample off.
  expect(Math.max(...direct.map(Math.abs))).toBeLessThanOrEqual(1000 / hz);
  // One deck on each path: every single pair stays under the error the report names.
  expect(Math.max(...stretched.flatMap(s => direct.map(d => Math.abs(s - d))))).toBeLessThan(noise);
}, 20_000);
