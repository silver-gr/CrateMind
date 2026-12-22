import { useRef, type ChangeEvent } from "react";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { api } from "../lib/api";
import { useCapabilities } from "../lib/capabilities";
import { apiMessage, notifyFacetsChanged } from "../lib/facets";
import { HardDrive } from "../lib/icons";
import { TASK_RESULT_TOAST } from "../lib/labels";
import { METADATA_IMPORTED } from "../lib/metadataImport";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What came in, then what stayed out (backend services/legacy_import.py); sets, transitions and skips only when there are any. */
function importedText(res: Record<string, number>): string {
  const { analysis_tracks = 0, matched_tracks = 0, profiles = 0, sets, set_transitions, skipped_tracks, skipped_set_transitions } = res;
  // The one array of the answer: a set whose title exists is kept as it is here.
  const { conflicts = [] } = res as unknown as { conflicts?: { field: string }[] };
  const keptSets = conflicts.filter(conflict => conflict.field === "title").length;
  const added = [
    `BPM/key σε ${count(analysis_tracks, "κομμάτι", "κομμάτια")}`,
    count(matched_tracks, "αντιστοιχίστηκε", "αντιστοιχίστηκαν"),
    count(profiles, "profile", "profiles"),
    sets && count(sets, "set", "sets"),
    set_transitions && count(set_transitions, "μετάβαση", "μεταβάσεις"),
  ].filter(Boolean).join(", ");
  const left = [
    skipped_tracks && count(skipped_tracks, "κομμάτι", "κομμάτια") + " χωρίς αντιστοίχιση",
    keptSets && count(keptSets, "set με τίτλο που υπάρχει", "sets με τίτλους που υπάρχουν") + " ήδη",
    skipped_set_transitions && count(skipped_set_transitions, "μετάβαση", "μεταβάσεις"),
  ].filter(Boolean).join(", ");
  return `Τα metadata εισήχθησαν — ${added}${left && `. Εκτός εισαγωγής: ${left}`}`;
}

/** Sends the chosen file to the backend and says how it went. */
export async function importMetadataFile(file: Pick<File, "text">): Promise<void> {
  try {
    const payload = await file.text().then(text => JSON.parse(text))
      .catch(() => { throw new Error("Το αρχείο δεν διαβάζεται ως JSON."); });
    const res = await api.importBackup(payload);
    notifyFacetsChanged(); // the backup restores vocabularies
    toast.success(importedText(res), TASK_RESULT_TOAST);
    window.dispatchEvent(new Event(METADATA_IMPORTED));
  } catch (error) {
    toast.error(`Η εισαγωγή δεν ολοκληρώθηκε. ${apiMessage(error)}`, TASK_RESULT_TOAST);
  }
}

export function MetadataImportSettings() {
  const capabilities = useCapabilities();
  const importInputRef = useRef<HTMLInputElement>(null);
  const handleImportClick = () => { if (capabilities.backup_import) importInputRef.current?.click(); };
  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !capabilities.backup_import) return;
    await importMetadataFile(file);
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
