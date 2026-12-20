/**
 * Parse a CrateMind search query into human-readable display chips.
 * Pure + display-only — mirrors the backend mini-syntax (services/search.py)
 * but never executes anything. Used to show "what this query means".
 */

export type ChipTone =
  | "cyan"
  | "blue"
  | "violet"
  | "chartreuse"
  | "magenta"
  | "amber"
  | "rose"
  | "muted";

export interface QueryChip {
  label: string;
  tone: ChipTone;
  /** The part of `label` that is the value, the rest being the field's caption. Left out, the whole label is the
      value; "" means the chip has none (the «ή» between two terms). */
  value?: string;
  negated?: boolean;
}

const NUMERIC = new Set(["plays", "collections", "energy", "darkness", "valence", "bpm", "intensity", "weirdness", "melody"]);
const RECENCY = new Set(["not_recent", "played_recently"]);
// The remaining non-vocabulary fields of services/search.py (_STR_FIELDS, _PROFILE_NUM, _TRACK_NUM, key).
const GRAMMAR_FIELDS = new Set([
  "transition", "substyle", "groove", "drop", "bassline", "lead", "festival", "crowd", "vocal",
  "genre", "artist", "label", "album", "artist_scene", "artist_subgenre", "artist_confidence",
  "mixability", "confidence", "chaos_level", "tempo_bridge_score", "year", "rating", "key",
]);

const BARE: Record<string, { label: string; tone: ChipTone }> = {
  remote_only: {label: "μόνο στις πηγές", tone: "cyan"},
  local_playable: {label: "διαθέσιμο τοπικά", tone: "cyan"},
  missing_file: {label: "λείπει αρχείο", tone: "rose"},
  soundcloud_like: {label: "SoundCloud Like", tone: "amber"},
  spotify_like: {label: "Spotify Like", tone: "chartreuse"},
  youtube_like: {label: "YouTube Like", tone: "rose"},
  untagged: { label: "χωρίς χαρακτηρισμό", tone: "muted" },
  weapons: { label: "bangers", tone: "chartreuse" },
  approved: { label: "εγκεκριμένα", tone: "cyan" },
  missing: { label: "λείπει", tone: "rose" },
  never_played: { label: "δεν παίχτηκε ποτέ", tone: "amber" },
  no_energy: { label: "χωρίς ενέργεια", tone: "muted" },
  needs_downbeat: { label: "χρειάζεται downbeat", tone: "amber" },
  dramatic: { label: "δραματικό", tone: "magenta" },
  can_cut_into: { label: "δέχεται cut-in", tone: "cyan" },
  can_cut_out_of: { label: "βγαίνει με cut-out", tone: "cyan" },
  testing: { label: "δοκιμή", tone: "blue" },
  risky: { label: "ρίσκο για το floor", tone: "rose" },
};

// `sort:` fields (lib/libraryExtras.ts SORT_FIELDS) that have no label of their own in labels.ts.
const SORT_LABELS: Record<string, string> = {
  bpm: "BPM", key: "κλειδί", added: "προσθήκη", played: "τελευταίο παίξιμο", plays: "παιξίματα", title: "τίτλος",
  tempo_bridge_score: "γέφυρα tempo",
};

function rangeLabel(field: string, spec: string, profile?: LibraryProfile): string {
  const label = field ? fieldLabel(field, profile) : "";
  if (spec.endsWith("+")) return `${label} ≥ ${spec.slice(0, -1)}`;
  if (spec.endsWith("-")) return `${label} ≤ ${spec.slice(0, -1)}`;
  const m = spec.match(/^(\d+)\s*-\s*(\d+)$/);
  if (m) return `${label} ${m[1]}–${m[2]}`;
  return `${label} ${spec}`;
}

/**
 * A DJ band scale's range in band names: `energy:7-8` «ενέργεια ώθηση», `energy:3-8` «ενέργεια ζέσταμα–ώθηση»,
 * `darkness:9+` «σκοτεινότητα βαθύ σκοτάδι», `energy:7+` «ενέργεια ώθηση και πάνω», `darkness:6-` «σκοτεινότητα έως
 * αρκετό». Null for any spec that does not sit on band bounds (a single number, `8-9`): the chip then shows numbers.
 */
function bandRangeLabel(scale: BandScale, spec: string): string | null {
  const count = bandCount(scale);
  const bands = Array.from({ length: count }, (_, i) => bandRange(scale, i + 1));
  // Band 1 starts at 0 or 1: both `0-2` and `1-2` are the lowest band.
  const fromLow = (n: number) => { const at = bands.findIndex(([lo], i) => lo === n || (i === 0 && n === 1)); return at < 0 ? null : at + 1; };
  const fromHigh = (n: number) => { const at = bands.findIndex(([, hi]) => hi === n); return at < 0 ? null : at + 1; };
  const name = (band: number) => BANDS[scale][band - 1].name;
  const label = fieldLabel(scale, "dj");
  const range = spec.match(/^(\d+)\s*-\s*(\d+)$/);
  if (range) {
    const lo = fromLow(Number(range[1]));
    const hi = fromHigh(Number(range[2]));
    if (lo == null || hi == null || lo > hi) return null;
    return lo === hi ? `${label} ${name(lo)}` : `${label} ${name(lo)}–${name(hi)}`;
  }
  const up = spec.match(/^(\d+)\+$/);
  if (up) {
    const lo = fromLow(Number(up[1]));
    if (lo == null) return null;
    return lo === count ? `${label} ${name(lo)}` : `${label} ${name(lo)} και πάνω`;
  }
  const down = spec.match(/^(\d+)-$/);
  if (down) {
    const hi = fromHigh(Number(down[1]));
    if (hi == null) return null;
    return hi === 1 ? `${label} ${name(1)}` : `${label} έως ${name(hi)}`;
  }
  return null;
}

/** `lufs:` specs are signed (`-10--8`, `-8+`, `-12-`, `-8`): shown with a real minus sign. */
function lufsLabel(spec: string): string {
  const signed = (value: string) => value.replace(/^-/, "−");
  if (!/\d/.test(spec)) return `LUFS ${spec}`;                       // half-typed (`lufs:-`): shown as typed
  const range = spec.match(/^(-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)$/);
  const text = spec.endsWith("+") ? `≥ ${signed(spec.slice(0, -1))}`
    : spec.endsWith("-") ? `≤ ${signed(spec.slice(0, -1))}`
    : range ? `${signed(range[1])} έως ${signed(range[2])}`
    : signed(spec);
  return `${text} LUFS`;
}

/** `duration:` specs accept `10m+`, `5m-10m`, `10m-`, `1h+`, `10:00+`, `600s+` or `600`. */
function durationLabel(spec: string): string {
  const fmtPart = (part: string) => {
    const h = part.match(/^(\d+(?:\.\d+)?)h$/i);
    if (h) return `${h[1]} ώ`;
    const m = part.match(/^(\d+(?:\.\d+)?)m$/i);
    if (m) return `${m[1]} λ`;
    const s = part.match(/^(\d+(?:\.\d+)?)s?$/i);
    if (s) return `${s[1]} δ`;
    return part;
  };
  if (spec.endsWith("+") && spec.length > 1) return `διάρκεια ≥ ${fmtPart(spec.slice(0, -1))}`;
  if (spec.endsWith("-") && spec.length > 1) return `διάρκεια ≤ ${fmtPart(spec.slice(0, -1))}`;
  const parts = spec.split("-");
  if (parts.length === 2 && parts[0] && parts[1]) return `διάρκεια ${fmtPart(parts[0])}–${fmtPart(parts[1])}`;
  return spec ? `διάρκεια ${fmtPart(spec)}` : "διάρκεια";
}

function numericTone(field: string): ChipTone {
  if (field === "darkness") return "violet";
  if (field === "energy") return "chartreuse";
  if (field === "bpm") return "blue";
  return "cyan";
}

function fieldChip(field: string, value: string, profile: LibraryProfile): QueryChip {
  const f = field.toLowerCase();
  if (profile === "dj" && (BAND_SCALES as readonly string[]).includes(f)) {
    const label = bandRangeLabel(f as BandScale, value);
    if (label) return { label, tone: numericTone(f), value: label.slice(fieldLabel(f, "dj").length + 1) };
  }
  if (f === "vocal") {
    const voice = VOICE_LABEL[value.toLowerCase() as VoiceValue] ?? value;
    return { label: `φωνή: ${voice}`, tone: "violet", value: voice };
  }
  if (f === "crowd") {
    const v = value.toLowerCase();
    return { label: v === "risky" ? "ρίσκο για το floor" : v === "ok" ? "χωρίς ρίσκο για το floor" : `ρίσκο για το floor: ${value}`, tone: v === "ok" ? "muted" : "rose" };
  }
  if (f === "added" || f === "created") {
    const name = f === "added" ? "Προστέθηκε" : "Δημιουργήθηκε";
    const days = value.match(/^(\d+)d?$/);
    const age = value.match(/^(\d+)-(\d+)d?$/);
    const when = days ? `≤ ${days[1]}η` : age ? `πριν ${age[1]}–${age[2]}η` : value.replace("..", " έως ");
    return { label: `${name} ${when}`, tone: "blue", value: when };
  }
  const range = rangeLabel("", value).trim();
  if (f === "bpm") return { label: `${range} BPM`.replace(/^ /, ""), tone: "blue", value: range };
  // `tempo:` is BPM with a half-time tempo doubled («Κενά συλλογής» writes it).
  if (f === "tempo") return { label: `tempo ${range}`.trim(), tone: "blue", value: range };
  if (f === "plays") return { label: `${range} παιξίματα`, tone: "amber", value: range };
  if (f === "limit") return { label: `πρώτα ${value}`, tone: "muted", value };
  if (f === "key") {
    const keys = value.split(",").filter(Boolean).join(", ");
    return { label: `κλειδί ${keys}`, tone: "muted", value: keys };
  }
  if (f === "lufs") { const label = lufsLabel(value); return { label, tone: "blue", value: label.replace(/^LUFS | LUFS$/, "") }; }
  if (f === "duration") { const label = durationLabel(value); return { label, tone: "blue", value: label.replace(/^διάρκεια ?/, "") }; }
  if (NUMERIC.has(f)) return { label: rangeLabel(f, value, profile), tone: numericTone(f), value: range };
  if (RECENCY.has(f)) {
    const days = value.replace(/\D/g, "") || value;
    return {
      label: f === "not_recent" ? `όχι παιγμένο ${days}η` : `παίχτηκε ≤ ${days}η`,
      tone: "amber",
      value: f === "not_recent" ? `${days}η` : `≤ ${days}η`,
    };
  }
  if (f === "status") {
    // `status:approved,weapon` is one chip; therapy shows both as «Εγκεκριμένο».
    const label = [...new Set(value.split(",").filter(Boolean).map(s => statusLabel(s)))].join(" ή ");
    return { label, tone: value === "weapon" ? "chartreuse" : "cyan" };
  }
  if (f === "role") return { label: `ρόλος ${valueLabel(value)}`, tone: "blue", value: valueLabel(value) };
  if (f === "break") return { label: `${valueLabel(value)} break`, tone: "cyan", value: valueLabel(value) };
  if (f === "tolerance") return { label: `ανοχή ${valueLabel(value)}`, tone: "amber", value: valueLabel(value) };
  // The path is shown as typed: valueLabel would turn "_" into spaces.
  if (f === "playlist") return { label: `Εισαγωγή λίστας #${value}`, tone: "blue", value };
  if (f === "folder") return { label: `φάκελος ${value}`, tone: "muted", value };
  if (f === "artist_review") return { label: `${fieldLabel(f)} ${valueLabel(value)}`, tone: "amber", value: valueLabel(value) };
  // «Οικογένειες ήχου» (lib/soundFamilies.ts): the family's number, as the view writes it.
  if (f === "family") {
    const numbers = value.split(",").filter(Boolean).join(", ");
    return { label: `οικογένεια ήχου ${numbers}`, tone: "violet", value: numbers };
  }
  if (f === "names") return { label: NAMES_TOKEN_LABEL[value.toLowerCase()] ?? "Ονόματα", tone: "amber" };
  if (f === "quality") {
    const label = qualityChipValue(value);
    return { label: `ποιότητα ${label}`, tone: "rose", value: label };
  }
  if (f === "cutoff") return { label: `αποκοπή ${range} kHz`, tone: "rose", value: `${range} kHz` };
  // Any other field is a vocabulary whose facets have not loaded yet (or free text):
  // show only the value, never the raw key.
  if (!GRAMMAR_FIELDS.has(f)) return { label: value === "*" ? "οποιαδήποτε τιμή" : value, tone: "violet" };
  return { label: `${fieldLabel(f)} ${valueLabel(value)}`, tone: "muted", value: valueLabel(value) };
}

/** A chip's label as [before, value, after]: the Library's search button sets the value apart from its caption. */
export function chipParts(chip: QueryChip): [string, string, string] {
  const value = chip.value ?? chip.label;
  const at = value ? chip.label.lastIndexOf(value) : -1;
  if (at < 0) return [chip.label, "", ""];
  return [chip.label.slice(0, at), value, chip.label.slice(at + value.length)];
}

/**
 * Parse a query string into display chips. `facets` turn vocabulary tokens into their Greek labels. In the DJ profile
 * a range of energy, darkness or melody that sits on band bounds shows the bands' names; therapy keeps numbers.
 */
export function parseQueryChips(
  query: string, facets: readonly Facet[] = [], profile: LibraryProfile = getPref("libraryProfile"),
): QueryChip[] {
  const chips: QueryChip[] = [];
  for (const { neg: negated, field, value, quoted } of tokenizeQuery(query)) {
    // A lone "-" or an empty quoted phrase says nothing (the backend ignores both).
    if (!field && (value === "" || value === "-")) continue;
    // A bare upper-case OR joins its neighbours; `sort:` is never negated (`-sort:bpm` sorts down).
    if (!field && !negated && !quoted && value === "OR") { chips.push({ label: "ή", tone: "muted", value: "" }); continue; }
    if (field?.toLowerCase() === "sort") {
      const name = value.toLowerCase().replace(/^-/, "");
      const down = negated || value.startsWith("-");
      const order = `${SORT_LABELS[name] ?? fieldLabel(name)} ${down ? "↓" : "↑"}`;
      chips.push({ label: `ταξινόμηση: ${order}`, tone: "muted", value: order });
      continue;
    }

    let chip: QueryChip;
    const facet = field ? facets.find(f => f.key === field.toLowerCase()) : undefined;
    if (facet) {
      const shown = value === "*" ? "οποιαδήποτε τιμή" : value;
      chip = { label: `${facet.label}: ${shown}`, tone: "violet", value: shown };
    } else if (field) {
      chip = fieldChip(field, value, profile);
    } else if (!quoted && BARE[value.toLowerCase()]) {
      const b = BARE[value.toLowerCase()];
      chip = { label: b.label, tone: b.tone };
    } else {
      chip = { label: `"${value}"`, tone: "muted" };
    }
    if (negated) {
      chip = { ...chip, label: `όχι ${chip.label}`, value: chip.value ?? chip.label, tone: "rose", negated: true };
    }
    chips.push(chip);
  }
  return chips;
}
import { fieldLabel, statusLabel, valueLabel } from "./labels";
import { getPref, type LibraryProfile } from "./prefs";
import { BANDS, BAND_SCALES, VOICE_LABEL, bandCount, bandRange, type BandScale, type VoiceValue } from "./tasteProfile";
import { NAMES_TOKEN_LABEL } from "./namesLabels";
import { QUALITY_LABEL, QUALITY_VERDICTS, type QualityVerdict } from "./fileQuality";

/** `quality:transcode,clipped` in Greek: the verdicts' labels, «ύποπτη» for `suspect`, «χωρίς έλεγχο» for `unmeasured`,
 *  «αγνοημένη» for `ignored`. */
function qualityChipValue(value: string): string {
  const words = value.split(",").map(part => part.trim().toLowerCase()).filter(Boolean).map(part =>
    part === "suspect" ? "ύποπτη" : part === "unmeasured" ? "χωρίς έλεγχο" : part === "ignored" ? "αγνοημένη"
      : (QUALITY_VERDICTS as readonly string[]).includes(part) ? QUALITY_LABEL[part as QualityVerdict].toLowerCase() : part);
  return [...new Set(words)].join(" ή ") || value;
}
import { tokenizeQuery } from "./queryGrammar";
import type { Facet } from "./types";
