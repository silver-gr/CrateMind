import type { AudioDrive } from "../components/backgrounds/audioDrive";
import type { BeatReading } from "../components/backgrounds/beatPulses";
import { WAVE_FRAMES } from "./audio/masterBus";
import { DEFAULT_PREFS, type Prefs } from "./prefs";
import { fpsOf, resolutionOf, secondsOf } from "./projectm";
import { DEFAULT_VISUALS_SCENE, isVisualsScene, normalizeTrackNameMode, type VisualsScene } from "./visuals";

export const VISUALS_CHANNEL = "cratemind-visuals";
export const HELLO_MS = 1000;
export const LINK_TIMEOUT_MS = 3000;
export const STARTUP_MS = 1500;
export const FRAME_MAX_AGE_MS = 500;
export const MIN_SAMPLE_MS = 8;

/** A monotonic timestamp on the same timeline in both documents. */
export const visualsNow = () => performance.timeOrigin + performance.now();

type VisualsPrefKey = Extract<keyof Prefs, `visuals${string}`>;
const own = (value: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(value, key);
const bool = (fallback: boolean) => (value: unknown) => typeof value === "boolean" ? value : fallback;
const nameBytes = new TextEncoder();
function presetName(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 255 || value.startsWith(".") || !/\.milk$/i.test(value)) return false;
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 32 || code === 127 || '<>:"/\\|?*'.includes(char)) return false;
  }
  const stem = value.slice(0, value.indexOf(".")).replace(/ +$/, "");
  return !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem) && nameBytes.encode(value).length <= 255;
}

const prefReaders = {
  visualsScene: value => isVisualsScene(value) ? value : DEFAULT_VISUALS_SCENE,
  visualsTrackNames: bool(DEFAULT_PREFS.visualsTrackNames),
  visualsTrackNameMode: value => normalizeTrackNameMode(value, undefined),
  visualsMilkdropAuto: bool(DEFAULT_PREFS.visualsMilkdropAuto),
  visualsMilkdropPreset: value => presetName(value) ? value : "",
  visualsMilkdropSeconds: secondsOf,
  visualsMilkdropFps: fpsOf,
  visualsMilkdropResolution: resolutionOf,
  visualsMilkdropFavouritesOnly: bool(DEFAULT_PREFS.visualsMilkdropFavouritesOnly),
  visualsMilkdropOrder: value => value === "folder" ? "folder" : "random",
  visualsMilkdropName: bool(DEFAULT_PREFS.visualsMilkdropName),
} satisfies { [K in VisualsPrefKey]: (value: unknown) => Prefs[K] };

export const VISUALS_PREF_KEYS = Object.keys(prefReaders) as readonly VisualsPrefKey[];
export const isVisualsPref = (key: unknown): key is VisualsPrefKey =>
  typeof key === "string" && own(prefReaders, key);
export function readVisualsPref<K extends VisualsPrefKey>(key: K, value: unknown): Prefs[K] {
  return prefReaders[key](value) as Prefs[K];
}

export type VisualsPrefs = Pick<Prefs, VisualsPrefKey | "reduceMotion">;
export function visualsPrefs(prefs: Prefs): VisualsPrefs {
  const values = VISUALS_PREF_KEYS.map(key => [key, readVisualsPref(key, prefs[key])]);
  return { ...Object.fromEntries(values), reduceMotion: prefs.reduceMotion === true } as VisualsPrefs;
}

export type VisualsDemand = { scene: VisualsScene; wave: boolean; drive: boolean };
export type VisualsFrame = { at: number; beat: BeatReading | null; drive: AudioDrive | null; wave: Uint8Array | null };
export type VisualsTrack = { playing: string | null; started: boolean };
type PrefValue = boolean | number | string | null;
type Payload =
  | ({ t: "hello"; preset: string | null } & VisualsDemand)
  | { t: "bye" | "settings" | "folder" }
  | { t: "pick"; name: string }
  | { t: "step"; dir: 1 | -1 }
  | { t: "pref"; key: VisualsPrefKey; value: PrefValue }
  | { t: "state"; prefs: VisualsPrefs; names: string[] | null; playing: string | null }
  | ({ t: "frame" } & VisualsFrame)
  | ({ t: "track" } & VisualsTrack)
  | { t: "favourites"; names: string[] };
export type VisualsMessage = { v: 1; g: string } & Payload;
export const visualsMessage = (g: string, payload: Payload): VisualsMessage => ({ ...payload, v: 1, g });

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
const fields = (value: Record<string, unknown>, ...keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => own(value, key));
const envelope = (value: Record<string, unknown>, ...keys: string[]) => fields(value, "v", "g", "t", ...keys);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const unit = (value: unknown) => finite(value) && value >= 0 && value <= 1;
const beatReading = (value: unknown) => value === null ||
  (record(value) && fields(value, "beat", "bars") && finite(value.beat) && typeof value.bars === "boolean");
const audioDrive = (value: unknown) => value === null || (record(value)
  && fields(value, "bass", "mid", "high", "kick") && [value.bass, value.mid, value.high, value.kick].every(unit));
const playing = (value: unknown) => value === null || (typeof value === "string" && value.length > 0);
const names = (value: unknown) => Array.isArray(value) && Array.from(value).every(presetName);
const prefValue = (value: unknown) => value === null || typeof value === "boolean" || typeof value === "string" || finite(value);
const prefsSnapshot = (value: unknown) => record(value) && fields(value, ...VISUALS_PREF_KEYS, "reduceMotion")
  && typeof value.reduceMotion === "boolean" && VISUALS_PREF_KEYS.every(key => value[key] === readVisualsPref(key, value[key]));

export function parseVisualsMessage(value: unknown): VisualsMessage | null {
  if (!record(value) || value.v !== 1 || typeof value.g !== "string" || !/^[\w-]{1,64}$/.test(value.g)) return null;
  let valid: boolean;
  switch (value.t) {
    case "hello":
      valid = envelope(value, "scene", "wave", "drive", "preset") && isVisualsScene(value.scene)
        && typeof value.wave === "boolean" && typeof value.drive === "boolean"
        && (!value.wave || value.scene === "milkdrop") && (!value.drive || value.scene !== "milkdrop")
        && (value.preset === null || (value.scene === "milkdrop" && presetName(value.preset)));
      break;
    case "bye": case "settings": case "folder":
      valid = envelope(value);
      break;
    case "pick":
      valid = envelope(value, "name") && presetName(value.name);
      break;
    case "step":
      valid = envelope(value, "dir") && (value.dir === 1 || value.dir === -1);
      break;
    case "pref":
      valid = envelope(value, "key", "value") && isVisualsPref(value.key) && prefValue(value.value);
      break;
    case "state":
      valid = envelope(value, "prefs", "names", "playing") && prefsSnapshot(value.prefs)
        && (value.names === null || names(value.names)) && playing(value.playing);
      break;
    case "frame":
      valid = envelope(value, "at", "beat", "drive", "wave") && finite(value.at) && value.at >= 0
        && beatReading(value.beat) && audioDrive(value.drive)
        && (value.wave === null || (value.wave instanceof Uint8Array && value.wave.length === WAVE_FRAMES));
      break;
    case "track":
      valid = envelope(value, "playing", "started") && playing(value.playing) && typeof value.started === "boolean"
        && (!value.started || value.playing !== null);
      break;
    case "favourites":
      valid = envelope(value, "names") && names(value.names);
      break;
    default:
      return null;
  }
  return valid ? value as unknown as VisualsMessage : null;
}

export type VisualsChannel = Pick<BroadcastChannel, "addEventListener" | "removeEventListener" | "postMessage" | "close">;
export const openVisualsChannel = (): VisualsChannel | null => {
  try { return new BroadcastChannel(VISUALS_CHANNEL); } catch { return null; }
};
