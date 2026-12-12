export type PlaylistTarget = "set" | "crate";

export type PlaylistPreview = {
  token: string;
  entries: {
    line: number;
    path: string;
    track_id: number | null;
    status: "exact" | "relative" | "missing" | "ambiguous" | "unsupported";
    matched_path: string | null;
  }[];
};

export type PlaylistCreated = {
  target: PlaylistTarget;
  id: number;
  name: string;
  count: number;
  query: string | null;
};

export const MAX_PLAYLIST_BYTES = 8 * 1024 * 1024;

export function playlistName(filename: string): string {
  return filename.replace(/\.m3u8?$/i, "").trim().slice(0, 255) || "Νέα λίστα";
}

/** Decode the original bytes: File.text() silently replaces invalid UTF-8. */
export async function readPlaylistFile(file: Pick<File, "name" | "size" | "arrayBuffer">): Promise<string> {
  if (!/\.m3u8?$/i.test(file.name)) throw new Error("Επίλεξε αρχείο M3U ή M3U8.");
  if (file.size > MAX_PLAYLIST_BYTES) throw new Error("Το αρχείο ξεπερνά το όριο των 8 MiB.");
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw new Error("Δεν ήταν δυνατή η ανάγνωση του αρχείου. Επίλεξέ το ξανά.");
  }
  if (bytes.byteLength > MAX_PLAYLIST_BYTES) throw new Error("Το αρχείο ξεπερνά το όριο των 8 MiB.");
  if (!bytes.byteLength) throw new Error("Το αρχείο είναι κενό.");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Το αρχείο δεν είναι σε κωδικοποίηση UTF-8. Αποθήκευσέ το ως M3U8 και δοκίμασε ξανά.");
  }
}

export function playlistMatched(entry: PlaylistPreview["entries"][number]): boolean {
  return entry.track_id !== null && (entry.status === "exact" || entry.status === "relative");
}

/** The analysis scope is always explicit, even for an ordered set with repeats. */
export function playlistTrackIds(preview: PlaylistPreview): number[] {
  return [...new Set(preview.entries.filter(playlistMatched).map(entry => entry.track_id!))];
}

export function playlistCounts(preview: PlaylistPreview) {
  const matched = preview.entries.filter(playlistMatched);
  const unique = new Set(matched.map(entry => entry.track_id)).size;
  return {
    total: preview.entries.length,
    matched: matched.length,
    unique,
    skipped: preview.entries.length - matched.length,
    duplicates: matched.length - unique,
  };
}

export const PLAYLIST_STATUS: Record<PlaylistPreview["entries"][number]["status"], string> = {
  exact: "Ακριβής διαδρομή",
  relative: "Μοναδική αντιστοίχιση σχετικής διαδρομής",
  missing: "Δεν βρέθηκε στη συλλογή",
  ambiguous: "Η διαδρομή αντιστοιχεί σε περισσότερα κομμάτια",
  unsupported: "Μη υποστηριζόμενη διαδρομή",
};

export function playlistSuccess(result: PlaylistCreated): string {
  const tracks = result.count === 1 ? "1 κομμάτι" : `${result.count.toLocaleString("el-GR")} κομμάτια`;
  return `Δημιουργήθηκε ${result.target === "set" ? "το set" : "το crate"} «${result.name}» με ${tracks}`;
}
