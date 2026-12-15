import { useSyncExternalStore } from "react";
import { preferenceStorage } from "./preferenceStorage";
import { accentLch, DEFAULT_ACCENTS, normalizeHex, parseAccents, type CustomAccents } from "./customPalette";
import { fitChroma, oklchToSrgb } from "./wavePalette";

/** Separate from light/dark/system. The same choice follows both appearances. */
export const COLOR_PALETTES = [
  { id: "quiet", label: "Quiet Void" },
  { id: "copper", label: "Χαλκός" },
  { id: "forest", label: "Δάσος" },
  { id: "cobalt", label: "Κοβάλτιο" },
  { id: "custom", label: "Προσωπική" },
] as const;
export type PaletteChoice = typeof COLOR_PALETTES[number]["id"];
export type PresetPalette = Exclude<PaletteChoice, "custom">;
/** A new pair must invalidate canvas bitmaps even when the choice is still «Προσωπική». */
export type ColorPalette = PresetPalette | `custom-${string}-${string}`;
export const COLOR_PALETTE_KEY = "cratemind-color-palette";
export const CUSTOM_ACCENTS_KEY = "cratemind-custom-accents";

let active: ColorPalette = "quiet";
let custom = DEFAULT_ACCENTS;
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

export const currentAccents = () => custom;
export const useCustomAccents = () => useSyncExternalStore(subscribe, currentAccents, currentAccents);

/** A related hue, bright enough for a second deck. Keep the last manual choice when switching to auto. */
export function secondAccent(pair: CustomAccents): string {
  if (!pair.automatic) return pair.secondary;
  const first = accentLch(pair.primary);
  const hue = first.c === 0 ? 72 : (first.h + 68) % 360;
  const rgb = oklchToSrgb(.85, fitChroma(.85, .17, hue), hue);
  return "#" + rgb.map(n => Math.round(n).toString(16).padStart(2, "0")).join("").toUpperCase();
}

function applyPalette(id: PaletteChoice, pair = custom) {
  const second = secondAccent(pair);
  // The custom swatch stays accurate while a preset is selected. Only the custom CSS consumes these numbers.
  const root = document.documentElement;
  for (const [slot, hex] of [["a", pair.primary], ["b", second]]) {
    const { l, c, h } = accentLch(hex);
    root.style.setProperty(`--cm-custom-${slot}-l`, l.toFixed(5));
    root.style.setProperty(`--cm-custom-${slot}-c`, c.toFixed(5));
    root.style.setProperty(`--cm-custom-${slot}-h`, h.toFixed(3));
  }
  custom = pair;
  active = id === "custom" ? `custom-${pair.primary}-${second}` : id;
  root.dataset.palette = id;
  listeners.forEach(fn => fn());
}

/** Called after startup has hydrated the desktop preference file. Unknown values fall back without writing. */
export function restoreColorPalette() {
  const saved = preferenceStorage.getItem(COLOR_PALETTE_KEY);
  applyPalette(COLOR_PALETTES.find(p => p.id === saved)?.id ?? "quiet", parseAccents(preferenceStorage.getItem(CUSTOM_ACCENTS_KEY)));
}

export function setColorPalette(id: PaletteChoice) {
  preferenceStorage.setItem(COLOR_PALETTE_KEY, id);
  applyPalette(id);
}

export function setCustomAccents(pair: CustomAccents) {
  const primary = normalizeHex(pair.primary), secondary = normalizeHex(pair.secondary);
  if (!primary || !secondary) return;
  const next = { primary, secondary, automatic: pair.automatic };
  if (!active.startsWith("custom-")) preferenceStorage.setItem(COLOR_PALETTE_KEY, "custom");
  preferenceStorage.setItem(CUSTOM_ACCENTS_KEY, JSON.stringify(next));
  applyPalette("custom", next);
}
