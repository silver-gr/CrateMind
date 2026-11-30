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
  untagged: { label: "χωρίς χαρακτηρισμό", tone: "muted" },
  weapons: { label: "bangers", tone: "chartreuse" },
  approved: { label: "εγκεκριμένα", tone: "cyan" },
  missing: { label: "λείπει", tone: "rose" },
  never_played: { label: "δεν παίχτηκε ποτέ", tone: "amber" },
  no_energy: { label: "χωρίς ενέργεια", tone: "muted" },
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

function rangeLabel(field: string, spec: string): string {
  const label = field ? fieldLabel(field) : "";
  if (spec.endsWith("+")) return `${label} ≥ ${spec.slice(0, -1)}`;
  if (spec.endsWith("-")) return `${label} ≤ ${spec.slice(0, -1)}`;
  const m = spec.match(/^(\d+)\s*-\s*(\d+)$/);
  if (m) return `${label} ${m[1]}–${m[2]}`;
  return `${label} ${spec}`;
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

function numericTone(field: string): ChipTone {
  if (field === "darkness") return "violet";
  if (field === "energy") return "chartreuse";
  if (field === "bpm") return "blue";
  return "cyan";
}

function fieldChip(field: string, value: string): QueryChip {
  const f = field.toLowerCase();
  if (f === "added" || f === "created") {
    const name = f === "added" ? "Προστέθηκε" : "Δημιουργήθηκε";
    const days = value.match(/^(\d+)d?$/);
    const age = value.match(/^(\d+)-(\d+)d?$/);
    return { label: days ? `${name} ≤ ${days[1]}η` : age ? `${name} πριν ${age[1]}–${age[2]}η` : `${name} ${value.replace("..", " έως ")}`, tone: "blue" };
  }
  if (f === "bpm") return { label: `${rangeLabel("", value).trim()} BPM`.replace(/^ /, ""), tone: "blue" };
  if (f === "plays") return { label: `${rangeLabel("", value).trim()} παιξίματα`, tone: "amber" };
  if (f === "limit") return { label: `πρώτα ${value}`, tone: "muted" };
  if (f === "key") return { label: `κλειδί ${value.split(",").filter(Boolean).join(", ")}`, tone: "muted" };
  if (f === "lufs") return { label: lufsLabel(value), tone: "blue" };
  if (NUMERIC.has(f)) return { label: rangeLabel(f, value), tone: numericTone(f) };
  if (RECENCY.has(f)) {
    const days = value.replace(/\D/g, "") || value;
    return {
      label: f === "not_recent" ? `όχι παιγμένο ${days}η` : `παίχτηκε ≤ ${days}η`,
      tone: "amber",
    };
  }
  if (f === "status") {
    // `status:approved,weapon` is one chip; therapy shows both as «Εγκεκριμένο».
    const label = [...new Set(value.split(",").filter(Boolean).map(s => statusLabel(s)))].join(" ή ");
    return { label, tone: value === "weapon" ? "chartreuse" : "cyan" };
  }
  if (f === "role") return { label: `ρόλος ${valueLabel(value)}`, tone: "blue" };
  if (f === "break") return { label: `${valueLabel(value)} break`, tone: "cyan" };
  if (f === "tolerance") return { label: `ανοχή ${valueLabel(value)}`, tone: "amber" };
  // The path is shown as typed: valueLabel would turn "_" into spaces.
  if (f === "folder") return { label: `φάκελος ${value}`, tone: "muted" };
  if (f === "artist_review") return { label: `${fieldLabel(f)} ${valueLabel(value)}`, tone: "amber" };
  if (f === "names") return { label: NAMES_TOKEN_LABEL[value.toLowerCase()] ?? "Ονόματα", tone: "amber" };
  // Any other field is a vocabulary whose facets have not loaded yet (or free text):
  // show only the value, never the raw key.
  if (!GRAMMAR_FIELDS.has(f)) return { label: value === "*" ? "οποιαδήποτε τιμή" : value, tone: "violet" };
  return { label: `${fieldLabel(f)} ${valueLabel(value)}`, tone: "muted" };
}

/** Parse a query string into display chips. `facets` turn vocabulary tokens into their Greek labels. */
export function parseQueryChips(query: string, facets: readonly Facet[] = []): QueryChip[] {
  const chips: QueryChip[] = [];
  for (const { neg: negated, field, value, quoted } of tokenizeQuery(query)) {
    // A lone "-" or an empty quoted phrase says nothing (the backend ignores both).
    if (!field && (value === "" || value === "-")) continue;
    // A bare upper-case OR joins its neighbours; `sort:` is never negated (`-sort:bpm` sorts down).
    if (!field && !negated && !quoted && value === "OR") { chips.push({ label: "ή", tone: "muted" }); continue; }
    if (field?.toLowerCase() === "sort") {
      const name = value.toLowerCase().replace(/^-/, "");
      const down = negated || value.startsWith("-");
      chips.push({ label: `ταξινόμηση: ${SORT_LABELS[name] ?? fieldLabel(name)} ${down ? "↓" : "↑"}`, tone: "muted" });
      continue;
    }

    let chip: QueryChip;
    const facet = field ? facets.find(f => f.key === field.toLowerCase()) : undefined;
    if (facet) {
      chip = { label: `${facet.label}: ${value === "*" ? "οποιαδήποτε τιμή" : value}`, tone: "violet" };
    } else if (field) {
      chip = fieldChip(field, value);
    } else if (BARE[value.toLowerCase()]) {
      const b = BARE[value.toLowerCase()];
      chip = { label: b.label, tone: b.tone };
    } else {
      chip = { label: `"${value}"`, tone: "muted" };
    }
    if (negated) {
      chip = { ...chip, label: `όχι ${chip.label}`, tone: "rose", negated: true };
    }
    chips.push(chip);
  }
  return chips;
}
import { fieldLabel, statusLabel, valueLabel } from "./labels";
import { NAMES_TOKEN_LABEL } from "./namesLabels";
import { tokenizeQuery } from "./queryGrammar";
import type { Facet } from "./types";
