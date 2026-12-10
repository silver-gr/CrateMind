// «Οπτικά»'s MilkDrop scene (components/visuals/MilkDropScene.tsx, Butterchurn): its pure rules, its constants and the small
// store the controls read. Nothing here imports Butterchurn, so the mode loads none of it until the scene is chosen.
import { useSyncExternalStore } from "react";

/** Drawn seconds between two automatic preset changes (the owner's question 3: on by default). */
export const MILKDROP_CYCLE_S = 30;
/** The blend of an automatic change, in seconds (a starting point, recalled as MilkDrop 2's own default, not checked). */
export const MILKDROP_BLEND_AUTO_S = 2.7;
/** The blend of a change by hand, shorter, so «Επόμενο» answers soon (a starting point, as above). */
export const MILKDROP_BLEND_HAND_S = 1.7;
/** Frames a second at most, as the mode's other scenes. */
export const MILKDROP_FPS = 30;
/** The longest step a frame takes in seconds, so a frame after a hidden window or a stall never jumps. */
export const MILKDROP_MAX_DT_S = 0.1;
/** The drawing buffer's area at most (1920×1080): a 4K full screen is stretched, not drawn at 4× the cost. */
export const MILKDROP_MAX_AREA = 1920 * 1080;
/** Renders of silence that settle a still frame under reduced motion (the presets start from black and build up). */
export const MILKDROP_STILL_FRAMES = 60;
/** Of those, at most this many in one animation frame, so the still never holds the page for long. */
export const MILKDROP_STILL_PER_FRAME = 3;
/** Presets that fail one after another before the scene gives up (a host whose WebGL cannot draw them). */
export const MILKDROP_MAX_FAILURES = 5;
/** The shortest gap in ms between a preset that landed and the next change by hand: fast «Επόμενο» presses (or Enter held
 * on the button) would otherwise cut one preset's picture into another's many times a second, past the flash screen's limit of
 * 3 flashes a second. A press inside the gap waits for it (the latest press wins). */
export const MILKDROP_STEP_GAP_MS = 340;
/** A resize is applied once its box has kept one size this long (ms): Butterchurn's resize is costly, and a window dragged
 * by its edge reports a new size on every frame. Meanwhile the canvas's CSS stretches the last frame. */
export const MILKDROP_RESIZE_SETTLE_MS = 150;

/**
 * Presets of butterchurn-presets' `base` pack that never play, each with its reason. The flash screen
 * (.omc/research/butterchurn-2026-12-10/results/chromium-flash*.json): 10 s per preset at 30 fps on a synthetic kick at 145,
 * 200 and 220 BPM, general flashes (WCAG 2.2) and saturated-red flashes, on the whole picture and on each quarter; a preset
 * at 3 or more a second in any run is left out. Not screened: real music, flashes smaller than a quarter of the picture,
 * tempos above 220 BPM.
 */
export const MILKDROP_SKIPPED: Readonly<Record<string, string>> = {
  "Flexi + Martin - astral projection": "traps inside its WebAssembly on its first frames",
  "$$$ Royal - Mashup (197)":
    "3 general flashes a second on the whole picture at 145 BPM; 6 on a quarter at 200 BPM, 4 on a quarter at 220 BPM",
  "Geiss + Flexi + Martin - disconnected":
    "3 general flashes a second on the whole picture at 145 BPM; 3 on a quarter at 200 and 220 BPM",
  "suksma - Rovastar - Sunflower Passion (Enlightment Mix)_Phat_edit + flexi und martin shaders - circumflex in character classes in regular expression":
    "3 general flashes a second on the whole picture at 145 BPM; 4 on a quarter at 200 BPM, 3 on the whole picture at 220 BPM",
  "yin - 191 - Temporal singularities": "3 general flashes a second on the whole picture at 145 BPM",
  "martin - witchcraft reloaded": "4 general flashes a second on the bottom-right quarter at 200 BPM",
  "martin - disco mix 4": "4 general flashes a second on the bottom-right quarter at 220 BPM in a second run (0 in the first)",
  "An AdamFX n Martin Infusion 2 flexi - Why The Sky Looks Diffrent Today - AdamFx n Martin Infusion - Tack Tile Disfunction B":
    "3 general flashes a second on the top-left quarter at 220 BPM",
  "suksma - Hexcollie - Julian Carnival - shimmy dumb grid":
    "3 general flashes a second on the top-right and bottom-right quarters at 220 BPM",
};

/** The pack's names that play, in the pack's order. */
export function playableNames(all: readonly string[]): string[] {
  return all.filter(name => !Object.prototype.hasOwnProperty.call(MILKDROP_SKIPPED, name));
}

/** mulberry32: a small seeded generator, so one seed always gives one order. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled copy of `names` (Fisher–Yates): a permutation, the same for the same seed. */
export function shuffle(names: readonly string[], seed: number): string[] {
  const out = [...names];
  const random = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The order the presets play in, and where it stands. */
export interface Playlist {
  order: readonly string[];
  at: number;
}

/** A shuffled playlist, with the preset picked by hand last time first when it still plays. */
export function playlist(names: readonly string[], remembered: string, seed: number): Playlist {
  const order = shuffle(names, seed);
  const i = order.indexOf(remembered);
  if (i > 0) {
    order.splice(i, 1);
    order.unshift(remembered);
  }
  return { order, at: 0 };
}

/** One step forward or back (wrapping), past the presets that failed this session; null when every one failed. */
export function stepPlaylist(p: Playlist, dir: 1 | -1, broken: ReadonlySet<string>): Playlist | null {
  const n = p.order.length;
  for (let k = 1; k <= n; k++) {
    const at = (((p.at + dir * k) % n) + n) % n;
    if (!broken.has(p.order[at])) return { order: p.order, at };
  }
  return null;
}

export const presetAt = (p: Playlist): string => p.order[p.at];

/** The drawing buffer's size for a box of `cssW` × `cssH`: whole pixels, at least 1, its area at most MILKDROP_MAX_AREA,
 *  its aspect kept. */
export function renderSize(cssW: number, cssH: number): { width: number; height: number } {
  const w = Math.max(1, Math.round(cssW));
  const h = Math.max(1, Math.round(cssH));
  const scale = Math.min(1, Math.sqrt(MILKDROP_MAX_AREA / (w * h)));
  if (scale === 1) return { width: w, height: h };
  let width = Math.max(1, Math.floor(w * scale));
  let height = Math.max(1, Math.floor(h * scale));
  while (width * height > MILKDROP_MAX_AREA) {
    if (width >= height) width--;
    else height--;
  }
  return { width, height };
}

/** What the controls show: the preset that draws, and whether the scene loads, draws or failed. */
export type MilkdropView = { preset: string | null; state: "loading" | "ready" | "failed" };

const LOADING: MilkdropView = { preset: null, state: "loading" };
let view: MilkdropView = LOADING;
const viewListeners = new Set<() => void>();

export function publishMilkdropView(next: MilkdropView): void {
  if (view.preset === next.preset && view.state === next.state) return;
  view = next;
  for (const listener of viewListeners) listener();
}
const subscribeView = (listener: () => void) => { viewListeners.add(listener); return () => { viewListeners.delete(listener); }; };
const viewSnapshot = () => view;
export const useMilkdropView = (): MilkdropView => useSyncExternalStore(subscribeView, viewSnapshot, () => LOADING);
/** The store without React, for tests. */
export const milkdropView = viewSnapshot;
export const onMilkdropView = subscribeView;

/** A hand step (`Επόμενο` / `Προηγούμενο`) for the scene; dropped when no scene listens (its chunk still loads). */
const stepListeners = new Set<(dir: 1 | -1) => void>();
export function stepMilkdrop(dir: 1 | -1): void {
  for (const listener of stepListeners) listener(dir);
}
export function onMilkdropStep(fn: (dir: 1 | -1) => void): () => void {
  stepListeners.add(fn);
  return () => { stepListeners.delete(fn); };
}
