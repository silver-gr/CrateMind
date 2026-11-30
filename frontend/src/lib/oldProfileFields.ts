// «Παλιά πεδία»: the values a track still holds in fields the DJ profile no longer asks for. They stay stored, backed
// up and searchable; the editors only show them. Nothing here writes.
import { valueLabel } from "./labels";
import { FLOOR_RISK_VALUES, VOICE_VALUES, floorRiskFromWeirdness, roleParts } from "./tasteProfile";
import type { TagKeyAction } from "./tagKeys";
import type { Profile } from "./types";

export type OldField = {
  key: keyof Profile;
  label: string;
  value: string;
  /** Why the stored value still changes a result; null when nothing reads it. Only such a row offers «Καθάρισμα». */
  counts: string | null;
};

export const OLD_FIELDS_TITLE = "Παλιά πεδία";
export const OLD_FIELDS_NOTE = "Τιμές από πεδία που η εφαρμογή δεν ζητά πια. Μένουν αποθηκευμένες και βρίσκονται με την αναζήτηση.";

const yesNo = (value: boolean) => (value ? "ναι" : "όχι");

type Row = {
  key: keyof Profile;
  label: string;
  text?: (value: never, profile: Partial<Profile>) => string;
  /** Left out even with a value (a value the new controls show themselves). */
  skip?: (value: never) => boolean;
  counts?: (value: never, profile: Partial<Profile>) => string | null;
};

const text = (value: string) => valueLabel(value);

// Exactly what still changes a result: the floor-risk rule, the recommender's bridge bonus while the track has no role
// (recommender.bridge_role) and Auto's preset (both transition_role), and Auto's reason line (the cut switches).
// Nothing reads the tempo-bridge number any more.
const lower = (stored: string | null | undefined) => roleParts(stored).map(part => part.toLowerCase());

function transitionRoleCounts(value: string, profile: Partial<Profile>): string | null {
  const parts = lower(value);
  const clauses: string[] = [];
  if (parts.includes("bridge") && roleParts(profile.set_role).length === 0) {
    clauses.push("μετρά ως «γέφυρα» στις προτάσεις, όσο το track δεν έχει ρόλο");
  }
  if (parts.includes("safe_blend") || parts.includes("dramatic_cut")) clauses.push("μετρά στην επιλογή του Αυτόματου");
  return clauses.length ? clauses.join(" · ") : null;
}

const ROWS: Row[] = [
  { key: "intensity", label: "Ένταση" },
  { key: "chaos_level", label: "Χάος" },
  { key: "mixability", label: "Mixability" },
  { key: "confidence", label: "Σιγουριά" },
  { key: "weirdness", label: "Ιδιορρυθμία",
    counts: (_value, profile) => (floorRiskFromWeirdness(profile) ? "μετρά ως ρίσκο για το floor" : null) },
  { key: "breakdown_profile", label: "Διάλειμμα", text },
  { key: "bpm_jump_tolerance", label: "Ανοχή σε άλμα BPM", text },
  { key: "dramatic_transition_candidate", label: "Δραματικό", text: yesNo },
  { key: "can_cut_into", label: "Δέχεται cut-in", text: yesNo,
    counts: (value: boolean) => (value ? "δίνει στο Αυτόματο τον λόγο «το προφίλ επιτρέπει cut»" : null) },
  { key: "can_cut_out_of", label: "Βγαίνει με cut-out", text: yesNo,
    counts: (value: boolean) => (value ? "δίνει στο Αυτόματο τον λόγο «το προφίλ επιτρέπει cut»" : null) },
  { key: "transition_role", label: "Ρόλος μετάβασης", text: (value: string) => roleParts(value).map(valueLabel).join(", "),
    counts: transitionRoleCounts },
  { key: "tempo_bridge_score", label: "Γέφυρα tempo" },
  { key: "groove_type", label: "Groove", text },
  { key: "drop_profile", label: "Drop", text },
  { key: "bassline_type", label: "Bassline", text },
  { key: "lead_character", label: "Lead", text },
  { key: "festival_time", label: "Ώρα festival", text },
  { key: "ritual_factor", label: "Τελετουργικό", text },
  { key: "vocal_density", label: "Φωνή (παλιά τιμή)", skip: (value: string) => (VOICE_VALUES as readonly string[]).includes(value) },
  { key: "crowd_risk", label: "Ρίσκο για το floor (παλιά τιμή)", skip: (value: string) => (FLOOR_RISK_VALUES as readonly string[]).includes(value) },
];

/**
 * The retired fields a profile holds a value in, in a fixed order, with Greek labels. Not listed: valence (therapy's),
 * `human_confirmed`, and the older roles in `set_role` (the role group prints those).
 */
export function oldProfileFields(profile: Partial<Profile> | null | undefined): OldField[] {
  if (!profile) return [];
  const out: OldField[] = [];
  for (const row of ROWS) {
    const value = profile[row.key];
    if (value == null || value === "") continue;
    if (row.skip?.(value as never)) continue;
    const shown = row.text ? row.text(value as never, profile) : String(value);
    if (!shown) continue;
    out.push({ key: row.key, label: row.label, value: shown, counts: row.counts?.(value as never, profile) ?? null });
  }
  return out;
}

/** «Καθάρισμα»: the one field written to empty (never to «όχι», never anything else). */
export function clearOldField(field: Pick<OldField, "key" | "label">): TagKeyAction {
  return { patch: { [field.key]: null }, label: `${field.label.toLocaleLowerCase("el")} καθαρίστηκε`, optimistic: false };
}
