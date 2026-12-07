import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { openExportFolder } from "../lib/exportDone";
import { exportFolderMoved, type ExportFolder } from "../lib/exportFolder";
import { useRecording } from "../lib/recorder";
import { ExportFolderView } from "./ExportFolderView";

/** Settings › «Σύστημα» › «Διαδρομές», desktop app only. `onChanged` lets the page read its paths again. */
export function ExportFolderSettings({ onChanged }: { onChanged?: () => void }) {
  const [folder, setFolder] = useState<ExportFolder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const recording = useRecording().status !== "off";

  useEffect(() => {
    let active = true;
    api.exportFolder().then(value => { if (active) setFolder(value); },
      reason => { if (active) setError((reason as Error).message); });
    return () => { active = false; };
  }, []);

  async function change(ask: () => Promise<ExportFolder & { canceled?: boolean }>) {
    if (!folder) return;
    setBusy(true); setError(""); setNote("");
    try {
      const next = await ask();
      if (next.canceled) return;
      setFolder(next);
      setNote(exportFolderMoved(folder, next) ?? "");
      onChanged?.();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ExportFolderView folder={folder} busy={busy} recording={recording} error={error} note={note}
      onOpen={openExportFolder}
      onChoose={() => void change(api.chooseExportFolder)}
      onReset={() => void change(api.resetExportFolder)} />
  );
}
