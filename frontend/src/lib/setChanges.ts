// A set's rows changed (a track added, removed or moved): the Library's active set panel reloads that set. `api.ts`
// announces it after each row write, so every writer (the Library, the track menus, the pad, the palette) is covered.
export const SET_CHANGED = "cratemind:set-changed";
export const SET_CATALOG_CHANGED = "cratemind:set-catalog-changed";
export type SetChangedDetail = { setId: number };

export function announceSetChanged(setId: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<SetChangedDetail>(SET_CHANGED, { detail: { setId } }));
}

/** Successful creates, renames and deletes invalidate the set summaries. */
export function announceSetCatalogChanged<T>(result: T): T {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SET_CATALOG_CHANGED));
  return result;
}
