// Settings › «Σύστημα» › «Διαδρομές» (desktop app): the export folder, where exports and set recordings land. The
// backend (api/export_folder.py, services/export_folder.py) opens the system's folder dialog itself, checks the folder
// and reads it on every export, so a change needs no restart; the page never names a path and nothing is moved.

/** What `GET /api/export-folder` answers: the folder in use, the app's own one, whether the user chose it, and whether
 *  it is there (a chosen folder on a drive that is not connected is not). */
export type ExportFolder = { path: string; default_path: string; chosen: boolean; available: boolean };
/** `POST /api/export-folder`: the same, after the dialog; `canceled` when it was closed without a folder. */
export type ExportFolderChoice = ExportFolder & { canceled: boolean };

export const EXPORT_FOLDER_LABEL = "Φάκελος εξαγωγών";
export const OPEN_FOLDER = "Άνοιγμα φακέλου";
export const CHANGE_FOLDER = "Αλλαγή φακέλου…";
/** Back to the app's own folder. The backend names this button in a refusal (services/export_folder.py IN_APP_DATA). */
export const DEFAULT_FOLDER = "Προεπιλεγμένος φάκελος";
export const RECORDING_HOLDS = "Γίνεται εγγραφή: ο φάκελος αλλάζει όταν σταματήσει.";

/** An export keeps its own file name (`cratemind.csv`, `set-3.m3u8`, `api/export.py`) and replaces the file of that
 *  name, as it always has in the app's own folder; a recording is always a new file (`services/recorder.py`). */
export const EXPORT_REPLACES = "Μια εξαγωγή αντικαθιστά το αρχείο του φακέλου με το ίδιο όνομα (όπως την προηγούμενη "
  + "εξαγωγή του ίδιου set)· μια εγγραφή γράφεται πάντα σε νέο αρχείο.";

/** The row's help: what lands there, which folder it is now, what an export replaces, and that a change moves nothing. */
export function exportFolderHelp(folder: ExportFolder | null): string {
  const now = folder === null ? "" : folder.chosen
    ? " Τώρα είναι ένας φάκελος που διάλεξες."
    : " Τώρα είναι ο φάκελος της εφαρμογής, μέσα στα δεδομένα της.";
  return `Εδώ γράφονται οι εξαγωγές (M3U8, CSV, Markdown, JSON, Rekordbox XML) και οι εγγραφές των sets.${now} ${EXPORT_REPLACES} `
    + "Με μια αλλαγή φακέλου, ό,τι γράφτηκε ως τότε μένει στον φάκελο όπου γράφτηκε: τίποτα δεν μετακινείται ή σβήνεται.";
}

/** A chosen folder that is not there: nothing can be written until it is back or another is chosen. */
export function exportFolderAway(folder: ExportFolder | null): string | null {
  return folder?.chosen && !folder.available
    ? `Ο φάκελος δεν βρέθηκε: ${folder.path}. Σύνδεσε τον δίσκο του ή διάλεξε άλλον· ως τότε οι εξαγωγές και οι εγγραφές δεν γράφονται.`
    : null;
}

/** After a change: where the next files go, and where the earlier ones stayed. Null when the folder did not change. */
export function exportFolderMoved(before: ExportFolder, after: ExportFolder): string | null {
  if (before.path === after.path) return null;
  return `Οι επόμενες εξαγωγές και εγγραφές γράφονται στο ${after.path}. Ό,τι γράφτηκε ως τώρα έμεινε στο ${before.path}.`;
}
