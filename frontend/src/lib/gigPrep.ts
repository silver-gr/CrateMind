// «Προετοιμασία gig» (Set Builder › «Προετοιμασία gig…»): what each track of a set still needs before a gig, and the
// words of «Αντιγραφή σε φάκελο / USB». Pure. The data is GET /sets/{id}/gig-check (backend/app/services/gig_prep.py);
// «Έτοιμο για mix» is the inspector's own `mixReadiness`, so the checklist and the inspector never disagree.
import { camelotCode, resolveKey, toCamelot } from "./camelot";
import { GATE_HINT, GATE_TEXT, mixReadiness, UNKNOWN_HINT, type MixGate } from "./measuredFacts";
import { riskReasonText, warningLines, type WarningLine } from "./setChecks";
import { effectiveBpm } from "./tempo";
import type { TrackStructure } from "./trackStructure";
import type { BeatGridDto, Profile, SetAnalysis, Track } from "./types";

export type FileState = "ok" | "missing" | "away" | "disabled" | "unreadable";

export interface GigCheckRow {
  position: number;
  track: Track;
  file: FileState;
  measured: boolean;
  beatgrid: BeatGridDto | null;
  downbeat_s: number | null;
  structure: TrackStructure | null;
  cues: number;
  profile: Partial<Profile> | null;
  floor_risk: boolean;
}

export interface GigCheck {
  set_id: number;
  title: string;
  rows: GigCheckRow[];
  total_duration: number;
  transition_warnings: SetAnalysis["transition_warnings"];
}

/** What a line asks the DJ to do, and where: open the track in «Αρχεία» (its BPM, key and status are set in the
 * inspector), load it on a deck (the downbeat tool and the cue pads), or Settings (the analysis, the music folders). */
export type GigFix = "library" | "deck" | "analysis" | "folders";
/** `stop`: the track cannot be played as it is. `warn`: it plays, with something missing. `unknown`: not measured. */
export type GigTone = "stop" | "warn" | "unknown";
export type GigCheckId = "file" | "bpm" | "key" | MixGate | "mix" | "cues" | "loudness" | "status" | "risk";

export interface GigLine { id: GigCheckId; tone: GigTone; text: string; hint: string; fix: GigFix | null }
export interface GigRowView { position: number; place: number; track: Track; label: string; lines: GigLine[] }

export const GIG_TITLE = "Προετοιμασία gig";
export const GIG_MENU = "Προετοιμασία gig…";
export const GIG_DESCRIPTION = "Τι χρειάζεται κάθε κομμάτι του set πριν το gig. Τίποτα δεν αλλάζει από εδώ: κάθε γραμμή δείχνει πού διορθώνεται.";
export const ALL_READY = "Όλα τα κομμάτια είναι έτοιμα.";

export const FILE_TEXT: Record<Exclude<FileState, "ok">, { text: string; hint: string; fix: GigFix }> = {
  missing: { text: "Λείπει το αρχείο", hint: "Το αρχείο δεν βρίσκεται εκεί που το ξέρει η συλλογή: μετακινήθηκε, μετονομάστηκε ή σβήστηκε. Μια σάρωση βρίσκει όσα μετακινήθηκαν.", fix: "library" },
  away: { text: "Ο δίσκος δεν είναι συνδεδεμένος", hint: "Ο φάκελος μουσικής του κομματιού δεν είναι συνδεδεμένος σε αυτή τη συσκευή. Σύνδεσε τον δίσκο του.", fix: "folders" },
  disabled: { text: "Ο φάκελος δεν χρησιμοποιείται πια", hint: "Ο φάκελος μουσικής του κομματιού έχει αφαιρεθεί. Τον ξαναβάζεις από τις Ρυθμίσεις › «Συλλογή».", fix: "folders" },
  unreadable: { text: "Το αρχείο δεν διαβάζεται", hint: "Το αρχείο υπάρχει, αλλά δεν ανοίγει για ανάγνωση (δικαιώματα ή χαλασμένος δίσκος).", fix: "library" },
};
export const BPM_MISSING = { text: "Χωρίς BPM", hint: "Χωρίς BPM δεν δουλεύουν το Sync και οι μεταβάσεις. Γράψε το BPM του κομματιού, ή τρέξε την ανάλυση." };
export const KEY_MISSING = { text: "Χωρίς key", hint: "Το CrateMind δεν ξέρει το key του κομματιού. Διάλεξέ το με το μολύβι δίπλα στο key, ή τρέξε την ανάλυση." };
export const keyUncertain = (key: string) => ({
  text: `Αβέβαιο key (${key}?)`,
  hint: "Οι αναλύσεις διαφωνούν ή δεν είναι σίγουρες για το key. Άκουσέ το και διάλεξε το σωστό με το μολύβι δίπλα στο key.",
});
export const CUES_MISSING = { text: "Χωρίς cue", hint: "Το κομμάτι δεν έχει κανένα cue. Φόρτωσέ το σε deck και βάλε ένα στα pads." };
export const LOUDNESS_MISSING = { text: "Χωρίς μέτρηση LUFS", hint: "Η ένταση του κομματιού δεν έχει μετρηθεί, οπότε το Auto Gain δεν ξέρει πόσο να το διορθώσει. Τρέξε «Ανάλυση · μόνο νέα»." };
export const MIX_UNMEASURED = "Δεν έχει αναλυθεί";
export const MIX_UNKNOWN = "Mix: άγνωστο";
const STATUS_HINT = "Η κατάσταση του κομματιού λέει να μην παιχτεί. Άλλαξέ την στην κάρτα του κομματιού, ή βγάλ' το από το set.";
const RISK_HINT = "Σημειωμένο ως ρίσκο για το floor. Δεν σημαίνει λάθος: σκέψου μόνο πότε το βάζεις.";

export const FIX_TEXT: Record<GigFix, string> = {
  library: "Άνοιγμα στα Αρχεία",
  deck: "Φόρτωση σε deck",
  analysis: "Ρυθμίσεις › Συλλογή › Ανάλυση αρχείων ήχου",
  folders: "Ρυθμίσεις › Συλλογή",
};

const label = (track: Track) => `${track.artist || "Άγνωστος καλλιτέχνης"} - ${track.title || track.file_name || ""}`;
const GATE_FIX: Record<MixGate, GigFix> = { downbeat: "deck", grid: "deck", structure: "analysis" };

/** Every line one track fails, in a fixed order: the file, BPM, key, the mix gates, cues, loudness, status, risk. */
export function gigLines(row: GigCheckRow): GigLine[] {
  const lines: GigLine[] = [];
  if (row.file !== "ok") lines.push({ id: "file", tone: "stop", ...FILE_TEXT[row.file] });
  const bpm = effectiveBpm(row.track);
  if (bpm == null) lines.push({ id: "bpm", tone: "stop", ...BPM_MISSING, fix: "library" });
  const shown = resolveKey(row.track);
  if (!shown.key) lines.push({ id: "key", tone: "warn", ...KEY_MISSING, fix: "library" });
  else if (shown.uncertain) {
    const cam = toCamelot(shown.key);
    lines.push({ id: "key", tone: "warn", ...keyUncertain(cam ? camelotCode(cam) : shown.key), fix: "library" });
  }
  const readiness = mixReadiness({
    measured: row.measured, dto: row.beatgrid, structure: row.structure, bpm,
    downbeat: { value: row.downbeat_s, ready: true, failed: false },
  });
  if (readiness.state === "missing") {
    for (const gate of readiness.gates) lines.push({ id: gate, tone: "warn", text: GATE_TEXT[gate], hint: GATE_HINT[gate], fix: GATE_FIX[gate] });
  } else if (readiness.state === "unknown") {
    const unmeasured = readiness.reason === "unmeasured";
    lines.push({
      id: "mix", tone: "unknown", text: unmeasured ? MIX_UNMEASURED : MIX_UNKNOWN, hint: UNKNOWN_HINT[readiness.reason],
      fix: readiness.reason === "unscored" ? "deck" : readiness.reason === "unmeasured" ? "analysis" : null,
    });
  }
  if (row.cues < 1) lines.push({ id: "cues", tone: "warn", ...CUES_MISSING, fix: "deck" });
  if (row.track.loudness_lufs == null) lines.push({ id: "loudness", tone: "warn", ...LOUDNESS_MISSING, fix: "analysis" });
  const status = row.profile?.personal_status;
  if (status === "retired" || status === "avoid") {
    lines.push({ id: "status", tone: "stop", text: capital(riskReasonText(status) ?? status), hint: STATUS_HINT, fix: "library" });
  } else if (row.floor_risk) {
    lines.push({ id: "risk", tone: "warn", text: capital(riskReasonText("floor") ?? ""), hint: RISK_HINT, fix: "library" });
  }
  return lines;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export interface GigSummary {
  rows: GigRowView[];
  ready: number;
  /** How many tracks cannot play at all: the file is missing, away, switched off or unreadable. */
  stops: number;
  /** How many tracks fail each check, in `CHECK_ORDER`. */
  counts: { id: GigCheckId; text: string; count: number }[];
  warnings: WarningLine[];
  total: number;
}

export const CHECK_ORDER: { id: GigCheckId; text: string }[] = [
  { id: "file", text: "Αρχείο" }, { id: "bpm", text: "BPM" }, { id: "key", text: "Key" },
  { id: "downbeat", text: "Downbeat" }, { id: "grid", text: "Grid" }, { id: "structure", text: "Δομή" },
  { id: "mix", text: "Ανάλυση" }, { id: "cues", text: "Cues" }, { id: "loudness", text: "LUFS" },
  { id: "status", text: "Κατάσταση" }, { id: "risk", text: "Ρίσκο" },
];

/** The checklist of a whole set: one view per row in set order, and the totals. */
export function gigSummary(check: GigCheck): GigSummary {
  const rows = check.rows.map((row, i) => ({ position: row.position, place: i + 1, track: row.track, label: label(row.track), lines: gigLines(row) }));
  const failing = (id: GigCheckId) => rows.filter(row => row.lines.some(line => line.id === id)).length;
  return {
    rows,
    ready: rows.filter(row => row.lines.length === 0).length,
    stops: rows.filter(row => row.lines.some(line => line.id === "file")).length,
    counts: CHECK_ORDER.map(({ id, text }) => ({ id, text, count: failing(id) })).filter(c => c.count > 0),
    warnings: warningLines(check, check.rows.map(row => row.position)),
    total: check.total_duration,
  };
}

export const readyText = (ready: number, total: number) =>
  total === 0 ? "Το set δεν έχει κομμάτια." : ready === total ? ALL_READY : `${ready} από ${total} κομμάτια έτοιμα`;

// ---- «Αντιγραφή σε φάκελο / USB» -------------------------------------------------------------------------------

export type CopyDestination = "export" | "picked";
export interface CopyPlanItem { position: number; track_id: number; label: string; state: FileState; name: string | null; size: number }
export interface CopyPlan {
  destination: CopyDestination; parent: string; folder: string; numbered: boolean;
  items: CopyPlanItem[]; total_bytes: number; free_bytes: number; enough: boolean; over_fat32: number;
  picked: string | null;
}
export interface CopyJob {
  id: number; set_id: number; state: "running" | "done" | "stopped" | "error"; folder: string;
  done_files: number; total_files: number; done_bytes: number; work_bytes: number;
  current: string | null; message: string | null; skipped: number;
}

export const COPY_TITLE = "Αντιγραφή σε φάκελο / USB";
export const COPY_HELP = "Τα αρχεία του set αντιγράφονται με τη σειρά του set σε νέο φάκελο, μαζί με ένα M3U8 και ένα tracklist.txt. Τα αρχεία της συλλογής μόνο διαβάζονται, τίποτα δεν αντικαθίσταται και κάθε αντίγραφο ελέγχεται ότι είναι ίδιο με το αρχείο.";
export const DEST_EXPORT = "Φάκελος εξαγωγών";
export const DEST_PICKED = "Άλλος φάκελος";
export const PICK_FOLDER = "Επιλογή φακέλου…";
export const NUMBERED = "Αριθμημένα ονόματα («01 - Καλλιτέχνης - Τίτλος»)";
export const START_COPY = "Αντιγραφή";
export const STOP_COPY = "Διακοπή";
export const SHOW_FOLDER = "Εμφάνιση φακέλου";

/** «1,2 GB», «840,0 MB»: decimal units, one decimal cut down, the Greek comma. Twin of `size_text` in
 * backend/app/services/gig_copy.py; both read backend/tests/fixtures/twins/size_text.json. */
export function sizeText(bytes: number): string {
  for (const [unit, scale] of [["GB", 1e9], ["MB", 1e6], ["KB", 1e3]] as const) {
    if (bytes >= scale) {
      const tenths = Math.floor((bytes * 10) / scale);
      return `${Math.floor(tenths / 10)},${tenths % 10} ${unit}`;
    }
  }
  return `${bytes} B`;
}

/** The plan in one line: how many files, how much, where, and what is left out. */
export function planText(plan: CopyPlan): string {
  const files = plan.items.filter(item => item.state === "ok").length;
  const skipped = plan.items.length - files;
  const text = `${files} ${files === 1 ? "αρχείο" : "αρχεία"} · ${sizeText(plan.total_bytes)} · ελεύθερα ${sizeText(plan.free_bytes)}`;
  return skipped ? `${text} · ${skipped} ${skipped === 1 ? "λείπει και δεν θα αντιγραφεί" : "λείπουν και δεν θα αντιγραφούν"}` : text;
}

export const NO_ROOM = "Δεν χωράει: άδειασε χώρο ή διάλεξε άλλον φάκελο.";
export const fat32Note = (n: number) =>
  `${n === 1 ? "Ένα αρχείο είναι" : `${n} αρχεία είναι`} πάνω από 4 GB: δεν χωράει σε USB με FAT32 (exFAT ή APFS: εντάξει).`;

/** The job in words: progress while it runs, then how it ended. */
export function jobText(job: CopyJob): string {
  const files = `${job.done_files} από ${job.total_files}`;
  switch (job.state) {
    case "running": return `Αντιγραφή ${files} · ${jobPercent(job)}%`;
    case "done": return `Αντιγράφηκαν και ελέγχθηκαν ${job.total_files} ${job.total_files === 1 ? "αρχείο" : "αρχεία"}${job.skipped ? ` · ${job.skipped} ${job.skipped === 1 ? "έλειπε" : "έλειπαν"}` : ""}.`;
    case "stopped": return `Η αντιγραφή διακόπηκε μετά από ${files} αρχεία. Όσα αντιγράφηκαν έμειναν στον φάκελο, χωρίς M3U8 και tracklist.`;
    case "error": return job.message || "Η αντιγραφή απέτυχε.";
  }
}

/** What the live region says: the phase, never the percent (a screen reader would read every poll). */
export const jobAnnouncement = (job: CopyJob): string => (job.state === "running" ? "Αντιγραφή σε εξέλιξη." : jobText(job));

export const jobPercent = (job: CopyJob) => (job.work_bytes > 0 ? Math.min(100, Math.floor((100 * job.done_bytes) / job.work_bytes)) : 0);
