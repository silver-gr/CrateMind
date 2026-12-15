/**
 * Camelot wheel — client-side harmonic mapping. Mirrors the harmonic-compatibility
 * idea used server-side in the recommender (Camelot map), surfaced here for the
 * Key & Harmony view, the SetBuilder key wheel, and key chips. Pure, no network.
 *
 * Camelot: 12 numbers × 2 sides. B = major, A = minor. Relative major/minor share
 * a number (C major 8B ↔ A minor 8A). Harmonically compatible = same code, ±1 on
 * the same side, or the same number on the other side.
 */
export type Camelot = { n: number; side: "A" | "B" };

const NOTE_TO_PC: Record<string, number> = {
  c: 0, "b#": 0, "c#": 1, db: 1, d: 2, "d#": 3, eb: 3, e: 4, fb: 4,
  "e#": 5, f: 5, "f#": 6, gb: 6, g: 7, "g#": 8, ab: 8, a: 9, "a#": 10,
  bb: 10, b: 11, cb: 11,
};

// Major pitch-class → Camelot number (C=8B, G=9B, D=10B, …, around the wheel).
const MAJOR_PC_TO_N: Record<number, number> = {
  0: 8, 1: 3, 2: 10, 3: 5, 4: 12, 5: 7, 6: 2, 7: 9, 8: 4, 9: 11, 10: 6, 11: 1,
};

/** Parse a free-form key string ("8A", "Am", "F# min", "Gbm", "C") → Camelot, or null. */
export function toCamelot(keyText?: string | null): Camelot | null {
  if (!keyText) return null;
  const s = keyText.normalize("NFKC").trim().replace(/♯/g, "#").replace(/♭/g, "b").replace(/\s+/g, "");
  // already Camelot, e.g. "8a" / "12b"
  const cm = s.match(/^(1[0-2]|[1-9])([ab])$/i);
  if (cm) return { n: Number(cm[1]), side: cm[2].toUpperCase() as "A" | "B" };

  const open = s.match(/^(1[0-2]|[1-9])([md])$/i);
  if (open) return { n: ((Number(open[1]) + 6) % 12) + 1, side: open[2].toLowerCase() === "m" ? "A" : "B" };

  // note + optional accidental + optional maj/min marker
  const normalized = s.replace(/-?sharp/gi, "#").replace(/-?flat/gi, "b");
  const m = normalized.match(/^([a-g])([#b]?)(major|minor|maj|min|moll|dur|m)?$/i);
  if (!m) return null;
  const note = (m[1] + (m[2] || "")).toLowerCase();
  const pc = NOTE_TO_PC[note];
  if (pc === undefined) return null;
  const marker = m[3] || "";
  const isMinor = marker !== "M" && /^(m|min|minor|moll)$/i.test(marker);
  if (isMinor) {
    // relative-minor of major a minor-third up shares the number
    const n = MAJOR_PC_TO_N[(pc + 3) % 12];
    return { n, side: "A" };
  }
  return { n: MAJOR_PC_TO_N[pc], side: "B" };
}

export function camelotCode(c: Camelot): string {
  return `${c.n}${c.side}`;
}

/** Adjacent keys and the relative major/minor. This does not predict energy. */
export function neighbors(c: Camelot): Camelot[] {
  const up = ((c.n % 12) + 1) as number;
  const down = ((c.n + 10) % 12) + 1;
  const other: "A" | "B" = c.side === "A" ? "B" : "A";
  return [
    { n: up, side: c.side },
    { n: down, side: c.side },
    { n: c.n, side: other },
  ];
}

export function isCompatible(a: Camelot | null, b: Camelot | null): boolean {
  if (!a || !b) return false;
  if (a.n === b.n) return true; // same number (either side / relative)
  if (a.side === b.side) {
    const diff = Math.abs(a.n - b.n);
    return diff === 1 || diff === 11; // ±1 with wrap
  }
  return false;
}

/** Clock order 1..12 for rendering the wheel. */
export const WHEEL_NUMBERS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/** All 24 Camelot codes (for iterating count buckets). */
export const ALL_CAMELOT: string[] = WHEEL_NUMBERS.flatMap((n) => [`${n}A`, `${n}B`]);

export const CAMELOT_TO_MUSICAL: Record<string, string> = {
  "1A": "G#m", "1B": "B",
  "2A": "D#m", "2B": "F#",
  "3A": "A#m", "3B": "C#",
  "4A": "Fm",  "4B": "G#",
  "5A": "Cm",  "5B": "D#",
  "6A": "Gm",  "6B": "A#",
  "7A": "Dm",  "7B": "F",
  "8A": "Am",  "8B": "C",
  "9A": "Em",  "9B": "G",
  "10A": "Bm", "10B": "D",
  "11A": "F#m","11B": "A",
  "12A": "C#m","12B": "E",
};

export type KeySources = {
  /** A key picked by hand (a Camelot code), shown before everything else; see `resolveKey`. */
  key_manual?: string | null;
  key_text?: string | null;
  key_djay?: string | null;
  key_traktor?: string | null;
  /** KeyNet's key: a fourth analysis that counts only next to CrateMind's own key (`resolveKey`). */
  key_keynet?: string | null;
  key_analyzed?: string | null;
  key_analyzed_confidence?: number | null;
  key_analyzed_method?: string | null;
  /** The stored «Μελωδία» rating, given only in the DJ profile: two «υφή» tracks get no key-change flag. */
  melody?: number | null;
};

// Mirrors OWN_KEY_MIN_CONFIDENCE and CALIBRATED_KEY_METHODS in backend/app/services/musical_key.py.
const OWN_KEY_MIN_CONFIDENCE = 0.7;
const CALIBRATED_KEY_METHODS = new Set(["cqt-octave-trained-v2"]);

/** Whether CrateMind's own key is "sure": its confidence is a measured probability and high enough. */
export function ownKeyFirst(track?: KeySources | null): boolean {
  return !!track && CALIBRATED_KEY_METHODS.has(track.key_analyzed_method ?? "")
    && (track.key_analyzed_confidence ?? 0) >= OWN_KEY_MIN_CONFIDENCE;
}

export type KeySource = "manual" | "metadata" | "analyzed" | "djay" | "traktor" | "keynet";
type AnalysisSource = Exclude<KeySource, "manual" | "metadata">;
export type ShownKey = {
  key: string | null;
  source: KeySource | null;
  uncertain: boolean;
  /** The analyses whose key is the shown one (two to four when they agree; one when it is shown alone or marked). */
  agree: KeySource[];
};

/** Which key a track shows: a key picked by hand (`key_manual`, no mark; the owner's decision of 2026-12-06: it
 * outranks everything); else a key tag (no mark); else the key two of CrateMind's own, djay's and Traktor's agree on
 * (no mark); all three differ: Traktor's, marked; two that differ: CrateMind's when sure, else the app's (Traktor's
 * between djay and Traktor), marked; one alone: shown, marked only when it is CrateMind's and not sure. KeyNet's key
 * (2026-12-15) is a fourth analysis that counts only next to CrateMind's: the key most of the four share wins (no
 * mark), a 2-2 tie going to the pair that holds CrateMind's; when nothing agrees, no app has a key and CrateMind's is
 * not sure, KeyNet's is shown, marked, in its place; otherwise KeyNet changes nothing. Mirrors `resolve_key` in
 * backend/app/services/musical_key.py; both read backend/tests/fixtures/twins/key_vectors.json. */
export function resolveKey(track?: KeySources | null): ShownKey {
  const manual = track?.key_manual?.trim();
  if (manual) return { key: manual, source: "manual", uncertain: false, agree: ["manual"] };
  const tag = track?.key_text?.trim();
  if (tag) return { key: tag, source: "metadata", uncertain: false, agree: ["metadata"] };
  const present: [KeySource, string][] = [];
  for (const [source, value] of [["analyzed", track?.key_analyzed], ["djay", track?.key_djay], ["traktor", track?.key_traktor]] as const) {
    if (value?.trim()) present.push([source, value.trim()]);
  }
  if (present.length === 0) return { key: null, source: null, uncertain: false, agree: [] };
  const keynet = track?.key_keynet?.trim();
  if (keynet && present[0][0] === "analyzed") present.push(["keynet", keynet]);
  const code = (value: string) => { const cam = toCamelot(value); return cam ? camelotCode(cam) : null; };
  // The first source with a later one of the same code: with four analyses that is the most votes, a 2-2 tie going
  // to the pair that holds CrateMind's key (a 3-1 split has its pair first; a 2-2 split always holds CrateMind's).
  for (let i = 0; i < present.length; i++) {
    const own = code(present[i][1]);
    const agree = present.filter(([, value]) => own !== null && code(value) === own).map(([source]) => source);
    if (agree.length > 1) return { key: present[i][1], source: present[i][0], uncertain: false, agree };
  }
  const sure = ownKeyFirst(track);
  const value = (source: KeySource) => present.find(([name]) => name === source)?.[1] ?? null;
  // Nothing agrees: with no app's key and CrateMind's not sure, KeyNet's is shown, marked; else KeyNet drops out.
  if (value("keynet") && !value("djay") && !value("traktor") && !sure) {
    return { key: value("keynet"), source: "keynet", uncertain: true, agree: ["keynet"] };
  }
  if (value("keynet")) present.pop();
  const shown = (source: KeySource, uncertain: boolean): ShownKey => ({ key: value(source), source, uncertain, agree: [source] });
  if (present.length === 1) return shown(present[0][0], present[0][0] === "analyzed" && !sure);
  if (present.length === 3 || !value("analyzed")) return shown("traktor", true);
  return shown(sure ? "analyzed" : present.find(([name]) => name !== "analyzed")![0], true);
}

/** The key a track shows, as text (`resolveKey`), or null. Every view reads a track's key through this (or through
 * `resolveKey`), never as "the tag, else the analyses": a key picked by hand would be missed. `tests/keyTwin.test.ts`
 * fails on a source file that brings the old pattern back. */
export function shownKey(track?: KeySources | null): string | null {
  return resolveKey(track).key;
}

/** A key somebody wrote down, as text: the one picked by hand, else the file's tag; never an analysis's (the set
 * rows' «8A → 9A» chip, which stands only between two such keys). */
export function writtenKey(track?: KeySources | null): string | null {
  return track?.key_manual?.trim() || track?.key_text?.trim() || null;
}

/** Whether the shown key is one of the analyses' (not picked by hand, not the file's tag). */
export function keyFromAnalysis(track?: KeySources | null): boolean {
  const source = resolveKey(track).source;
  return source !== null && source !== "manual" && source !== "metadata";
}

/** The key the analyses give (`resolveKey` without the hand key and the tag): what `shownKey` falls back on. */
export function fallbackKey(track?: KeySources | null): string | null {
  return resolveKey(track ? { ...track, key_manual: null, key_text: null } : track).key;
}

const SOURCE_NAME: Record<AnalysisSource, string> = { analyzed: "CrateMind", djay: "djay", traktor: "Traktor", keynet: "KeyNet" };

function names(sources: KeySource[]): string {
  const words = sources.map(source => SOURCE_NAME[source as AnalysisSource]);
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} και ${words[words.length - 1]}` : words[0];
}

/** What the key pill says of a key picked by hand. */
export const MANUAL_KEY_TITLE = "Key με το χέρι";

/** Where the shown key comes from, for a tooltip or a line of text; undefined for a track without a key. */
export function keySourceText(track: KeySources): string | undefined {
  const shown = resolveKey(track);
  if (!shown.source) return undefined;
  if (shown.source === "manual") return MANUAL_KEY_TITLE;
  if (shown.source === "metadata") return "Key από tag αρχείου";
  const confidence = track.key_analyzed_confidence;
  const own = `Ανάλυση ήχου${confidence ? ` · ${Math.round(confidence * 100)}% εμπιστοσύνη` : ""}`;
  if (shown.agree.length > 1) return `Συμφωνούν ${names(shown.agree)}`;
  const present = (["analyzed", "djay", "traktor", "keynet"] as const).filter(source => hasKey(track, source));
  if (present.length > 1) {
    return `Δεν συμφωνούν ${names([...present])}· δείχνει το key του ${SOURCE_NAME[shown.source]}`
      + (shown.source === "analyzed" && confidence ? ` (${Math.round(confidence * 100)}% εμπιστοσύνη)` : "");
  }
  return shown.source === "analyzed" ? own : `Key από την ανάλυση του ${SOURCE_NAME[shown.source]}`;
}

/** Whether an analysis has a key for the track; KeyNet's counts only next to CrateMind's own (`resolveKey`). */
function hasKey(track: KeySources, source: AnalysisSource): boolean {
  if (source === "keynet" && !hasKey(track, "analyzed")) return false;
  const value = { analyzed: track.key_analyzed, djay: track.key_djay, traktor: track.key_traktor, keynet: track.key_keynet }[source];
  return !!value?.trim();
}

/** Whether the shown key carries the uncertain mark (`resolveKey`): the analyses disagree, or CrateMind's own key
 * alone is not sure. Display only; the recommender counts such a key less. */
export function uncertainKey(track?: KeySources | null): boolean {
  return resolveKey(track).uncertain;
}

/** A track key's root pitch class (C = 0) and mode, resolved like formatKey: `key_text`, else the fallback key, a leading `~` stripped. */
export function camelotRoot(keyText?: string | null, analyzed?: string | null): { pc: number; minor: boolean } | null {
  const raw = keyText?.trim() || analyzed?.trim();
  const cam = raw ? toCamelot(raw.startsWith("~") ? raw.slice(1).trim() : raw) : null;
  if (!cam) return null;
  const major = Number(Object.keys(MAJOR_PC_TO_N).find(pc => MAJOR_PC_TO_N[Number(pc)] === cam.n));
  // The relative minor's root sits a minor third below its major.
  return cam.side === "B" ? { pc: major, minor: false } : { pc: (major + 9) % 12, minor: true };
}

export type KeyFormat = "camelot" | "musical" | "both";

/** Format a track's key string according to user preference ("camelot" | "musical" | "both"). */
export function formatKey(
  keyText?: string | null,
  analyzed?: string | null,
  format: KeyFormat = "camelot",
): string {
  const raw = keyText?.trim() || analyzed?.trim();
  if (!raw) return "—";
  const clean = raw.startsWith("~") ? raw.slice(1).trim() : raw.trim();
  const cam = toCamelot(clean);

  if (!cam) {
    return clean;
  }

  const cCode = camelotCode(cam);
  const musical = CAMELOT_TO_MUSICAL[cCode] || clean;

  if (format === "camelot") {
    return cCode;
  }
  if (format === "musical") {
    return musical;
  }
  // "both"
  return `${cCode} · ${musical}`;
}


/** Stable wheel hues shared by A/B keys; theme controls readable lightness. */
export function keyColor(keyText?: string | null, analyzed?: string | null): string | undefined {
  const cam = toCamelot(keyText?.trim() || analyzed?.trim());
  if (!cam) return undefined;
  const number = Number(camelotCode(cam).slice(0, -1));
  const hues = [165, 130, 95, 65, 40, 25, 5, 325, 295, 270, 235, 190];
  return `oklch(var(--cm-key-lightness, 0.76) 0.19 ${hues[number - 1]})`;
}
