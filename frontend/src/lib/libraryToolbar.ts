/**
 * The Library toolbar's folding sections: only «Έτοιμα φίλτρα» since 2026-12-04, when «Μαζική επεξεργασία» became a
 * floating bar that shows by itself while rows are selected (a stored «bulk», like the older «tools», reads as all
 * closed). A heading on the toolbar's row opens its body under it; all may be closed (`null`).
 */
export type LibraryToolbarTab = "presets";
export const LIBRARY_TOOLBAR_TABS: readonly LibraryToolbarTab[] = ["presets"];

export function isLibraryToolbarTab(value: unknown): value is LibraryToolbarTab {
  return LIBRARY_TOOLBAR_TABS.includes(value as LibraryToolbarTab);
}

/** A heading's click: the open section's heading closes it; any other opens its own section and so closes the open one. */
export function toggleToolbarTab(current: LibraryToolbarTab | null, clicked: LibraryToolbarTab): LibraryToolbarTab | null {
  return current === clicked ? null : clicked;
}

/** A stored value read back: anything but a known section is «all closed». */
export function normalizeToolbarTab(stored: unknown): LibraryToolbarTab | null {
  return isLibraryToolbarTab(stored) ? stored : null;
}
