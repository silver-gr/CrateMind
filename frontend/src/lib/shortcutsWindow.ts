const SHORTCUTS_EVENT = "cm:shortcuts";

/** Show the shortcut reference over the current screen. */
export function openShortcuts(): void {
  window.dispatchEvent(new Event(SHORTCUTS_EVENT));
}

export function onShortcutsRequest(listener: () => void): () => void {
  window.addEventListener(SHORTCUTS_EVENT, listener);
  return () => window.removeEventListener(SHORTCUTS_EVENT, listener);
}
