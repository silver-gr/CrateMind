// Only the lab config resolves preferenceStorage to this module.
const values = new Map<string, string>();
export const preferenceStorage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
};
