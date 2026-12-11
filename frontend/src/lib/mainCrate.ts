/** The star toggle: clicking the active main crate clears it. */
export function toggleMainCrate(current: number | null, id: number): number | null {
  return current === id ? null : id;
}
