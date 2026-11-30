import { axisLabel } from "./labels";
import { getPref, type LibraryProfile } from "./prefs";
import type { Profile } from "./types";

/** `min` defaults to 0; valence is 1–10 and the API refuses 0. */
export type NumField = { key: keyof Profile; label: string; max: number; min?: number };

/** The numeric sliders of the profile editors. Therapy: arousal and valence first, no darkness. */
export function numFields(profile: LibraryProfile = getPref("libraryProfile")): NumField[] {
  const rest: NumField[] = [
    { key: "melody", label: "Μελωδία", max: 10 },
    { key: "weirdness", label: "Ιδιορρυθμία", max: 10 },
    { key: "chaos_level", label: "Χάος", max: 10 },
    { key: "mixability", label: "Mixability", max: 5 },
    { key: "confidence", label: "Σιγουριά", max: 5 },
  ];
  const energy: NumField = { key: "energy", label: axisLabel("energy", profile), max: 10 };
  const intensity: NumField = { key: "intensity", label: "Ένταση", max: 10 };
  return profile === "therapy"
    ? [energy, { key: "valence", label: axisLabel("valence", profile), min: 1, max: 10 }, intensity, ...rest]
    : [energy, intensity, { key: "darkness", label: axisLabel("darkness", profile), max: 10 }, ...rest];
}

/**
 * The fields of an editor's draft that differ from the profile it was loaded with: what a save sends.
 * A field emptied over a stored value is included (as null); a missing field and null are equal;
 * fields only the loaded profile has are left alone.
 */
const NEVER_SENT: ReadonlySet<string> = new Set(["track_id", "updated_at"]);  // the row's own, served with the profile

export function changedProfileFields(draft: Partial<Profile>, base: Partial<Profile> | null): Partial<Profile> {
  const changed: Record<string, unknown> = {};
  for (const key of Object.keys(draft) as (keyof Profile)[]) {
    if (NEVER_SENT.has(key)) continue;
    const next = draft[key] ?? null;
    if (next !== (base?.[key] ?? null)) changed[key] = next;
  }
  return changed as Partial<Profile>;
}
