import type { PlaySession } from "./playHistory";

export type Side = "a" | "b";
export type Journal = { id: string; size: number; revision: string; last: number; sessions: number[] };
export type PlayedKey = { code: string; cents: number; shift: number; lock: boolean; rate: number };
export type MixedDeck = {
  title: string | null; artist: string | null; keys: (PlayedKey | null)[]; rates: number[]; manual: string[]; auto: string[];
};
export type Handover = {
  start: number; end: number; reference: Side; partial: boolean; decks: Record<Side, MixedDeck>;
  metrics: Record<string, number | null>; missing: Record<string, string>; sync: string[]; relations: string[];
};
export type DebriefSummary = {
  start: number; count: number; medians: Record<string, { value: number | null; n: number }>;
  missing?: Record<string, string[]>; keys: Record<string, number>; movement: Record<string, number>;
};
export type Debrief = {
  start: number; end: number; logs: Journal[]; rows: Handover[]; recent: DebriefSummary[];
  revision: string; can_write: boolean; written: PracticeItem[] | null; written_error?: string;
  gaps: { reason: string; start: number | null; end: number | null; count: number | null }[];
  unclosed: number; precision_ms: number; noise_ms: number;
};

export const basic = { bars: "Διάρκεια", offset: "Απόκλιση beat", drift: "Μεταβολή απόκλισης",
  sync: "Χρόνος με Sync", low: "Μαζί τα LOW", level: "Στάθμη από REC", tempo_a: "Tempo A", tempo_b: "Tempo B" };
export const more = { start: "Αρχή", end: "Τέλος", bar_a_start: "Αρχικό bar A", bar_a_end: "Τελικό bar A",
  bar_b_start: "Αρχικό bar B", bar_b_end: "Τελικό bar B", phrase_a_start: "Φράση A · αρχή",
  phrase_a_end: "Φράση A · τέλος", phrase_b_start: "Φράση B · αρχή", phrase_b_end: "Φράση B · τέλος" };
export type PracticeItem = {
  transition: number; metric: keyof typeof basic | keyof typeof more; value: number; exercise: string;
};
type VerifiedTags = { artist?: string; title?: string };
export type WritingPreview = {
  token: string; destination: string; model: string; body: string;
  transitions: { transition: number; a?: VerifiedTags; b?: VerifiedTags;
    metrics: Partial<Record<PracticeItem["metric"], number>> }[];
};

export function linkedPlay(selected: PlaySession | null, deleted: ReadonlySet<string>) {
  return selected?.plays.find(play => play.mix_logs?.some(id => !deleted.has(id)))?.id ?? null;
}

export const panelDate = (at: number) => new Date(at).toLocaleString("el-GR", {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export const elapsed = (seconds: number) => {
  const ticks = Math.round(Math.abs(seconds) * 10);
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(ticks / 36000);
  return (seconds < 0 ? "−" : "") + (h ? h + ":" : "") + two(Math.floor(ticks / 600) % 60) + ":" + two(Math.floor(ticks / 10) % 60) + "," + ticks % 10;
};

export const numberText = (value: number, precision = 2, signed = false) => {
  const n = Number(value.toFixed(precision));
  return (n < 0 ? "−" : signed && n > 0 ? "+" : "") + Math.abs(n).toLocaleString("el-GR", { maximumFractionDigits: precision });
};

export function metricText(key: string, value: number) {
  if (key === "start" || key === "end") return elapsed(value);
  if (key === "level") return numberText(value, 1, true) + " LU";
  if (key === "offset" || key === "drift") return numberText(value, 0, true) + " ms";
  if (key === "sync") return numberText(value, 1) + "%";
  if (key.startsWith("tempo")) return numberText(value, 2, true) + "%";
  return numberText(value, 2, key.startsWith("phrase")) + (key.startsWith("bar_") ? "" : " bars");
}

export const relationName = (value: string) => ({
  same: "ίδια", adjacent: "γειτονική", relative: "σχετική", other: "άλλη", unknown: "άγνωστο · λείπει βέβαιη τονικότητα",
}[value] ?? "άγνωστο · λείπει η σχέση");
export const bandName = (s: string) => s === "FILTER" ? "φίλτρο" : s;

export function playedKey(key: PlayedKey | null) {
  if (!key) return "άγνωστο · λείπει βέβαιη τονικότητα";
  return key.code + (key.cents ? " " + numberText(key.cents, 1, true) + " cents" : "")
    + " · " + (key.lock ? "κλείδωμα " + numberText(key.shift, 0, true) + " ημιτ." : "χωρίς κλείδωμα");
}

export const gapName = (reason: string) => ({
  queue: "καθυστέρηση αποθήκευσης", post: "αποτυχία αποστολής", clock: "διακοπή δειγματοληψίας", damaged: "ελλιπής εγγραφή",
}[reason] ?? "άγνωστο · δεν έχει καταγραφεί αιτία");
