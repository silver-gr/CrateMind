/**
 * The taste profile's bands: how a stored 1–10 rating reads, and what a press stores.
 * Storage stays 1–10; a stored 0 reads as the lowest band and a stored value is never rewritten.
 *
 * Twin of backend/app/services/taste_profile.py. Both sides are fed
 * backend/tests/taste_profile_vectors.json; keep them in step.
 */

export type BandScale = "energy" | "darkness" | "melody";

export const BAND_SCALES: readonly BandScale[] = ["energy", "darkness", "melody"];

/** What a press on each band stores. */
export const BAND_VALUES: Record<BandScale, readonly number[]> = {
  energy: [2, 4, 6, 8, 10],
  darkness: [2, 4, 6, 8, 10],
  melody: [2, 5, 8],
};

const BAND_TOPS: Record<BandScale, readonly number[]> = {
  energy: [2, 4, 6, 8, 10],
  darkness: [2, 4, 6, 8, 10],
  melody: [3, 6, 10],
};

export function bandCount(scale: BandScale): number {
  return BAND_VALUES[scale].length;
}

/** The 1-based band a stored value reads in; null for no rating. */
export function bandOf(scale: BandScale, value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const tops = BAND_TOPS[scale];
  const at = tops.findIndex((top) => value <= top);
  return at < 0 ? tops.length : at + 1;
}

/** What a press on a band stores. */
export function bandValue(scale: BandScale, band: number): number {
  const value = BAND_VALUES[scale][band - 1];
  if (!Number.isInteger(band) || value === undefined) throw new RangeError(`${scale} has no band ${band}`);
  return value;
}

/** The stored values a band covers. Band 1 starts at 0, so a stored 0 is counted. */
export function bandRange(scale: BandScale, band: number): [number, number] {
  bandValue(scale, band);
  const tops = BAND_TOPS[scale];
  return [band === 1 ? 0 : tops[band - 2] + 1, tops[band - 1]];
}

/** The search term that finds a band's tracks, e.g. "energy:0-2". */
export function bandQuery(scale: BandScale, band: number): string {
  const [lo, hi] = bandRange(scale, band);
  return `${scale}:${lo}-${hi}`;
}

// --- the profile's words (twins of taste_profile.py; the status list is STATUS_VALUES in types.ts) ---

/** The roles a control offers. */
export const ROLE_VALUES = ["opener", "bridge", "reset", "closer"] as const;
/** Roles kept on a track that has one: shown and searchable, never offered. */
export const OLD_ROLE_VALUES = ["peak", "builder", "afterhours"] as const;
export const VOICE_VALUES = ["none", "samples", "vocal"] as const;
/** What the «Ρίσκο για το floor» switch stores: on, and turned off. Empty means not judged. */
export const FLOOR_RISK_VALUES = ["risky", "ok"] as const;

export type RoleValue = (typeof ROLE_VALUES)[number];
export type OldRoleValue = (typeof OLD_ROLE_VALUES)[number];
export type VoiceValue = (typeof VOICE_VALUES)[number];

// --- «Ρίσκο για το floor» (twin of floor_risk in taste_profile.py) ---

/** An old «Ιδιορρυθμία» this high counts as risk while the switch was never set. */
export const RISK_WEIRDNESS_MIN = 7;

type RiskFields = { crowd_risk?: string | null; weirdness?: number | null };

const switchSet = (p: RiskFields) => (FLOOR_RISK_VALUES as readonly string[]).includes(p.crowd_risk ?? "");

/** True only when the switch was never set and an old «Ιδιορρυθμία» counts as risk: the switch shows it as inherited. */
export function floorRiskFromWeirdness(p: RiskFields | null | undefined): boolean {
  return !!p && !switchSet(p) && (p.weirdness ?? 0) >= RISK_WEIRDNESS_MIN;
}

/** Whether a track counts as a risk for the floor: the switch when it was ever set, else the old «Ιδιορρυθμία». */
export function floorRisk(p: RiskFields | null | undefined): boolean {
  if (!p) return false;
  return switchSet(p) ? p.crowd_risk === "risky" : floorRiskFromWeirdness(p);
}
