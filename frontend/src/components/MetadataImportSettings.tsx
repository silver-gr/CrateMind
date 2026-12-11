import { useRef, type ChangeEvent } from "react";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { api } from "../lib/api";
import { useCapabilities } from "../lib/capabilities";
import { notifyFacetsChanged } from "../lib/facets";
import { HardDrive } from "../lib/icons";
import { TASK_RESULT_TOAST } from "../lib/labels";
import { METADATA_IMPORTED } from "../lib/metadataImport";

export function MetadataImportSettings() {
  const capabilities = useCapabilities();
  const importInputRef = useRef<HTMLInputElement>(null);
  const handleImportClick = () => { if (capabilities.backup_import) importInputRef.current?.click(); };
  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !capabilities.backup_import) return;
    try {
      const payload = JSON.parse(await file.text());
      const res = await api.importBackup(payload);
      notifyFacetsChanged(); // the backup restores vocabularies
      toast.success(
        `Τα metadata εισήχθησαν — BPM/key σε ${res.analysis_tracks ?? 0} κομμάτια, ` +
          `${res.matched_tracks ?? 0} αντιστοιχίστηκαν, ${res.profiles ?? 0} profiles`,
        TASK_RESULT_TOAST,
      );
      window.dispatchEvent(new Event(METADATA_IMPORTED));
    } catch {
      toast.error("Σφάλμα import backup", TASK_RESULT_TOAST);
    }
  };

  if (!capabilities.backup_import) return null;
  return (
    <div className="flex justify-end px-4 py-2">
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportFile}
      />
      <Button variant="outline" size="sm" onClick={handleImportClick} title="Εισαγωγή metadata από JSON">
        <HardDrive />
        Εισαγωγή metadata από JSON
      </Button>
    </div>
  );
}
