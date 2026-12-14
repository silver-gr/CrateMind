import { bandShares, type BandShares, type EqGains } from "../waveEq";
import type { CurveSet } from "./curves";
import { curveLevel } from "./dualWaveform";

export const BAND_ALPHA = { ghost: 0.13, lo: 0.4, mid: 0.68, hi: 1 } as const;

export interface BandLayers { ghost: number; lo: number; mid: number; hi: number }

const shares: BandShares = { level: 0, sat: 0, hue: 0, r: 0, lo: 0, mid: 0, hi: 0 };
const sample = (values: Float32Array, i: number, next: number, fraction: number) => values[i] + (values[next] - values[i]) * fraction;

/** Symmetric half-heights from the stored envelope bytes, in the same pixels as `half`. */
export function bandLayers(rms: number, peak: number, r: number, g: number, b: number, gains: EqGains, half: number,
  out: BandLayers = { ghost: 0, lo: 0, mid: 0, hi: 0 }): BandLayers {
  const bands = bandShares(r, g, b, shares);
  if (!peak || !bands.level) {
    out.ghost = out.lo = out.mid = out.hi = 0;
    return out;
  }
  const height = rms * half / 255;
  out.ghost = peak * half / 255;
  out.hi = height * bands.hi * gains.hi;
  out.mid = out.hi + height * bands.mid * gains.mid;
  out.lo = out.mid + height * bands.lo * gains.lo;
  return out;
}

/** Gains of the plan at the column's unclamped position. The ghost always uses the source envelope. */
export function laneGains(curves: CurveSet | null, side: "out" | "in", u: number, out: EqGains = { lo: 1, mid: 1, hi: 1 }): EqGains {
  if (u < 0 || u > 1 || !curves) {
    const silent = side === "in" ? u < 0 : u > 1;
    out.lo = out.mid = out.hi = silent ? 0 : 1;
    return out;
  }
  const lane = curves[side];
  const index = u * (curves.n - 1);
  const i = Math.floor(index), next = Math.min(i + 1, curves.n - 1), fraction = index - i;
  const volume = curveLevel("volume", sample(lane.volume, i, next, fraction));
  out.lo = volume * curveLevel("eq", sample(lane.eqLo, i, next, fraction));
  out.mid = volume * curveLevel("eq", sample(lane.eqMid, i, next, fraction));
  out.hi = volume * curveLevel("eq", sample(lane.eqHi, i, next, fraction));
  return out;
}
