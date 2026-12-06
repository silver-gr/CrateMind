import { axisLabel, type Axis } from "./labels";
import type { LibraryProfile } from "./prefs";
import { BANDS as TASTE_BANDS, bandRange, type BandScale } from "./tasteProfile";

export type Band = [number, number];

/** One axis of the 5×5 map. `bands` are in display order: cols low→high, rows high→low (high on top). */
/** `names` (DJ only) are the bands' names, in the order of `bands`; therapy's axes show their numbers. */
export type MapAxis = { field: Axis; label: string; legend: string; bands: Band[]; names?: string[] };

export type EnergyMapAxes = { cols: MapAxis; rows: MapAxis; cellQuery(col: Band, row: Band): string };

// Coarse 5×5 bands for the 2D grid (25 exact-count calls).
const BANDS: Band[] = [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]];
const HIGH_TO_LOW: Band[] = [...BANDS].reverse();

/** The DJ profile's five bands of a scale (lib/tasteProfile.ts): the first starts at 0, so a stored 0 is counted. */
function tasteAxis(scale: BandScale, highFirst: boolean): { bands: Band[]; names: string[] } {
  const bands = TASTE_BANDS[scale].map((_, i) => bandRange(scale, i + 1));
  const names = TASTE_BANDS[scale].map(band => band.name);
  return highFirst ? { bands: bands.reverse(), names: names.reverse() } : { bands, names };
}

/** DJ: energy × darkness. Therapy: the circumplex, valence (cols) × arousal (rows). */
export function energyMapAxes(profile: LibraryProfile): EnergyMapAxes {
  if (profile === "therapy") {
    const valence = axisLabel("valence", profile);
    const arousal = axisLabel("energy", profile);
    return {
      cols: { field: "valence", label: valence, legend: `${valence} →`, bands: BANDS },
      rows: { field: "energy", label: arousal, legend: `${arousal} ↑`, bands: HIGH_TO_LOW },
      cellQuery: (c, r) => `valence:${c[0]}-${c[1]} energy:${r[0]}-${r[1]}`,
    };
  }
  return {
    cols: { field: "energy", label: axisLabel("energy", "dj"), legend: "← χαμηλή ενέργεια · υψηλή ενέργεια →", ...tasteAxis("energy", false) },
    rows: { field: "darkness", label: "Σκοτάδι", legend: "↑ βαθύ σκοτάδι", ...tasteAxis("darkness", true) },
    cellQuery: (c, r) => `energy:${c[0]}-${c[1]} darkness:${r[0]}-${r[1]}`,
  };
}

export function energyMapTitle(profile: LibraryProfile): string {
  return profile === "therapy" ? "Χάρτης συναισθήματος" : "Χάρτες ενέργειας";
}
