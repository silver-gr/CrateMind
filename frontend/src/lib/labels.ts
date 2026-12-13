import { getPref, type LibraryProfile } from "./prefs";
import { BANDS, OLD_ROLE_LABEL, ROLE_LABEL } from "./tasteProfile";

export type Axis = "energy" | "darkness" | "valence";

const AXIS_LABELS: Record<LibraryProfile, Record<Axis, string>> = {
  dj: { energy: "Ενέργεια", darkness: "Σκοτεινότητα", valence: "Σθένος" },
  therapy: { energy: "Διέγερση", darkness: "Σκοτεινότητα", valence: "Συναισθηματικό σθένος" },
};

/** The shared numeric axes: in therapy energy is arousal («Διέγερση»). */
export function axisLabel(axis: Axis, profile: LibraryProfile = getPref("libraryProfile")): string {
  return AXIS_LABELS[profile][axis];
}

const THERAPY_STATUS_LABELS: Record<string, string> = {
  unknown: "Αταξινόμητο",
  testing: "Υπό δοκιμή",
  approved: "Εγκεκριμένο",
  retired: "Αποσυρμένο",
  avoid: "Αποφυγή",
};

const EDITOR_STATUSES = ["testing", "approved", "weapon", "avoid"] as const;

/** The statuses offered by editors; therapy has no "weapon". */
export function statusValues(profile: LibraryProfile = getPref("libraryProfile")): (typeof EDITOR_STATUSES)[number][] {
  return profile === "therapy" ? EDITOR_STATUSES.filter(status => status !== "weapon") : [...EDITOR_STATUSES];
}

/** The status an editor shows as selected: therapy has no "weapon", so a DJ weapon shows as approved. */
export function editorStatus(status?: string | null, profile: LibraryProfile = getPref("libraryProfile")): string {
  if (!status) return "";
  return profile === "therapy" && status === "weapon" ? "approved" : status;
}

/** True when writing `next` would only restate what the editor already shows: in therapy that would erase a DJ weapon. */
export function writesOnlyShownStatus(
  current: string | null | undefined, next: string | null | undefined, profile: LibraryProfile = getPref("libraryProfile"),
): boolean {
  return !!next && current !== next && editorStatus(current, profile) === next;
}

const STATUS_LABELS: Record<string, string> = {
  unknown: "άγνωστο",
  testing: "δοκιμή",
  approved: "εγκεκριμένο",
  weapon: "banger",
  retired: "αποσυρμένο",
  avoid: "απόφυγε",
};

const FIELD_LABELS: Record<string, string> = {
  energy: "ενέργεια",
  intensity: "ένταση",
  darkness: "σκοτεινότητα",
  melody: "μελωδία",
  weirdness: "ιδιορρυθμία",
  chaos_level: "χάος",
  mixability: "mixability",
  confidence: "σιγουριά",
  role: "ρόλος",
  vocal: "φωνή",
  crowd: "ρίσκο για το floor",
  transition: "ρόλος μετάβασης",
  substyle: "υποείδος",
  break: "break",
  tolerance: "ανοχή",
  status: "κατάσταση",
  artist: "καλλιτέχνης",
  artist_scene: "σκηνή καλλιτέχνη",
  artist_subgenre: "subgenre καλλιτέχνη",
  artist_confidence: "σιγουριά καλλιτέχνη",
  artist_review: "έλεγχος καλλιτέχνη",
  not_recent: "όχι πρόσφατα",
  played_recently: "πρόσφατα παιγμένο",
  lufs: "LUFS",
  duration: "διάρκεια",
  quality: "ποιότητα",
  cutoff: "αποκοπή",
};

const VALUE_LABELS: Record<string, string> = {
  "goa": "Goa Trance",
  "psytrance": "Psytrance",
  "prog-psy": "Prog-psy",
  "full-on": "Full-On",
  "morning-full-on": "Morning Full-On",
  "night-full-on": "Night Full-On",
  "twilight": "Twilight",
  "forest": "Forest",
  "darkpsy": "Darkpsy",
  "hi-tech": "Hi-Tech",
  "psycore": "Psycore",
  "suomi": "Suomi",
  "zenonesque": "Zenonesque",
  untagged: "χωρίς χαρακτηρισμό",
  weapons: "bangers",
  approved: "εγκεκριμένα",
  weapon: "banger",
  missing: "λείπει",
  never_played: "δεν παίχτηκε ποτέ",
  no_energy: "χωρίς ενέργεια",
  needs_downbeat: "χρειάζεται downbeat",
  dramatic: "δραματικό",
  can_cut_into: "δέχεται cut-in",
  can_cut_out_of: "βγαίνει με cut-out",
  testing: "δοκιμή",
  // «Ρόλος στο set»: the four offered and the three older ones, written once in tasteProfile.ts.
  ...ROLE_LABEL,
  ...OLD_ROLE_LABEL,
  afterglow: "afterglow",
  // transition_role: no screen sets it; shown among a track's older fields.
  safe_blend: "ασφαλές blend",
  dramatic_cut: "δραματικό cut",
  native: "φυσικό",
  can_push_up: "ανεβαίνει",
  can_push_down: "κατεβαίνει",
  do_not_warp: "χωρίς warp",
  huge: "μεγάλο",
  "no break": "χωρίς break",
  "short break": "σύντομο break",
  "long melodic break": "μεγάλο μελωδικό break",
  fakeout: "fakeout",
  cinematic: "κινηματογραφικό",
};

const JOB_STATUS_LABELS: Record<string, string> = {
  pending: "Σε αναμονή",
  running: "Τρέχει",
  done: "Ολοκληρώθηκε",
  error: "Σφάλμα",
};

const JOB_KIND_LABELS: Record<string, string> = {
  scan: "Σάρωση",
  names: "Καθαρισμός ονομάτων",
  fingerprint: "Fingerprint",
  duplicate_scan: "Διπλότυπα",
  analyze: "Ανάλυση",
  artist_enrich: "Εμπλουτισμός καλλιτεχνών",
  djay_import: "Import beatgrid djay",
};

export function statusLabel(
  status?: string | null, profile: LibraryProfile = getPref("libraryProfile"), form: "full" | "short" = "full",
): string {
  if (!status) return "";
  const key = editorStatus(status, profile);
  if (form === "short") {
    if (key === "weapon") return "BANGER";
    if (profile === "therapy" && key === "approved") return "Έγκριση";
  }
  return (profile === "therapy" ? THERAPY_STATUS_LABELS[key] : STATUS_LABELS[key]) ?? valueLabel(key);
}

export function fieldLabel(field: string, profile: LibraryProfile = getPref("libraryProfile")): string {
  if (field === "energy" || field === "darkness" || field === "valence") return axisLabel(field, profile).toLocaleLowerCase("el");
  return FIELD_LABELS[field] ?? field;
}

export function valueLabel(value?: string | null): string {
  if (!value) return "";
  return VALUE_LABELS[value] ?? value.replace(/_/g, " ");
}

export function jobStatusLabel(status?: string | null): string {
  if (!status) return "";
  return JOB_STATUS_LABELS[status] ?? valueLabel(status);
}

export function jobKindLabel(kind?: string | null): string {
  if (!kind) return "";
  return JOB_KIND_LABELS[kind] ?? valueLabel(kind);
}

const ENERGY_FIT: Record<string, string> = { near: "κοντά", ok: "οκ", off: "εκτός" };
const energyBand = (band: string) => BANDS.energy[Number(band) - 1].name;

export function translateRecommendationReason(reason: string): string {
  const prefix = reason.match(/^([+-]\s*)/)?.[1] ?? "";
  const body = reason.slice(prefix.length);
  const intoB = body.startsWith("→ into B ");
  const originalText = intoB ? body.slice("→ into B ".length) : body;
  // Round only displayed tempo values, leaving energy, scores and stored BPM intact.
  const text = /^BPM (?:close|near|reachable|far|between A and B|off the A-B path)(?: at (?:half|double) tempo)?:/i.test(originalText)
    ? originalText.replace(/\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi, value => {
      const bpm = Number(value);
      return Number.isFinite(bpm) ? String(Math.round(bpm)) : value;
    })
    : originalText;
  let translated = text
    // A half or double tempo match: translate the plain reason, then say at which tempo it fits.
    .replace(/^(BPM [^:]+) at (half|double) tempo: (.+)$/i, (_, fit: string, fold: string, path: string) =>
      `${fit}: ${path} (στο ${fold.toLowerCase() === "half" ? "μισό" : "διπλό"} tempo)`)
    // «Μελωδία» weighs the key (the suffix follows any uncertain-key note, so both can stand on one line).
    .replace(/^(key .+) \(texture: both\)$/i, "$1 (και τα δύο «υφή»: το key μετρά λίγο)")
    .replace(/^(key .+) \(texture: one\)$/i, "$1 (το ένα «υφή»: το key μετρά λιγότερο)")
    .replace(/^(key .+?) \(uncertain key\)( \(.+\))?$/i, "$1 (αβέβαιο key)$2")
    .replace(/^key match (.+)$/i, "ταιριαστό key $1")
    .replace(/^key adjacent (.+)$/i, "γειτονικό key $1")
    .replace(/^key relative (.+)$/i, "σχετικό key $1")
    .replace(/^key clash (.+)$/i, "σύγκρουση key $1")
    .replace(/^style match (.+)$/i, "ίδιο είδος: $1")
    .replace(/^style near (.+?)->(.+)$/i, "κοντινό είδος: $1 → $2")
    .replace(/^BPM between A and B: (.+)$/i, (_, path: string) => `BPM ανάμεσα σε A και B: ${path.replace(/->/g, "→")}`)
    .replace(/^BPM off the A-B path: (.+)$/i, (_, path: string) => `BPM εκτός διαδρομής A→B: ${path.replace(/->/g, "→")}`)
    .replace(/^BPM close: (.+)$/i, "BPM πολύ κοντά: $1")
    .replace(/^BPM near: (.+)$/i, "BPM κοντά: $1")
    .replace(/^BPM reachable: (.+)$/i, "BPM εφικτό: $1")
    .replace(/^BPM far: (.+)$/i, "BPM μακριά: $1")
    // The energy fit names bands (1-5): the candidate's, and the target the direction or the request set.
    .replace(/^energy band on target: ([1-5])$/i, (_, target: string) => `ενέργεια στον στόχο: ${energyBand(target)}`)
    .replace(/^energy band (near|ok|off): ([1-5]) vs ([1-5])$/i, (_, fit: string, band: string, target: string) =>
      `ενέργεια ${ENERGY_FIT[fit.toLowerCase()]}: ${energyBand(band)} (στόχος ${energyBand(target)})`)
    .replace(/^darkness step ([1-5])->([1-5])$/i, (_, from: string, to: string) =>
      `άλμα σκοτεινότητας: ${BANDS.darkness[Number(from) - 1].name} → ${BANDS.darkness[Number(to) - 1].name}`)
    .replace(/^role match: (.+)$/i, "ταιριαστός ρόλος: $1")
    // «Παρόμοιος ήχος» (recommender.py SOUND_WEIGHT): the candidate's sound is far nearer, or far farther, than the others'.
    .replace(/^similar sound$/i, "παρόμοιος ήχος")
    .replace(/^different sound$/i, "διαφορετικός ήχος")
    .replace(/^weapon$/i, "banger")
    .replace(/^approved$/i, "εγκεκριμένο")
    .replace(/^testing$/i, "δοκιμή")
    .replace(/^bridge candidate$/i, "υποψήφια γέφυρα")
    .replace(/^breather role$/i, "ρόλος «ανάσα»")
    .replace(/^played recently$/i, "παίχτηκε πρόσφατα")
    .replace(/^fresh \(never played\)$/i, "φρέσκο, δεν παίχτηκε ποτέ")
    .replace(/^weirdness (.+) > max (.+)$/i, "ιδιορρυθμία $1 > μέγιστο $2")
    .replace(/^noted A→this worked:(.*)$/i, "σημείωση A→αυτό δούλεψε:$1")
    .replace(/^noted this→B worked:(.*)$/i, "σημείωση αυτό→B δούλεψε:$1");
  // Camelot codes read «6A», never «6a»; a move between two keys gets the arrow the tempo paths use.
  if (/^key /i.test(text)) translated = translated.replace(/\b(\d{1,2})([ab])\b/g, (_, n: string, l: string) => n + l.toUpperCase()).replace(/->/g, "→");
  if (intoB) translated = `→ προς B ${translated}`;
  return `${prefix}${translated}`;
}

const IDENTITY_ANCHOR: Record<string, string> = {
  manual_identity_confirmation: "χειροκίνητη επιβεβαίωση",
  existing_manual_review: "προηγούμενος χειροκίνητος έλεγχος",
  legacy_confirmed_manual_review: "παλαιότερος χειροκίνητος έλεγχος",
  existing_exact_metadata: "ίδια μεταδεδομένα",
  identity_v1_guarded_high_confidence: "αυτόματη σύνδεση υψηλής εμπιστοσύνης",
  cleanup_policy_high_confidence: "αυτόματη σύνδεση υψηλής εμπιστοσύνης",
  cleanup_download_provenance: "λήψη από τα SoundCloud Likes",
  existing_rejection: "προηγούμενη απόρριψη",
};

/** Why a candidate already has an identity decision; never the raw acceptance-method key. */
export function identityAnchorLabel(anchor: { method?: string; status?: string }): string {
  if (anchor.status === "rejected") return "προηγούμενη απόρριψη";
  return IDENTITY_ANCHOR[anchor.method ?? ""] ?? "υπάρχουσα απόφαση";
}

/** The fallback of `identityConflictLabel`, for a code this file does not know yet. */
export const IDENTITY_CONFLICT_OTHER = "Άλλη διαφορά";
const IDENTITY_CONFLICT: Record<string, string> = {
  human_rejection: "Την έχεις απορρίψει ως διαφορετική ηχογράφηση",
  historical_rejection: "Παλαιότερη απόρριψη",
  previously_rejected: "Παλαιότερη απόρριψη",
  contradictory_isrc: "Διαφορετικό ISRC",
  version_mismatch: "Διαφορετική έκδοση",
  remixer_mismatch: "Διαφορετικός remixer",
  duration_conflict: "Διαφορετική διάρκεια",
  media_type_conflict: "Διαφορετικό είδος υλικού",
  non_music_identity: "Δεν είναι μουσικό κομμάτι",
  supplemental_artist_contradicts_primary: "Ο επιπλέον καλλιτέχνης δεν ταιριάζει με τον κύριο",
  artist_conflict: "Διαφορετικός καλλιτέχνης",
  inactive_asset: "Παλιά ή αποσυρμένη τοπική εγγραφή",
};

/** Why two records cannot be, or were not, linked: the backend's conflict code in Greek, never the code itself.
 *  The codes come from `score_candidate` (identity_matching.py) and `comparison` (manual_identity.py);
 *  tests/identityLabels.test.ts reads both files and fails on a code without a label here. */
export function identityConflictLabel(code: string): string {
  return IDENTITY_CONFLICT[code] ?? IDENTITY_CONFLICT_OTHER;
}

/** The fallback of `identityReasonLabel`. */
export const IDENTITY_REASON_OTHER = "Χρειάζεται ο δικός σου έλεγχος.";
const IDENTITY_REASON: Record<string, string> = {
  "Near-tied source representations already share one recording.": "Οι κοντινές προτάσεις ανήκουν ήδη στην ίδια ηχογράφηση.",
  "Near-tied candidates require human review.": "Υπάρχουν πολλές κοντινές προτάσεις· χρειάζεται ο δικός σου έλεγχος.",
  "Automatic confidence/margin criteria were not met; human review is allowed.":
    "Η βαθμολογία δεν έφτασε για αυτόματη σύνδεση· μπορείς να τη συνδέσεις εσύ.",
};

/** Why a pair was left for a hand decision (`automatic_reasons` of the comparison), in Greek. */
export function identityReasonLabel(reason: string): string {
  return IDENTITY_REASON[reason] ?? IDENTITY_REASON_OTHER;
}

export function translateDuplicateReason(reason: string): string {
  return reason
    .replace(/^exact: identical quick_hash$/i, "ακριβές: ίδιο quick_hash")
    .replace(/^metadata: same artist\/title, similar duration — review$/i, "metadata: ίδιος καλλιτέχνης/τίτλος, παρόμοια διάρκεια — έλεγχος")
    .replace(/^audio: same recording by fingerprint — review$/i, "ήχος: ίδια ηχογράφηση (αποτύπωμα ήχου, π.χ. preview και πλήρες) — έλεγχος");
}

const API_ERROR_LABELS: Record<string, string> = {
  "track not found": "Το κομμάτι δεν βρέθηκε",
  "set not found": "Το set δεν βρέθηκε",
  "track not in set": "Το κομμάτι δεν ανήκει στο set",
  "cue not found": "Το cue δεν βρέθηκε",
  "tag not found": "Το tag δεν βρέθηκε",
  "assignment not found": "Το κομμάτι δεν έχει αυτό το tag",
  "artist not found": "Ο καλλιτέχνης δεν βρέθηκε",
  "artwork not found": "Δεν υπάρχει εξώφυλλο",
  "beatgrid not found": "Δεν υπάρχει beatgrid",
  "group not found": "Η ομάδα διπλοτύπων δεν βρέθηκε",
  "job not found": "Η εργασία δεν βρέθηκε",
  "saved search not found": "Το crate δεν βρέθηκε",
  "detail waveform unavailable": "Η κυματομορφή δεν είναι διαθέσιμη",
  "audio file no longer present on disk": "Το αρχείο ήχου δεν υπάρχει πια στον δίσκο",
  "cue position exceeds track duration (100ms tolerance)": "Η θέση του cue είναι μετά το τέλος του κομματιού",
  "downbeat exceeds track duration": "Το downbeat είναι μετά το τέλος του κομματιού",
  "downbeat must be a finite time >= 0": "Το downbeat πρέπει να είναι χρόνος από 0 και πάνω",
  "out_anchor_s exceeds track duration": "Το σημείο εξόδου είναι μετά το τέλος του κομματιού",
  "in_anchor_s exceeds track duration": "Το σημείο εισόδου είναι μετά το τέλος του κομματιού",
  "out_anchor_s must be a finite time >= 0": "Το σημείο εξόδου πρέπει να είναι χρόνος από 0 και πάνω",
  "in_anchor_s must be a finite time >= 0": "Το σημείο εισόδου πρέπει να είναι χρόνος από 0 και πάνω",
  "no tracks to export": "Δεν υπάρχουν κομμάτια για export",
  "markdown export requires set_id": "Το export Markdown χρειάζεται ένα set",
  "provide tag_id or name": "Διάλεξε ένα tag ή γράψε όνομα",
  "artist comparison not found.": "Η σύγκριση καλλιτέχνη δεν βρέθηκε",
  // Hand links between two records (manual_identity.py) and their catalog mirror (identity_sync.py).
  "unknown source identity": "Η εγγραφή δεν βρέθηκε στη συλλογή",
  "comparison changed. refresh before confirming.": "Η σύγκριση άλλαξε στο μεταξύ. Πάτησε «Ανανέωση σύγκρισης» και δοκίμασε ξανά",
  "comparison changed; refresh.": "Η σύγκριση άλλαξε στο μεταξύ. Πάτησε «Ανανέωση σύγκρισης» και δοκίμασε ξανά",
  "an isrc override applies only to a contradictory_isrc conflict.": "Η αιτιολόγηση χρειάζεται μόνο όταν οι πηγές έχουν διαφορετικό ISRC",
  "choose which existing metadata to display; identity and metadata are separate.": "Διάλεξε ποια στοιχεία θα εμφανίζονται στη συλλογή",
  "undo the accepted identity edge before rejecting it.": "Οι δύο πηγές είναι ήδη συνδεδεμένες. Αναίρεσε πρώτα τη σύνδεση",
  "this control only undoes manual identity links created here.": "Αυτή η σύνδεση δεν αναιρείται από εδώ",
  "identity decision saved; catalog mirror failed. retry to reconcile the pending decision.":
    "Η απόφαση αποθηκεύτηκε, αλλά ο κατάλογος δεν ενημερώθηκε ακόμα. Θα ενημερωθεί στην επόμενη σύνδεση ή σάρωση",
  "catalog mirror saved; identity acknowledgment failed. retry to reconcile the pending decision.":
    "Η απόφαση αποθηκεύτηκε, αλλά η ενημέρωση δεν έκλεισε ακόμα. Θα κλείσει στην επόμενη σύνδεση ή σάρωση",
  "the accepted soundcloud source observation is unavailable.": "Τα αποθηκευμένα στοιχεία της εγγραφής SoundCloud δεν είναι διαθέσιμα",
  "the identity decision changed before its catalog mirror completed. refresh the comparison.":
    "Η απόφαση άλλαξε στο μεταξύ. Πάτησε «Ανανέωση σύγκρισης» και δοκίμασε ξανά",
  "new finding is not ready.": "Το νέο εύρημα δεν είναι έτοιμο ακόμα",
  "enter a substyle.": "Γράψε ένα substyle",
  "configure llm1 before enriching artists.": "Ρύθμισε πρώτα το μοντέλο στις Ρυθμίσεις › Ανάλυση › «Μοντέλο AI»",
  "no library roots configured. set cratemind_library_roots.": "Δεν έχει οριστεί φάκελος μουσικής",
  "fpcalc/chromaprint not found on path.": "Δεν βρέθηκε το fpcalc (Chromaprint), που χρειάζεται για τα fingerprints",
};

const API_STATUS_LABELS: Record<number, string> = {
  400: "Το αίτημα δεν είναι έγκυρο",
  404: "Δεν βρέθηκε",
  409: "Δεν γίνεται στην τρέχουσα κατάσταση",
  410: "Δεν υπάρχει πια",
  415: "Το format δεν υποστηρίζεται",
  422: "Τα στοιχεία δεν είναι έγκυρα",
  503: "Η υπηρεσία είναι απασχολημένη, δοκίμασε ξανά",
  504: "Η υπηρεσία άργησε να απαντήσει",
};

/** Shown when the request never reached the backend (the browser's own text is English). */
export const API_UNREACHABLE = "Δεν υπάρχει σύνδεση με την υπηρεσία του CrateMind";

/** Backend error details are partly English. Known ones map to Greek, Greek ones pass through, and any
 *  other English text falls back to a Greek line for the HTTP status. `req` in api.ts applies this to every error. */
export function translateApiError(status: number, detail: string): string {
  const text = detail.replace(/^Value error, /, "").trim();
  if (/[\u0370-\u03ff]/.test(text)) return text;
  const known = API_ERROR_LABELS[text.toLowerCase()];
  if (known) return known;
  const format = /^unsupported audio format for in-browser audition: (\S+)$/i.exec(text);
  if (format) return `Το format ${format[1]} δεν παίζει μέσα στην εφαρμογή`;
  const source = /^(\S+) BPM is unavailable$/i.exec(text);
  if (source) return `Δεν υπάρχει BPM από την πηγή ${source[1]}`;
  const provider = /^(\S+) is enabled but \S+ is missing\.$/i.exec(text);
  if (provider) return `Το ${provider[1]} είναι ενεργό, αλλά λείπει το κλειδί του`;
  if (/^Artist enrichment job \d+ is already active\.$/i.test(text)) return "Τρέχει ήδη εμπλουτισμός καλλιτεχνών";
  // A refused link lists its blocks as «id ↔ id: code», joined by «; » (manual_identity.link).
  const blocks = text.split("; ").map((block) => /^\S+ ↔ \S+: (\w+)$/.exec(block)?.[1] ?? (/^Retired or historical asset\b/.test(block) ? "inactive_asset" : null));
  if (blocks.length > 0 && blocks.every((code) => code !== null)) {
    return ["Η σύνδεση δεν γίνεται", ...new Set(blocks.map((code) => identityConflictLabel(code as string)))].join(" · ");
  }
  return API_STATUS_LABELS[status] ?? (status >= 500 ? "Σφάλμα της υπηρεσίας" : "Το αίτημα απέτυχε");
}

/** An error from the backend: its message is the Greek text a person reads, never with an HTTP status in front;
 *  the status rides along for code that tells errors apart (errorStatus). */
export function apiError(status: number, message: string, code?: string): Error & { status: number; code?: string } {
  return Object.assign(new Error(message), { status }, code ? { code } : {});
}

/** The HTTP status of an error `api` threw (apiError), or undefined for any other error. */
export function errorStatus(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return error instanceof Error && typeof status === "number" ? status : undefined;
}

/** A task's outcome (scan, fingerprint, analysis, duplicates, research, backup import) stays on screen until closed:
 *  the user may be on another screen, minimised or away while it runs. Every other toast times out. */
export const TASK_RESULT_TOAST = { duration: Infinity, closeButton: true } as const;

/** Job errors arrive as raw backend exception text. Known causes become Greek; unknown English text
 *  falls back to the generic Greek line (the raw text stays in the jobs table for diagnosis). */
export function translateJobError(error: string | null | undefined, fallback: string): string {
  if (!error) return fallback;
  const cause = /disk is full|no space left/i.test(error) ? "ο δίσκος είναι γεμάτος"
    : /readonly database|read-only/i.test(error) ? "η βάση δεν δέχεται εγγραφές, κάνε επανεκκίνηση της εφαρμογής"
    : /database is locked/i.test(error) ? "η βάση είναι απασχολημένη από άλλη εργασία"
    : null;
  if (/^Catalog scan saved; identity synchronization failed/i.test(error)) {
    return `Η σάρωση αποθηκεύτηκε, αλλά ο συγχρονισμός των ταυτοτήτων απέτυχε${cause ? ` (${cause})` : ""}. Τρέξε ξανά τη σάρωση.`;
  }
  if (cause) return `${fallback}: ${cause}.`;
  return /[\u0370-\u03ff]/.test(error) ? error : fallback;
}

/** Why a scan could not check a folder for missing files, from the scanner's own (English) cause; "" when not known. */
function scanSkipCause(cause: string): string {
  return /not mounted|unavailable or not a directory|disconnected/i.test(cause) ? " (ο φάκελος ή ο δίσκος δεν είναι συνδεδεμένος)"
    : /no such file|not found/i.test(cause) ? " (ο φάκελος δεν βρέθηκε)"
    : /unmapped/i.test(cause) ? " (δεν έχει οριστεί φάκελος σε αυτή τη συσκευή)"
    : /permission|not permitted/i.test(cause) ? " (δεν υπάρχει άδεια πρόσβασης)" : "";
}

export function translateJobMessage(message: string): string {
  // A scan that «Διακοπή» stopped: a Greek head (worker.py SCAN_STOPPED …), then " · " and the usual counts.
  const stoppedScan = /^(Διακόπηκε η σάρωση.*?) · (added \d+,.*)$/s.exec(message);
  if (stoppedScan) return `${stoppedScan[1]} · ${translateJobMessage(stoppedScan[2])}`;
  // Scan warnings follow the counts as "; <warning>" parts; the anchored summaries below read the counts without them.
  const cut = message.indexOf("; ");
  if (cut > 0) return translateJobMessage(message.slice(0, cut)) + translateJobMessage(message.slice(cut));
  // A run that built beatgrids or track structures, re-analysed keys, measured loudness or sound vectors appends ", beatgrids N",
  // ", structures N", ", keys N", ", loudness N" and ", sounds N", then ", phase failures N"; the summaries below are anchored,
  // so they are set aside first.
  // A scan that fingerprinted the tracks it added ends its counts with ", fingerprints N" (jobs/worker.py _fingerprint_note).
  const fingerprints = /, fingerprints (\d+)$/i.exec(message);
  if (fingerprints) return `${translateJobMessage(message.slice(0, fingerprints.index))}, Fingerprints: ${fingerprints[1]}`;
  const phaseFailures = /, phase failures (\d+)$/i.exec(message);
  if (phaseFailures) return `${translateJobMessage(message.slice(0, phaseFailures.index))}, Αποτυχίες σε beatgrid/key/LUFS/ποιότητα/ήχο/κυματομορφή: ${phaseFailures[1]}`;
  // The list-waveform phase (services/waveform_strip.py) is the last one: ", waveforms N" after ", families N".
  const waveforms = /, waveforms (\d+)$/i.exec(message);
  if (waveforms) return `${translateJobMessage(message.slice(0, waveforms.index))}, Κυματομορφές λίστας: ${waveforms[1]}`;
  // A run that grouped the sound vectors into families («Οικογένειες ήχου») adds ", families N" after ", sounds N".
  const families = /, families (\d+)$/i.exec(message);
  if (families) return `${translateJobMessage(message.slice(0, families.index))}, Οικογένειες ήχου: ${families[1]}`;
  // The sound-vector phase («Παρόμοιος ήχος») comes after the quality one: ", sounds N".
  const sounds = /, sounds (\d+)$/i.exec(message);
  if (sounds) return `${translateJobMessage(message.slice(0, sounds.index))}, Ανάλυση ήχου: ${sounds[1]}`;
  // The file-quality phase (services/audio_quality.py) comes after the loudness one: ", quality N".
  const quality = /, quality (\d+)$/i.exec(message);
  if (quality) return `${translateJobMessage(message.slice(0, quality.index))}, Έλεγχος ποιότητας: ${quality[1]}`;
  const loudness = /, loudness (\d+)$/i.exec(message);
  if (loudness) return `${translateJobMessage(message.slice(0, loudness.index))}, Μέτρηση LUFS: ${loudness[1]}`;
  const keys = /, keys (\d+)$/i.exec(message);
  if (keys) return `${translateJobMessage(message.slice(0, keys.index))}, Νέα ανάλυση key: ${keys[1]}`;
  const structures = /, structures (\d+)$/i.exec(message);
  if (structures) return `${translateJobMessage(message.slice(0, structures.index))}, Δομές: ${structures[1]}`;
  const grids = /, beatgrids (\d+)$/i.exec(message);
  if (grids) return `${translateJobMessage(message.slice(0, grids.index))}, Beatgrids: ${grids[1]}`;
  return message
    .replace(/^added (\d+), updated (\d+), unchanged (\d+), missing (\d+)(?=,|;| \(|$)/i, "Προστέθηκαν: $1, Ενημερώθηκαν: $2, Αμετάβλητα: $3, Λείπουν: $4")
    .replace(/, skipped duplicates (\d+)/i, ", Παραλείφθηκαν διπλότυπα: $1")
    .replace(/, merged moved (\d+)/i, ", Συγχωνεύτηκαν μετακινημένα: $1")
    .replace(/, analyzed (\d+), analysis failed (\d+)/i, ", Αναλύθηκαν: $1, Αποτυχίες ανάλυσης: $2")
    .replace(/new-track analysis failed/i, "η ανάλυση νέων κομματιών απέτυχε")
    .replace(/^analyzing (\d+) new tracks$/i, "Ανάλυση $1 νέων tracks")
    .replace(/^fingerprinting (\d+) new tracks$/i, "Fingerprints για $1 νέα tracks")
    .replace(/^analyzed (\d+), failed (\d+), essentia (\d+), validation failed (\d+)$/i, "Αναλύθηκαν: $1, Απέτυχαν: $2, Essentia: $3, Αποτυχίες validation: $4")
    .replace(/^fingerprinted (\d+)$/i, "Δημιουργήθηκαν fingerprints για $1 κομμάτια")
    .replace(/^groups (\d+)$/i, (_match, count: string) => count === "0" ? "Δεν βρέθηκαν διπλότυπα"
      : count === "1" ? "Βρέθηκε 1 ομάδα διπλοτύπων" : `Βρέθηκαν ${count} ομάδες διπλοτύπων`)
    .replace(/^matched (\d+), added (\d+), updated (\d+), unchanged (\d+)$/i, "Αντιστοιχίστηκαν: $1, Προστέθηκαν: $2, Ενημερώθηκαν: $3, Αμετάβλητα: $4")
    // Scan warnings: "; <root>: missing-file detection skipped (<OS error>)". The OS text is English, so only a known cause is kept.
    // The cause runs to the part's last ")": a path error's own text holds brackets («… (disconnected): /path»).
    .replace(/; (.+?): missing-file detection skipped \((.*?)\)(?=; | \(|$)/gi, (_match, root: string, cause: string) =>
      `; ${root}: δεν ελέγχθηκε για αρχεία που λείπουν${scanSkipCause(cause)}`)
    .replace(/ \(artist rebuild failed: .*\)/i, " (η ενημέρωση των καλλιτεχνών απέτυχε)")
    .replace(
      /^analyzed (\d+), failed (\d+), essentia (\d+), validation failed (\d+), disagreements (\d+), reccobeats (\d+), reccobeats failed (\d+), getsongbpm (\d+), getsongbpm failed (\d+), consensus (\d+), review (\d+), cyanite submitted (\d+), cyanite finished (\d+), cyanite failed (\d+), cyanite skipped (\d+)$/i,
      "Κύρια ανάλυση: $1, Αποτυχίες: $2, Essentia: $3, Αποτυχίες validation: $4, Διαφωνίες: $5, ReccoBeats: $6, Αποτυχίες ReccoBeats: $7, GetSongBPM: $8, Αποτυχίες GetSongBPM: $9, Consensus: $10, Για έλεγχο: $11, Στάλθηκαν Cyanite: $12, Ολοκληρώθηκαν Cyanite: $13, Αποτυχίες Cyanite: $14, Χωρίς credit: $15",
    )
    .replace(/^analyzed (\d+), failed (\d+)$/i, "Αναλύθηκαν: $1, Απέτυχαν: $2")
    .replace(/^enriched (\d+), failed (\d+)$/i, "Εμπλουτίστηκαν: $1, Απέτυχαν: $2");
}
