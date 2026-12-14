import { describe, expect, test } from "bun:test";
import { sampleCurves } from "../src/lib/transitions/curves";
import { BAND_ALPHA, bandLayers, laneGains } from "../src/lib/transitions/laneWave";
import { PRESETS } from "../src/lib/transitions/presets";
import { bandShares } from "../src/lib/waveEq";

const flat = { lo: 1, mid: 1, hi: 1 };
const silent = { lo: 0, mid: 0, hi: 0 };
const colour = [200, 125, 108] as const;

describe("transition waveform bands", () => {
  test("flat gains give the full RMS height, behind the peak ghost", () => {
    const layers = bandLayers(153, 204, ...colour, flat, 100);
    const shares = bandShares(...colour);
    expect(layers.ghost).toBe(80);
    expect(layers.lo).toBeCloseTo(60);
    expect(layers.mid).toBeCloseTo(60 * (shares.mid + shares.hi));
    expect(layers.hi).toBeCloseTo(60 * shares.hi);
    expect(BAND_ALPHA).toEqual({ ghost: 0.13, lo: 0.4, mid: 0.68, hi: 1 });
  });

  test("killing bass removes the difference between the outer and mid layers", () => {
    const full = bandLayers(153, 204, ...colour, flat, 100);
    const cut = bandLayers(153, 204, ...colour, { ...flat, lo: 0 }, 100);
    expect(cut.lo).toBe(full.mid);
    expect(cut.mid).toBe(full.mid);
    expect(cut.hi).toBe(full.hi);
    expect(cut.ghost).toBe(full.ghost);
  });

  test("zero volume leaves the ghost, and a quiet column clears every layer", () => {
    const out = bandLayers(153, 204, ...colour, silent, 100);
    expect(out).toEqual({ ghost: 80, ...silent });
    const quiet = [60, 55, 52] as const; // Also in waveEq.test.ts's quiet bandShares vectors.
    expect(bandShares(...quiet).level).toBe(0);
    expect(bandLayers(3, 5, ...quiet, flat, 100, out)).toBe(out);
    expect(out).toEqual({ ghost: 0, ...silent });
    expect(bandLayers(0, 0, ...colour, flat, 100)).toEqual({ ghost: 0, ...silent });
  });
});

describe("transition waveform gains", () => {
  const curves = sampleCurves({ volume_curve: "linear", eq_curve: "three_band", filter_curve: "hpf_in" }, 3, 1 / 64);

  test("the two lanes switch from source to ghost-only on opposite sides of the window", () => {
    for (const plan of [curves, null]) {
      expect(laneGains(plan, "out", -0.01)).toEqual(flat);
      expect(laneGains(plan, "out", 1.01)).toEqual(silent);
      expect(laneGains(plan, "in", -0.01)).toEqual(silent);
      expect(laneGains(plan, "in", 1.01)).toEqual(flat);
    }
  });

  test("inside the window volume multiplies the interpolated EQ, without filter", () => {
    expect(laneGains(curves, "out", 0.25)).toEqual({ lo: 0.5625, mid: 0.5625, hi: 0.5625 });
    expect(laneGains(curves, "in", 0.25)).toEqual({ lo: 0.0625, mid: 0.0625, hi: 0.0625 });
    expect(laneGains(curves, "in", 1)).toEqual(flat);
    expect(laneGains(curves, "out", 1)).toEqual(silent);
    expect(laneGains(null, "in", 0.1)).toEqual(flat);
    expect(laneGains(null, "out", 0.9)).toEqual(flat);
  });

  test("the rise stays ghost-only before entry and separates the EQ bands inside", () => {
    const rise = sampleCurves(PRESETS.rise, 3, 1 / (4 * PRESETS.rise.bars));
    const out = { ...flat };
    expect(laneGains(rise, "in", -0.01, out)).toBe(out);
    expect(out).toEqual(silent);
    expect(laneGains(rise, "in", 0.5, out)).toBe(out);
    expect(out).toEqual({ lo: 0, mid: 1, hi: 1 });
  });
});
