/**
 * The taste profile's bands: how a stored 1–10 rating reads, and what a press stores.
 * Storage stays 1–10; a stored 0 reads as the lowest band and a stored value is never rewritten.
 *
 * Twin of backend/app/services/taste_profile.py. Both sides are fed
 * backend/tests/taste_profile_vectors.json (and melody_texture_vectors.json for `texturePair`); keep them in step.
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

/**
 * Whether two stored «Μελωδία» values are both «υφή» (band 1). An unrated side is never a pair.
 * Twin of `texture_pair`; both sides are fed backend/tests/melody_texture_vectors.json.
 */
export function texturePair(a: number | null | undefined, b: number | null | undefined): boolean {
  return bandOf("melody", a) === 1 && bandOf("melody", b) === 1;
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

// --- the words: band names and one-line meanings (informal singular) ---
// The one place they are written: the controls, the tooltips and «Λεξικό όρων» all read them from here.
// This file must not import labels.ts (labels.ts builds its role labels from here).

export type Band = { name: string; meaning: string };

export const BANDS: Record<BandScale, readonly Band[]> = {
  energy: [
    { name: "ηρεμία", meaning: "Αφήνει το floor να ξεκουραστεί ή να σταματήσει: εισαγωγή χωρίς beat, interlude, κομμάτι σε μισό tempo. Σπάνιο στα χορευτικά." },
    { name: "ζέσταμα", meaning: "Κρατά το floor σε κίνηση χωρίς να το σπρώχνει· πιο μαλακό απ' ό,τι είναι συνήθως το είδος του." },
    { name: "ροή", meaning: "Η σταθερή ορμή του είδους του· μπορείς να την κρατήσεις μια ώρα." },
    { name: "ώθηση", meaning: "Ανεβάζει το floor πάνω από αυτό το σταθερό επίπεδο." },
    { name: "αιχμή", meaning: "Το πιο σκληρό που φτάνει το είδος του· ένα set έχει λίγα τέτοια." },
  ],
  darkness: [
    { name: "καθόλου", meaning: "Τίποτα σκοτεινό: φωτεινό, ζεστό ή απλώς ουδέτερο." },
    { name: "λίγο", meaning: "Μια σοβαρή ή σφιγμένη άκρη, αλλά όχι σκοτεινό κομμάτι." },
    { name: "αρκετό", meaning: "Καθαρά σκοτεινό: στριμμένο, νυχτερινό." },
    { name: "πολύ", meaning: "Σκοτεινό από την αρχή ως το τέλος: βαρύ, απειλητικό." },
    { name: "βαθύ σκοτάδι", meaning: "Ψυχρό, δαιμονικό, σαν ταινία τρόμου." },
  ],
  melody: [
    { name: "υφή", meaning: "Μπάσο μίας νότας και χωρίς τονικά pads ή leads: θόρυβοι, κρουστά, FX. Το key σχεδόν δεν μετρά." },
    { name: "μοτίβα", meaning: "Λίγα τονικά μέρη: μπάσο που κινείται ανάμεσα σε νότες, σύντομα riffs, ένα pad πού και πού." },
    { name: "μελωδικό", meaning: "Μελωδία, συγχορδίες ή μπάσο που περπατά πάνω σε νότες κρατούν το κομμάτι. Το key μετρά." },
  ],
};

export const SCALE_MEANING: Record<BandScale, string> = {
  energy: "Τι κάνει το κομμάτι σε ένα floor που ήδη χορεύει στο είδος του. Βαθμολόγησέ το σε σχέση με το είδος του, όχι με όλη τη συλλογή.",
  darkness: "Πόσο σκοτάδι έχει το κομμάτι, στην ίδια κλίμακα για όλα τα είδη. Το «καθόλου» καλύπτει και το φωτεινό και το ουδέτερο.",
  melody: "Πόσο τονικό υλικό έχει το κομμάτι: μελωδίες, συγχορδίες και μπάσο που αλλάζει νότες.",
};

export const STATUS_FIELD_MEANING = "Πόσο δοκιμασμένο είναι το κομμάτι για σένα.";

/** One line per status (types.ts STATUS_VALUES). */
export const STATUS_MEANING: Record<string, string> = {
  unknown: "Δεν το έχεις κρίνει ακόμη.",
  testing: "Το διάλεξες για να το δοκιμάσεις σε set.",
  approved: "Δουλεύει, το παίζεις.",
  weapon: "Δοκιμασμένο, ανεβάζει κάθε floor.",
  retired: "Δούλεψε κάποτε, το ξεκουράζεις για τώρα.",
  avoid: "Δεν δουλεύει, μην το παίξεις.",
};

export const ROLE_FIELD_MEANING = "Μόνο για κομμάτι με ειδική δουλειά, που η ενέργεια δεν τη λέει. Ένα συνηθισμένο κομμάτι μένει χωρίς ρόλο.";

export const ROLE_LABEL: Record<RoleValue, string> = {
  opener: "άνοιγμα",
  bridge: "γέφυρα",
  reset: "ανάσα",
  closer: "κλείσιμο",
};

export const ROLE_MEANING: Record<RoleValue, string> = {
  opener: "Ξεκινά ένα set: αφήνει χώρο, έχει μακριά είσοδο.",
  bridge: "Περνά ένα set από ένα είδος, tempo ή διάθεση σε άλλο.",
  reset: "Σχεδιασμένη ανάσα μετά από κορύφωση· το floor μένει.",
  closer: "Κλείνει ένα set.",
};

export const OLD_ROLE_LABEL: Record<OldRoleValue, string> = {
  peak: "κορύφωση",
  builder: "χτίσιμο",
  afterhours: "afterhours",
};

/** The roles in a stored `set_role` (a comma-separated list). Twin of role_parts in taste_profile.py. */
export function roleParts(stored: string | null | undefined): string[] {
  return (stored ?? "").split(",").map(part => part.trim()).filter(Boolean);
}

/** The stored roles no control offers any more, in Greek («κορύφωση»); null when every stored role is an offered one. */
export function oldRoleText(stored: string | null | undefined): string | null {
  const old = roleParts(stored).filter(part => !(ROLE_VALUES as readonly string[]).includes(part));
  return old.length ? old.map(part => OLD_ROLE_LABEL[part as OldRoleValue] ?? part).join(", ") : null;
}

export const OLD_ROLE_MEANING = "Δεν προσφέρεται πια. Μένει στο κομμάτι και στην αναζήτηση· ένας νέος ρόλος τον αντικαθιστά.";

export const VOICE_FIELD_MEANING = "Αν το κομμάτι έχει φωνή. Προαιρετικό.";

export const VOICE_LABEL: Record<VoiceValue, string> = {
  none: "χωρίς φωνή",
  samples: "ομιλία / samples",
  vocal: "φωνητικό",
};

export const VOICE_MEANING: Record<VoiceValue, string> = {
  none: "Καθόλου φωνή.",
  samples: "Ομιλία ή samples από ταινίες.",
  vocal: "Μια φωνή που τραγουδά ή ψέλνει κρατά το κομμάτι.",
};

/** The short chip a set row or a recommendation card shows for a voice; nothing for «χωρίς φωνή», no value or an old word. */
export function voiceChip(voice: string | null | undefined): string | null {
  if (voice === "vocal") return "φωνητικό";
  if (voice === "samples") return "ομιλία";
  return null;
}

export const FLOOR_RISK_LABEL = "Ρίσκο για το floor";
export const FLOOR_RISK_MEANING = "Μπορεί να χωρίσει ή να αδειάσει ένα floor· το παίζεις μόνο για το σωστό κοινό.";

/** Beside the switch while it was never set and an old «Ιδιορρυθμία» counts (floorRiskFromWeirdness). */
export function floorRiskInheritedText(weirdness: number): string {
  return `Μετρά ως ρίσκο από την παλιά «Ιδιορρυθμία» (${weirdness}), μέχρι να διαλέξεις.`;
}

/** The editors' four groups. */
export const GROUP_LABEL = {
  fast: "Γρήγορη βαθμολογία",
  role: "Ρόλος και υποείδος",
  optional: "Προαιρετικά",
  measured: "Μετρημένα",
} as const;

/** The name of the band a stored value reads in; null for no rating. */
export function bandName(scale: BandScale, value: number | null | undefined): string | null {
  const band = bandOf(scale, value);
  return band == null ? null : BANDS[scale][band - 1].name;
}

/** One bar per band for a histogram: the band's name, its count and the search that finds its tracks. */
export function bandBars(scale: BandScale, counts: readonly number[]): { label: string; value: number; query: string }[] {
  return BANDS[scale].map((band, i) => ({ label: band.name, value: counts[i] ?? 0, query: bandQuery(scale, i + 1) }));
}

/** The search behind a bar's label (a band's name); null for a label that is no band. */
export function bandBarQuery(scale: BandScale, label: string): string | null {
  const at = BANDS[scale].findIndex(band => band.name === label);
  return at < 0 ? null : bandQuery(scale, at + 1);
}

/**
 * One bar per role for a histogram of `role:<code>` counts: every offered role, an older one only when it has tracks.
 * Labels are the Greek names; `code` is what the search takes.
 */
export function roleBars(counts: Readonly<Record<string, number>>): { label: string; value: number; code: string }[] {
  const offered = ROLE_VALUES.map(code => ({ label: ROLE_LABEL[code], value: counts[code] ?? 0, code: code as string }));
  const old = OLD_ROLE_VALUES.filter(code => (counts[code] ?? 0) > 0)
    .map(code => ({ label: OLD_ROLE_LABEL[code], value: counts[code], code: code as string }));
  return [...offered, ...old];
}

/** What a meter says for a value: «—», the band's name, or the name with an older stored value that is not the band's own. */
export function bandCaption(scale: BandScale, value: number | null | undefined): string {
  const band = bandOf(scale, value);
  if (band == null || value == null) return "—";
  const name = BANDS[scale][band - 1].name;
  return value === bandValue(scale, band) ? name : `${name} · αποθηκευμένη τιμή ${value}`;
}
