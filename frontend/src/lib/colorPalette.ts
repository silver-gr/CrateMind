import { useSyncExternalStore } from "react";
import { preferenceStorage } from "./preferenceStorage";

/** Separate from light/dark/system. The same choice follows both appearances. */
export const COLOR_PALETTES = [
  { id: "quiet", label: "Quiet Void" },
  { id: "copper", label: "Χαλκός" },
  { id: "forest", label: "Δάσος" },
  { id: "cobalt", label: "Κοβάλτιο" },
] as const;
export type ColorPalette = typeof COLOR_PALETTES[number]["id"];
export const COLOR_PALETTE_KEY = "cratemind-color-palette";

let active: ColorPalette = "quiet";
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

/** Also used by canvas painters. Never read storage in the draw loop. */
export const currentColorPalette = () => active;
export function useColorPalette() {
  return useSyncExternalStore(subscribe, currentColorPalette, currentColorPalette);
}

function applyPalette(id: ColorPalette) {
  document.documentElement.dataset.palette = id;
  if (active === id) return;
  active = id;
  listeners.forEach(fn => fn());
}

/** Called after startup has hydrated the desktop preference file. Unknown values fall back without writing. */
export function restoreColorPalette() {
  const saved = preferenceStorage.getItem(COLOR_PALETTE_KEY);
  applyPalette(COLOR_PALETTES.find(p => p.id === saved)?.id ?? "quiet");
}

export function setColorPalette(id: ColorPalette) {
  preferenceStorage.setItem(COLOR_PALETTE_KEY, id);
  applyPalette(id);
}
