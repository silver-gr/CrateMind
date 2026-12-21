// «Αναφορά ηχογράφησης»: an honest review of a finished set recording (backend services/recording_review.py). The
// window is components/RecordingReviewDialog.tsx, opened from «Ιστορικό» for a session a recording overlaps. Pure
// helpers here: the shapes the backend answers with, which recordings overlap a session, the Greek words for every
// moment and total, and the chart's geometry.

export type ReviewStartKnown = "exact" | "file" | "minute" | "unknown";

export interface RecordingReviewFile {
  file: string;
  seconds: number | null;
  started_at: string | null;
  start_known: ReviewStartKnown;
  audio: "wav" | "aac";
  measured: boolean;
}

export interface RecordingReviewJob {
  state: "idle" | "running" | "done" | "failed" | "stopped";
  file: string | null;
  progress: number;
  error: string | null;
}

export interface ReviewPlay {
  play_id: number;
  track_id: number;
  deck: "A" | "B" | null;
  start: number;
  end: number | null;
  label: string;
  /** The track's own level: the median short-term loudness while it plays alone (null: never alone for 12 s). */
  level_lufs: number | null;
}

export type ReviewFlag = "jump" | "drop" | "dip";

export interface ReviewTransition {
  start: number;
  end: number;
  from_play: number;
  to_play: number;
  from: string;
  to: string;
  before_lufs: number | null;
  after_lufs: number | null;
  lowest_lufs: number | null;
  change_lu: number | null;
  dip_lu: number | null;
  gap_s: number | null;
  flags: ReviewFlag[];
}

export type MomentKind = "clip" | "codec_peak" | "pinned" | "silence" | ReviewFlag;

export interface ReviewMoment {
  kind: MomentKind;
  start: number;
  end: number;
  value: number | null;
  tracks: string[];
  digital_zero?: boolean;
  edge?: "start" | "end" | null;
  /** Of a pinned stretch, the seconds the sound really was at the ceiling (null: measured before 1.3.1). */
  at_ceiling?: number | null;
}

export interface RecordingReview {
  file: string;
  audio: "wav" | "aac";
  started_at: string | null;
  start_known: ReviewStartKnown;
  seconds: number;
  integrated_lufs: number | null;
  loudness_range_lu: number | null;
  true_peak_dbtp: number | null;
  sample_peak_dbfs: number | null;
  seconds_at_ceiling: number;
  seconds_over_ceiling: number;
  seconds_clipped: number;
  curve_step_s: number;
  curve: (number | null)[];
  ceiling_dbfs: number;
  step_lu: number;
  silence_count: number;
  silence_seconds: number;
  plays: ReviewPlay[];
  transitions: ReviewTransition[];
  moments: ReviewMoment[];
  /** Full-scale peaks after the first ones the backend lists (every other moment is always listed). */
  peaks_cut: number;
}

/** The recordings whose time overlaps a session's [startMs, endMs], newest first (as the backend lists them). */
export function overlapping(files: readonly RecordingReviewFile[], startMs: number, endMs: number): RecordingReviewFile[] {
  return files.filter(file => {
    if (!file.started_at || file.seconds == null) return false;
    const from = Date.parse(file.started_at);
    if (!Number.isFinite(from)) return false;
    // A minute's slack: a start known only from the name may be up to a minute early.
    const slack = file.start_known === "minute" ? 60_000 : 0;
    return from - slack <= endMs && from + file.seconds * 1000 + slack >= startMs;
  });
}

const MINUS = "−";

/** «−20» for an axis: a whole number, a true minus sign. */
export const axisLabel = (value: number) => (value < 0 ? `${MINUS}${Math.abs(Math.round(value))}` : `${Math.round(value)}`);

/** «−8,4», «+3,0», «0,0»: one decimal after a comma, a true minus sign. */
export function signed(value: number, plus = false): string {
  const text = Math.abs(value).toFixed(1).replace(".", ",");
  if (text === "0,0") return text;
  return value < 0 ? `${MINUS}${text}` : plus ? `+${text}` : text;
}

/** «12:34», «1:02:03»: a time into the recording (negative: before REC, shown as 0:00). */
export function stamp(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** «2:30» for a length, «0:04,5» under ten seconds, where a tenth matters. */
export function lengthText(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  return tenths > 0 && tenths < 100 ? `0:0${Math.floor(tenths / 10)},${tenths % 10}` : stamp(seconds);
}

/** A share of the recording, «12%»; «<1%» for a little; «0%» for none. */
export function shareText(part: number, whole: number): string {
  if (part <= 0 || whole <= 0) return "0%";
  const share = (part / whole) * 100;
  return share < 1 ? "<1%" : `${Math.round(share)}%`;
}

export const KIND_LABEL: Record<MomentKind, string> = {
  clip: "Clipping",
  codec_peak: "Κορυφή στο 0 dBFS",
  pinned: "Στο όριο του limiter",
  silence: "Σιωπή",
  jump: "Άλμα έντασης",
  drop: "Πτώση έντασης",
  dip: "Βύθισμα στη μετάβαση",
};

const isMove = (moment: ReviewMoment) => moment.kind === "jump" || moment.kind === "drop" || moment.kind === "dip";

/** The flagged hand-overs from the largest difference down; `WORST` of them are marked when there are more. */
export const bySize = (moments: readonly ReviewMoment[]) => moments.filter(isMove)
  .sort((a, b) => Math.abs(b.value ?? 0) - Math.abs(a.value ?? 0) || a.start - b.start);
export const WORST = 3;
const WORST_LABEL = ["η μεγαλύτερη διαφορά", "2η μεγαλύτερη διαφορά", "3η μεγαλύτερη διαφορά"];
/** «η μεγαλύτερη διαφορά», …: only among more than `WORST` flagged hand-overs, and only for the first `WORST`. */
export function worstLabel(moment: ReviewMoment, ranked: readonly ReviewMoment[]): string | null {
  return ranked.length > WORST ? WORST_LABEL[ranked.indexOf(moment)] ?? null : null;
}

/** The tone a moment's mark and label take: rose for what was heard as a fault, amber for a warning, muted for a fact
 * and for a flagged hand-over that is not among the worst. */
export function kindTone(moment: ReviewMoment, ranked: readonly ReviewMoment[] = []): "rose" | "amber" | "muted" {
  if (moment.kind === "clip") return "rose";
  if (moment.kind === "silence") return moment.edge ? "muted" : "rose";
  if (moment.kind === "codec_peak") return "muted";
  return isMove(moment) && ranked.length > WORST && ranked.indexOf(moment) >= WORST ? "muted" : "amber";
}

/** A moment's title. A pinned stretch carries its length, so its sentence is said once for all of them. */
export function momentTitle(moment: ReviewMoment): string {
  if (moment.kind !== "pinned") return KIND_LABEL[moment.kind];
  const span = lengthText(Math.max(0, moment.end - moment.start));
  return `${KIND_LABEL.pinned} · ${moment.at_ceiling == null ? `με διακοπές, σε διάστημα ${span}` : `${lengthText(moment.at_ceiling)} μέσα σε ${span}`}`;
}

/** One line on what a moment is, in plain Greek. */
export function momentDetail(moment: ReviewMoment, review: Pick<RecordingReview, "transitions" | "ceiling_dbfs">): string {
  const length = lengthText(Math.max(0, moment.end - moment.start));
  switch (moment.kind) {
    case "clip":
      return `Ο ήχος έφτασε στο 0 dBFS για ${length}: ακούγεται παραμόρφωση.`;
    case "codec_peak":
      return `Κορυφή ${signed(moment.value ?? 0)} dBFS για ${length}. Στο AAC μπορεί να είναι της κωδικοποίησης· το WAV θα το έλεγε σίγουρα.`;
    case "pinned":
      return `Οι κορυφές έφταναν ξανά και ξανά στο όριο του limiter (${signed(review.ceiling_dbfs)} dBFS): εκεί το δυνατό μέρος χάνει δυναμική. `
        + (moment.at_ceiling == null ? "Η κάρτα «Στο όριο του limiter» μετρά μόνο τον χρόνο πάνω στο όριο, όχι όλο το διάστημα."
          : "Ο χρόνος πάνω στο όριο είναι μέρος του χρόνου της κάρτας «Στο όριο του limiter».");
    case "silence": {
      const what = moment.digital_zero ? "Απόλυτη σιωπή (ψηφιακό μηδέν)" : "Σχεδόν σιωπή (κάτω από −60 dBFS)";
      const where = moment.edge === "start" ? " στην αρχή της εγγραφής" : moment.edge === "end" ? " στο τέλος της εγγραφής" : "";
      return `${what} για ${length}${where}.`;
    }
    default: {
      const move = review.transitions.find(t => t.start === moment.start && t.end === moment.end && t.flags.includes(moment.kind as ReviewFlag));
      const before = move?.before_lufs, after = move?.after_lufs;
      if (moment.kind === "dip") {
        return `Μέσα στη μετάβαση η ένταση έπεσε ${signed(moment.value ?? 0)} LU κάτω από την πιο σιγανή πλευρά`
          + (move?.lowest_lufs != null ? ` (έως ${signed(move.lowest_lufs)} LUFS).` : ".");
      }
      const word = moment.kind === "jump" ? "πιο δυνατά" : "πιο σιγανά";
      return `Το επόμενο κομμάτι παίζει ${signed(Math.abs(moment.value ?? 0))} LU ${word} από το προηγούμενο`
        + (before != null && after != null ? `: ${signed(before)} → ${signed(after)} LUFS.` : ".");
    }
  }
}

/** Where a moment stands among the tracks: «A → B» for a hand-over, the tracks heard otherwise. */
export function momentTracks(moment: ReviewMoment): string {
  if (isMove(moment)) return moment.tracks.join(" → ");
  return moment.tracks.join(" · ");
}

export type MomentFilter = "all" | "transitions" | "silences" | "peaks";

export function inFilter(moment: ReviewMoment, filter: MomentFilter): boolean {
  switch (filter) {
    case "all": return true;
    case "transitions": return isMove(moment);
    case "silences": return moment.kind === "silence";
    case "peaks": return moment.kind === "clip" || moment.kind === "codec_peak" || moment.kind === "pinned";
  }
}

/** A moment the DJ would want to hear again: everything but the silence before the first track and after the last. */
export const isFlag = (moment: ReviewMoment) => !(moment.kind === "silence" && moment.edge) && moment.kind !== "codec_peak";

/** What the report says about where its times come from. */
export function startNote(review: Pick<RecordingReview, "start_known">): string | null {
  switch (review.start_known) {
    case "exact":
    case "file":
      return null;
    case "minute":
      return "Η ώρα έναρξης της εγγραφής είναι γνωστή μόνο ως το λεπτό: οι μεταβάσεις και τα κομμάτια μπορεί να απέχουν έως ένα λεπτό από τον ήχο.";
    case "unknown":
      return "Η ώρα έναρξης της εγγραφής δεν βρέθηκε: η αναφορά δείχνει μόνο την ένταση, χωρίς κομμάτια και μεταβάσεις.";
  }
}

export const AAC_NOTE = "Η εγγραφή είναι AAC: οι κορυφές ανεβαίνουν λίγο από την κωδικοποίηση (έως 0,7 dB στα 256 kbps, έως 3 dB στα 128), οπότε το clipping και ο χρόνος πάνω από το όριο μετρώνται σίγουρα μόνο σε WAV.";

/** Hand-overs with no level on a side (a track never alone for 12 s): not judged, so never counted as clean. */
export const unjudged = (review: Pick<RecordingReview, "transitions">) =>
  review.transitions.filter(t => t.before_lufs == null || t.after_lufs == null).length;

/** The line under the list when the backend listed only the first full-scale peaks. */
export function peaksCutNote(review: Pick<RecordingReview, "peaks_cut" | "moments">): string | null {
  if (!review.peaks_cut) return null;
  const shown = review.moments.filter(m => m.kind === "clip" || m.kind === "codec_peak").length;
  return `Δείχνονται οι πρώτες ${shown.toLocaleString("el-GR")} κορυφές στο 0 dBFS· άλλες ${review.peaks_cut.toLocaleString("el-GR")} μετά από αυτές δεν δείχνονται.`;
}

/** A sentence on the whole set, from the totals. */
export function verdict(review: RecordingReview): string {
  const flags = review.moments.filter(isFlag).length + (review.audio === "wav" ? review.peaks_cut : 0);
  const share = review.seconds > 0 ? review.seconds_at_ceiling / review.seconds : 0;
  const open = unjudged(review);
  const parts: string[] = [];
  if (!flags) {
    const none = ["καμία σιωπή μέσα στο set", "κανένα clipping"];
    if (open < review.transitions.length || !review.transitions.length) none.push(`καμία μετάβαση με άλμα ${review.step_lu} LU`);
    parts.push(`Δεν βρέθηκε τίποτα να ελέγξεις: ${none.join(", ")}.`);
  } else parts.push(`${flags.toLocaleString("el-GR")} ${flags === 1 ? "σημείο" : "σημεία"} για να τα ακούσεις ξανά.`);
  if (open) {
    parts.push(`${open.toLocaleString("el-GR")} ${open === 1 ? "μετάβαση δεν κρίθηκε" : "μεταβάσεις δεν κρίθηκαν"}: `
      + `ένα από τα δύο κομμάτια δεν ακούστηκε μόνο του αρκετά (12 δευτερόλεπτα) για να μετρηθεί η έντασή του.`);
  }
  if (share >= 0.25) parts.push(`Το ${Math.round(share * 100)}% της εγγραφής είναι πατημένο στο όριο του limiter: το Auto Gain ή ένα χαμηλότερο TRIM θα άφηνε χώρο.`);
  return parts.join(" ");
}

// --- the chart ------------------------------------------------------------------------------------------------------

export interface ChartScale {
  top: number;
  bottom: number;
}

/** The loudness axis: from 1 LU over the loudest 3 s, rounded up to 5 LU (0 at most), down to 30 LU under it. */
export function chartScale(curve: readonly (number | null)[]): ChartScale {
  const heard = curve.filter((v): v is number => v != null);
  const loudest = heard.length ? Math.max(...heard) : -10;
  const top = Math.min(0, Math.ceil((loudest + 1) / 5) * 5);
  return { top, bottom: top - 30 };
}

/** The curve as SVG path data in a width × height box; a gap (silence) breaks the line. */
export function curvePath(curve: readonly (number | null)[], step: number, seconds: number, width: number, height: number,
  scale: ChartScale): string {
  if (seconds <= 0) return "";
  const x = (t: number) => (t / seconds) * width;
  const y = (v: number) => ((scale.top - Math.max(scale.bottom, Math.min(scale.top, v))) / (scale.top - scale.bottom)) * height;
  let path = "";
  let pen = false;
  curve.forEach((value, i) => {
    if (value == null) { pen = false; return; }
    // Each value is the 3 s window that ends there; drawn at its middle.
    const point = `${x((i + 0.5) * step).toFixed(1)},${y(value).toFixed(1)}`;
    path += pen ? `L${point}` : `M${point}`;
    pen = true;
  });
  return path;
}

/** Time ticks every 5, 10, 15 or 30 minutes (about six over the recording). */
export function timeTicks(seconds: number): number[] {
  const steps = [60, 300, 600, 900, 1800, 3600];
  const step = steps.find(s => seconds / s <= 7) ?? 3600;
  const out: number[] = [];
  for (let t = step; t < seconds - step * 0.3; t += step) out.push(t);
  return out;
}

/** The loudness value (and time) nearest to a point of the chart, for the crosshair. */
export function valueAt(curve: readonly (number | null)[], step: number, t: number): number | null {
  const i = Math.min(curve.length - 1, Math.max(0, Math.floor(t / step)));
  return curve[i] ?? null;
}

/** The tracks heard at a time (bands overlap during a hand-over). */
export function playsAt(plays: readonly ReviewPlay[], t: number, seconds: number): ReviewPlay[] {
  return plays.filter(p => p.start <= t && (p.end ?? seconds) >= t);
}

/** The bands of the tracks, clipped to the recording: each play's [start, end] in seconds, with its lane. */
export function bands(plays: readonly ReviewPlay[], seconds: number): { play: ReviewPlay; from: number; to: number; lane: 0 | 1 }[] {
  const out: { play: ReviewPlay; from: number; to: number; lane: 0 | 1 }[] = [];
  let lastLane: 0 | 1 = 1;
  for (const play of plays) {
    const from = Math.max(0, play.start), to = Math.min(seconds, play.end ?? seconds);
    if (to <= from) continue;
    // Deck A above, deck B below; a play without a deck takes the lane the previous one did not.
    const lane: 0 | 1 = play.deck === "A" ? 0 : play.deck === "B" ? 1 : (lastLane === 0 ? 1 : 0);
    lastLane = lane;
    out.push({ play, from, to, lane });
  }
  return out;
}
