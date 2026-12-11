// «Οπτικά»: a full-window visual driven by the music, for a gig, a projector or a stream (components/visuals/VisualsMode.tsx).
// This module is its state and its pure rules; the mode reads the master bus only while it is open (lib/visualsAudio.ts).
import { useSyncExternalStore } from "react";
import type { MilkdropOrder } from "./projectm";
import type { Track } from "./types";

/** The scenes the mode can show: renderers that take the deck's beat and the sound (components/backgrounds), and MilkDrop
 *  (components/visuals/MilkDropScene.tsx), which takes the master's waveform. */
export const VISUALS_SCENES = [
  { value: "line-spiral", label: "Line Spiral" },
  { value: "prismatic-burst", label: "Prismatic Burst" },
  { value: "milkdrop", label: "MilkDrop" },
] as const;
export type VisualsScene = (typeof VISUALS_SCENES)[number]["value"];
export const DEFAULT_VISUALS_SCENE: VisualsScene = "line-spiral";
export const VISUALS_WINDOW_LABEL = "Ξεχωριστό παράθυρο";

export const isVisualsScene = (value: unknown): value is VisualsScene => VISUALS_SCENES.some(scene => scene.value === value);

/** How long a new track's name stays, its fade included (ms; the fade is the last 18%, index.css `cm-visuals-name`). */
export const TRACK_NAME_MS = 5000;
/** The controls show while the pointer moves and go (with the pointer itself) this long after it rests. */
export const CONTROLS_IDLE_MS = 6000;
/** The line that confirms a shortcut while the controls are hidden stays this long (ms). */
export const FAVOURITE_FLASH_MS = 1800;
/** Time to read the shortcut overlay, followed by its fade (ms). */
export const SHORTCUTS_SHOW_MS = 10_000;
export const SHORTCUTS_FADE_MS = 400;
/** How often the mode looks for a new track on the playing deck (ms). */
export const TRACK_POLL_MS = 500;

export const TRACK_NAME_MODES = [
  { value: "change", label: "Νέο", hint: "σε κάθε νέο track" },
  { value: "always", label: "Πάντα", hint: "πάντα" },
  { value: "off", label: "Όχι", hint: "ποτέ" },
] as const;
export type VisualsTrackNameMode = (typeof TRACK_NAME_MODES)[number]["value"];
export type VisualsTrackName = { text: string; id: number; fades: boolean };
export const MILKDROP_ORDER_LABEL = { random: "Τυχαία σειρά", folder: "Σειρά φακέλου" } satisfies Record<MilkdropOrder, string>;

export function normalizeTrackNameMode(mode: unknown, legacy: unknown): VisualsTrackNameMode {
  if (mode === "change" || mode === "always" || mode === "off") return mode;
  return mode === undefined && legacy === false ? "off" : "change";
}

let isOpen = false;
const listeners = new Set<() => void>();
function publish(next: boolean) {
  if (isOpen === next) return;
  isOpen = next;
  for (const listener of listeners) listener();
}

export const openVisuals = () => publish(true);
export const closeVisuals = () => publish(false);
export const toggleVisuals = () => publish(!isOpen);
export const visualsOpen = () => isOpen;

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useVisualsOpen = () => useSyncExternalStore(subscribe, visualsOpen, () => false);

/** The MilkDrop scene takes the arrow keys (they step its presets): the decks must not seek on them meanwhile, whichever
 *  window listener runs first (lib/keyboardGuard.ts asks). */
let arrowsTaken = false;
export const takeVisualsArrows = (on: boolean) => { arrowsTaken = on; };
export const visualsTakeArrows = () => arrowsTaken;

type KeyLike = { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean };

/** Cmd+Shift+O on a Mac, Ctrl+Shift+O elsewhere («Ο» for «Οπτικά»; `code` keeps it on the O key under a Greek layout). */
export function isVisualsShortcut(event: KeyLike, mac: boolean): boolean {
  if (event.repeat || event.altKey || !event.shiftKey) return false;
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return false;
  return event.code === "KeyO" || (event.code === undefined && event.key.toLowerCase() === "o");
}
export const visualsShortcutText = (mac: boolean) => (mac ? "⌘⇧O" : "Ctrl+Shift+O");

/** A track's line as the lists show it: «artist – title», the title alone without an artist, the file's name for a file
 *  without a title tag (as the decks do), null without a track. */
export function trackLine(track: Pick<Track, "artist" | "title" | "file_name"> | null | undefined): string | null {
  if (!track) return null;
  const title = (track.title ?? "").trim() || (track.file_name ?? "").trim();
  const artist = (track.artist ?? "").trim();
  if (!title && !artist) return null;
  if (!artist) return title;
  if (!title) return artist;
  return `${artist} – ${title}`;
}

/**
 * The deck that went from stopped to playing since the last look, or null. When both did, the one that started last
 * (`last`, lastPlayingDeck()).
 */
export function startedDeck(was: Record<"A" | "B", boolean>, now: Record<"A" | "B", boolean>, last: "A" | "B" | null): "A" | "B" | null {
  const a = now.A && !was.A;
  const b = now.B && !was.B;
  if (a && b) return last ?? "A";
  return a ? "A" : b ? "B" : null;
}

/**
 * Whether the playing track changed since the last look: a new track id that plays shows its name; nothing playing (null)
 * keeps the last id, so a pause and a play of the same track never show the name again.
 */
export function nextShownTrack(lastId: number | null, playingId: number | null): { lastId: number | null; show: boolean } {
  if (playingId === null) return { lastId, show: false };
  return { lastId: playingId, show: playingId !== lastId };
}
