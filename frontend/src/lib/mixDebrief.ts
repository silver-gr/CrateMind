import type { PlaySession } from "./playHistory";
import { lengthText, shareText, stamp } from "./recordingReview";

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
/** A span of holes of one kind. `hidden`: the window was hidden or covered (null: a log from before 1.3.1, or a lost send). */
export type Gap = { reason: string; start: number | null; end: number | null; count: number | null; holes: number; hidden: boolean | null };
export type Debrief = {
  start: number; end: number; logs: Journal[]; rows: Handover[]; recent: DebriefSummary[];
  revision: string; can_write: boolean; written: PracticeItem[] | null; written_error?: string;
  gaps: Gap[];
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
  token: string; destination: string; model: string; body: string; instructions: string;
  transitions: { transition: number; a?: VerifiedTags; b?: VerifiedTags; outgoing?: "A" | "B"; incoming?: "A" | "B";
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

const barsText = (n: number) => numberText(n) + (Math.abs(n) === 1 ? " bar" : " bars");
/** Bars as they are read: a length is whole from one bar up, everything else goes to the beat, a quarter of a bar. */
const roundedBars = (key: string, value: number) =>
  (key === "bars" || key === "low") && Math.abs(value) >= 1 ? Math.round(value) : Math.round(value * 4) / 4;

/** A distance from the phrase line: «2 bars πριν», «στη γραμμή»; `full` names the line, where no label does. */
export function phraseText(value: number, full = false) {
  const n = roundedBars("phrase", value);
  if (n === 0) return full ? "πάνω στη γραμμή φράσης" : "στη γραμμή";
  return barsText(Math.abs(n)) + (n < 0 ? full ? " πριν από τη γραμμή φράσης" : " πριν" : full ? " μετά τη γραμμή φράσης" : " μετά");
}

export function metricText(key: string, value: number) {
  if (key === "start" || key === "end") return elapsed(value);
  if (key === "level") return numberText(value, 1, true) + " LU";
  if (key === "offset" || key === "drift") return numberText(value, 0, true) + " ms";
  if (key === "sync") return numberText(value, 1) + "%";
  if (key.startsWith("tempo")) return numberText(value, 2, true) + "%";
  if (key.startsWith("phrase")) return phraseText(value);
  return key.startsWith("bar_") ? numberText(roundedBars(key, value)) : barsText(roundedBars(key, value));
}

/** The measured value behind a rounded one, for the hover; undefined where nothing was rounded away. */
export function exactText(key: string, value: number | null | undefined) {
  if (value == null || !/^(bars$|low$|bar_|phrase)/.test(key) || Math.abs(value - roundedBars(key, value)) < 0.005) return undefined;
  return key.startsWith("bar_") ? "bar " + numberText(value) : numberText(value, 2, key.startsWith("phrase")) + " bars";
}

/** «Artist - Title», as the lists, the recording report and the YouTube chapters write a track. */
export const trackLabel = (deck: { artist?: string | null; title?: string | null }) =>
  [deck.artist || "άγνωστος καλλιτέχνης", deck.title || "άγνωστος τίτλος"].join(" - ");

/** What an exercise is about, in plain words: which deck did what for a phrase, the name and value for the rest. */
export function citationText(key: PracticeItem["metric"], value: number, first: Side) {
  const phrase = /^phrase_([ab])_(start|end)$/.exec(key);
  if (!phrase) return ({ ...basic, ...more })[key] + " · " + metricText(key, value);
  const deck = phrase[1].toUpperCase(), out = first.toUpperCase(), inn = first === "a" ? "B" : "A";
  const where = phraseText(value, true);
  if (phrase[2] === "start") return deck === inn ? `Το ${inn} μπήκε ${where}` : `Όταν μπήκε το ${inn}, το ${out} ήταν ${where}`;
  return deck === out ? `Το ${out} βγήκε ${where}` : `Όταν βγήκε το ${out}, το ${inn} ήταν ${where}`;
}

/** The columns of the transitions' table: one no transition has a value for is left out and its reason said once. */
export const COLUMNS = [
  { key: "bars", label: "Διάρκεια", width: 108 }, { key: "offset", label: "Beat", width: 105 },
  { key: "low", label: "Μαζί τα LOW", width: 106 }, { key: "level", label: "Διαφορά LU", width: 98 },
] as const;
export function tableColumns(rows: readonly Handover[]) {
  const shown = COLUMNS.filter(c => c.key === "bars" || rows.some(r => r.metrics[c.key] != null));
  const left = rows.length ? COLUMNS.filter(c => !shown.includes(c)) : [];
  return { shown, notes: left.map(c => {
    const reasons = [...new Set(rows.map(r => r.missing[c.key] ?? "δεν υπάρχει μέτρηση"))];
    return `«${c.label}»: δεν μετρήθηκε σε καμία μετάβαση (${reasons.join(" · ")}).`;
  }) };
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

const gapName = (reason: string) => ({
  queue: "καθυστέρηση αποθήκευσης", post: "αποτυχία αποστολής", clock: "διακοπή δειγματοληψίας", damaged: "ελλιπής εγγραφή",
}[reason] ?? "άγνωστο · δεν έχει καταγραφεί αιτία");
function gapWhy(gap: Gap) {
  const lost = gap.count ? " · " + gap.count.toLocaleString("el-GR") + (gap.count === 1 ? " δείγμα" : " δείγματα") : "";
  if (gap.reason !== "clock" || gap.hidden === false) return gapName(gap.reason) + lost;
  if (gap.hidden) return "το παράθυρο ήταν κρυφό ή καλυμμένο";
  // A log from before 1.3.1 cannot say it; readings about a second apart for a while are what a hidden window leaves.
  return gap.holes > 1 ? "αραιές ενδείξεις, πιθανότατα με κρυφό ή καλυμμένο παράθυρο" : gapName(gap.reason);
}

/** The holes of a log: how much of the session they cover, then one line per span and one per kind of single hole. */
export function gapReport({ gaps, start, end }: Pick<Debrief, "gaps" | "start" | "end">) {
  const length = (g: Gap) => g.start == null || g.end == null ? 0
    : Math.max(0, Math.min(end, g.end) - Math.max(start, g.start)) / 1000;
  const total = (end - start) / 1000, covered = Math.min(total, gaps.reduce((sum, g) => sum + length(g), 0));
  const lines = gaps.filter(g => g.holes > 1 && g.start != null && g.end != null).sort((a, b) => a.start! - b.start!)
    .map(g => `${stamp((g.start! - start) / 1000)}–${stamp((g.end! - start) / 1000)} · ${lengthText(length(g))} · ${gapWhy(g)}`);
  const single = gaps.filter(g => g.holes === 1 || g.start == null || g.end == null);
  for (const kind of new Set(single.map(g => gapWhy({ ...g, count: null })))) {
    const same = single.filter(g => gapWhy({ ...g, count: null }) === kind);
    const why = gapWhy({ ...same[0], count: same.reduce((n, g) => n + (g.count ?? 0), 0) || null });
    const seconds = same.reduce((sum, g) => sum + length(g), 0);
    const [at] = same;
    lines.push([same.length > 1 ? `${same.length.toLocaleString("el-GR")} σύντομα κενά` : at.start != null && stamp((at.start - start) / 1000),
      seconds > 0 && lengthText(seconds) + (same.length > 1 ? " συνολικά" : ""), why].filter(Boolean).join(" · "));
  }
  return { lines, hidden: gaps.some(g => g.reason === "clock" && g.hidden !== false && g.holes > 1),
    text: covered > 0 ? `${lengthText(covered)} από ${stamp(total)} (${shareText(covered, total)})` : "χωρίς γνωστή διάρκεια" };
}
