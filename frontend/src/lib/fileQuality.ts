/**
 * «Ποιότητα»: the file-quality verdict the analysis stores (backend/app/services/audio_quality.py), in Greek.
 * Pure: the Library column, the inspector's chip and the glossary read their words and numbers here.
 */
import type { ChipTone } from "./queryChips";
import type { Track } from "./types";

/** The backend's `VERDICTS`, in its order (tests/fileQuality.test.ts reads audio_quality.py). */
export const QUALITY_VERDICTS = ["ok", "transcode", "clipped", "damaged", "low", "unknown"] as const;
export type QualityVerdict = typeof QUALITY_VERDICTS[number];

export const QUALITY_LABEL: Record<QualityVerdict, string> = {
  ok: "OK",
  transcode: "Ύποπτο transcode",
  clipped: "Clipping",
  damaged: "Χαλασμένο",
  low: "Χαμηλή ποιότητα",
  unknown: "Άγνωστο",
};

export const QUALITY_TONE: Record<QualityVerdict, ChipTone> = {
  ok: "muted",
  transcode: "rose",
  clipped: "amber",
  damaged: "rose",
  low: "amber",
  unknown: "muted",
};

/** One sentence per verdict, for the tooltip after the numbers. */
export const QUALITY_MEANING: Record<QualityVerdict, string> = {
  ok: "Το αρχείο είναι αυτό που δηλώνει.",
  transcode: "Το φάσμα κόβεται πολύ πιο χαμηλά απ' ό,τι δηλώνει το αρχείο: μάλλον φτιάχτηκε από αρχείο χαμηλότερης ποιότητας.",
  clipped: "Πολλά σημεία όπου ο ήχος κολλάει στο μέγιστο: ακούγεται σκληρός ή παραμορφωμένος.",
  damaged: "Ο αποκωδικοποιητής βρήκε σφάλματα: μπορεί να έχει κενά ή κλικ.",
  low: "Χαμηλό bitrate ή στενό φάσμα: ακούγεται θολό σε μεγάλο σύστημα.",
  unknown: "Δεν μετρήθηκε: πολύ λίγος ήχος ή σιωπή.",
};

/** The search «Θέλουν προσοχή» opens for suspect files: every verdict that asks for a better copy. */
export const QUALITY_SUSPECT_QUERY = "quality:suspect";

export function qualityVerdict(track: Pick<Track, "quality">): QualityVerdict | null {
  const value = track.quality;
  return value && (QUALITY_VERDICTS as readonly string[]).includes(value) ? (value as QualityVerdict) : null;
}

const LOSSY: Record<string, string> = { mp3: "MP3", aac: "AAC", vorbis: "Ogg Vorbis", opus: "Opus", wmav2: "WMA" };

/** What the file says it is: «MP3 320 kbps», «AIFF 24-bit», «FLAC», from the codec, the container and the stored kbps. */
export function claimText(track: Pick<Track, "codec" | "extension" | "quality_kbps" | "bitrate">): string | null {
  const codec = (track.codec ?? "").toLowerCase();
  const ext = (track.extension ?? "").toLowerCase().replace(/^\./, "");
  if (codec.startsWith("pcm_")) {
    const int = /^pcm_[su](\d+)/.exec(codec)?.[1];
    const float = /^pcm_f(\d+)/.exec(codec)?.[1];
    const depth = int ? `${int}-bit` : float ? `${float}-bit float` : null;
    const box = ext === "aif" || ext === "aiff" ? "AIFF" : ext === "wav" ? "WAV" : ext.toUpperCase();
    return depth ? `${box} ${depth}` : box;
  }
  if (codec === "flac" || codec === "alac") return codec.toUpperCase();
  const name = LOSSY[codec] ?? (codec ? codec.toUpperCase() : null);
  if (!name) return null;
  const kbps = track.quality_kbps ?? (track.bitrate ? Math.round(track.bitrate / 1000) : null);
  return kbps ? `${name} ${kbps} kbps` : name;
}

/** «~16,0 kHz» with a Greek decimal comma. */
export function kHz(hz: number): string {
  return `~${(hz / 1000).toLocaleString("el-GR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kHz`;
}

/** The numbers behind a verdict, one line: «Αποκοπή ~16,0 kHz · δηλώνει MP3 320 kbps · clipping 3,2/λεπτό». */
export function qualityNumbers(track: Pick<Track, "quality_cutoff_hz" | "quality_clips" | "quality_errors" | "codec" | "extension" | "quality_kbps" | "bitrate">): string {
  const parts: string[] = [];
  if (track.quality_cutoff_hz) parts.push(`Αποκοπή ${kHz(track.quality_cutoff_hz)}`);
  const claim = claimText(track);
  if (claim) parts.push(`δηλώνει ${claim}`);
  if (track.quality_clips) parts.push(`clipping ${track.quality_clips.toLocaleString("el-GR", { maximumFractionDigits: 1 })}/λεπτό`);
  if (track.quality_errors) parts.push(`σφάλματα αποκωδικοποίησης: ${track.quality_errors}`);
  return parts.join(" · ");
}

/** The pill's tooltip: the numbers, then what the verdict means. «Δεν έχει ελεγχθεί ακόμη» before a measurement. */
export function qualityTitle(track: Pick<Track, "quality" | "quality_cutoff_hz" | "quality_clips" | "quality_errors" | "codec" | "extension" | "quality_kbps" | "bitrate">): string {
  const verdict = qualityVerdict(track);
  if (!verdict) return "Δεν έχει ελεγχθεί ακόμη: το μετρά η «Ανάλυση · μόνο νέα».";
  const numbers = qualityNumbers(track);
  return numbers ? `${numbers}. ${QUALITY_MEANING[verdict]}` : QUALITY_MEANING[verdict];
}

/** The verdict that asks for a better copy; null for OK, for a file nothing could be read from, and before a measurement. */
export function suspectQuality(track: Pick<Track, "quality">): Exclude<QualityVerdict, "ok" | "unknown"> | null {
  const verdict = qualityVerdict(track);
  return verdict === "ok" || verdict === "unknown" ? null : verdict;
}

/** A list's files in one line: «18 από 23 αρχεία ύποπτης ποιότητας: 14 ύποπτα transcode, 4 χαμηλής ποιότητας. …». Null
 *  when none is suspect. The files without a measurement are named, never counted as fine. */
export function listQuality(tracks: readonly Pick<Track, "quality">[]): { suspect: number; text: string } | null {
  const found = tracks.map(suspectQuality);
  const suspect = found.filter(verdict => verdict !== null).length;
  if (!suspect) return null;
  const parts = LIST_WORDS.flatMap(([verdict, one, many]) => {
    const n = found.filter(v => v === verdict).length;
    return n ? [`${n} ${n === 1 ? one : many}`] : [];
  });
  const unread = tracks.filter(track => qualityVerdict(track) === null).length;
  return { suspect, text: `${suspect} από ${tracks.length} αρχεία ύποπτης ποιότητας: ${parts.join(", ")}.`
    + (unread ? ` ${unread === 1 ? "1 δεν έχει μετρηθεί" : `${unread} δεν έχουν μετρηθεί`} ακόμη.` : "") };
}
const LIST_WORDS: readonly [QualityVerdict, one: string, many: string][] = [
  ["damaged", "χαλασμένο", "χαλασμένα"], ["transcode", "ύποπτο transcode", "ύποπτα transcode"],
  ["clipped", "με clipping", "με clipping"], ["low", "χαμηλής ποιότητας", "χαμηλής ποιότητας"],
];

/** Sort order for the column: the worst first when descending. Unmeasured tracks have no value. */
export const QUALITY_RANK: Record<QualityVerdict, number> = { ok: 0, unknown: 1, low: 2, clipped: 3, transcode: 4, damaged: 5 };
