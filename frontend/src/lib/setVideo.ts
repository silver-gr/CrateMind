// «Πακέτο για YouTube»: a set recording's tracklist as YouTube chapters and an MP4 of the recording over a cover the page
// draws (lib/setVideoCovers.ts; backend services/set_video.py). The window is components/SetVideoDialog.tsx, mounted
// once in AppShell and opened only through `openSetVideo` (the recording's toast, «Ιστορικό» and ⌘K). Nothing here is
// uploaded anywhere.
import type { RecordingFile, RecordingVideoStatus } from "./types";

const SET_VIDEO_EVENT = "cm:set-video";

/** Opens the window on a recording (its file name in the export folder), or on the newest one. */
export function openSetVideo(file?: string): void {
  window.dispatchEvent(new CustomEvent<string | undefined>(SET_VIDEO_EVENT, { detail: file }));
}

export function onSetVideoRequest(listener: (file: string | undefined) => void): () => void {
  const handler = (event: Event) => listener((event as CustomEvent<string | undefined>).detail);
  window.addEventListener(SET_VIDEO_EVENT, handler);
  return () => window.removeEventListener(SET_VIDEO_EVENT, handler);
}

/** The saved recording's toast buttons: «Εμφάνιση στον φάκελο» (desktop, `reveal`) and «Πακέτο για YouTube…»; in the web
 *  runner, which cannot show a folder, the YouTube button is the toast's only one. */
export function savedActions(file: string, reveal: { label: string; onClick: () => void } | undefined) {
  const youtube = { label: "Πακέτο για YouTube…", onClick: () => openSetVideo(file) };
  return reveal ? { action: reveal, cancel: youtube, className: STACKED_ACTIONS } : { action: youtube };
}

/** A toast with two buttons stacks them at its right end, the plain one over the cyan one, so the title and the file
 *  name keep the width (the owner, 2026-12-12: side by side, the recording's toast broke into four lines). */
export const STACKED_ACTIONS = "grid! grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 "
  + "[&>[data-icon]]:row-span-2 [&>[data-content]]:row-span-2 "
  + "[&>[data-cancel]]:col-start-3 [&>[data-cancel]]:row-start-1 [&>[data-cancel]]:ml-0! "
  + "[&>[data-action]]:col-start-3 [&>[data-action]]:row-start-2 [&>[data-action]]:ml-0! "
  + "[&>[data-button]]:justify-self-stretch [&>[data-button]]:justify-center";

/** YouTube's own rules for chapters in a description (the backend's MIN_CHAPTER_S and MIN_CHAPTERS). */
export const MIN_CHAPTER_S = 10;
export const MIN_CHAPTERS = 3;

// As the backend's `stamp` writes them and YouTube reads them: m:ss under an hour, h:mm:ss from an hour up (two-digit
// minutes after the hours; no «75:00» and no «1:5:00»).
const STAMP = /^\s*(?:([0-9]+):([0-9]{2})|([0-9]{1,2})):([0-9]{2})\s+\S/;

/** The seconds a line's leading stamp names («1:05:03 Artist - Title»), or null for a line without one. */
export function lineSeconds(line: string): number | null {
  const match = STAMP.exec(line);
  if (!match) return null;
  const [, h, hm, m, s] = match;
  const minutes = Number(h === undefined ? m : hm);
  if (Number(s) > 59 || minutes > 59) return null;
  return Number(h ?? 0) * 3600 + minutes * 60 + Number(s);
}

/** What YouTube would not take in the edited list, in Greek (empty when it makes chapters of it). `length` is the
 *  recording's, in seconds, when known: the last chapter must also last 10 seconds before the end. */
export function chapterProblems(text: string, length: number | null = null): string[] {
  const stamps = text.split("\n").map(lineSeconds).filter((value): value is number => value !== null);
  const problems: string[] = [];
  if (stamps.length < MIN_CHAPTERS) problems.push("Το YouTube φτιάχνει κεφάλαια μόνο με τρεις ή περισσότερους χρόνους.");
  if (stamps.length && stamps[0] !== 0) problems.push("Ο πρώτος χρόνος πρέπει να είναι 0:00.");
  for (let i = 1; i < stamps.length; i++) {
    if (stamps[i] <= stamps[i - 1]) { problems.push("Οι χρόνοι πρέπει να ανεβαίνουν από γραμμή σε γραμμή."); break; }
  }
  for (let i = 1; i < stamps.length; i++) {
    if (stamps[i] > stamps[i - 1] && stamps[i] - stamps[i - 1] < MIN_CHAPTER_S) {
      problems.push("Κάθε κεφάλαιο πρέπει να κρατά τουλάχιστον 10 δευτερόλεπτα.");
      break;
    }
  }
  const last = stamps[stamps.length - 1];
  if (length !== null && Number.isFinite(length) && last !== undefined && last > 0 && length - last < MIN_CHAPTER_S) {
    problems.push("Το τελευταίο κεφάλαιο πρέπει να αρχίζει τουλάχιστον 10 δευτερόλεπτα πριν από το τέλος της εγγραφής.");
  }
  return problems;
}

/** A length as the set report writes it: m:ss, h:mm:ss from an hour up. */
export function lengthText(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "";
  const whole = Math.max(0, Math.round(seconds));
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** «17.12.2026», the cover's date: the day a recording started (local), or "" without one. */
export function coverDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${date.getFullYear()}`;
}

// The name the recorder gives (backend recorder.RECORDING_NAME); any other name is one he gave the file.
const RECORDER_NAME = /^CrateMind-recording-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}(-[0-9]+)?\.(wav|m4a)$/;

/** True for a recording he renamed (or copied under another name). */
export function isRenamedRecording(file: string): boolean {
  return !RECORDER_NAME.test(file);
}

/** A recording in the picker: a renamed file's own name first (always), its day and time when known, its length and
 *  its audio. A recorder's name is not repeated when the day and time say the same. */
export function recordingLabel(file: Pick<RecordingFile, "file" | "seconds" | "started_at" | "audio">): string {
  const date = file.started_at ? new Date(file.started_at) : null;
  const when = date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat("el-GR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(date)
    : null;
  const renamed = isRenamedRecording(file.file);
  return [renamed ? file.file : null, when ?? (renamed ? null : file.file), lengthText(file.seconds), file.audio === "aac" ? "AAC" : "WAV"]
    .filter(Boolean).join(" · ");
}

/** The recordings the filter above the picker leaves (by file name, any case), the chosen one always kept. */
export function filterRecordings(files: RecordingFile[], filter: string, chosen: string | null): RecordingFile[] {
  const words = filter.trim().toLocaleLowerCase("el").split(/\s+/).filter(Boolean);
  if (!words.length) return files;
  return files.filter(entry => entry.file === chosen || words.every(word => entry.file.toLocaleLowerCase("el").includes(word)));
}

/** The line under «Δημιουργία βίντεο»: what happens to the sound. An M4A is copied only when it holds AAC. */
export function audioNote(audio: "aac" | "wav"): string {
  return audio === "aac"
    ? "Αν ο ήχος της εγγραφής είναι AAC, μπαίνει στο βίντεο όπως είναι, χωρίς νέα κωδικοποίηση· αλλιώς γίνεται AAC 320 kbps. Το αρχείο σου μένει όπως είναι."
    : "Η εγγραφή είναι WAV, που δεν χωρά σε MP4: ο ήχος γίνεται AAC 320 kbps στο βίντεο. Το WAV μένει όπως είναι.";
}

const SHIFT_LIMIT_S = 3600;
const SHIFT_TEXT = /^[+\-\u2212]?\d+(?:[.,]\d+)?$/;

/** The «Μετατόπιση (δευτ.)» field as seconds: empty is 0, a comma is a decimal point, a minus may be typed as «−»;
 *  null when it is not a number of seconds within an hour either way. */
export function parseShift(text: string): number | null {
  const value = text.trim();
  if (!value) return 0;
  if (!SHIFT_TEXT.test(value)) return null;
  const seconds = Number(value.replace("\u2212", "-").replace(",", "."));
  return Number.isFinite(seconds) && Math.abs(seconds) <= SHIFT_LIMIT_S ? seconds : null;
}

/** Why the typed shift is not used, in Greek, or null. */
export function shiftProblem(text: string): string | null {
  return parseShift(text) === null ? "Γράψε δευτερόλεπτα, από −3600 έως 3600 (π.χ. −12 ή 4,5)." : null;
}

/** «0,8 GB» or «640 MB», the size a video is expected to reach. */
export function sizeText(bytes: number): string {
  const number = (value: number, digits: number) => new Intl.NumberFormat("el-GR", { maximumFractionDigits: digits }).format(value);
  return bytes >= 1e9 ? `${number(bytes / 1e9, 1)} GB` : `${number(Math.max(1, Math.round(bytes / 1e6)), 0)} MB`;
}

/** What the video's progress line says: the loop's pieces first (an animated video), then the video itself. */
export function videoStatusText(status: RecordingVideoStatus): string {
  switch (status.state) {
    case "idle": return "";
    case "running": {
      const words = status.phase === "pieces" ? "Φτιάχνονται τα κομμάτια της κίνησης…" : "Φτιάχνεται το βίντεο…";
      return status.share === null ? words : `${words} ${Math.floor(status.share * 100)}%`;
    }
    case "done": return `Έτοιμο: ${status.output}`;
    case "stopped": return "Το βίντεο σταμάτησε· δεν κρατήθηκε τίποτα.";
    case "failed": return status.message ?? "Το βίντεο δεν φτιάχτηκε.";
  }
}

/** The cover's type (lib/setVideoCovers.ts draws it on a canvas): the app's bundled faces, so Greek reads right. */
export const COVER_FONT = {
  wordmark: "'Geist Variable', 'IBM Plex Sans Variable', sans-serif",
  title: "'Literata Variable', Georgia, serif",
  sans: "'IBM Plex Sans Variable', system-ui, sans-serif",
  mono: "'JetBrains Mono Variable', ui-monospace, monospace",
} as const;
