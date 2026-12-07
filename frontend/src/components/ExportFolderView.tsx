// Settings › «Σύστημα» › «Διαδρομές»: the export folder's row as drawn (components/ExportFolderSettings.tsx feeds it).
// It imports nothing that plays or records, so tests render it as it is.
import {
  CHANGE_FOLDER,
  DEFAULT_FOLDER,
  EXPORT_FOLDER_LABEL,
  exportFolderAway,
  exportFolderHelp,
  OPEN_FOLDER,
  RECORDING_HOLDS,
  type ExportFolder,
} from "../lib/exportFolder";
import { Button } from "./ui/button";
import { SettingRow } from "./settings/SettingRow";

/** The row as drawn, from its state alone (tests render it). */
export function ExportFolderView({ folder, busy, recording, error, note, onOpen, onChoose, onReset }: {
  folder: ExportFolder | null;
  busy: boolean;
  recording: boolean;
  error: string;
  note: string;
  onOpen: () => void;
  onChoose: () => void;
  onReset: () => void;
}) {
  const away = exportFolderAway(folder);
  const locked = busy || recording || folder === null;
  return (
    <SettingRow label={EXPORT_FOLDER_LABEL} help={<>
      {exportFolderHelp(folder)}
      {recording && <span className="mt-1 block">{RECORDING_HOLDS}</span>}
      {away && <span role="alert" className="mt-1 block text-cm-amber">{away}</span>}
      {error && <span role="alert" className="mt-1 block text-cm-rose">{error}</span>}
      {note && <span role="status" className="mt-1 block text-cm-cyan">{note}</span>}
    </>}>
      <Button variant="outline" size="sm" onClick={onOpen}>{OPEN_FOLDER}</Button>
      <Button variant="outline" size="sm" disabled={locked} onClick={onChoose}>{CHANGE_FOLDER}</Button>
      {folder?.chosen && <Button variant="outline" size="sm" disabled={locked} onClick={onReset}>{DEFAULT_FOLDER}</Button>}
    </SettingRow>
  );
}
