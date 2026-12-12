// «Πακέτο για YouTube»: a set recording's tracklist as YouTube chapters and an MP4 of the recording with one still picture
// (backend services/set_video.py). The window is components/SetVideoDialog.tsx, mounted once in AppShell and opened
// only through `openSetVideo` (the recording's toast and «Ιστορικό»). Nothing here is uploaded anywhere.
import type { RecordingVideoStatus } from "./types";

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

/** «9 Δεκεμβρίου 2026», the day a recording started (local), or "" without one. */
export function dayText(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("el-GR", { day: "numeric", month: "long", year: "numeric" }).format(date);
}

/** A recording in the picker: its day and time, its length and its audio. */
export function recordingLabel(file: { file: string; seconds: number | null; started_at: string | null; audio: "aac" | "wav" }): string {
  const date = file.started_at ? new Date(file.started_at) : null;
  const when = date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat("el-GR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(date)
    : file.file;
  return [when, lengthText(file.seconds), file.audio === "aac" ? "AAC" : "WAV"].filter(Boolean).join(" · ");
}

/** The line under «Δημιουργία βίντεο»: what happens to the sound. */
export function audioNote(audio: "aac" | "wav"): string {
  return audio === "aac"
    ? "Ο ήχος μπαίνει στο βίντεο όπως είναι, χωρίς νέα κωδικοποίηση."
    : "Η εγγραφή είναι WAV, που δεν χωρά σε MP4: ο ήχος γίνεται AAC 320 kbps στο βίντεο. Το WAV μένει όπως είναι.";
}

/** What the video's progress line says. */
export function videoStatusText(status: RecordingVideoStatus): string {
  switch (status.state) {
    case "idle": return "";
    case "running": return status.share === null ? "Φτιάχνεται το βίντεο…" : `Φτιάχνεται το βίντεο… ${Math.floor(status.share * 100)}%`;
    case "done": return `Έτοιμο: ${status.output}`;
    case "stopped": return "Το βίντεο σταμάτησε· δεν κρατήθηκε τίποτα.";
    case "failed": return status.message ?? "Το βίντεο δεν φτιάχτηκε.";
  }
}

/** The still picture's size: the video's own, so nothing is scaled. */
export const STILL_W = 2560;
export const STILL_H = 1440;

export interface StillText {
  title: string;
  /** Day and length under the title. */
  subtitle: string;
}

/**
 * The still picture: the app's dark ground with its cyan and violet light, the title and its line, and the recording's
 * waveform (white on transparent from the backend) tinted cyan to violet. Drawn with the app's own fonts, so Greek
 * reads right (the bundled ffmpeg has no text filter). Returns a PNG.
 */
export async function drawStill(text: StillText, waveform: Blob | null): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = STILL_W;
  canvas.height = STILL_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  await Promise.all([
    document.fonts?.load("600 120px 'Literata Variable'").catch(() => []),
    document.fonts?.load("500 56px 'IBM Plex Sans Variable'").catch(() => []),
  ]);

  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, STILL_W, STILL_H);
  for (const [x, y, r, colour] of [[520, 260, 1100, "rgba(94,231,255,0.16)"], [2100, 1180, 1200, "rgba(167,139,250,0.18)"]] as const) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, colour);
    glow.addColorStop(1, "rgba(11,13,18,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, STILL_W, STILL_H);
  }
  const brand = ctx.createLinearGradient(160, 0, 2400, 0);
  brand.addColorStop(0, "#5ee7ff");
  brand.addColorStop(1, "#a78bfa");

  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = brand;
  ctx.font = "800 64px 'IBM Plex Sans Variable', system-ui, sans-serif";
  ctx.fillText("CrateMind", 160, 200);

  ctx.fillStyle = "#f3f5f8";
  ctx.font = "600 128px 'Literata Variable', Georgia, serif";
  fitText(ctx, text.title, 160, 520, STILL_W - 320);
  ctx.fillStyle = "rgba(243,245,248,0.66)";
  ctx.font = "500 60px 'IBM Plex Sans Variable', system-ui, sans-serif";
  fitText(ctx, text.subtitle, 160, 630, STILL_W - 320);

  if (waveform) {
    const bitmap = await createImageBitmap(waveform);
    const wave = document.createElement("canvas");
    wave.width = STILL_W - 320;
    wave.height = 480;
    const w = wave.getContext("2d");
    if (w) {
      w.drawImage(bitmap, 0, 0, wave.width, wave.height);
      w.globalCompositeOperation = "source-in";
      const tint = w.createLinearGradient(0, 0, wave.width, 0);
      tint.addColorStop(0, "#5ee7ff");
      tint.addColorStop(1, "#a78bfa");
      w.fillStyle = tint;
      w.fillRect(0, 0, wave.width, wave.height);
      ctx.drawImage(wave, 160, 820);
    }
    bitmap.close();
  }

  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("png"))), "image/png"));
}

/** One line at `x, y`, its font shrunk until it fits `width` (a long title is never cut). */
function fitText(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, width: number) {
  const match = /(\d+)px/.exec(ctx.font);
  let size = match ? Number(match[1]) : 64;
  while (size > 24 && ctx.measureText(value).width > width) {
    size -= 4;
    ctx.font = ctx.font.replace(/\d+px/, `${size}px`);
  }
  ctx.fillText(value, x, y);
}
