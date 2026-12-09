// «Εξαγωγή για Rekordbox (XML)»: sets, crates and a selection as one cratemind-rekordbox.xml in the export folder, for Rekordbox
// and Pioneer CDJs (backend services/exporter_rekordbox.py). Every export replaces the same file, as the page's other
// exports replace theirs, so Rekordbox's «rekordbox xml» setting can point at it once.
import { toast } from "sonner";
import { api } from "./api";
import { announceExport } from "./exportDone";
import { apiMessage } from "./facets";
import { preferenceStorage } from "./preferenceStorage";

export interface RekordboxExportBody {
  set_ids?: number[];
  all_sets?: boolean;
  crate_ids?: number[];
  track_ids?: number[];
  selection_name?: string;
  pads?: Record<string, (number | null)[]>;
  overwrite?: boolean;
}

export interface RekordboxExported {
  path: string;
  count: number;
  playlists: number;
  grids: number;
  cues: number;
  hot_cues: number;
  missing: number;
}

export const REKORDBOX_ITEM = "Εξαγωγή για Rekordbox (XML)";
export const REKORDBOX_LABEL = "Rekordbox (XML)";
export const REKORDBOX_ALL_SETS = "Rekordbox (XML), όλα τα sets";

type Storage = Pick<typeof preferenceStorage, "getItem">;

/** Every saved cue-pad layout, by track id (lib/cuePads.ts keeps them in 16 buckets). A bucket that does not read is
 *  left out: those tracks get the pads' default, the first eight cues in time order, as on the decks. */
export function savedPadLayouts(storage: Storage = preferenceStorage): Record<string, (number | null)[]> {
  const out: Record<string, (number | null)[]> = {};
  for (let bucket = 0; bucket < 16; bucket++) {
    try {
      const value: unknown = JSON.parse(storage.getItem(`cm:cue-pads:v1:${bucket}`) ?? "{}");
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      for (const [id, slots] of Object.entries(value)) if (Array.isArray(slots)) out[id] = slots as (number | null)[];
    } catch { /* unreadable: the default layout */ }
  }
  return out;
}

/** The toast's words: what was written, and how many files were not found (Rekordbox shows those as missing). */
export function rekordboxDoneText(r: Pick<RekordboxExported, "count" | "playlists" | "missing">): { title: string; missing: string | null } {
  const n = r.count.toLocaleString("el-GR");
  const lists = r.playlists === 1 ? "1 λίστα" : `${r.playlists.toLocaleString("el-GR")} λίστες`;
  const missing = r.missing === 0 ? null
    : r.missing === 1 ? "1 αρχείο δεν βρέθηκε: το Rekordbox θα το δείξει ως χαμένο."
    : `${r.missing.toLocaleString("el-GR")} αρχεία δεν βρέθηκαν: το Rekordbox θα τα δείξει ως χαμένα.`;
  return { title: `Rekordbox XML: ${lists}, ${n} ${r.count === 1 ? "κομμάτι" : "κομμάτια"}`, missing };
}

export async function exportForRekordbox(body: RekordboxExportBody): Promise<void> {
  try {
    const r = await api.exportRekordbox({ ...body, pads: savedPadLayouts(), overwrite: true });
    const text = rekordboxDoneText(r);
    announceExport(r.path, text.title);
    if (text.missing) toast.warning(text.missing);
  } catch (e) {
    toast.error("Αποτυχία εξαγωγής για Rekordbox", { description: apiMessage(e) });
  }
}
