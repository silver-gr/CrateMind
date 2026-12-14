// The explicit extension bypasses the lab's alias for imports ending in /preferenceStorage.
import { PreferenceStorage } from "../src/lib/preferenceStorage.ts";

const values = new Map<string, string>();
const memory: Storage = {
  get length() { return values.size; },
  key: index => Array.from(values.keys())[index] ?? null,
  clear: () => values.clear(),
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
};

// Keep the app's preference API, with no access to desktop files or browser storage.
export const preferenceStorage = new PreferenceStorage({ desktop: () => false, webStorage: () => memory });
