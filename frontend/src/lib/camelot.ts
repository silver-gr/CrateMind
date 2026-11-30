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
  key_text?: string | null;
  key_djay?: string | null;
  key_analyzed?: string | null;
  key_analyzed_confidence?: number | null;
  key_analyzed_method?: string | null;
  /** The stored «Μελωδία» rating, given only in the DJ profile: two «υφή» tracks get no key-change flag. */
  melody?: number | null;
};

// Mirrors OWN_KEY_MIN_CONFIDENCE and CALIBRATED_KEY_METHODS in backend/app/services/musical_key.py.
const OWN_KEY_MIN_CONFIDENCE = 0.7;
const CALIBRATED_KEY_METHODS = new Set(["cqt-octave-trained-v2"]);

/** Whether CrateMind's own key goes ahead of djay's: only when its confidence is a measured probability and high enough. */
export function ownKeyFirst(track?: KeySources | null): boolean {
  return !!track && CALIBRATED_KEY_METHODS.has(track.key_analyzed_method ?? "")
    && (track.key_analyzed_confidence ?? 0) >= OWN_KEY_MIN_CONFIDENCE;
}

/** The key a track uses when it has no key tag: CrateMind's own key when it is confident, else djay's key,
 * else CrateMind's own at any confidence. Pass it as the `analyzed` argument beside `key_text`; together they
 * resolve like `effective_key` in backend/app/services/musical_key.py (keep the two in step). */
export function fallbackKey(track?: KeySources | null): string | null {
  const own = track?.key_analyzed?.trim() || null;
  const djay = track?.key_djay?.trim() || null;
  return ownKeyFirst(track) ? own || djay : djay || own;
}

/** Where the shown key comes from, for a tooltip or a line of text; undefined for a track without a key. */
export function keySourceText(track: KeySources): string | undefined {
  if (track.key_text) return "Key από tag αρχείου";
  if (track.key_djay?.trim() && !(ownKeyFirst(track) && track.key_analyzed?.trim())) return "Key από την ανάλυση του djay";
  if (!track.key_analyzed) return undefined;
  const confidence = track.key_analyzed_confidence;
  return `Ανάλυση ήχου${confidence ? ` · ${Math.round(confidence * 100)}% εμπιστοσύνη` : ""}`;
}

/** Whether the shown key is the last resort: CrateMind's own key below the confidence limit (or from an
 * uncalibrated method), shown only because the track has no key tag and no djay key. Display only. */
export function uncertainKey(track?: KeySources | null): boolean {
  return !!track && !track.key_text?.trim() && !track.key_djay?.trim() && !!track.key_analyzed?.trim()
    && !ownKeyFirst(track);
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
