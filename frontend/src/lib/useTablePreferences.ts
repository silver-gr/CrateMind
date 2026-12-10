import { useEffect, useSyncExternalStore } from "react";
import { preferenceStorage } from "./preferenceStorage";
import { getPref } from "./prefs";
import { createTablePreferenceStore, type ColumnSet } from "./tablePreferences";

export const tablePreferenceStore = createTablePreferenceStore(preferenceStorage, () => getPref("libraryProfile"));

/** The table's preferences for one column set: the full table's, or the one beside the active set (`"split"`). */
export function useTablePreferences(set: ColumnSet = "main") {
  const read = () => tablePreferenceStore.getSnapshot(set);
  const preferences = useSyncExternalStore(tablePreferenceStore.subscribe, read, read);
  useEffect(() => { tablePreferenceStore.migrate(); }, []);
  return preferences;
}
