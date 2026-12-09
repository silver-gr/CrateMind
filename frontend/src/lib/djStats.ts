import { quotable } from "./searchSuggest";

/** «Στατιστικά DJ»: the answer of `GET /api/history/stats` (backend services/dj_stats.py), and what the view makes of it. */

export type DjStatsPeriod = "30" | "365" | "all";
export type KeyStep = "same" | "adjacent" | "relative" | "other" | "unknown";

export interface DjStatsTrack { id: number; artist: string; title: string }

export interface DjStatsTop {
  plays: number;
  tracks: (DjStatsTrack & { plays: number })[];
  artists: { artist: string; plays: number }[];
  substyles: { substyle: string | null; plays: number }[];
}

export interface DjStatsCurvePoint { minute: number; median: number; low: number; high: number; sessions: number }

export interface DjStats {
  totals: {
    plays: number;
    without_deck: number;
    sessions: number;
    hours: number;
    longest_minutes: number | null;
    median_minutes: number | null;
    tracks: number;
    first: number | null;
    last: number | null;
  };
  months: { month: string; sessions: number; hours: number; plays: number }[];
  top: Record<DjStatsPeriod, DjStatsTop>;
  bpm_curve: DjStatsCurvePoint[];
  key_steps: Record<KeyStep, number>;
  bpm_jumps: {
    bins: { delta: number; count: number }[];
    step: number;
    clip: number;
    unknown: number;
    in_pitch_range: number;
    median_abs: number | null;
  };
  /** Ten tenths of a session; each row counts plays with no energy rating (index 0), then bands 1-5. */
  energy_by_position: number[][];
  pairs: { from: DjStatsTrack; to: DjStatsTrack; count: number }[];
}

export const PERIODS: { value: DjStatsPeriod; label: string }[] = [
  { value: "30", label: "30 μέρες" },
  { value: "365", label: "Έτος" },
  { value: "all", label: "Όλα" },
];

export const KEY_STEPS: { step: KeyStep; label: string; hint: string }[] = [
  { step: "same", label: "Ίδιο key", hint: "Το επόμενο κομμάτι στο ίδιο key." },
  { step: "adjacent", label: "±1 στον τροχό", hint: "Ένα βήμα στον τροχό Camelot, ίδιο γράμμα (π.χ. 8A → 9A)." },
  { step: "relative", label: "Σχετικό", hint: "Ίδιος αριθμός, άλλο γράμμα: από minor σε major και πίσω (π.χ. 8A → 8B)." },
  { step: "other", label: "Άλλη αλλαγή", hint: "Κάθε άλλο βήμα: μεγαλύτερο άλμα ή διαγώνια κίνηση." },
  { step: "unknown", label: "Άγνωστο key", hint: "Ένα από τα δύο κομμάτια δεν έχει key." },
];

/** A view reads a curve point only when this many sessions reached that minute: one session is no median. */
export const MIN_CURVE_SESSIONS = 3;

/** The two lists that open a search in the table. */
export const NEVER_PLAYED_APPROVED = "status:approved,weapon never_played";
export const MOST_PLAYED = "plays:5+ sort:-plays";

const MONTHS = ["Ιαν", "Φεβ", "Μαρ", "Απρ", "Μάι", "Ιούν", "Ιούλ", "Αύγ", "Σεπ", "Οκτ", "Νοέ", "Δεκ"];

/** «Νοέ 26» for "2026-11". */
export function monthLabel(month: string): string {
  const [year, index] = month.split("-").map(Number);
  return `${MONTHS[index - 1] ?? "?"} ${String(year % 100).padStart(2, "0")}`;
}

/** «79» from 79.21 hours, «1,5» under ten hours, «0» for none. */
export function hoursText(hours: number): string {
  if (hours <= 0) return "0";
  if (hours >= 10) return String(Math.round(hours));
  return (Math.round(hours * 10) / 10).toLocaleString("el-GR");
}

/** «0», «+4», «−6», and the tails «≤−20», «≥+20». */
export function jumpLabel(delta: number, clip: number): string {
  if (delta === 0) return "0";
  const sign = delta > 0 ? "+" : "−";
  const body = `${sign}${Math.abs(delta)}`;
  if (Math.abs(delta) >= clip) return delta > 0 ? `≥${body}` : `≤${body}`;
  return body;
}

/** «12%», a share of a whole; «0%» for an empty whole. */
export function share(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "0%";
}

/** The minutes a curve may show, split into runs where a minute is missing (a gap inside sessions, or fewer sessions). */
export function curveRuns(points: readonly DjStatsCurvePoint[], min = MIN_CURVE_SESSIONS): DjStatsCurvePoint[][] {
  const runs: DjStatsCurvePoint[][] = [];
  let last = -2;
  for (const point of points) {
    if (point.sessions < min) continue;
    if (point.minute !== last + 1 || !runs.length) runs.push([]);
    runs[runs.length - 1].push(point);
    last = point.minute;
  }
  return runs;
}

/** The y range a curve is drawn on: the quartiles' extremes, widened to whole 5 BPM and at least 10 BPM tall. */
export function curveRange(runs: readonly DjStatsCurvePoint[][]): [number, number] | null {
  const all = runs.flat();
  if (!all.length) return null;
  let lo = Math.floor(Math.min(...all.map(p => p.low)) / 5) * 5;
  let hi = Math.ceil(Math.max(...all.map(p => p.high)) / 5) * 5;
  if (hi - lo < 10) { const mid = (hi + lo) / 2; lo = Math.floor((mid - 5) / 5) * 5; hi = lo + 10; }
  return [lo, hi];
}

/** Tick minutes along a curve of `span` minutes: every 30′ up to two hours, then every hour. */
export function minuteTicks(span: number): number[] {
  const step = span <= 120 ? 30 : 60;
  const ticks = [];
  for (let m = 0; m <= span; m += step) ticks.push(m);
  return ticks;
}

/** «0′», «30′», «1ω», «1ω 30′». */
export function minuteLabel(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  if (!h) return `${m}′`;
  return m ? `${h}ω ${m}′` : `${h}ω`;
}

/** Each tenth's counts as shares of that tenth (band order kept); an empty tenth is all zeros. */
export function positionShares(bins: readonly number[][]): number[][] {
  return bins.map(row => {
    const total = row.reduce((a, b) => a + b, 0);
    return row.map(count => (total ? count / total : 0));
  });
}

/** How many of the counted plays carry an energy rating. */
export function ratedPlays(bins: readonly number[][]): { rated: number; total: number } {
  let rated = 0, total = 0;
  for (const row of bins) row.forEach((count, band) => { total += count; if (band) rated += count; });
  return { rated, total };
}

/** The search that lists an artist's tracks, or null for a name with nothing to search by. */
export function artistQuery(name: string): string | null {
  const part = quotable(name);
  return part ? `artist:"${part}"` : null;
}

/** The search that lists a sub-genre's tracks (`substyle:` also reads the artist's confirmed genre). */
export function substyleQuery(substyle: string): string {
  return `substyle:${substyle}`;
}

/** «Artist — Title», or the title alone. */
export function trackText(track: DjStatsTrack): string {
  return track.artist ? `${track.artist} — ${track.title}` : track.title || "Χωρίς τίτλο";
}
