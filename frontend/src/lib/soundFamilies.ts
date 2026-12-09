import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { ANALYSIS_FINISHED } from "./bpmUpdates";
import { TRACKS_REMOVED } from "./libraryRemoval";
import { valueLabel } from "./labels";
import { BANDS } from "./tasteProfile";

/** «Οικογένειες ήχου»: the families of tracks that sound alike, as GET /api/sound-families serves them
 *  (backend/app/services/sound_families.py). The backend gives the facts; the name is written here. */

export interface SoundFamilyExample {
  track_id: number;
  artist?: string | null;
  title?: string | null;
  file_name?: string | null;
  bpm?: number | null;
}

export interface SoundFamily {
  id: number;
  count: number;
  track_ids: number[];
  /** BPM of most of its tracks (25th and 75th percentile), rounded; null when no track has a BPM. */
  bpm: [number, number] | null;
  bpm_median: number | null;
  /** Most common sub-genres (the track's own, else its confirmed artist's genre), share of the whole family. */
  substyles: { key: string; share: number }[];
  /** Share of the family's tracks with a known sub-genre. */
  substyle_known: number;
  /** Median energy band (1-5) when at least a quarter of the family is rated. */
  energy_band: number | null;
  energy_rated: number;
  artists: { name: string; count: number }[];
  traits: string[];
  examples: SoundFamilyExample[];
}

export interface SoundFamiliesResult {
  method: string;
  measured: number;
  assigned: number;
  min_tracks: number;
  families: SoundFamily[];
}

/** The sound traits a family can show, with their words. The codes are the backend's
 *  (sound_families.TRAIT_CODES; tests/soundFamilies.test.ts reads them out of the Python file). */
export const TRAIT_WORDS: Record<string, { word: string; tip: string }> = {
  dense: { word: "πυκνό", tip: "Γεμάτο φάσμα, κοντά στον θόρυβο: πολλά hats, FX και παραμόρφωση." },
  clean: { word: "καθαρό", tip: "Τονικός ήχος με λίγο θόρυβο: καθαρά synths και κενά ανάμεσα στους ήχους." },
  deep_sub: { word: "βαθύ μπάσο", tip: "Πολλή ενέργεια κάτω από τα 60 Hz." },
  light_sub: { word: "ελαφρύ μπάσο", tip: "Λίγη ενέργεια κάτω από τα 60 Hz." },
  airy: { word: "αέρινο", tip: "Πολλή ενέργεια πάνω από τα 6 kHz: hats, αέρας, λάμψη." },
  dark_top: { word: "μαλακά πρίμα", tip: "Λίγη ενέργεια πάνω από τα 6 kHz." },
  pumping: { word: "έντονο kick", tip: "Το kick και το μπάσο ανεβοκατεβαίνουν έντονα σε κάθε beat." },
  steady: { word: "ίσιο groove", tip: "Το kick και το μπάσο κινούνται λίγο μέσα στο beat: ένα πιο συνεχές χαμηλό." },
};

// Shares among the family's tracks that have a sub-genre (the owner's library has none on about a third).
const STYLE_ALONE = 0.5;   // one sub-genre names the family from this share
const STYLE_PAIR = 0.45;   // two together from this share, the second at least STYLE_SECOND
const STYLE_SECOND = 0.2;
const STYLE_SEEN = 0.25;   // under this share of the family with a sub-genre at all, the family is named without one

/** The sub-genre part of a family's name: one, two joined by «/», «Μικτό», or null when too few tracks have one. */
export function familyStyle(family: Pick<SoundFamily, "substyles" | "substyle_known">): string | null {
  const [first, second] = family.substyles;
  const known = family.substyle_known;
  if (!first || known < STYLE_SEEN) return null;
  if (first.share / known >= STYLE_ALONE) return valueLabel(first.key);
  if (second && second.share / known >= STYLE_SECOND && (first.share + second.share) / known >= STYLE_PAIR) {
    return `${valueLabel(first.key)} / ${valueLabel(second.key)}`;
  }
  return "Μικτό";
}

export function familyBpm(family: Pick<SoundFamily, "bpm">): string | null {
  if (!family.bpm) return null;
  const [lo, hi] = family.bpm;
  return lo === hi ? `${lo}` : `${lo}-${hi}`;
}

/** A family's name from what its tracks share: «Hi-Tech 175-185 · πυκνό». */
export function familyName(family: Pick<SoundFamily, "id" | "substyles" | "substyle_known" | "bpm" | "traits">): string {
  const head = [familyStyle(family), familyBpm(family)].filter(Boolean).join(" ");
  const trait = family.traits[0] ? TRAIT_WORDS[family.traits[0]]?.word : undefined;
  if (!head) return trait ? `Οικογένεια ${family.id} · ${trait}` : `Οικογένεια ${family.id}`;
  return trait ? `${head} · ${trait}` : head;
}

/** Every family's name, made unique: a name two families share takes their second trait, then their third, then
 *  their main artist, then the family's number. A step adds a word only to the families that have one, so it often
 *  sets one of them apart and leaves the other as it was. */
export function familyNames(families: readonly SoundFamily[]): Map<number, string> {
  const names = new Map(families.map(f => [f.id, familyName(f)]));
  const steps: ((f: SoundFamily) => string | null)[] = [
    f => (f.traits[1] ? TRAIT_WORDS[f.traits[1]]?.word ?? null : null),
    f => (f.traits[2] ? TRAIT_WORDS[f.traits[2]]?.word ?? null : null),
    f => (f.artists[0] && f.artists[0].count / f.count >= 0.3 ? f.artists[0].name : null),
    f => `#${f.id}`,
  ];
  for (const step of steps) {
    const seen = new Map<string, SoundFamily[]>();
    for (const f of families) seen.set(names.get(f.id)!, [...(seen.get(names.get(f.id)!) ?? []), f]);
    for (const same of seen.values()) {
      if (same.length < 2) continue;
      for (const f of same) {
        const extra = step(f);
        if (extra) names.set(f.id, `${names.get(f.id)} · ${extra}`);
      }
    }
  }
  return names;
}

/** The energy band's name, when the family has one. */
export function familyEnergy(family: Pick<SoundFamily, "energy_band">): string | null {
  return family.energy_band ? BANDS.energy[family.energy_band - 1]?.name ?? null : null;
}

/** How many of the family's tracks are among `ids` (the Library's present list). */
export function countAmong(family: Pick<SoundFamily, "track_ids">, ids: ReadonlySet<number>): number {
  let n = 0;
  for (const id of family.track_ids) if (ids.has(id)) n += 1;
  return n;
}

/** The search token of a family. */
export const familyToken = (id: number) => `family:${id}`;

// --- one shared answer per app run, asked again after an analysis or a removal -----------------------------

/** After a failed read, the next mount waits this long before asking again (the track card mounts per track). */
export const RETRY_AFTER_MS = 30_000;

let pending: Promise<SoundFamiliesResult> | null = null;
let kept: SoundFamiliesResult | null = null;
let stale = false;            // the kept answer is older than the last analysis or removal: the next mount asks again
let failedAt = 0;
const listeners = new Set<(failed: boolean) => void>();

/** The shared answer: one request at a time; `fresh` asks again even when an answer is kept. Every listener hears
 *  how the request ended (a failure keeps the kept answer). */
export function loadSoundFamilies(fresh = false): Promise<SoundFamiliesResult> {
  if (!fresh && !pending && Date.now() - failedAt < RETRY_AFTER_MS) return Promise.reject(new Error("recent failure"));
  if (fresh || !pending) {
    const request = api.getSoundFamilies();
    pending = request;
    request.then(value => {
      if (pending !== request) return;
      kept = value;
      stale = false;
      failedAt = 0;
      listeners.forEach(fn => fn(false));
    }, () => {
      if (pending !== request) return;
      pending = null;
      failedAt = Date.now();
      listeners.forEach(fn => fn(true));
    });
  }
  return pending;
}

/** Forgets the shared answer (tests). */
export function resetSoundFamilies() {
  pending = null;
  kept = null;
  stale = false;
  failedAt = 0;
}

/** After an analysis or a removal: the kept answer still shows, but is marked stale, so a mounted view asks again
 *  now and the next mount asks again too (not only while a view happens to be mounted). */
export function invalidateSoundFamilies() {
  pending = null;
  failedAt = 0;
  stale = true;
  if (listeners.size) loadSoundFamilies(true).catch(() => {});
}

/** Whether a mount must ask: no answer yet, or the kept one is stale. */
export function soundFamiliesWanted(): boolean {
  return !kept || stale;
}

/** Hears how each request ends (`failed` true for a failure); returns the unsubscribe. */
export function onSoundFamilies(fn: (failed: boolean) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

let watching = false;
function watch() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener(ANALYSIS_FINISHED, invalidateSoundFamilies);
  window.addEventListener(TRACKS_REMOVED, invalidateSoundFamilies);
}

/** The families, loaded once and shared; `failed` when the last read did not go through (the kept answer, if any,
 *  stays in `data`). */
export function useSoundFamilies(): { data: SoundFamiliesResult | null; failed: boolean; reload: () => void } {
  const [, tick] = useState(0);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    watch();
    const off = onSoundFamilies(bad => { if (alive.current) { setFailed(bad); tick(n => n + 1); } });
    if (soundFamiliesWanted()) loadSoundFamilies().catch(() => { if (alive.current) setFailed(true); });
    return () => { alive.current = false; off(); };
  }, []);
  const reload = () => {
    setFailed(false);
    loadSoundFamilies(true).catch(() => { if (alive.current) setFailed(true); });
  };
  return { data: kept, failed, reload };
}

const indexes = new WeakMap<SoundFamiliesResult, { byTrack: Map<number, SoundFamily>; names: Map<number, string> }>();

function indexOf(data: SoundFamiliesResult) {
  let found = indexes.get(data);
  if (!found) {
    const byTrack = new Map<number, SoundFamily>();
    for (const f of data.families) for (const id of f.track_ids) byTrack.set(id, f);
    found = { byTrack, names: familyNames(data.families) };
    indexes.set(data, found);
  }
  return found;
}

/** The family a track belongs to, from the shared answer (an index built once per answer). */
export function familyOfTrack(data: SoundFamiliesResult | null, trackId: number): SoundFamily | null {
  return data ? indexOf(data).byTrack.get(trackId) ?? null : null;
}

/** Every family's unique name, built once per answer. */
export function namesOf(data: SoundFamiliesResult): Map<number, string> {
  return indexOf(data).names;
}
